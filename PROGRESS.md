# Progress

## Folder Mapping (overrides PROJECT_SPEC.md)
- `frontend/` replaces `client/` (React + Vite)
- `backend/` replaces `server/` (Node + Express)
- `sidecar/`, `data/`, `scripts/`, and `space/` remain at the repo root as in `PROJECT_SPEC.md`.

## Phase 0: Scaffold
- Status: done
- What was built:
  - Root configuration: `.gitignore`, `.editorconfig`, `package.json`, `render.yaml`, `README.md`, `PROGRESS.md`, plus stub directories/files for `data/`, `scripts/`, and `space/`.
  - `backend/` (ES modules, Node `>=22.12.0 <23.0.0`): zod env validation (`src/config/env.js`), structured pino logger (`src/config/logger.js`), `src/config/models.json`, Express app with `trust proxy`, `helmet`, comma-separated `CLIENT_ORIGIN` CORS allowlist, rate limiting, `X-Request-Id` middleware, central error handler (no stack leaks in production), `GET /api/health` (liveness) and `GET /api/ready` (MongoDB, Qdrant, Sidecar), Mongoose & Qdrant wrappers, mock LLM & 768-dim embedding adapters, graceful `SIGTERM`/`SIGINT` shutdown, ESLint + Prettier, `.env.example`, and Vitest + Supertest tests.
  - `sidecar/` (FastAPI): pinned `requirements.txt`, `.python-version`, structured JSON logging, dev-only `.env` loading, `GET /health`, package stubs for `detect/`, `parsers/`, and `chunk.py`, `.env.example`, and pytest test.
  - `frontend/` (React + Vite + Tailwind CSS v4): `vercel.json` SPA rewrites, `src/lib/api.js` using `VITE_API_URL`, React Router with placeholder pages (`Login`, `Chat`, `Compare`, `Dashboard`, `Playground`, `Admin`, `History`) and `StatusPage` querying `/api/health` and `/api/ready`, ESLint + Prettier, and `.env.example`.
- How to run and verify:
  - Backend tests: `npm.cmd --prefix backend test`
  - Sidecar tests: `sidecar\.venv\Scripts\python.exe -m pytest sidecar/tests`
  - Lint & build: `npm.cmd --prefix backend run lint`, `npm.cmd --prefix frontend run lint`, `npm.cmd --prefix frontend run build`
- Tests: 8 / 0 (backend Vitest) + 1 / 0 (sidecar pytest)
- Deviations from spec:
  - Folder names `frontend/` and `backend/` used instead of `client/` and `server/` per user adjustment.
  - Added `GET /api/ready` for dependency checks so `GET /api/health` stays a cheap liveness probe for Render.
  - Added `render.yaml`, `vercel.json`, `.editorconfig`, Prettier, and per-service `.env.example` files for Vercel/Render deployment readiness.
- Known issues and open questions:
  - None.
- Manual steps the person still has to do:
  - Populate `backend/.env` (if not already complete), `sidecar/.env`, and `frontend/.env` from their `.env.example` files.
  - Commit Phase 0 changes (`git add -A && git commit -m "Phase 0: scaffold"`).

## Phase 1 (1a & 1b): Detection (sidecar)
- Status: done
- Fixed `ENTITY_TYPES` (`sidecar/app/detect/models.py`):
  `PERSON`, `ORG`, `LOCATION`, `EMAIL`, `PHONE`, `AADHAAR`, `PAN`, `GSTIN`, `CREDIT_CARD`, `IFSC`, `BANK_ACCOUNT`, `IP_ADDRESS`, `API_KEY`, `EMPLOYEE_ID`, `AMOUNT`
  (Default dictionary types: `CLIENT`, `PROJECT_CODE`, `PRODUCT`)
- What was built:
  - Part 1a: `sidecar/app/detect/models.py`, `sidecar/app/detect/validators.py` (Verhoeff + Aadhaar generator, Luhn, GSTIN checksum, PAN format, IFSC, IPv4), `sidecar/app/detect/regex_recognizers.py` (all 12 structured types with context/false-positive guards), `sidecar/tests/test_validators.py`, `sidecar/tests/test_regex_recognizers.py`.
  - Part 1b: `sidecar/app/detect/ner.py` (Presidio `AnalyzerEngine` + spaCy `en_core_web_sm` with `SentinelRegexRecognizer` wrapper and `regex_only` fallback), `sidecar/app/detect/dictionary.py` (whole-word case-insensitive), `sidecar/app/detect/merge.py` (priority `regex > dictionary > ner`, length, confidence threshold `CONFIDENCE_THRESHOLD=0.5` flagging low-confidence spans without returning them for masking), `sidecar/app/detect/pipeline.py`, `POST /detect` in `sidecar/app/main.py` with `MAX_TEXT_LENGTH` (413 on overflow) and `DETECT_MODE` (`full` | `regex_only`), `sidecar/scripts/setup_sidecar.ps1`, `sidecar/README.md`, `sidecar/tests/test_merge.py`, `sidecar/tests/test_detect_endpoint.py`, `sidecar/scripts/verify_phase1.py`.
  - Evaluation: `data/eval/detection.jsonl` (150 labeled synthetic texts), `scripts/eval_detection.py`, `data/eval/detection_report.md` (Full mode: Precision `0.930`, Recall `0.863`, F1 `0.895`; ablation: `regex_only` F1 `0.725`, `regex_plus_ner` F1 `0.814`, `full` F1 `0.895`).
- How to run and verify:
  - Verify script: `sidecar\.venv\Scripts\python.exe sidecar/scripts/verify_phase1.py`
  - Full pytest suite: `sidecar\.venv\Scripts\python.exe -m pytest sidecar/tests -v`
  - Evaluation script: `sidecar\.venv\Scripts\python.exe scripts/eval_detection.py`
- Tests: 31 / 0 (sidecar pytest) + 7 / 0 checks (`verify_phase1.py`)
- Deviations from spec:
  - `sidecar\.venv` runs Python 3.13.2; pinned `spacy==3.8.11` and `presidio-analyzer==2.2.357` in `sidecar/requirements.txt` (compatible with both Python 3.12 and 3.13).
  - Low-confidence entities (`< CONFIDENCE_THRESHOLD`) are placed in `MergeResult.flagged` and logged at `DEBUG` level rather than returned in the `POST /detect` `entities` list.
- Known issues and open questions:
  - Presidio's `SpacyRecognizer` returned 0 `ORG` matches on `en_core_web_sm` in the evaluation run; company dictionary terms cover known clients, products, and projects.
- Manual steps the person still has to do:
  - Run the manual `Invoke-RestMethod` check against `http://localhost:8000/detect` if desired.
  - Commit Phase 1 changes (`git add -A && git commit -m "Phase 1: detection sidecar"`).
