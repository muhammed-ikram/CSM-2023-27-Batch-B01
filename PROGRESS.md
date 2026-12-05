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

## Phase 2: Masking and vault (server)
- Status: done
- What was built (all under `backend/`):
  - `src/config/entityTypes.js` (the 15 `ENTITY_TYPES` from Phase 1; any `/^[A-Z][A-Z_]*$/` dictionary type is also accepted).
  - Models: `src/models/{session,vaultEntry,auditLog}.js`. `vault_entries` has unique (sessionId, placeholder), unique (sessionId, type, valueHmac) and a TTL index on `expiresAt` (`expireAfterSeconds: 0`). `sessions` also has a TTL index and its expiry is pushed forward with every new entry. `audit_logs` is append-only (pre hooks throw for every update/delete query op, document op, re-save and non-insert bulkWrite).
  - `src/services/vault/`: `crypto.js` (master key validation, HKDF-SHA-256 subkeys with separate info labels, AES-256-GCM with random 12-byte IV, 16-byte tag, AAD = sessionId + NUL + placeholder, HMAC-SHA-256), `normalize.js` (per-type rules), `vaultService.js` (atomic counters via `findOneAndUpdate` + `$inc`, duplicate-key race handling), `audit.js` (create + read helpers), `index.js` (`createVaultStack`, `initVault`, default `maskText`/`demaskText`), `errors.js`.
  - `src/services/masking/`: `placeholder.js` (shared regex + escaping), `maskService.js`, `demaskService.js`.
  - `VAULT_TTL_HOURS` (default 24, validated in `env.js`, added to `.env.example`). `src/index.js` calls `initVault()` so an invalid `VAULT_MASTER_KEY` stops startup with a message that never contains the key.
  - `scripts/verify-phase2.js`, `scripts/demo-phase2.js`, `scripts/lib/{memoryDb,entities}.js`; tests in `tests/{vaultCrypto,masking,demask}.test.js`.
