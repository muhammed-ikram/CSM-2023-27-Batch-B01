# Sentinel Self-Hosted Small Model (Local Ollama)

Sentinel uses a **local Ollama** instance running **Qwen2.5-1.5B (`qwen2.5:1.5b`)** as its self-hosted **small tier** — used for simple tasks and all high-sensitivity prompts so sensitive requests never leave your local machine.

Because Ollama exposes an OpenAI-compatible `/v1/chat/completions` endpoint on `http://127.0.0.1:11434`, it works directly with Sentinel's existing small-tier adapter.

## Local Setup Steps

1. Install [Ollama](https://ollama.com).
2. Download the small instruct model locally:
   ```bash
   ollama pull qwen2.5:1.5b
   ```
3. Start the Ollama server (if not already running as a background service):
   ```bash
   ollama serve
   ```
4. Set the following values in `backend/.env`:
   ```env
   HF_SPACE_URL=http://127.0.0.1:11434
   HF_SPACE_TOKEN=ollama
   MODEL_SMALL=qwen2.5:1.5b
   SMALL_TIER_PROVIDER=hfspace
   ```
5. Test connectivity from the repo root:
   ```bash
   npm --prefix backend run test:space
   ```
