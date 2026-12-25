# Sentinel: Secure AI Gateway for Enterprises

Sentinel is a privacy-preserving, role-aware AI gateway that detects and masks sensitive data before it leaves the company boundary, enforces role-based access control during RAG retrieval, and routes requests across small, medium, and large LLM tiers.

## Repository Layout

- `frontend/` — React + Vite + Tailwind CSS client (maps to `client/` in `PROJECT_SPEC.md`)
- `backend/` — Node.js + Express ES-module gateway (maps to `server/` in `PROJECT_SPEC.md`)
- `sidecar/` — Python FastAPI stateless sidecar for parsing, OCR, chunking, and detection
- `data/` — Synthetic company documents and evaluation datasets
- `scripts/` — Setup, seed, ingestion, router training, and evaluation scripts
- `space/` — Hugging Face Space Dockerfile and server files for the self-hosted small model

## Prerequisites

- Node.js `>=22.12.0 <23.0.0`
- Python `3.11` or `3.12` (tested locally on `3.13.2` as well)
- MongoDB Atlas free cluster (or local MongoDB)
- Qdrant Cloud free cluster (or local Qdrant via Docker)

## Local Setup & Run Steps

### 1. Backend (`backend/`)

```bash
cd backend
cp .env.example .env   # Fill in MONGODB_URI, JWT_SECRET, VAULT_MASTER_KEY, QDRANT_URL, QDRANT_API_KEY, etc.
npm install
npm run seed           # Idempotently seeds default active policy + 7 demo users (add -- --reset-policy to restore defaults)
npm run qdrant:setup   # Ensures QDRANT_COLLECTION (768-dim Cosine) and payload indexes exist
npm run dev
```

