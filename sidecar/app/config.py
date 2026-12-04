"""Sidecar configuration loaded from sidecar/.env in development only."""

import os
from functools import lru_cache
from pathlib import Path
from dotenv import load_dotenv
from pydantic import Field
from pydantic_settings import BaseSettings

if os.getenv("ENV", "development") == "development":
    env_file = Path(__file__).resolve().parent.parent / ".env"
    if env_file.exists():
        load_dotenv(env_file)


class Settings(BaseSettings):
    """Validated sidecar runtime settings."""

    env: str = Field(default="development", alias="ENV")
    port: int = Field(default=8000, alias="PORT")
    log_level: str = Field(default="INFO", alias="LOG_LEVEL")
    detect_mode: str = Field(default="full", alias="DETECT_MODE")

    model_config = {"extra": "ignore", "populate_by_name": True}


@lru_cache
def get_settings() -> Settings:
    """Return cached sidecar settings."""
    return Settings()
