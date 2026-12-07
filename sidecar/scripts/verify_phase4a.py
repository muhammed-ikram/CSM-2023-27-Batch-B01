"""Verification script for Phase 4 Part A (sidecar parsing, chunking, and API key auth)."""

from __future__ import annotations

import io
import json
import math
import os
import sys
import tempfile
import zipfile
from pathlib import Path

SIDECAR_ROOT = Path(__file__).resolve().parent.parent
if str(SIDECAR_ROOT) not in sys.path:
    sys.path.insert(0, str(SIDECAR_ROOT))

import docx
import pymupdf
import openpyxl
from fastapi.testclient import TestClient
from pptx import Presentation

from app.config import get_settings
from app.main import app


def _reset_settings(overrides: dict[str, str] | None = None) -> None:
    os.environ["SIDECAR_API_KEY"] = ""
    os.environ["PARSE_MAX_FILE_MB"] = "15"
    os.environ["PARSE_MAX_PAGES"] = "200"
    if overrides:
        for k, v in overrides.items():
            os.environ[k] = v
    get_settings.cache_clear()


def _generate_fixtures(tmp: Path) -> dict[str, Path]:
    paths: dict[str, Path] = {}

    # 1. PDF (2 pages)
    pdf_path = tmp / "sample.pdf"
    doc = pymupdf.open()
    p1 = doc.new_page()
    p1.insert_text((72, 72), "PDF page one exact sentence.")
    p2 = doc.new_page()
    p2.insert_text((72, 72), "PDF page two exact sentence.")
    doc.save(pdf_path)
    doc.close()
    paths["pdf"] = pdf_path

    # 2. Encrypted PDF
    enc_pdf = tmp / "encrypted.pdf"
    edoc = pymupdf.open()
    ep = edoc.new_page()
    ep.insert_text((72, 72), "Hidden encrypted text.")
    edoc.save(
        enc_pdf,
        encryption=pymupdf.PDF_ENCRYPT_AES_256,
        user_pw="open123",
        owner_pw="owner123",
    )
    edoc.close()
    paths["encrypted_pdf"] = enc_pdf

    # 3. DOCX
    docx_path = tmp / "sample.docx"
    wdoc = docx.Document()
    wdoc.add_heading("Engineering Handbook", level=1)
    wdoc.add_paragraph("DOCX exact sentence about Sentinel gateway.")
    tbl = wdoc.add_table(rows=2, cols=2)
    tbl.cell(0, 0).text = "Tier"
    tbl.cell(0, 1).text = "Cost"
    tbl.cell(1, 0).text = "Small"
    tbl.cell(1, 1).text = "Zero"
    wdoc.save(docx_path)
    paths["docx"] = docx_path

    # 4. Corrupt DOCX
    corrupt_docx = tmp / "corrupt.docx"
    corrupt_docx.write_bytes(b"PK\x03\x04corrupted_zip_payload_without_central_dir")
    paths["corrupt_docx"] = corrupt_docx

    # 5. PPTX (2 slides + notes)
    pptx_path = tmp / "sample.pptx"
    prs = Presentation()
    s1 = prs.slides.add_slide(prs.slide_layouts[1])
    s1.shapes.title.text = "Quarterly Security Review"
    s1.placeholders[1].text = "PPTX slide one exact sentence."
    s1.notes_slide.notes_text_frame.text = "PPTX slide one speaker note."
    s2 = prs.slides.add_slide(prs.slide_layouts[1])
    s2.shapes.title.text = "Next Steps"
    s2.placeholders[1].text = "PPTX slide two exact sentence."
    prs.save(pptx_path)
    paths["pptx"] = pptx_path

    # 6. XLSX
    xlsx_path = tmp / "sample.xlsx"
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Budget"
    ws.append(["Department", "Quarter", "Amount"])
    ws.append(["Engineering", "Q1", "45000"])
    ws.append(["HR", "Q1", "18000"])
    wb.save(xlsx_path)
    paths["xlsx"] = xlsx_path

    # 7. Macro-enabled workbook (.xlsm)
    xlsm_path = tmp / "macros.xlsm"
    with zipfile.ZipFile(xlsm_path, "w") as zf:
        zf.writestr("xl/workbook.xml", "<workbook/>")
        zf.writestr("xl/vbaProject.bin", b"fake-vba")
    paths["xlsm"] = xlsm_path

    # 8. CSV
    csv_path = tmp / "sample.csv"
    csv_path.write_text("User,Role\nAsha,Manager\nRavi,Intern\n", encoding="utf-8")
    paths["csv"] = csv_path

    # 9. TXT
    txt_path = tmp / "sample.txt"
    txt_path.write_text("Plain text exact sentence for verification.", encoding="utf-8")
    paths["txt"] = txt_path

    # 10. MD
    md_path = tmp / "sample.md"
    md_path.write_text("# Policy Overview\n\nMarkdown exact sentence with emoji 🚀 and नमस्ते.", encoding="utf-8")
    paths["md"] = md_path

    # 11. JSON
    json_path = tmp / "sample.json"
    json_path.write_text(json.dumps({"service": "sentinel", "version": 4}), encoding="utf-8")
    paths["json"] = json_path

    # 12. HTML
    html_path = tmp / "sample.html"
    html_path.write_text(
        "<html><head><style>.x{display:none}</style><script>bad()</script></head>"
        "<body><!-- hidden --><h1>HTML Heading</h1><p>HTML exact sentence.</p></body></html>",
        encoding="utf-8",
    )
    paths["html"] = html_path

    # 13. Text renamed as .pdf
    fake_pdf = tmp / "renamed.pdf"
    fake_pdf.write_text("This is definitely not a PDF file.", encoding="utf-8")
    paths["fake_pdf"] = fake_pdf

    return paths


