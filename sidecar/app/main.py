"""FastAPI entry point for the stateless Sentinel sidecar."""

from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, status
from app.config import get_settings
from app.detect.models import DetectRequest, DetectResponse
from app.detect.ner import get_ner_engine
from app.detect.pipeline import detect_entities
from app.logging_config import configure_logging

settings = get_settings()
logger = configure_logging(settings.log_level)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    logger.info(
        "Sentinel sidecar starting (env=%s, detect_mode=%s)",
        settings.env,
        settings.detect_mode,
    )
    if settings.detect_mode.lower() == "full":
        get_ner_engine().is_available()
    yield
    logger.info("Sentinel sidecar shutting down")


app = FastAPI(
    title="Sentinel Sidecar",
    version="0.1.0",
    lifespan=lifespan,
)


@app.get("/health")
def health() -> dict[str, str]:
    """Liveness and health check endpoint."""
    return {
        "status": "ok",
        "service": "sentinel-sidecar",
    }


@app.post("/detect", response_model=DetectResponse)
def detect(payload: DetectRequest) -> DetectResponse:
    """Detect sensitive entities in text using regex, dictionary, and NER."""
    runtime_settings = get_settings()
    if len(payload.text) > runtime_settings.max_text_length:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=(
                f"Text length {len(payload.text)} exceeds maximum allowed "
                f"length of {runtime_settings.max_text_length} characters."
            ),
        )

    result = detect_entities(payload.text, payload.dictionary)
    return DetectResponse(entities=result.entities, mode=result.mode)
