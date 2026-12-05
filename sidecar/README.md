# Sentinel Sidecar (FastAPI)

Stateless Python service for sensitive-data detection (Phase 1), file parsing, OCR, and chunking (Phase 4).

## Setup (Windows PowerShell)

Run the setup script from the repo root to install pinned dependencies (compatible with Python 3.12+) and download the `en_core_web_sm` spaCy model:

```powershell
powershell -ExecutionPolicy Bypass -File sidecar\scripts\setup_sidecar.ps1
```

## Run

```powershell
sidecar\.venv\Scripts\uvicorn.exe app.main:app --app-dir sidecar --host 0.0.0.0 --port 8000
```

If Presidio or `en_core_web_sm` is unavailable, or if `DETECT_MODE=regex_only` is set in `sidecar/.env`, the sidecar logs a warning and falls back to `regex_only` mode.