def main() -> int:
    _reset_settings()
    client = TestClient(app)
    results: list[tuple[str, bool, str]] = []

    def record(name: str, ok: bool, detail: str = "") -> None:
        status_str = "PASS" if ok else "FAIL"
        print(f"[{status_str}] {name}" + (f" — {detail}" if detail else ""))
        results.append((name, ok, detail))

    with tempfile.TemporaryDirectory(prefix="sentinel_4a_") as tmp_dir:
        fixtures = _generate_fixtures(Path(tmp_dir))

        def upload(path: Path, override_name: str | None = None, headers: dict[str, str] | None = None):
            return client.post(
                "/parse",
                files={"file": (override_name or path.name, path.read_bytes(), "application/octet-stream")},
                headers=headers or {},
            )

        # 1. PDF
        r = upload(fixtures["pdf"])
        ok = (
            r.status_code == 200
            and r.json()["metadata"]["pageCount"] == 2
            and "PDF page one exact sentence." in r.json()["pages"][0]["text"]
            and "PDF page two exact sentence." in r.json()["pages"][1]["text"]
        )
        record("Parse PDF (2 pages + exact sentences)", ok)

        # 2. DOCX
        r = upload(fixtures["docx"])
        ok = (
            r.status_code == 200
            and "# Engineering Handbook" in r.json()["text"]
            and "DOCX exact sentence about Sentinel gateway." in r.json()["text"]
            and "Small | Zero" in r.json()["text"]
        )
        record("Parse DOCX (headings, paragraph, table)", ok)

        # 3. PPTX
        r = upload(fixtures["pptx"])
        ok = (
            r.status_code == 200
            and r.json()["metadata"]["pageCount"] == 2
            and "PPTX slide one exact sentence." in r.json()["pages"][0]["text"]
            and "PPTX slide one speaker note." in r.json()["pages"][0]["text"]
            and "PPTX slide two exact sentence." in r.json()["pages"][1]["text"]
        )
        record("Parse PPTX (2 slides + speaker notes)", ok)

        # 4. XLSX
        r = upload(fixtures["xlsx"])
        xlsx_lines = [ln for ln in r.json().get("text", "").split("\n") if ln.strip()] if r.status_code == 200 else []
        ok = (
            r.status_code == 200
            and xlsx_lines == [
                "[Budget] Department: Engineering | Quarter: Q1 | Amount: 45000",
                "[Budget] Department: HR | Quarter: Q1 | Amount: 18000",
            ]
        )
        record("Parse XLSX (single-line rows with sheet & headers)", ok)

        # 5. CSV
        r = upload(fixtures["csv"])
        csv_lines = [ln for ln in r.json().get("text", "").split("\n") if ln.strip()] if r.status_code == 200 else []
        ok = (
            r.status_code == 200
            and csv_lines == [
                "[CSV] User: Asha | Role: Manager",
                "[CSV] User: Ravi | Role: Intern",
            ]
        )
        record("Parse CSV (single-line rows with headers)", ok)

        # 6. TXT, MD, JSON, HTML
        r_txt = upload(fixtures["txt"])
        r_md = upload(fixtures["md"])
        r_json = upload(fixtures["json"])
        r_html = upload(fixtures["html"])
        ok_text_types = (
            r_txt.status_code == 200
            and "Plain text exact sentence for verification." in r_txt.json()["text"]
            and r_md.status_code == 200
            and "# Policy Overview" in r_md.json()["text"]
            and "🚀" in r_md.json()["text"]
            and "नमस्ते" in r_md.json()["text"]
            and r_json.status_code == 200
            and '"service": "sentinel"' in r_json.json()["text"]
            and r_html.status_code == 200
            and "# HTML Heading" in r_html.json()["text"]
            and "HTML exact sentence." in r_html.json()["text"]
            and "bad()" not in r_html.json()["text"]
            and "hidden" not in r_html.json()["text"]
        )
        record("Parse TXT, MD, JSON, HTML (stripping script/style/comments)", ok_text_types)

        # 7. Macro-enabled workbook rejected
        r = upload(fixtures["xlsm"])
        record(
            "Reject macro-enabled workbook (415 unsupported_type)",
            r.status_code == 415 and r.json().get("error", {}).get("code") == "unsupported_type",
        )

        # 8. Renamed text as .pdf -> content_mismatch
        r = upload(fixtures["fake_pdf"])
        record(
            "Reject text renamed as .pdf (422 content_mismatch)",
            r.status_code == 422 and r.json().get("error", {}).get("code") == "content_mismatch",
        )

        # 9. Encrypted PDF -> encrypted_file
        r = upload(fixtures["encrypted_pdf"])
        record(
            "Reject encrypted PDF (422 encrypted_file)",
            r.status_code == 422 and r.json().get("error", {}).get("code") == "encrypted_file",
        )

        # 10. Corrupt DOCX -> corrupt_file
        r = upload(fixtures["corrupt_docx"])
        record(
            "Reject corrupt DOCX (422 corrupt_file)",
            r.status_code == 422 and r.json().get("error", {}).get("code") == "corrupt_file",
        )

        # 11. Oversize file -> 413
        _reset_settings({"PARSE_MAX_FILE_MB": "1"})
        big_res = client.post(
            "/parse",
            files={"file": ("oversize.txt", b"x" * (1024 * 1024 + 5), "text/plain")},
        )
        record(
            "Reject oversize file (413 file_too_large)",
            big_res.status_code == 413 and big_res.json().get("error", {}).get("code") == "file_too_large",
        )
        _reset_settings()

        # 12. Chunking: max size, full coverage, intact row lines, headings
        row_a = "[Budget] Department: Engineering | Quarter: Q1 | Amount: 45000 | Owner: Asha Rao"
        row_b = "[Budget] Department: HR | Quarter: Q1 | Amount: 18000 | Owner: Vikram Sen"
        chunk_input = (
            "# Section One\n\n"
            "Alpha sentence one. Beta sentence two. Gamma sentence three.\n\n"
            "## Section Two\n\n"
            f"{row_a}\n{row_b}"
        )
        cr = client.post(
            "/chunk",
            json={"pages": [{"page": 1, "text": chunk_input}], "chunkTokens": 30, "overlapRatio": 0.12},
        )
        chunks = cr.json().get("chunks", []) if cr.status_code == 200 else []
        chunk_lines = [ln for c in chunks for ln in c["text"].split("\n")]
        combined_chunks = "\n".join(c["text"] for c in chunks)
        ok_chunk = (
            cr.status_code == 200
            and len(chunks) >= 2
            and all(c["tokenEstimate"] == math.ceil(len(c["text"]) / 4) for c in chunks)
            and all(c["tokenEstimate"] <= 30 for c in chunks)
            and "Alpha sentence one." in combined_chunks
            and "Gamma sentence three." in combined_chunks
            and row_a in chunk_lines
            and row_b in chunk_lines
            and chunks[0]["heading"] == "Section One"
            and chunks[-1]["heading"] == "Section Two"
        )
        record("Chunking respects size, covers source, keeps row lines intact, carries headings", ok_chunk)

        # 13. Emoji and non-Latin intact through chunking
        uni_text = "🚀 नमस्ते दुनिया — 日本語テスト " * 12
        ur = client.post(
            "/chunk",
            json={"pages": [{"page": 1, "text": uni_text}], "chunkTokens": 25, "overlapRatio": 0.12},
        )
        uchunks = ur.json().get("chunks", []) if ur.status_code == 200 else []
        ujoin = " ".join(c["text"] for c in uchunks)
        record(
            "Emoji and non-Latin text preserved intact",
            ur.status_code == 200 and "🚀" in ujoin and "नमस्ते दुनिया" in ujoin and "日本語テスト" in ujoin,
        )

        # 14. API key check works and /health stays open
        _reset_settings({"SIDECAR_API_KEY": "verify-key-xyz"})
        r_health = client.get("/health")
        r_no_key = client.post("/chunk", json={"pages": []})
        r_bad_key = client.post("/chunk", json={"pages": []}, headers={"X-Internal-Key": "nope"})
        r_ok_key = client.post("/chunk", json={"pages": []}, headers={"X-Internal-Key": "verify-key-xyz"})
        record(
            "API key guard enforces X-Internal-Key while /health stays open",
            r_health.status_code == 200
            and r_no_key.status_code == 401
            and r_bad_key.status_code == 401
            and r_ok_key.status_code == 200,
        )
        _reset_settings()

    failed = [r for r in results if not r[1]]
    print(f"\nSummary: {len(results) - len(failed)}/{len(results)} checks passed.")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
