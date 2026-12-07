"""Tests for POST /parse across all supported formats and error conditions."""

import io
import json
import zipfile

import docx
import pymupdf
import openpyxl
from fastapi.testclient import TestClient
from pptx import Presentation

from app.config import get_settings
from app.main import app


def _make_pdf(pages_text: list[str], password: str | None = None) -> bytes:
    doc = pymupdf.open()
    for text in pages_text:
        page = doc.new_page()
        page.insert_text((72, 72), text)
    buf = io.BytesIO()
    if password:
        doc.save(
            buf,
            encryption=pymupdf.PDF_ENCRYPT_AES_256,
            user_pw=password,
            owner_pw=password + "_owner",
        )
    else:
        doc.save(buf)
    doc.close()
    return buf.getvalue()


def _make_docx() -> bytes:
    document = docx.Document()
    document.add_heading("Nimbus Architecture", level=1)
    document.add_paragraph("Sentinel protects enterprise prompts.")
    document.add_heading("Data Table", level=2)
    table = document.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "Role"
    table.cell(0, 1).text = "Clearance"
    table.cell(1, 0).text = "Intern"
    table.cell(1, 1).text = "Public"
    buf = io.BytesIO()
    document.save(buf)
    return buf.getvalue()


def _make_pptx() -> bytes:
    prs = Presentation()
    slide1 = prs.slides.add_slide(prs.slide_layouts[1])
    slide1.shapes.title.text = "Slide One Title"
    slide1.placeholders[1].text = "First slide body text."
    slide1.notes_slide.notes_text_frame.text = "Speaker note for slide one."

    slide2 = prs.slides.add_slide(prs.slide_layouts[1])
    slide2.shapes.title.text = "Slide Two Title"
    slide2.placeholders[1].text = "Second slide body text."
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def _make_xlsx() -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Salaries"
    ws.append(["Name", "Department", "Band"])
    ws.append(["Asha Rao", "Engineering", "L4"])
    ws.append(["Vikram Sen", "HR", "L3"])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_parse_pdf_docx_pptx_xlsx_csv_txt_md_json_html() -> None:
    client = TestClient(app)

    # PDF (2 pages)
    pdf_bytes = _make_pdf(["Page one exact sentence.", "Page two exact sentence."])
    res = client.post("/parse", files={"file": ("report.pdf", pdf_bytes, "application/pdf")})
    assert res.status_code == 200
    body = res.json()
    assert body["filename"] == "report.pdf"
    assert body["extension"] == "pdf"
    assert body["metadata"]["pageCount"] == 2
    assert "Page one exact sentence." in body["pages"][0]["text"]
    assert "Page two exact sentence." in body["pages"][1]["text"]

    # DOCX (headings + paragraph + table)
    res = client.post("/parse", files={"file": ("..\\..\\evil\\spec.docx", _make_docx(), "application/octet-stream")})
    assert res.status_code == 200
    body = res.json()
    assert body["filename"] == "spec.docx"
    assert "# Nimbus Architecture" in body["text"]
    assert "## Data Table" in body["text"]
    assert "Sentinel protects enterprise prompts." in body["text"]
    assert "Role | Clearance" in body["text"]
    assert "Intern | Public" in body["text"]

    # PPTX (2 slides + notes)
    res = client.post("/parse", files={"file": ("deck.pptx", _make_pptx(), "application/octet-stream")})
    assert res.status_code == 200
    body = res.json()
    assert body["metadata"]["pageCount"] == 2
    assert "Slide One Title" in body["pages"][0]["text"]
    assert "Speaker note for slide one." in body["pages"][0]["text"]
    assert "Slide Two Title" in body["pages"][1]["text"]

    # XLSX (self-contained single line per row)
    res = client.post("/parse", files={"file": ("data.xlsx", _make_xlsx(), "application/octet-stream")})
    assert res.status_code == 200
    body = res.json()
    lines = [ln for ln in body["pages"][0]["text"].split("\n") if ln.strip()]
    assert len(lines) == 2
    assert lines[0] == "[Salaries] Name: Asha Rao | Department: Engineering | Band: L4"
    assert lines[1] == "[Salaries] Name: Vikram Sen | Department: HR | Band: L3"

    # CSV
    csv_bytes = "Employee,Location\nPriya,Hyderabad\nRohan,Bengaluru\n".encode("utf-8")
    res = client.post("/parse", files={"file": ("team.csv", csv_bytes, "text/csv")})
    assert res.status_code == 200
    lines = [ln for ln in res.json()["text"].split("\n") if ln.strip()]
    assert lines == [
        "[CSV] Employee: Priya | Location: Hyderabad",
        "[CSV] Employee: Rohan | Location: Bengaluru",
    ]

    # TXT cp1252 fallback
    cp1252_bytes = "Caf\xe9 budget \u2013 approved.".encode("cp1252")
    res = client.post("/parse", files={"file": ("legacy.txt", cp1252_bytes, "text/plain")})
    assert res.status_code == 200
    assert "Café budget" in res.json()["text"]
    assert len(res.json()["metadata"]["warnings"]) == 1

    # MD with emoji and non-Latin
    md_bytes = "# Policy 🚀\n\nनमस्ते दुनिया — engineering handbook.".encode("utf-8")
    res = client.post("/parse", files={"file": ("guide.md", md_bytes, "text/markdown")})
    assert res.status_code == 200
    assert "# Policy 🚀" in res.json()["text"]
    assert "नमस्ते दुनिया" in res.json()["text"]

    # JSON
    json_bytes = json.dumps({"project": "Falcon", "active": True}).encode("utf-8")
    res = client.post("/parse", files={"file": ("config.json", json_bytes, "application/json")})
    assert res.status_code == 200
    assert '"project": "Falcon"' in res.json()["text"]

    # HTML (strips script, style, comments)
    html_bytes = (
        "<html><head><style>body{color:red}</style>"
        "<script>alert('xss')</script></head>"
        "<body><!-- secret comment --><h1>Security Guide</h1><p>Keep keys private.</p></body></html>"
    ).encode("utf-8")
    res = client.post("/parse", files={"file": ("page.html", html_bytes, "text/html")})
    assert res.status_code == 200
    text = res.json()["text"]
    assert "# Security Guide" in text
    assert "Keep keys private." in text
    assert "alert" not in text
    assert "color:red" not in text
    assert "secret comment" not in text


