"""Document chunking for the Sentinel sidecar."""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from pydantic import BaseModel, Field

HEADING_RE = re.compile(r"^(#{1,6})\s+(.+)$")
ROW_LINE_RE = re.compile(r"^\[[^\[\]\r\n]+\]\s+.+")
SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+")


class ChunkPage(BaseModel):
    page: int = Field(ge=1)
    text: str


class ChunkRequest(BaseModel):
    pages: list[ChunkPage]
    chunkTokens: int = Field(default=500, ge=1, le=8000)
    overlapRatio: float = Field(default=0.12, ge=0.0, lt=0.5)


class ChunkItem(BaseModel):
    index: int
    text: str
    page: int
    heading: str | None = None
    tokenEstimate: int


class ChunkResponse(BaseModel):
    chunks: list[ChunkItem]


@dataclass
class _Unit:
    text: str
    page: int
    heading: str | None
    is_row: bool = False
    is_heading: bool = False


def estimate_tokens(text: str) -> int:
    """Estimate token count as ceil(characters / 4)."""
    if not text:
        return 0
    return math.ceil(len(text) / 4)


def _hard_split(text: str, max_chars: int) -> list[str]:
    """Split text into pieces <= max_chars without breaking Unicode code points."""
    pieces: list[str] = []
    remaining = text.strip()
    while len(remaining) > max_chars:
        split_at = remaining.rfind(" ", 0, max_chars + 1)
        if split_at <= max_chars // 2:
            split_at = max_chars
        pieces.append(remaining[:split_at].rstrip())
        remaining = remaining[split_at:].lstrip()
    if remaining:
        pieces.append(remaining)
    return pieces


def _split_paragraph_to_units(
    para: str,
    page: int,
    heading: str | None,
    max_chars: int,
) -> list[_Unit]:
    """Split a paragraph into sentence or hard-max units when it exceeds max_chars."""
    if len(para) <= max_chars:
        return [_Unit(text=para, page=page, heading=heading)]

    sentences = [s.strip() for s in SENTENCE_SPLIT_RE.split(para) if s.strip()]
    units: list[_Unit] = []
    for sentence in sentences:
        if len(sentence) <= max_chars:
            units.append(_Unit(text=sentence, page=page, heading=heading))
        else:
            for part in _hard_split(sentence, max_chars):
                units.append(_Unit(text=part, page=page, heading=heading))
    return units


def _extract_units(pages: list[ChunkPage], max_chars: int) -> list[_Unit]:
    """Convert pages into ordered atomic units, tracking latest # heading and preserving row lines."""
    units: list[_Unit] = []
    current_heading: str | None = None

    for page_obj in pages:
        normalized = page_obj.text.replace("\r\n", "\n").replace("\r", "\n").strip()
        if not normalized:
            continue

        blocks = [b.strip() for b in re.split(r"\n\s*\n", normalized) if b.strip()]
        for block in blocks:
            lines = [ln.rstrip() for ln in block.split("\n") if ln.strip()]
            has_special = any(
                HEADING_RE.match(ln.strip()) or ROW_LINE_RE.match(ln.strip())
                for ln in lines
            )
            if not has_special:
                units.extend(
                    _split_paragraph_to_units(block, page_obj.page, current_heading, max_chars)
                )
                continue

            # Process line-by-line so headings update immediately and spreadsheet rows stay atomic.
            plain_buffer: list[str] = []

            def flush_plain() -> None:
                if plain_buffer:
                    merged = "\n".join(plain_buffer).strip()
                    plain_buffer.clear()
                    if merged:
                        units.extend(
                            _split_paragraph_to_units(
                                merged, page_obj.page, current_heading, max_chars
                            )
                        )

            for raw_line in lines:
                stripped = raw_line.strip()
                heading_match = HEADING_RE.match(stripped)
                if heading_match:
                    flush_plain()
                    current_heading = heading_match.group(2).strip()
                    units.append(
                        _Unit(
                            text=stripped,
                            page=page_obj.page,
                            heading=current_heading,
                            is_heading=True,
                        )
                    )
                elif ROW_LINE_RE.match(stripped):
                    flush_plain()
                    # Never split a spreadsheet row line, even if longer than max_chars.
                    units.append(
                        _Unit(
                            text=stripped,
                            page=page_obj.page,
                            heading=current_heading,
                            is_row=True,
                        )
                    )
                else:
                    plain_buffer.append(stripped)

            flush_plain()

    return units


def _join_units(units: list[_Unit]) -> str:
    if not units:
        return ""
    out: list[str] = [units[0].text]
    for prev, curr in zip(units, units[1:]):
        sep = "\n" if (prev.is_row and curr.is_row) else "\n\n"
        out.append(sep + curr.text)
    return "".join(out)


def _select_overlap_units(prev_units: list[_Unit], overlap_chars: int) -> list[_Unit]:
    """Select trailing whole units from previous chunk within overlap_chars (never splitting rows)."""
    if overlap_chars <= 0 or not prev_units:
        return []
    selected: list[_Unit] = []
    total = 0
    for unit in reversed(prev_units):
        added = len(unit.text) + (2 if selected else 0)
        if total + added > overlap_chars:
            break
        selected.append(unit)
        total += added
    selected.reverse()
    return selected


def chunk_pages(
    pages: list[ChunkPage],
    *,
    chunk_tokens: int = 500,
    overlap_ratio: float = 0.12,
) -> list[ChunkItem]:
    """Split parsed pages into overlapping chunks respecting boundaries, row lines, and headings."""
    if not pages:
        return []

    max_chars = max(1, chunk_tokens * 4)
    overlap_chars = int(max_chars * overlap_ratio)
    units = _extract_units(pages, max_chars)
    if not units:
        return []

    chunks: list[ChunkItem] = []
    current_units: list[_Unit] = []

    def emit_chunk(unit_list: list[_Unit]) -> None:
        text = _join_units(unit_list)
        if not text.strip():
            return
        # Carry the latest heading active in this chunk (or the heading at start)
        heading: str | None = unit_list[0].heading
        for u in unit_list:
            if u.heading is not None:
                heading = u.heading
        chunks.append(
            ChunkItem(
                index=len(chunks),
                text=text,
                page=unit_list[0].page,
                heading=heading,
                tokenEstimate=estimate_tokens(text),
            )
        )

    for unit in units:
        if not current_units:
            current_units = [unit]
            continue

        # Start a fresh chunk at a new heading if the current chunk already has body content
        if unit.is_heading and any(not u.is_heading for u in current_units):
            emit_chunk(current_units)
            current_units = [unit]
            continue

        candidate = _join_units([*current_units, unit])
        if len(candidate) <= max_chars:
            current_units.append(unit)
            continue

        emit_chunk(current_units)

        overlap = _select_overlap_units(current_units, overlap_chars)
        # Ensure adding the new unit to overlap stays within max_chars (and avoid infinite loop)
        while overlap and len(_join_units([*overlap, unit])) > max_chars:
            overlap = overlap[1:]
        current_units = [*overlap, unit]

    if current_units:
        emit_chunk(current_units)

    return chunks
