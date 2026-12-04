"""FastAPI entry point for the stateless Sentinel sidecar."""

from contextlib import asynccontextmanager
from fastapi import FastAPI
from app.config import get_settings
from app.logging_config import configure_logging

settings = get_settings()
logger = configure_logging(settings.log_level)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    logger.info("Sentinel sidecar starting (env=%s)", settings.env)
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
