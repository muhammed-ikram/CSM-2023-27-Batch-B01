# Detection Evaluation Report

- Dataset: `data/eval/detection.jsonl` (150 samples)
- NER engine available: `True`

## Ablation Summary (Micro-Averaged)

| Mode | TP | FP | FN | Precision | Recall | F1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| regex_only | 150 | 1 | 113 | 0.993 | 0.570 | 0.725 |
| regex_plus_ner | 195 | 21 | 68 | 0.903 | 0.741 | 0.814 |
| full | 227 | 17 | 36 | 0.930 | 0.863 | 0.895 |

## Per-Type Metrics (Full Mode)

| Entity Type | TP | FP | FN | Precision | Recall | F1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| AADHAAR | 7 | 1 | 0 | 0.875 | 1.000 | 0.933 |
| AMOUNT | 29 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| API_KEY | 12 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| BANK_ACCOUNT | 11 | 0 | 2 | 1.000 | 0.846 | 0.917 |
| CLIENT | 12 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| CREDIT_CARD | 9 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| EMAIL | 18 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| EMPLOYEE_ID | 13 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| GSTIN | 9 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| IFSC | 12 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| IP_ADDRESS | 7 | 0 | 3 | 1.000 | 0.700 | 0.824 |
| LOCATION | 17 | 6 | 7 | 0.739 | 0.708 | 0.723 |
| ORG | 0 | 0 | 12 | 0.000 | 0.000 | 0.000 |
| PAN | 10 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| PERSON | 28 | 10 | 12 | 0.737 | 0.700 | 0.718 |
| PHONE | 13 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| PRODUCT | 7 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| PROJECT_CODE | 13 | 0 | 0 | 1.000 | 1.000 | 1.000 |

## Known weaknesses

- **Indian person and organization names in `en_core_web_sm`:** spaCy's small English model is trained mostly on Western news/web text, so some Indian names or mid-size company names are missed or misclassified (e.g., `ORG` vs `PERSON` or `LOCATION`). Company dictionary terms mitigate this for known clients, products, and projects.
- **Context-dependent numbers:** 9-to-18 digit bank account numbers and money amounts without currency symbols rely on local keyword windows, so unusual phrasing outside the keyword window can be missed.
- **Strict uppercase PAN:** Lowercase PAN-like strings are intentionally rejected to avoid false positives on build hashes and ordinary tokens.
- **Exact-span scoring:** Boundary differences (such as a trailing punctuation mark or honorific included by NER) count as both a false positive and a false negative under strict `(type, start, end)` matching.
