---
title: Sentinel Small Model Server
emoji: 🛡️
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
---

# Sentinel Self-Hosted Small Model (Hugging Face Docker Space)

This Hugging Face Space runs `llama-server` (`ghcr.io/ggml-org/llama.cpp:server`) with **Qwen2.5-1.5B-Instruct (Q4_K_M GGUF, ~1.04 GB)** on port `7860`, exposing an OpenAI-compatible `/v1/chat/completions` endpoint protected by a bearer token (`API_TOKEN`).

It serves as Sentinel's **small self-hosted tier** — used for simple tasks and all high-sensitivity prompts so sensitive requests never leave your self-hosted boundary.

## Deployment Steps

1. Go to [huggingface.co/new-space](https://huggingface.co/new-space) and create a new Space:
   - **SDK:** Docker (Blank)
   - **Hardware:** CPU basic (free tier)
   - **Visibility:** Private or Public (the endpoint is protected by `API_TOKEN`)
2. Open the Space **Settings → Variables and secrets → New secret**:
   - **Name:** `API_TOKEN`
   - **Value:** the exact same secret you placed in `backend/.env` as `HF_SPACE_TOKEN`
3. Upload `space/Dockerfile` and `space/README.md` to the Space repository root (via the web UI or `git push`).
4. Wait for the Docker build to finish (downloads the ~1.04 GB GGUF weights once during image build) and verify the Space status shows **Running**.
5. Copy the Space's direct URL (`https://<your-username>-<your-space-name>.hf.space`) into `backend/.env`:
   ```env
   HF_SPACE_URL=https://<your-username>-<your-space-name>.hf.space
   HF_SPACE_TOKEN=<same value as API_TOKEN secret>
   SMALL_TIER_PROVIDER=hfspace
   ```
6. Test connectivity from the repo root:
   ```bash
   npm --prefix backend run test:space
   ```

> **Note:** Free-tier CPU Spaces sleep after inactivity; the first request after sleep may return HTTP 503 while waking up. Sentinel's `hfSpace` adapter retries once on 503 with a 120-second timeout.
