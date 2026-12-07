"""Train the multinomial LogisticRegression complexity router on embedded prompts.

Uses ONLY the training split from data/eval/routing_split.json for fitting and
cross-validation of C. Evaluates (a) heuristic alone, (b) classifier alone, and
(c) 0.6/0.4 blended score on the held-out 30% test split.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, confusion_matrix, precision_recall_fscore_support
from sklearn.model_selection import StratifiedKFold, cross_val_score

REPO_ROOT = Path(__file__).resolve().parent.parent
ROUTING_JSONL = REPO_ROOT / "data" / "eval" / "routing.jsonl"
SPLIT_JSON = REPO_ROOT / "data" / "eval" / "routing_split.json"
EMBEDDINGS_JSON = REPO_ROOT / "data" / "eval" / "routing_embeddings.json"
WEIGHTS_OUT = REPO_ROOT / "backend" / "src" / "config" / "router_weights.json"
HELDOUT_PREDS_OUT = REPO_ROOT / "data" / "eval" / "routing_heldout_predictions.json"
REPORT_OUT = REPO_ROOT / "data" / "eval" / "routing_report.md"

CLASSES = ["small", "medium", "large"]
CLASS_TO_IDX = {c: i for i, c in enumerate(CLASSES)}

# Exact mirror of backend/src/config/routingKeywords.js + backend/src/services/routing/heuristic.js
SIMPLE_KEYWORDS = [
    "summarize",
    "summarise",
    "rewrite",
    "fix grammar",
    "fix spelling",
    "proofread",
    "translate",
    "extract",
    "format",
    "reformat",
    "list",
    "define",
    "shorten",
    "bullet points",
    "capitalize",
    "typo",
]

COMPLEX_KEYWORDS = [
    "compare",
    "analyze",
    "analyse",
    "evaluate",
    "trade-offs",
    "tradeoffs",
    "trade-off",
    "plan",
    "strategy",
    "strategic",
    "root cause",
    "root-cause",
    "recommend",
    "recommendation",
    "design",
    "forecast",
    "architect",
    "architecture",
    "migration",
    "roadmap",
    "postmortem",
    "risk assessment",
    "why did",
]


def _count_keyword_hits(lower_text: str, keywords: list[str]) -> int:
    hits = 0
    for kw in keywords:
        pattern = r"(?<![a-z0-9])" + re.escape(kw) + r"(?![a-z0-9])"
        if re.search(pattern, lower_text):
            hits += 1
    return hits


def compute_heuristic_score(text: str, attachment_count: int = 0, retrieved_chunks: int = 0) -> float:
    lower = text.lower()
    simple_hits = _count_keyword_hits(lower, SIMPLE_KEYWORDS)
    complex_hits = _count_keyword_hits(lower, COMPLEX_KEYWORDS)
    question_marks = text.count("?")

    score = 0.35
    score += min(0.20, len(text) / 2000.0)
    score += min(0.45, complex_hits * 0.22)
    score -= min(0.35, simple_hits * 0.18)
    if question_marks >= 2:
        score += min(0.12, (question_marks - 1) * 0.06)
    if attachment_count > 0:
        score += min(0.15, attachment_count * 0.08)
    if retrieved_chunks > 0:
        score += min(0.12, retrieved_chunks * 0.03)

    return round(max(0.0, min(1.0, score)), 4)


def score_to_tier(score: float, small_thresh: float = 0.35, medium_thresh: float = 0.70) -> str:
    if score < small_thresh:
        return "small"
    if score < medium_thresh:
        return "medium"
    return "large"


def _evaluate(y_true: list[str], y_pred: list[str]) -> dict[str, Any]:
    acc = float(accuracy_score(y_true, y_pred))
    prec, rec, f1, support = precision_recall_fscore_support(
        y_true, y_pred, labels=CLASSES, zero_division=0
    )
    cm = confusion_matrix(y_true, y_pred, labels=CLASSES)
    return {
        "accuracy": acc,
        "per_class": {
            cls: {
                "precision": float(prec[i]),
                "recall": float(rec[i]),
                "f1": float(f1[i]),
                "support": int(support[i]),
            }
            for i, cls in enumerate(CLASSES)
        },
        "confusion_matrix": cm.tolist(),
    }


def _format_variant_md(title: str, metrics: dict[str, Any]) -> list[str]:
    lines = [
        f"### {title}",
        "",
        f"- **Held-out Accuracy:** `{metrics['accuracy']:.3f}` ({metrics['accuracy'] * 100:.1f}%)",
        "",
        "| Class | Precision | Recall | F1 | Support |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for cls in CLASSES:
        m = metrics["per_class"][cls]
        lines.append(
            f"| {cls} | {m['precision']:.3f} | {m['recall']:.3f} | {m['f1']:.3f} | {m['support']} |"
        )
    lines.extend(
        [
            "",
            "**Confusion Matrix (rows = actual, cols = predicted):**",
            "",
            "| Actual \\ Predicted | small | medium | large |",
            "| --- | ---: | ---: | ---: |",
        ]
    )
    for i, cls in enumerate(CLASSES):
        row = metrics["confusion_matrix"][i]
        lines.append(f"| {cls} | {row[0]} | {row[1]} | {row[2]} |")
    lines.append("")
    return lines


def main() -> int:
    prompts = {
        json.loads(line)["id"]: json.loads(line)
        for line in ROUTING_JSONL.read_text(encoding="utf-8").splitlines()
        if line.strip()
    }
    split = json.loads(SPLIT_JSON.read_text(encoding="utf-8"))
    emb_data = json.loads(EMBEDDINGS_JSON.read_text(encoding="utf-8"))

    emb_by_id = {item["id"]: item["vector"] for item in emb_data["items"]}
    train_ids = split["trainIds"]
    test_ids = split["testIds"]

    X_train = np.array([emb_by_id[pid] for pid in train_ids], dtype=np.float64)
    y_train = np.array([CLASS_TO_IDX[prompts[pid]["label"]] for pid in train_ids], dtype=np.int64)

    X_test = np.array([emb_by_id[pid] for pid in test_ids], dtype=np.float64)
    y_test_labels = [prompts[pid]["label"] for pid in test_ids]

    # Select C by 5-fold stratified CV on the training portion ONLY
    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=42)
    candidate_cs = [0.1, 0.3, 1.0, 3.0, 10.0, 30.0]
    best_c = 1.0
    best_cv_score = -1.0
    for c_val in candidate_cs:
        clf = LogisticRegression(C=c_val, max_iter=1000, random_state=42)
        scores = cross_val_score(clf, X_train, y_train, cv=cv, scoring="accuracy")
        mean_score = float(np.mean(scores))
        if mean_score > best_cv_score:
            best_cv_score = mean_score
            best_c = c_val

    model = LogisticRegression(C=best_c, max_iter=1000, random_state=42)
    model.fit(X_train, y_train)

    # Export weights in exact class order ['small', 'medium', 'large']
    order = [list(model.classes_).index(i) for i in range(len(CLASSES))]
    coef = model.coef_[order].tolist()
    intercept = model.intercept_[order].tolist()

    weights_payload = {
        "embeddingModel": emb_data["embeddingModel"],
        "dim": int(emb_data["dim"]),
        "classes": CLASSES,
        "coef": coef,
        "intercept": intercept,
        "trainedOn": {
            "dataset": "data/eval/routing.jsonl",
            "trainCount": len(train_ids),
            "testCount": len(test_ids),
            "bestC": best_c,
            "cvAccuracy": round(best_cv_score, 4),
            "seed": 42,
        },
    }
    WEIGHTS_OUT.write_text(json.dumps(weights_payload, indent=2) + "\n", encoding="utf-8")

    # Held-out predictions
    probs_raw = model.predict_proba(X_test)[:, order]
    heldout_preds = []
    pred_heuristic = []
    pred_classifier = []
    pred_blended = []

    for i, pid in enumerate(test_ids):
        text = prompts[pid]["text"]
        p_small, p_med, p_large = [float(x) for x in probs_raw[i]]
        clf_score = p_med * 0.5 + p_large * 1.0
        heur_score = compute_heuristic_score(text)
        blend_score = 0.6 * clf_score + 0.4 * heur_score

        pred_heuristic.append(score_to_tier(heur_score))
        pred_classifier.append(score_to_tier(clf_score))
        pred_blended.append(score_to_tier(blend_score))

        heldout_preds.append(
            {
                "id": pid,
                "label": prompts[pid]["label"],
                "probabilities": {
                    "small": round(p_small, 6),
                    "medium": round(p_med, 6),
                    "large": round(p_large, 6),
                },
                "classifierScore": round(clf_score, 6),
                "heuristicScore": heur_score,
                "blendedScore": round(blend_score, 6),
            }
        )

    HELDOUT_PREDS_OUT.write_text(json.dumps(heldout_preds, indent=2) + "\n", encoding="utf-8")

    m_heur = _evaluate(y_test_labels, pred_heuristic)
    m_clf = _evaluate(y_test_labels, pred_classifier)
    m_blend = _evaluate(y_test_labels, pred_blended)

    report_lines = [
        "# Prompt Complexity Router Evaluation Report",
        "",
        f"- **Embedding Model:** `{emb_data['embeddingModel']}` (`dim={emb_data['dim']}`)",
        f"- **Dataset:** `data/eval/routing.jsonl` (`{len(prompts)}` total; `{len(train_ids)}` train / `{len(test_ids)}` held-out test)",
        f"- **Selected C (5-fold CV on train only):** `{best_c}` (CV accuracy `{best_cv_score:.3f}`)",
        "- **Thresholds:** `< 0.35` → `small`, `< 0.70` → `medium`, `>= 0.70` → `large`",
        "- **Blend weights:** `0.6 * classifier + 0.4 * heuristic`",
        "",
        *_format_variant_md("(a) Heuristic Alone", m_heur),
        *_format_variant_md("(b) Classifier Alone (LogisticRegression on Query Embeddings)", m_clf),
        *_format_variant_md("(c) Blended Score (0.6 Classifier + 0.4 Heuristic)", m_blend),
        "## Known Weaknesses",
        "",
        "- **Author-assigned labels:** Complexity labels (`small`, `medium`, `large`) were assigned by the project author rather than crowd-annotated or calibrated against live downstream answer-quality evaluations.",
        "- **Small dataset size:** 200 total prompts (140 training / 60 held-out test) limits generalization to unseen enterprise domains, jargon, and multi-turn conversational prompts.",
        "- **Heuristic keyword sensitivity:** Short hard prompts without complex keywords or long simple reformats containing complex words can pull the heuristic component away from the true tier (mitigated by the 0.6 classifier weight).",
        "",
    ]
    REPORT_OUT.write_text("\n".join(report_lines), encoding="utf-8")

    print(f"Best C={best_c} (train 5-fold CV={best_cv_score:.3f})")
    print(
        f"Held-out accuracy -> heuristic: {m_heur['accuracy']:.3f}, "
        f"classifier: {m_clf['accuracy']:.3f}, blended: {m_blend['accuracy']:.3f}"
    )
    print(f"Exported weights to {WEIGHTS_OUT}")
    print(f"Exported report to {REPORT_OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
