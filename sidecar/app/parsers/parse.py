"""Unified document parser for PDF, DOCX, PPTX, XLSX, CSV, TXT, MD, JSON, and HTML."""

from __future__ import annotations

import csv
import io
import json
import os
import re
import zipfile
from typing import Any

import docx
import pymupdf
import openpyxl
from bs4 import BeautifulSoup, Comment
from pptx import Presentation

from app.parsers.errors import ParseError

SUPPORTED_EXTENSIONS = frozenset(
    {"pdf", "docx", "pptx", "xlsx", "csv", "txt", "md", "json", "html", "htm"}
)
MACRO_EXTENSIONS = frozenset({"xlsm", "xltm", "xlam", "xlsb", "docm", "dotm", "pptm"})
OLE2_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
ZIP_MAGICS = (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")


def sanitize_filename(filename: str | None) -> str:
    """Return only the safe base name of an uploaded filename (strips Windows and POSIX paths)."""
    if not filename:
        return "upload"
    cleaned = filename.replace("\x00", "").replace("\\", "/").strip()
    base = os.path.basename(cleaned).strip()
    return base or "upload"


def _extract_extension(filename: str) -> str:
    _, ext = os.path.splitext(filename)
    return ext.lstrip(".").lower()


def _decode_text(data: bytes, warnings: list[str]) -> str:
    if b"\x00" in data:
        raise ParseError(
            status_code=422,
            code="content_mismatch",
            message="File appears to contain binary data rather than plain text.",
        )
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            text = data.decode("cp1252")
            warnings.append("Decoded using cp1252 fallback (not valid UTF-8).")
            return text
        except UnicodeDecodeError as exc:
            raise ParseError(
                status_code=422,
                code="corrupt_file",
                message="File text could not be decoded as UTF-8 or cp1252.",
            ) from exc


def _normalize_newlines(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n")


def _clean_cell(value: Any) -> str:
    if value is None:
        return ""
    return re.sub(r"[\r\n]+", " ", str(value)).strip()


def _format_table_rows(sheet_label: str, raw_rows: list[list[Any]]) -> list[str]:
    """Turn tabular rows into self-contained single lines prefixed with sheet name and headers."""
    non_empty_rows: list[list[str]] = []
    for row in raw_rows:
        cleaned = [_clean_cell(cell) for cell in row]
        if any(cleaned):
            non_empty_rows.append(cleaned)

    if not non_empty_rows:
        return []

    headers = [
        h if h else f"Column_{idx + 1}" for idx, h in enumerate(non_empty_rows[0])
    ]
    lines: list[str] = []
    for row in non_empty_rows[1:]:
        pairs: list[str] = []
        max_len = max(len(headers), len(row))
        for idx in range(max_len):
            header = headers[idx] if idx < len(headers) else f"Column_{idx + 1}"
            val = row[idx] if idx < len(row) else ""
            if val != "":
                pairs.append(f"{header}: {val}")
        if pairs:
            lines.append(f"[{sheet_label}] " + " | ".join(pairs))
    return lines


def _validate_ooxml_zip(
    data: bytes,
    required_entry: str,
    label: str,
    *,
    reject_vba: bool = False,
) -> None:
    if data.startswith(OLE2_MAGIC):
        raise ParseError(
            status_code=422,
            code="encrypted_file",
            message=f"Encrypted or password-protected {label} files are not supported.",
        )
    if not data.startswith(ZIP_MAGICS):
        raise ParseError(
            status_code=422,
            code="content_mismatch",
            message=f"File content does not match {label} format.",
        )
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            names = zf.namelist()
    except zipfile.BadZipFile as exc:
        raise ParseError(
            status_code=422,
            code="corrupt_file",
            message=f"{label} archive is corrupt or truncated.",
        ) from exc

    if reject_vba and any(name.lower().endswith("vbaproject.bin") for name in names):
        raise ParseError(
            status_code=415,
            code="unsupported_type",
            message="Macro-enabled workbooks are not supported.",
        )
    if required_entry not in names:
        raise ParseError(
            status_code=422,
            code="content_mismatch",
            message=f"Archive is missing required {label} structure ({required_entry}).",
        )


def _parse_pdf(data: bytes, max_pages: int, warnings: list[str]) -> list[dict[str, Any]]:
    if b"%PDF-" not in data[:1024]:
        raise ParseError(
            status_code=422,
            code="content_mismatch",
            message="File content does not match PDF format.",
        )
    doc = None
    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:
        raise ParseError(
            status_code=422,
            code="corrupt_file",
            message="PDF file is corrupt or could not be opened.",
        ) from exc

    try:
        if doc.is_encrypted or doc.needs_pass:
            raise ParseError(
                status_code=422,
                code="encrypted_file",
                message="Encrypted or password-protected PDF files are not supported.",
            )
        if len(doc) > max_pages:
            raise ParseError(
                status_code=422,
                code="too_many_pages",
                message=f"Document has {len(doc)} pages, exceeding the limit of {max_pages}.",
            )
        pages: list[dict[str, Any]] = []
        for idx in range(len(doc)):
            page_text = _normalize_newlines(doc[idx].get_text("text")).strip()
            pages.append({"page": idx + 1, "text": page_text})
        if not any(p["text"] for p in pages):
            warnings.append("PDF contains no extractable text layer.")
        return pages
    finally:
        doc.close()


def _parse_docx(data: bytes, _max_pages: int, _warnings: list[str]) -> list[dict[str, Any]]:
    _validate_ooxml_zip(data, "word/document.xml", "DOCX")
    try:
        document = docx.Document(io.BytesIO(data))
    except Exception as exc:
        raise ParseError(
            status_code=422,
            code="corrupt_file",
            message="DOCX file is corrupt or unreadable.",
        ) from exc

    # Map XML element ids to python-docx wrappers so we preserve exact document order
    para_map = {p._element: p for p in document.paragraphs}
    table_map = {t._element: t for t in document.tables}

    blocks: list[str] = []
    for child in document.element.body.iterchildren():
        if child in para_map:
            p = para_map[child]
            text = p.text.strip()
            if not text:
                continue
            style_name = (p.style.name if p.style and p.style.name else "").strip()
            heading_match = re.match(r"^Heading\s+(\d+)$", style_name, re.IGNORECASE)
            if heading_match:
                level = max(1, min(6, int(heading_match.group(1))))
                blocks.append(f"{'#' * level} {text}")
            elif style_name.lower() == "title":
                blocks.append(f"# {text}")
            else:
                blocks.append(text)
        elif child in table_map:
            tbl = table_map[child]
            row_lines: list[str] = []
            for row in tbl.rows:
                cells = [_clean_cell(cell.text) for cell in row.cells]
                if any(cells):
                    row_lines.append(" | ".join(cells))
            if row_lines:
                blocks.append("\n".join(row_lines))

    return [{"page": 1, "text": "\n\n".join(blocks)}]


def _parse_pptx(data: bytes, max_pages: int, _warnings: list[str]) -> list[dict[str, Any]]:
    _validate_ooxml_zip(data, "ppt/presentation.xml", "PPTX")
    try:
        prs = Presentation(io.BytesIO(data))
    except Exception as exc:
        raise ParseError(
            status_code=422,
            code="corrupt_file",
            message="PPTX file is corrupt or unreadable.",
        ) from exc

    slides = list(prs.slides)
    if len(slides) > max_pages:
        raise ParseError(
            status_code=422,
            code="too_many_pages",
            message=f"Presentation has {len(slides)} slides, exceeding the limit of {max_pages}.",
        )

    pages: list[dict[str, Any]] = []
    for idx, slide in enumerate(slides, start=1):
        parts: list[str] = []
        for shape in slide.shapes:
            if shape.has_text_frame:
                lines = [
                    p.text.strip()
                    for p in shape.text_frame.paragraphs
                    if p.text and p.text.strip()
                ]
                if lines:
                    parts.append("\n".join(lines))
            if shape.has_table:
                row_lines: list[str] = []
                for row in shape.table.rows:
                    cells = [_clean_cell(c.text) for c in row.cells]
                    if any(cells):
                        row_lines.append(" | ".join(cells))
                if row_lines:
                    parts.append("\n".join(row_lines))

        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            notes = slide.notes_slide.notes_text_frame.text.strip()
            if notes:
                parts.append(f"Notes: {notes}")

        pages.append({"page": idx, "text": "\n\n".join(parts)})

    return pages


def _parse_xlsx(data: bytes, max_pages: int, _warnings: list[str]) -> list[dict[str, Any]]:
    _validate_ooxml_zip(data, "xl/workbook.xml", "XLSX", reject_vba=True)
    try:
        wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True, read_only=True)
    except Exception as exc:
        raise ParseError(
            status_code=422,
            code="corrupt_file",
            message="XLSX file is corrupt or unreadable.",
        ) from exc

    try:
        sheet_names = list(wb.sheetnames)
        if len(sheet_names) > max_pages:
            raise ParseError(
                status_code=422,
                code="too_many_pages",
                message=f"Workbook has {len(sheet_names)} sheets, exceeding the limit of {max_pages}.",
            )
        pages: list[dict[str, Any]] = []
        for idx, name in enumerate(sheet_names, start=1):
            ws = wb[name]
            raw_rows = [list(row) for row in ws.iter_rows(values_only=True)]
            row_lines = _format_table_rows(name, raw_rows)
            pages.append({"page": idx, "text": "\n".join(row_lines)})
        return pages
    finally:
        wb.close()


def _parse_csv(data: bytes, _max_pages: int, warnings: list[str]) -> list[dict[str, Any]]:
    decoded = _normalize_newlines(_decode_text(data, warnings))
    try:
        reader = csv.reader(io.StringIO(decoded))
        raw_rows = [list(row) for row in reader]
    except csv.Error as exc:
        raise ParseError(
            status_code=422,
            code="corrupt_file",
            message="CSV file is malformed.",
        ) from exc
    row_lines = _format_table_rows("CSV", raw_rows)
    return [{"page": 1, "text": "\n".join(row_lines)}]


def _parse_txt_or_md(data: bytes, _max_pages: int, warnings: list[str]) -> list[dict[str, Any]]:
    decoded = _normalize_newlines(_decode_text(data, warnings)).strip()
    return [{"page": 1, "text": decoded}]


def _parse_json(data: bytes, _max_pages: int, warnings: list[str]) -> list[dict[str, Any]]:
    decoded = _decode_text(data, warnings)
    try:
        parsed = json.loads(decoded)
    except json.JSONDecodeError as exc:
        raise ParseError(
            status_code=422,
            code="corrupt_file",
            message="JSON file is not valid JSON.",
        ) from exc
    formatted = json.dumps(parsed, indent=2, ensure_ascii=False)
    return [{"page": 1, "text": formatted}]


def _parse_html(data: bytes, _max_pages: int, warnings: list[str]) -> list[dict[str, Any]]:
    decoded = _decode_text(data, warnings)
    # Local HTML parsing only; BeautifulSoup never fetches external URLs.
    soup = BeautifulSoup(decoded, "html.parser")
    for tag in soup(["script", "style"]):
        tag.decompose()
    for comment in soup.find_all(string=lambda node: isinstance(node, Comment)):
        comment.extract()

    for level in range(1, 7):
        for heading in soup.find_all(f"h{level}"):
            heading_text = heading.get_text(" ", strip=True)
            if heading_text:
                heading.replace_with(f"\n\n{'#' * level} {heading_text}\n\n")
            else:
                heading.decompose()

    raw_text = _normalize_newlines(soup.get_text("\n"))
    lines = [line.strip() for line in raw_text.split("\n")]
    collapsed: list[str] = []
    prev_blank = False
    for line in lines:
        if not line:
            if not prev_blank and collapsed:
                collapsed.append("")
            prev_blank = True
        else:
            collapsed.append(line)
            prev_blank = False

    return [{"page": 1, "text": "\n".join(collapsed).strip()}]


_PARSERS = {
    "pdf": _parse_pdf,
    "docx": _parse_docx,
    "pptx": _parse_pptx,
    "xlsx": _parse_xlsx,
    "csv": _parse_csv,
    "txt": _parse_txt_or_md,
    "md": _parse_txt_or_md,
    "json": _parse_json,
    "html": _parse_html,
    "htm": _parse_html,
}


def parse_document(
    data: bytes,
    filename: str | None,
    *,
    max_file_mb: int = 15,
    max_pages: int = 200,
) -> dict[str, Any]:
    """Validate and parse a document buffer into structured pages and metadata."""
    safe_name = sanitize_filename(filename)
    ext = _extract_extension(safe_name)

    if ext in MACRO_EXTENSIONS:
        raise ParseError(
            status_code=415,
            code="unsupported_type",
            message=f"Macro-enabled file type '.{ext}' is not supported.",
        )
    if ext not in SUPPORTED_EXTENSIONS:
        raise ParseError(
            status_code=415,
            code="unsupported_type",
            message=f"Unsupported file type '.{ext or 'unknown'}'.",
        )

    max_bytes = max_file_mb * 1024 * 1024
    if len(data) > max_bytes:
        raise ParseError(
            status_code=413,
            code="file_too_large",
            message=f"File exceeds the maximum allowed size of {max_file_mb} MB.",
        )

    warnings: list[str] = []
    parser_fn = _PARSERS[ext]
    pages = parser_fn(data, max_pages, warnings)
    combined_text = "\n\n".join(p["text"] for p in pages if p["text"])

    return {
        "filename": safe_name,
        "extension": ext,
        "text": combined_text,
        "pages": pages,
        "metadata": {
            "pageCount": len(pages),
            "warnings": warnings,
        },
    }