- Placeholder format: `<TYPE_N>` (regex `<([A-Z][A-Z_]*)_([1-9][0-9]*)>`), N counted per type per session starting at 1.
- Escaping scheme: literal `<` + zero or more `\` + `TYPE_N>` in user text gets one extra backslash after `<` (`<PERSON_1>` becomes `<\PERSON_1>`, `<\PERSON_1>` becomes `<\\PERSON_1>`). Demask removes exactly one backslash in the same single pass. Exactly reversible.
- Overlap rule: sort by start asc, end desc, type asc; keep an entity only if it starts at or after the end of the last kept one; others are dropped (reported in `droppedEntities`). Adjacent entities are kept. Malformed entities (bad type, non-integer or out-of-range offsets) throw.
- Offsets are Unicode code points (what the Python sidecar returns), not UTF-16 units.
- How to run and verify:
  - `npm.cmd --prefix backend test`
  - `npm.cmd --prefix backend run verify:phase2`
  - `npm.cmd --prefix backend run demo:phase2`
  - `npm.cmd --prefix backend run lint`
- Tests: 67 / 0 (backend Vitest, incl. 8 earlier) + 13 / 0 checks (`verify:phase2`)
- Deviations from spec:
  - Spec section 12 lists no `counters`/`expiresAt` on sessions or `sessionId` on audit_logs; added as requested for Phase 2.
  - Vault `origin` returned for a repeated value is the origin of the first writer (kept in the vault).
  - The stored plaintext is the first-seen form of a value; a later differently-cased or spaced form shares the placeholder and reveals the first-seen form.
  - `demaskText` returns an object `{ text, revealed, redacted, masked, unknown }` and requires an `actor`. The audit write happens before text is returned; if it fails the call throws (fail closed).
  - Phase 1 `PHASES.md` says no resolver means restore everything; per the Phase 2 request it now throws unless `unsafeRestoreAll: true`.
- Known issues and open questions:
  - If many callers race to mask the same new value, losers may leave gaps in numbering (a best-effort rollback reduces but cannot remove this). Distinct values are gap-free.
  - Direct writes through the raw MongoDB driver (`connection.collection(...)`) bypass Mongoose schema hooks, so audit append-only is enforced at the application layer only. A DB-level role restriction would be needed in production.
  - Not verified against Atlas: tests use mongodb-memory-server only.
- Manual steps the person still has to do:
  - Replace `VAULT_MASTER_KEY` in `backend/.env` (current value is not a valid 32-byte key; the server will refuse to start). Generate one: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
  - Tests and scripts need local sockets (mongodb-memory-server downloads a mongod binary on first run).
  - Commit Phase 2 changes.

## Phase 3: Auth, roles and policy (server)
- Status: done
- What was built (all under `backend/`, plus root `scripts/seed.js`, `README.md`, and `PROGRESS.md`):
  - **Phase 2 follow-up (`origins` set):** `vault_entries.origins` changed from a single string to a unique array of origins (`$addToSet` on repeated mask with a new origin); `demaskText` resolver now receives `{ placeholder, type, origins }`; `maskText` keeps its return shape; Phase 2 tests, `verify-phase2.js` check 10, and `demo-phase2.js` updated.
  - **Dependencies:** pinned `bcrypt` (native build succeeded on Windows) and `jsonwebtoken`.
  - **Config & Models:** `src/config/policyDefaults.js` (roles, departments, classification levels, default active policy reading tier provider/model IDs from `config/models.json`), `src/models/user.js` (`passwordHash` hidden by default and stripped from `toJSON`/`toObject`), `src/models/policy.js`, `src/models/dictionaryTerm.js` (unique index on `termLower` + `type`).
  - **Policy Service (`src/services/policy/`):** in-memory cache with immediate invalidation on `updatePolicy` + configurable safety TTL (`POLICY_CACHE_TTL_SECONDS`, default 30s), `getActivePolicy`, `getClearance`, `getRetrievalScope`, `buildQdrantFilter`, `getEntityAction`, `createDemaskResolver` (with own-input rule for `user_input` / `attachment`), strict zod validation (including admin lockout guard), and audited `updatePolicy` (`action: policy.update` with `actorId` and `changedPaths`).
  - **Auth & CORS:** `src/services/auth/authService.js` (bcrypt with dummy hash comparison on unknown email, HS256-only JWT with `sub`/`iat`/`exp`, `auth.login` and `auth.login_failed` with 16-char SHA-256 email hash only), `src/middleware/auth.js` (`authenticate` loads user from DB on every request, `requireRole`), `src/routes/auth.js` (`POST /api/auth/login` with dedicated rate limiter returning 429 + `Retry-After`, `GET /api/auth/me`), and `src/app.js` CORS configured for `Authorization` preflight.
  - **Admin & Dictionary:** `src/services/dictionary/dictionaryService.js` (including `getActiveDictionaryTerms()` in sidecar `/detect` format) and `src/routes/admin.js` (`GET/PUT /api/admin/policy`, `GET/POST/DELETE /api/admin/dictionary`, all guarded by `admin` role).
  - **Seed Script:** `src/services/seed/seedService.js`, `backend/scripts/seed.js`, and root `scripts/seed.js` thin wrapper. Idempotent, supports `--reset-policy`, seeds default policy and 7 demo users, refuses in production unless `ALLOW_SEED=true` and `SEED_PASSWORD` >= 12 chars.
  - **Tests & Scripts:** `tests/{policy,auth,admin,seed}.test.js`, updated `tests/{env,masking,demask}.test.js`, `scripts/verify-phase3.js` (15 checks), `scripts/demo-phase3.js`.
- How to run and verify:
  - `npm.cmd --prefix backend test`
  - `npm.cmd --prefix backend run verify:phase2`
  - `npm.cmd --prefix backend run verify:phase3`
  - `npm.cmd --prefix backend run demo:phase3`
  - `npm.cmd --prefix backend run lint`
  - `npm.cmd --prefix backend run seed`
- Tests: 87 / 0 (backend Vitest across 10 files) + 15 / 0 checks (`verify:phase3`) + 13 / 0 checks (`verify:phase2`)
- Deviations from spec:
  - `vault_entries.origin` was upgraded to `origins: string[]` (`$addToSet`) per Phase 3 Step 1 so an entity seen in both retrieved chunks and user input retains all origins for the own-input rule.
  - `policies` includes `key: 'active'`, `version`, `updatedAt`, `updatedBy`, `classificationLevels`, `departments`, and `defaultAction` (fail-closed `'mask'`) beyond the high-level summary in spec section 12.
  - `dictionary_terms` stores `termLower` alongside `term` to enforce case-insensitive uniqueness on `(termLower, type)` cleanly across MongoDB collations.
  - CORS sets `credentials: false` because tokens are delivered exclusively via `Authorization: Bearer` headers (no cookies).
- Known issues and open questions:
  - Not verified against MongoDB Atlas directly (all automated tests and scripts run against `mongodb-memory-server`).
- Manual steps the person still has to do:
  - Ensure `JWT_SECRET` (and a valid 32-byte base64 `VAULT_MASTER_KEY`) and `MONGODB_URI` are set in `backend/.env`.
  - Run `npm.cmd --prefix backend run seed`, start the backend, and run the PowerShell `Invoke-RestMethod` checks.
  - Review changes and commit manually (`git add -A && git commit -m "Phase 3: auth, roles and policy"`).
