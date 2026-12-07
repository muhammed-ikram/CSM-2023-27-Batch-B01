"""Optional internal API key guard for sidecar endpoints."""

import hmac
from fastapi import Header
from app.config import get_settings
from app.parsers.errors import SidecarApiError


def verify_internal_key(
    x_internal_key: str | None = Header(default=None, alias="X-Internal-Key"),
) -> None:
    """Require X-Internal-Key with constant-time compare when SIDECAR_API_KEY is configured."""
    expected = get_settings().sidecar_api_key.strip()
    if not expected:
        return

    provided = x_internal_key or ""
    if not hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
        raise SidecarApiError(
            status_code=401,
            code="unauthorized",
            message="Missing or invalid X-Internal-Key header.",
        )