def test_parse_error_cases(monkeypatch) -> None:
    client = TestClient(app)

    # Unsupported extension
    res = client.post("/parse", files={"file": ("image.png", b"\x89PNG\r\n", "image/png")})
    assert res.status_code == 415
    assert res.json()["error"]["code"] == "unsupported_type"

    # Macro-enabled extension
    res = client.post("/parse", files={"file": ("macro.xlsm", b"PK\x03\x04", "application/octet-stream")})
    assert res.status_code == 415
    assert res.json()["error"]["code"] == "unsupported_type"

    # XLSX containing vbaProject.bin disguised as .xlsx
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("xl/workbook.xml", "<workbook/>")
        zf.writestr("xl/vbaProject.bin", b"macro-bytes")
    res = client.post("/parse", files={"file": ("sneaky.xlsx", buf.getvalue(), "application/octet-stream")})
    assert res.status_code == 415
    assert res.json()["error"]["code"] == "unsupported_type"

    # Content mismatch: text renamed to .pdf
    res = client.post("/parse", files={"file": ("fake.pdf", b"Just plain text", "application/pdf")})
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "content_mismatch"

    # Encrypted PDF
    enc_pdf = _make_pdf(["Top secret"], password="secret")
    res = client.post("/parse", files={"file": ("locked.pdf", enc_pdf, "application/pdf")})
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "encrypted_file"

    # Corrupt DOCX (valid ZIP magic but truncated/corrupt archive)
    res = client.post("/parse", files={"file": ("broken.docx", b"PK\x03\x04not-a-valid-zip", "application/octet-stream")})
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "corrupt_file"

    # Invalid JSON -> corrupt_file
    res = client.post("/parse", files={"file": ("bad.json", b"{not valid json", "application/json")})
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "corrupt_file"

    # Too many pages
    monkeypatch.setenv("PARSE_MAX_PAGES", "2")
    get_settings.cache_clear()
    pdf_3_pages = _make_pdf(["p1", "p2", "p3"])
    res = client.post("/parse", files={"file": ("long.pdf", pdf_3_pages, "application/pdf")})
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "too_many_pages"

    # File too large
    monkeypatch.setenv("PARSE_MAX_FILE_MB", "1")
    get_settings.cache_clear()
    big_bytes = b"a" * (1024 * 1024 + 10)
    res = client.post("/parse", files={"file": ("big.txt", big_bytes, "text/plain")})
    assert res.status_code == 413
    assert res.json()["error"]["code"] == "file_too_large"
