"""Endpoint tests for POST /detect."""

from fastapi.testclient import TestClient
from app.config import get_settings
from app.main import app


def test_detect_endpoint_sample_prompt() -> None:
    client = TestClient(app)
    sample_text = (
        "Contact Priya Sharma at priya.sharma@nimbus.example or +91 98765 43210. "
        "Her PAN is ABCDE1234F and her card is 4111 1111 1111 1111. "
        "The Project Falcon budget is Rs 18,50,000."
    )
    response = client.post(
        "/detect",
        json={
            "text": sample_text,
            "dictionary": [{"term": "Project Falcon", "type": "PROJECT_CODE"}],
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["mode"] == "full"
    types = {e["type"] for e in body["entities"]}
    for expected in ("PERSON", "EMAIL", "PHONE", "PAN", "CREDIT_CARD", "PROJECT_CODE", "AMOUNT"):
        assert expected in types, f"Missing {expected} in {body['entities']}"


def test_detect_endpoint_regex_only_mode(monkeypatch) -> None:
    monkeypatch.setenv("DETECT_MODE", "regex_only")
    get_settings.cache_clear()
    try:
        client = TestClient(app)
        response = client.post(
            "/detect",
            json={
                "text": "Email priya@nimbus.example, PAN ABCDE1234F, Project Falcon.",
                "dictionary": [{"term": "Project Falcon", "type": "PROJECT_CODE"}],
            },
        )
        assert response.status_code == 200
        body = response.json()
        assert body["mode"] == "regex_only"
        types = {e["type"] for e in body["entities"]}
        assert {"EMAIL", "PAN", "PROJECT_CODE"}.issubset(types)
        assert all(e["detector"] != "ner" for e in body["entities"])
    finally:
        get_settings.cache_clear()


def test_detect_endpoint_rejects_oversized_text(monkeypatch) -> None:
    monkeypatch.setenv("MAX_TEXT_LENGTH", "50")
    get_settings.cache_clear()
    try:
        client = TestClient(app)
        response = client.post("/detect", json={"text": "a" * 51, "dictionary": []})
        assert response.status_code == 413
    finally:
        get_settings.cache_clear()
