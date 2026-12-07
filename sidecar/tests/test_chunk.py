"""Tests for POST /chunk."""

import math
from fastapi.testclient import TestClient
from app.main import app


def test_chunk_empty_input() -> None:
    client = TestClient(app)
    res = client.post("/chunk", json={"pages": []})
    assert res.status_code == 200
    assert res.json() == {"chunks": []}

    res_blank = client.post("/chunk", json={"pages": [{"page": 1, "text": "   \n\n  "}]})
    assert res_blank.status_code == 200
    assert res_blank.json() == {"chunks": []}


def test_chunk_headings_and_size_bounds() -> None:
    client = TestClient(app)
    text = (
        "# Introduction\n\n"
        "Sentence one about Nimbus Tech Solutions. Sentence two explains security controls.\n\n"
        "Sentence three adds more details about role-based access control and data governance.\n\n"
        "## Deployment\n\n"
        "Deploy the gateway behind HTTPS. Verify health checks after every release."
    )
    res = client.post(
        "/chunk",
        json={"pages": [{"page": 1, "text": text}], "chunkTokens": 40, "overlapRatio": 0.12},
    )
    assert res.status_code == 200
    chunks = res.json()["chunks"]
    assert len(chunks) >= 2
    assert chunks[0]["index"] == 0
    assert chunks[0]["heading"] == "Introduction"
    assert chunks[-1]["heading"] == "Deployment"
    for idx, ch in enumerate(chunks):
        assert ch["index"] == idx
        assert ch["tokenEstimate"] == math.ceil(len(ch["text"]) / 4)
        assert ch["tokenEstimate"] <= 40


def test_chunk_never_splits_spreadsheet_rows() -> None:
    client = TestClient(app)
    row1 = "[Salaries] Name: Asha Rao | Department: Engineering | Notes: Senior architect working on Project Falcon security"
    row2 = "[Salaries] Name: Vikram Sen | Department: HR | Notes: Manages onboarding policy and leave compliance"
    row3 = "[Salaries] Name: Meera Iyer | Department: Finance | Notes: Tracks quarterly cloud infrastructure spend"
    res = client.post(
        "/chunk",
        json={
            "pages": [{"page": 1, "text": "\n".join([row1, row2, row3])}],
            "chunkTokens": 35,
            "overlapRatio": 0.12,
        },
    )
    assert res.status_code == 200
    chunks = res.json()["chunks"]
    all_lines = [ln for ch in chunks for ln in ch["text"].split("\n") if ln.strip()]
    assert row1 in all_lines
    assert row2 in all_lines
    assert row3 in all_lines
    for line in all_lines:
        assert line.startswith("[Salaries] ")


def test_chunk_preserves_emoji_and_non_latin() -> None:
    client = TestClient(app)
    sample = "🚀 नमस्ते दुनिया — 日本語テスト " * 15
    res = client.post(
        "/chunk",
        json={"pages": [{"page": 1, "text": sample}], "chunkTokens": 25, "overlapRatio": 0.1},
    )
    assert res.status_code == 200
    chunks = res.json()["chunks"]
    assert len(chunks) >= 2
    joined = " ".join(c["text"] for c in chunks)
    assert "🚀" in joined
    assert "नमस्ते दुनिया" in joined
    assert "日本語テスト" in joined
