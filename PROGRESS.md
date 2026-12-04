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
