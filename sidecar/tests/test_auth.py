"""Tests for optional SIDECAR_API_KEY enforcement."""

from fastapi.testclient import TestClient
from app.config import get_settings
from app.main import app


def test_api_key_enforced_except_health(monkeypatch) -> None:
    monkeypatch.setenv("SIDECAR_API_KEY", "test-internal-secret-123")
    get_settings.cache_clear()
    client = TestClient(app)

    # /health must remain open without a key
    health_res = client.get("/health")
    assert health_res.status_code == 200
    assert health_res.json()["status"] == "ok"

    # Missing key -> 401
    res_missing = client.post("/chunk", json={"pages": []})
    assert res_missing.status_code == 401
    assert res_missing.json()["error"]["code"] == "unauthorized"

    # Wrong key -> 401
    res_wrong = client.post(
        "/chunk",
        json={"pages": []},
        headers={"X-Internal-Key": "wrong-key"},
    )
    assert res_wrong.status_code == 401
    assert res_wrong.json()["error"]["code"] == "unauthorized"

    # /parse without key -> 401
    res_parse_missing = client.post(
        "/parse",
        files={"file": ("note.txt", b"hello", "text/plain")},
    )
    assert res_parse_missing.status_code == 401

    # /detect without key -> 401
    res_detect_missing = client.post(
        "/detect",
        json={"text": "hello", "dictionary": []},
    )
    assert res_detect_missing.status_code == 401

    # Correct key -> 200
    res_ok = client.post(
        "/chunk",
        json={"pages": [{"page": 1, "text": "Hello world."}]},
        headers={"X-Internal-Key": "test-internal-secret-123"},
    )
    assert res_ok.status_code == 200
    assert len(res_ok.json()["chunks"]) == 1
