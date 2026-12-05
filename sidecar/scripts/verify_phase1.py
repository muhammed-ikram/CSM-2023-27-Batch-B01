"""Phase 1 self-verification script.

Prints a PASS/FAIL line for each required check and exits non-zero if any fails.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

SIDECAR_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = SIDECAR_DIR.parent
sys.path.insert(0, str(SIDECAR_DIR))

from fastapi.testclient import TestClient

from app.config import get_settings
from app.detect.merge import merge_entities
from app.detect.models import DictionaryTerm, ENTITY_TYPES, Entity
from app.detect.pipeline import detect_entities
from app.detect.validators import (
    generate_aadhaar,
    gstin_check_char,
    is_valid_aadhaar,
    is_valid_gstin,
    is_valid_luhn,
    is_valid_pan,
    is_valid_verhoeff,
    verhoeff_check_digit,
)
from app.main import app


def check_1_known_answer_validators() -> None:
    assert is_valid_luhn("79927398713") is True
    assert is_valid_luhn("79927398710") is False
    assert is_valid_luhn("4111111111111111") is True

    assert verhoeff_check_digit("236") == "3"
    assert is_valid_verhoeff("2363") is True
    assert is_valid_verhoeff("2360") is False
    a = generate_aadhaar("23456789012")
    assert is_valid_aadhaar(a) is True
    assert is_valid_aadhaar(a[:-1] + str((int(a[-1]) + 1) % 10)) is False
    assert is_valid_aadhaar("01234567890" + verhoeff_check_digit("01234567890")) is False

    assert is_valid_gstin("27AAPFU0939F1ZV") is True
    assert is_valid_gstin("27AAPFU0939F1ZW") is False

    assert is_valid_pan("ABCDE1234F") is True
    assert is_valid_pan("ABCDE12345") is False
    assert is_valid_pan("abcde1234f") is False


def check_2_all_entity_types() -> None:
    a1 = generate_aadhaar("23456789012")
    g1 = "27AAPFU0939F1Z" + gstin_check_char("27AAPFU0939F1Z")

    valid_samples = [
        ("PERSON", "Priya Sharma joined today."),
        ("LOCATION", "Office is in Hyderabad."),
        ("EMAIL", "Mail priya.sharma@nimbus.example."),
        ("PHONE", "Call +91 98765 43210 now."),
        ("AADHAAR", f"Aadhaar {a1} verified."),
        ("PAN", "PAN is ABCDE1234F."),
        ("GSTIN", f"GSTIN {g1} filed."),
        ("CREDIT_CARD", "Card 4111 1111 1111 1111 charged."),
        ("IFSC", "IFSC HDFC0001234."),
        ("BANK_ACCOUNT", "Account number 123456789012."),
        ("IP_ADDRESS", "Host 10.0.12.45 is up."),
        ("API_KEY", "Key sk-proj-abcdefghijklmnop123456."),
        ("EMPLOYEE_ID", "Staff EMP-1024."),
        ("AMOUNT", "Budget is Rs 18,50,000."),
    ]
    for expected_type, text in valid_samples:
        res = detect_entities(text)
        found_types = {e.type for e in res.entities}
        assert expected_type in found_types, f"{expected_type} not detected in {text!r}"

    # ORG via NER or dictionary
    org_res = detect_entities(
        "Nimbus Tech Solutions signed a deal.",
        [DictionaryTerm(term="Nimbus Tech Solutions", type="ORG")],
    )
    assert "ORG" in {e.type for e in org_res.entities}
    assert len(ENTITY_TYPES) == 15

    # Near-misses must be rejected
    near_misses = [
        "Order #9876543210 dispatched.",
        "Upgraded to v1.2.3.4 yesterday.",
        "Card 4111 1111 1111 1112 declined.",
        "Serial 4567 8901 2345 invalid.",
        "Hash abcde1234f committed.",
        "Bad GSTIN 27AAPFU0939F1ZW.",
        "There are 1500 tickets open.",
    ]
    for text in near_misses:
        res = detect_entities(text)
        assert res.entities == [], f"Unexpected entity in near-miss {text!r}: {res.entities}"


def check_3_merge_behavior() -> None:
    regex_ent = Entity(
        type="EMAIL", start=0, end=25, text="priya.sharma@nimbus.local", detector="regex", confidence=0.95
    )
    ner_overlap_email = Entity(
        type="ORG", start=13, end=25, text="nimbus.local", detector="ner", confidence=0.99
    )
    dict_ent = Entity(
        type="PROJECT_CODE", start=30, end=44, text="Project Falcon", detector="dictionary", confidence=0.95
    )
    ner_overlap_dict = Entity(
        type="ORG", start=30, end=44, text="Project Falcon", detector="ner", confidence=0.99
    )
    merged = merge_entities([ner_overlap_email, regex_ent, ner_overlap_dict, dict_ent])
    assert [(e.type, e.detector) for e in merged.entities] == [
        ("EMAIL", "regex"),
        ("PROJECT_CODE", "dictionary"),
    ]


def check_4_confidence_threshold() -> None:
    high = Entity(type="PERSON", start=0, end=12, text="Priya Sharma", detector="ner", confidence=0.85)
    low = Entity(type="ORG", start=20, end=26, text="Falcon", detector="ner", confidence=0.35)
    merged = merge_entities([high, low], confidence_threshold=0.5)
    assert len(merged.entities) == 1 and merged.entities[0].text == "Priya Sharma"
    assert len(merged.flagged) == 1 and merged.flagged[0].text == "Falcon"


def check_5_post_detect_sample() -> None:
    client = TestClient(app)
    sample_text = (
        "Contact Priya Sharma at priya.sharma@nimbus.example or +91 98765 43210. "
        "Her PAN is ABCDE1234F and her card is 4111 1111 1111 1111. "
        "The Project Falcon budget is Rs 18,50,000."
    )
    resp = client.post(
        "/detect",
        json={
            "text": sample_text,
            "dictionary": [{"term": "Project Falcon", "type": "PROJECT_CODE"}],
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    found_types = {e["type"] for e in data["entities"]}
    for required in ("PERSON", "EMAIL", "PHONE", "PAN", "CREDIT_CARD", "PROJECT_CODE", "AMOUNT"):
        assert required in found_types, f"Missing {required} in {data}"


def check_6_regex_only_mode() -> None:
    prev = os.environ.get("DETECT_MODE")
    os.environ["DETECT_MODE"] = "regex_only"
    get_settings.cache_clear()
    try:
        client = TestClient(app)
        resp = client.post(
            "/detect",
            json={
                "text": "Priya Sharma: priya@nimbus.example, PAN ABCDE1234F",
                "dictionary": [],
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["mode"] == "regex_only"
        types = {e["type"] for e in body["entities"]}
        assert {"EMAIL", "PAN"}.issubset(types)
        assert all(e["detector"] != "ner" for e in body["entities"])
    finally:
        if prev is None:
            os.environ.pop("DETECT_MODE", None)
        else:
            os.environ["DETECT_MODE"] = prev
        get_settings.cache_clear()


def check_7_evaluation_script() -> None:
    eval_script = REPO_ROOT / "scripts" / "eval_detection.py"
    report_file = REPO_ROOT / "data" / "eval" / "detection_report.md"
    proc = subprocess.run(
        [sys.executable, str(eval_script)],
        cwd=str(REPO_ROOT),
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, f"eval_detection.py failed: {proc.stderr}"
    assert report_file.exists() and report_file.stat().st_size > 0


def main() -> int:
    checks = [
        ("1. Known-answer validator tests (Luhn, Verhoeff, GSTIN, PAN)", check_1_known_answer_validators),
        ("2. Every entity type: valid detected, near-misses rejected", check_2_all_entity_types),
        ("3. Merge behavior: regex > dictionary > NER overlap resolution", check_3_merge_behavior),
        ("4. Confidence threshold: low-confidence flagged, not returned for masking", check_4_confidence_threshold),
        ("5. POST /detect via FastAPI TestClient returns expected entities", check_5_post_detect_sample),
        ("6. DETECT_MODE=regex_only works and detects structured types", check_6_regex_only_mode),
        ("7. Evaluation script runs and writes report file", check_7_evaluation_script),
    ]
    failures = 0
    for label, fn in checks:
        try:
            fn()
            print(f"PASS: {label}")
        except Exception as exc:
            failures += 1
            print(f"FAIL: {label} -> {exc}")

    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