Runs on `http://localhost:4000` by default (`GET /api/health` for liveness, `GET /api/ready` for dependency readiness, `GET /api/meta` for authenticated non-secret runtime metadata — `llmMode`, `embedding`, `tiers`, and `limits` including `maxUploadMb` and `allowedExtensions`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/attachments`, `POST /api/chat`, `POST /api/chat/compare`, `GET /api/traces/:id`, `GET /api/me/history`, `POST /api/playground/detect`, `GET/PUT /api/admin/policy`, `GET/POST/DELETE /api/admin/dictionary`, `POST/GET/PATCH/DELETE /api/admin/documents`, `GET /api/admin/documents/:docId/chunks`).

Additional Phase 3 & 4 backend environment variables (see `backend/.env.example`):
- `JWT_EXPIRES_IN` (default `8h`)
- `BCRYPT_ROUNDS` (default `12`; tests may use `4`)
- `LOGIN_RATE_LIMIT_MAX` (default `10`) and `LOGIN_RATE_LIMIT_WINDOW_MINUTES` (default `15`)
- `POLICY_CACHE_TTL_SECONDS` (default `30`)
- `SEED_PASSWORD` and `ALLOW_SEED` (in production, seeding refuses unless `ALLOW_SEED=true` and `SEED_PASSWORD` is at least 12 characters)
- `SIDECAR_API_KEY` (optional shared secret sent as `X-Internal-Key` to the sidecar)
- `EMBEDDING_PROVIDER` (`mock` | `gemini`, default `mock`; `GEMINI_API_KEY` is required when `gemini`)
- `EMBEDDING_MODEL` (default `gemini-embedding-001`), `EMBEDDING_DIM` (default `768`), `EMBED_BATCH_SIZE` (default `50`)
- `QDRANT_COLLECTION` (default `company_docs`)
- `MAX_UPLOAD_MB` (default `15`)
- `SMALL_TIER_PROVIDER` (`hfspace` | `gemini` | `mock`; set to `hfspace` with `HF_SPACE_URL=http://127.0.0.1:11434`, `HF_SPACE_TOKEN=ollama`, and `MODEL_SMALL=qwen2.5:1.5b` to use the local Ollama model, else defaults to `mock`)
- `ADAPTER_TIMEOUT_MS` (default `60000`), `ADAPTER_MAX_RETRIES` (default `2`), `HF_SPACE_TIMEOUT_MS` (default `120000`)
- Phase 6 pipeline, attachment, and trace settings:
  - `CHAT_MAX_MESSAGE_CHARS` (default `8000`), `CHAT_MAX_OUTPUT_TOKENS` (default `800`), `CHAT_TIMEOUT_MS` (default `180000`)
  - `CHAT_RATE_LIMIT_MAX` (default `30`), `CHAT_RATE_LIMIT_WINDOW_MINUTES` (default `10`)
  - `CONTEXT_MAX_TOKENS` (default `3000`)
  - `ATTACHMENT_MAX_CHARS` (default `20000`), `ATTACHMENT_MAX_PER_REQUEST` (default `3`), `ATTACHMENT_TTL_HOURS` (default `24`)
  - `DETECT_SEGMENT_CHARS` (default `45000`, matching sidecar `MAX_TEXT_LENGTH` minus safety margin)
  - `TRACE_RETENTION_DAYS` (default `30`), `EMBED_QUERY_MASKED` (default `true`), `SHADOW_RETRIEVAL` (default `true`)
- Phase 8 admin audit, vault, and red-team settings:
  - `EXPORT_MAX_ROWS` (default `5000`, row cap for `GET /api/admin/audit/export`)
  - `VAULT_ADMIN_REVEAL_ENABLED` (default `true` in development/test, `false` in production; controls `POST /api/admin/vault/sessions/:sessionId/reveal`)
  - `REDTEAM_DATA_DIR` (default `../data` relative to `backend/`; **deployment note:** the red-team runner requires the repository `data/` folder containing `eval/redteam.jsonl` and `eval/redteam_needles.json` — if deploying the backend standalone without `data/`, red-team runs return `503 REDTEAM_DATA_MISSING`)

### 2. Python Sidecar (`sidecar/`)

```bash
cd sidecar
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

Runs on `http://localhost:8000` (`GET /health`, `POST /detect`, `POST /parse`, `POST /chunk`).

Additional Phase 4 sidecar environment variables (see `sidecar/.env.example`):
- `SIDECAR_API_KEY` (optional; when set, all endpoints except `GET /health` require `X-Internal-Key`)
- `PARSE_MAX_FILE_MB` (default `15`)
- `PARSE_MAX_PAGES` (default `200`)

### 3. Frontend (`frontend/`)

```bash
cd frontend
cp .env.example .env   # VITE_API_URL=http://localhost:4000
npm install
npm run dev
```

Runs on `http://localhost:5173` and defaults to `/status`.

### 4. Local Small Model (Ollama)

Install [Ollama](https://ollama.com), pull the small model, and start the local server:

```bash
ollama pull qwen2.5:1.5b
ollama serve
```

Then configure `backend/.env` to point the OpenAI-compatible small-tier adapter at Ollama:

```env
HF_SPACE_URL=http://127.0.0.1:11434
HF_SPACE_TOKEN=ollama
MODEL_SMALL=qwen2.5:1.5b
SMALL_TIER_PROVIDER=hfspace
```

Test connectivity with `npm --prefix backend run test:space`.

### Root Convenience Scripts

From the repo root:

- `npm run dev:backend`
- `npm run dev:frontend`
- `npm run dev:sidecar`
- `npm run test:backend`
- `npm run test:sidecar`
- `npm run lint:backend`
- `npm run lint:frontend`
- `npm run build:frontend`

## Deploy

### Frontend on Vercel

- **Root Directory:** `frontend`
- **Framework Preset:** Vite
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **SPA Routing:** Configured via `frontend/vercel.json`
- **Environment Variables:**
  - `VITE_API_URL` = your deployed Render backend URL (for example `https://sentinel-backend.onrender.com`)

### Backend & Sidecar on Render

Use `render.yaml` (Render Blueprint) in the repo root, or configure two Web Services using Render's native runtimes:

1. **Backend (`sentinel-backend`)**
   - **Runtime:** Node
   - **Root Directory:** `backend`
   - **Build Command:** `npm ci`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
   - **Environment Variables:** `NODE_ENV=production`, `CLIENT_ORIGIN` (comma-separated Vercel URLs, no `*`), `MONGODB_URI`, `JWT_SECRET`, `VAULT_MASTER_KEY`, `GEMINI_API_KEY`, `QDRANT_URL`, `QDRANT_API_KEY`, `SIDECAR_URL` (your Render sidecar URL), `LLM_MODE=mock` (or `live` later), `EMBED_QUERY_MASKED=true`, `SHADOW_RETRIEVAL=true`, `LOG_LEVEL=info`, plus optional `HF_SPACE_URL`, `HF_SPACE_TOKEN`, `HF_TOKEN`, `OPENAI_API_KEY`, `MODEL_SMALL`, `MODEL_MEDIUM`, `MODEL_LARGE`.

2. **Sidecar (`sentinel-sidecar`)**
   - **Runtime:** Python (`sidecar/.python-version` pins `3.12.8`)
   - **Root Directory:** `sidecar`
   - **Build Command:** `pip install -r requirements.txt`
   - **Start Command:** `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
   - **Health Check Path:** `/health`
   - **Environment Variables:** `ENV=production`, `LOG_LEVEL=INFO`, `DETECT_MODE=full`
