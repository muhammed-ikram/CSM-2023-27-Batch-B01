"""Shared pytest fixtures for sidecar tests."""

import pytest
from app.config import get_settings


@pytest.fixture(autouse=True)
def clear_sidecar_api_key(monkeypatch: pytest.MonkeyPatch):
    """Ensure local sidecar/.env SIDECAR_API_KEY does not interfere with unrelated tests."""
    monkeypatch.setenv("SIDECAR_API_KEY", "")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()
