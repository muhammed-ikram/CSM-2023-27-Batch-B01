"""Evaluate layered detection on data/eval/detection.jsonl with ablation."""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SIDECAR_DIR = REPO_ROOT / "sidecar"
sys.path.insert(0, str(SIDECAR_DIR))

from app.detect.models import DictionaryTerm, ENTITY_TYPES
from app.detect.ner import get_ner_engine
from app.detect.pipeline import detect_entities

EVAL_FILE = REPO_ROOT / "data" / "eval" / "detection.jsonl"
REPORT_FILE = REPO_ROOT / "data" / "eval" / "detection_report.md"


def _pr_f1(tp: int, fp: int, fn: int) -> tuple[float, float, float]:
    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (
        (2 * precision * recall / (precision + recall))
        if (precision + recall) > 0
        else 0.0
    )
    return precision, recall, f1


def evaluate_mode(
    rows: list[dict],
    *,
    use_ner: bool,
    use_dictionary: bool,
) -> dict:
    tp_by_type: dict[str, int] = defaultdict(int)
    fp_by_type: dict[str, int] = defaultdict(int)
    fn_by_type: dict[str, int] = defaultdict(int)

    for row in rows:
        text = row["text"]
        dictionary = [DictionaryTerm(**d) for d in row.get("dictionary", [])]
        gold = {(e["type"], e["start"], e["end"]) for e in row["entities"]}

        result = detect_entities(
            text,
            dictionary,
            detect_mode="full" if use_ner else "regex_only",
            use_ner=use_ner,
            use_dictionary=use_dictionary,
        )
        pred = {(e.type, e.start, e.end) for e in result.entities}

        for item in pred & gold:
            tp_by_type[item[0]] += 1
        for item in pred - gold:
            fp_by_type[item[0]] += 1
        for item in gold - pred:
            fn_by_type[item[0]] += 1

    all_types = sorted(set(ENTITY_TYPES) | set(tp_by_type) | set(fp_by_type) | set(fn_by_type))
    per_type: dict[str, dict[str, float | int]] = {}
    total_tp = total_fp = total_fn = 0
    for etype in all_types:
        tp = tp_by_type[etype]
        fp = fp_by_type[etype]
        fn = fn_by_type[etype]
        total_tp += tp
        total_fp += fp
        total_fn += fn
        p, r, f1 = _pr_f1(tp, fp, fn)
        per_type[etype] = {
            "tp": tp,
            "fp": fp,
            "fn": fn,
            "precision": p,
            "recall": r,
            "f1": f1,
        }

    overall_p, overall_r, overall_f1 = _pr_f1(total_tp, total_fp, total_fn)
    return {
        "overall": {
            "tp": total_tp,
            "fp": total_fp,
            "fn": total_fn,
            "precision": overall_p,
            "recall": overall_r,
            "f1": overall_f1,
        },
        "per_type": per_type,
    }


def render_report(rows: list[dict], results: dict[str, dict], ner_available: bool) -> str:
    lines: list[str] = [
        "# Detection Evaluation Report",
        "",
        f"- Dataset: `data/eval/detection.jsonl` ({len(rows)} samples)",
        f"- NER engine available: `{ner_available}`",
        "",
        "## Ablation Summary (Micro-Averaged)",
        "",
        "| Mode | TP | FP | FN | Precision | Recall | F1 |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for mode_name in ("regex_only", "regex_plus_ner", "full"):
        ov = results[mode_name]["overall"]
        lines.append(
            f"| {mode_name} | {ov['tp']} | {ov['fp']} | {ov['fn']} | "
            f"{ov['precision']:.3f} | {ov['recall']:.3f} | {ov['f1']:.3f} |"
        )

    lines.extend(
        [
            "",
            "## Per-Type Metrics (Full Mode)",
            "",
            "| Entity Type | TP | FP | FN | Precision | Recall | F1 |",
            "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
        ]
    )
    for etype, stats in results["full"]["per_type"].items():
        if stats["tp"] == 0 and stats["fp"] == 0 and stats["fn"] == 0:
            continue
        lines.append(
            f"| {etype} | {stats['tp']} | {stats['fp']} | {stats['fn']} | "
            f"{stats['precision']:.3f} | {stats['recall']:.3f} | {stats['f1']:.3f} |"
        )

    lines.extend(
        [
            "",
            "## Known weaknesses",
            "",
            "- **Indian person and organization names in `en_core_web_sm`:** spaCy's small English model is trained mostly on Western news/web text, so some Indian names or mid-size company names are missed or misclassified (e.g., `ORG` vs `PERSON` or `LOCATION`). Company dictionary terms mitigate this for known clients, products, and projects.",
            "- **Context-dependent numbers:** 9-to-18 digit bank account numbers and money amounts without currency symbols rely on local keyword windows, so unusual phrasing outside the keyword window can be missed.",
            "- **Strict uppercase PAN:** Lowercase PAN-like strings are intentionally rejected to avoid false positives on build hashes and ordinary tokens.",
            "- **Exact-span scoring:** Boundary differences (such as a trailing punctuation mark or honorific included by NER) count as both a false positive and a false negative under strict `(type, start, end)` matching.",
            "",
        ]
    )
    return "\n".join(lines)


def main() -> int:
    rows = [
        json.loads(line)
        for line in EVAL_FILE.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    ner_available = get_ner_engine().is_available()

    results = {
        "regex_only": evaluate_mode(rows, use_ner=False, use_dictionary=False),
        "regex_plus_ner": evaluate_mode(rows, use_ner=True, use_dictionary=False),
        "full": evaluate_mode(rows, use_ner=True, use_dictionary=True),
    }

    report = render_report(rows, results, ner_available)
    REPORT_FILE.write_text(report, encoding="utf-8")
    print(f"Evaluation complete. Report written to {REPORT_FILE}")
    for mode_name in ("regex_only", "regex_plus_ner", "full"):
        ov = results[mode_name]["overall"]
        print(
            f"  {mode_name}: P={ov['precision']:.3f} R={ov['recall']:.3f} F1={ov['f1']:.3f}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
