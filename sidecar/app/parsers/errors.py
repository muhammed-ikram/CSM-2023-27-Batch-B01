"""Structured API and parsing error types for the sidecar."""


class SidecarApiError(Exception):
    """Structured error rendered as { "error": { "code", "message" } }."""

    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


class ParseError(SidecarApiError):
    """Error raised when a document fails validation or parsing."""
