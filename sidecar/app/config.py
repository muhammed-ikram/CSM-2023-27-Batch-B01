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
    max_text_length: int = Field(default=50000, alias="MAX_TEXT_LENGTH")
    confidence_threshold: float = Field(default=0.5, alias="CONFIDENCE_THRESHOLD")
    employee_id_pattern: str = Field(
        default=r"(?<![A-Z0-9])(?:EMP|NTS)[-_]?\d{4,6}(?![A-Z0-9])",
        alias="EMPLOYEE_ID_PATTERN",
    )
    sidecar_api_key: str = Field(default="", alias="SIDECAR_API_KEY")
    parse_max_file_mb: int = Field(default=15, ge=1, alias="PARSE_MAX_FILE_MB")
    parse_max_pages: int = Field(default=200, ge=1, alias="PARSE_MAX_PAGES")

    model_config = {"extra": "ignore", "populate_by_name": True}


@lru_cache
def get_settings() -> Settings:
    """Return cached sidecar settings."""
    return Settings()
