"""FastAPI entry point for the stateless Sentinel sidecar."""

from contextlib import asynccontextmanager
from typing import Any

import anyio
from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile, status
from fastapi.responses import JSONResponse

from app.auth import verify_internal_key
from app.chunk import ChunkRequest, ChunkResponse, chunk_pages
from app.config import get_settings
from app.detect.models import DetectRequest, DetectResponse
from app.detect.ner import get_ner_engine
from app.detect.pipeline import detect_entities
from app.logging_config import configure_logging
from app.parsers import ParseError, SidecarApiError, parse_document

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


@app.exception_handler(SidecarApiError)
async def sidecar_api_error_handler(_request: Request, exc: SidecarApiError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": exc.code, "message": exc.message}},
    )


@app.get("/health")
def health() -> dict[str, str]:
    """Liveness and health check endpoint (always open, no API key required)."""
    return {
        "status": "ok",
        "service": "sentinel-sidecar",
    }


@app.post(
    "/detect",
    response_model=DetectResponse,
    dependencies=[Depends(verify_internal_key)],
)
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


@app.post(
    "/parse",
    dependencies=[Depends(verify_internal_key)],
)
async def parse_endpoint(file: UploadFile = File(...)) -> dict[str, Any]:
    """Parse an uploaded document off the event loop and return pages and metadata."""
    runtime_settings = get_settings()
    max_file_mb = runtime_settings.parse_max_file_mb
    max_bytes = max_file_mb * 1024 * 1024

    # Read up to max_bytes + 1 so oversized uploads fail fast without buffering unbounded data
    data = await file.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise ParseError(
            status_code=413,
            code="file_too_large",
            message=f"File exceeds the maximum allowed size of {max_file_mb} MB.",
        )

    result = await anyio.to_thread.run_sync(
        lambda: parse_document(
            data,
            file.filename,
            max_file_mb=max_file_mb,
            max_pages=runtime_settings.parse_max_pages,
        )
    )
    logger.info(
        "Parsed document filename=%s ext=%s pages=%d warnings=%d",
        result["filename"],
        result["extension"],
        result["metadata"]["pageCount"],
        len(result["metadata"]["warnings"]),
    )
    return result


@app.post(
    "/chunk",
    response_model=ChunkResponse,
    dependencies=[Depends(verify_internal_key)],
)
async def chunk_endpoint(payload: ChunkRequest) -> ChunkResponse:
    """Split parsed pages into overlapping chunks."""
    chunks = await anyio.to_thread.run_sync(
        lambda: chunk_pages(
            payload.pages,
            chunk_tokens=payload.chunkTokens,
            overlap_ratio=payload.overlapRatio,
        )
    )
    logger.info("Chunked document pages=%d chunks=%d", len(payload.pages), len(chunks))
    return ChunkResponse(chunks=chunks)
