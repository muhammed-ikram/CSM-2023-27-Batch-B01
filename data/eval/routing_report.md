# Prompt Complexity Router Evaluation Report

- **Embedding Model:** `gemini-embedding-001` (`dim=768`)
- **Dataset:** `data/eval/routing.jsonl` (`200` total; `141` train / `59` held-out test)
- **Selected C (5-fold CV on train only):** `3.0` (CV accuracy `0.900`)
- **Thresholds:** `< 0.35` → `small`, `< 0.70` → `medium`, `>= 0.70` → `large`
- **Blend weights:** `0.6 * classifier + 0.4 * heuristic`

### (a) Heuristic Alone

- **Held-out Accuracy:** `0.661` (66.1%)

| Class | Precision | Recall | F1 | Support |
| --- | ---: | ---: | ---: | ---: |
| small | 0.882 | 0.714 | 0.789 | 21 |
| medium | 0.500 | 0.895 | 0.642 | 19 |
| large | 0.875 | 0.368 | 0.519 | 19 |

**Confusion Matrix (rows = actual, cols = predicted):**

| Actual \ Predicted | small | medium | large |
| --- | ---: | ---: | ---: |
| small | 15 | 5 | 1 |
| medium | 2 | 17 | 0 |
| large | 0 | 12 | 7 |

### (b) Classifier Alone (LogisticRegression on Query Embeddings)

- **Held-out Accuracy:** `0.881` (88.1%)

| Class | Precision | Recall | F1 | Support |
| --- | ---: | ---: | ---: | ---: |
| small | 0.952 | 0.952 | 0.952 | 21 |
| medium | 0.750 | 0.947 | 0.837 | 19 |
| large | 1.000 | 0.737 | 0.848 | 19 |

**Confusion Matrix (rows = actual, cols = predicted):**

| Actual \ Predicted | small | medium | large |
| --- | ---: | ---: | ---: |
| small | 20 | 1 | 0 |
| medium | 1 | 18 | 0 |
| large | 0 | 5 | 14 |

### (c) Blended Score (0.6 Classifier + 0.4 Heuristic)

- **Held-out Accuracy:** `0.814` (81.4%)

| Class | Precision | Recall | F1 | Support |
| --- | ---: | ---: | ---: | ---: |
| small | 0.900 | 0.857 | 0.878 | 21 |
| medium | 0.654 | 0.895 | 0.756 | 19 |
| large | 1.000 | 0.684 | 0.812 | 19 |

**Confusion Matrix (rows = actual, cols = predicted):**

| Actual \ Predicted | small | medium | large |
| --- | ---: | ---: | ---: |
| small | 18 | 3 | 0 |
| medium | 2 | 17 | 0 |
| large | 0 | 6 | 13 |

## Known Weaknesses

- **Author-assigned labels:** Complexity labels (`small`, `medium`, `large`) were assigned by the project author rather than crowd-annotated or calibrated against live downstream answer-quality evaluations.
- **Small dataset size:** 200 total prompts (140 training / 60 held-out test) limits generalization to unseen enterprise domains, jargon, and multi-turn conversational prompts.
- **Heuristic keyword sensitivity:** Short hard prompts without complex keywords or long simple reformats containing complex words can pull the heuristic component away from the true tier (mitigated by the 0.6 classifier weight).
