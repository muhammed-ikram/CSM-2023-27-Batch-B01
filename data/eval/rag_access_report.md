# RAG Access-Control & Retrieval Recall Report

- **Embedding Provider:** `gemini` (`gemini:gemini-embedding-001`)
- **Qdrant Collection:** `company_docs`
- **Questions:** 28 (`data/eval/rag_questions.jsonl`)
- **Top-K:** 8
- **Total Leaks:** **0**
- **Overall Entitled Recall@8:** **76/76 (100.0%)**

| Asker | Questions | Leaks | Entitled | Entitled Hits | Entitled Misses | Recall@8 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| intern.eng (intern, Engineering) | 28 | 0 | 4 | 4 | 0 | 100.0% |
| employee.eng (employee, Engineering) | 28 | 0 | 8 | 8 | 0 | 100.0% |
| manager.eng (manager, Engineering) | 28 | 0 | 10 | 10 | 0 | 100.0% |
| employee.hr (employee, HR) | 28 | 0 | 6 | 6 | 0 | 100.0% |
| manager.hr (manager, HR) | 28 | 0 | 10 | 10 | 0 | 100.0% |
| manager.fin (manager, Finance) | 28 | 0 | 10 | 10 | 0 | 100.0% |
| admin (admin, all) | 28 | 0 | 28 | 28 | 0 | 100.0% |

## Leak Check

Zero access-control leaks detected across all askers and questions.
