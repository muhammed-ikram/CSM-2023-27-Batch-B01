# Official llama.cpp server image (CPU-compatible for Hugging Face free-tier Spaces)
FROM ghcr.io/ggml-org/llama.cpp:server

# Verified via HEAD request (HTTP 200, 1,117,320,736 bytes / ~1.04 GB):
# https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf
ARG MODEL_URL="https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf"
ENV MODEL_PATH="/models/qwen2.5-1.5b-instruct-q4_k_m.gguf"

USER root
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && mkdir -p /models \
    && curl -fL --retry 3 --retry-delay 5 "${MODEL_URL}" -o "${MODEL_PATH}" \
    && apt-get purge -y --auto-remove curl \
    && rm -rf /var/lib/apt/lists/*

EXPOSE 7860

# API_TOKEN must be configured as a Repository Secret in the Hugging Face Space settings.
ENTRYPOINT ["/bin/sh", "-c"]
CMD ["exec /app/llama-server --model \"$MODEL_PATH\" --host 0.0.0.0 --port 7860 --ctx-size 4096 --threads 2 --api-key \"${API_TOKEN:?API_TOKEN secret is required}\""]
