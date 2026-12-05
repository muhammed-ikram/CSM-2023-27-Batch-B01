"""Regex-based recognizers with checksum and context validation for structured types."""

import re
from app.config import get_settings
from app.detect.models import Entity
from app.detect.validators import (
    is_valid_aadhaar,
    is_valid_credit_card,
    is_valid_gstin,
    is_valid_ifsc,
    is_valid_ipv4,
    is_valid_pan,
)

# Pre-compiled patterns
_AADHAAR_RE = re.compile(r"(?<!\d)([2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4})(?!\d)")
_PAN_RE = re.compile(r"(?<![A-Z0-9])([A-Z]{5}[0-9]{4}[A-Z])(?![A-Z0-9])")
_GSTIN_RE = re.compile(
    r"(?<![A-Z0-9])((?:0[1-9]|[12][0-9]|3[0-8])[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])(?![A-Z0-9])"
)
_EMAIL_RE = re.compile(
    r"(?<![A-Za-z0-9._%+-])([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})(?![A-Za-z0-9_%+-])"
)
_PHONE_RE = re.compile(
    r"(?<![A-Za-z0-9-])((?:\+91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}|(?:\+91[\s-]?|0)?[6-9]\d{9})(?!\d)"
)
_PHONE_FALSE_PREFIX_RE = re.compile(
    r"(?:order|invoice|inv|po|ref|reference|ticket|txn|transaction|awb|tracking|serial|doc|case)\s*(?:#|:|no\.?|number|id)?\s*[-:]?\s*$",
    re.IGNORECASE,
)
_CREDIT_CARD_RE = re.compile(
    r"(?<!\d)(\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{1,7}|\d{13,19})(?!\d)"
)
_IFSC_RE = re.compile(r"(?<![A-Z0-9])([A-Z]{4}0[A-Z0-9]{6})(?![A-Z0-9])")

_BANK_ACCOUNT_RE = re.compile(r"(?<!\d)(\d{9,18})(?!\d)")
_BANK_KEYWORD_RE = re.compile(
    r"\b(?:account|acct|a/c|bank|neft|imps|rtgs|beneficiary|savings|current\s+account)\b",
    re.IGNORECASE,
)

_IPV4_RE = re.compile(
    r"(?<![\d.])((?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})(?![\d.])"
)
_VERSION_PREFIX_RE = re.compile(
    r"(?:\bv|\bver(?:sion)?|\brelease|\bbuild|\bsdk|\bapp|\bpython|\bnode)\s*[:=]?\s*$",
    re.IGNORECASE,
)
_VERSION_SUFFIX_RE = re.compile(r"^[-.](?:alpha|beta|rc|dev|snapshot)\b", re.IGNORECASE)

_API_KEY_PREFIX_RE = re.compile(
    r"(?<![A-Za-z0-9_-])("
    r"sk-(?:proj-)?[A-Za-z0-9_-]{16,}"
    r"|(?:pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}"
    r"|gh[pou]_[A-Za-z0-9]{20,}"
    r"|AKIA[0-9A-Z]{16}"
    r"|AIza[0-9A-Za-z_-]{30,}"
    r"|hf_[A-Za-z0-9]{20,}"
    r"|xox[baprs]-[A-Za-z0-9-]{16,}"
    r"|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"
    r")(?![A-Za-z0-9_-])"
)
_API_KEY_LABELED_RE = re.compile(
    r"(?i)\b(?:api[_-]?key|apikey|secret[_-]?key|access[_-]?token|auth[_-]?token|bearer|client[_-]?secret)\b\s*[:=]\s*['\"]?([A-Za-z0-9_\-.]{20,})['\"]?"
)

_AMOUNT_CURRENCY_RE = re.compile(
    r"(?<![A-Za-z0-9])((?:Rs\.?|INR|₹|\$|USD|EUR|€)\s?\d[\d,]*(?:\.\d{1,2})?(?:\s?(?:lakhs?|lakh|crores?|crore|LPA|k|K|M|B)\b)?)(?![A-Za-z0-9])"
)
_AMOUNT_KEYWORD_RE = re.compile(
    r"\b(?:salary|ctc|budget|revenue|compensation|package|stipend|bonus|pay|valuation|turnover|fee|invoice\s+amount)\b",
    re.IGNORECASE,
)
_AMOUNT_NUMBER_RE = re.compile(
    r"(?<!\d)(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?\s?(?:lakhs?|lakh|crores?|crore|LPA)\b)(?![\d,])",
    re.IGNORECASE,
)


def _entity(
    entity_type: str,
    start: int,
    end: int,
    text: str,
    confidence: float,
) -> Entity:
    return Entity(
        type=entity_type,
        start=start,
        end=end,
        text=text,
        detector="regex",
        confidence=confidence,
    )


def detect_aadhaar(text: str) -> list[Entity]:
    results: list[Entity] = []
    for m in _AADHAAR_RE.finditer(text):
        val = m.group(1)
        if is_valid_aadhaar(val):
            results.append(_entity("AADHAAR", m.start(1), m.end(1), val, 0.95))
    return results


def detect_pan(text: str) -> list[Entity]:
    results: list[Entity] = []
    for m in _PAN_RE.finditer(text):
        val = m.group(1)
        if is_valid_pan(val):
            results.append(_entity("PAN", m.start(1), m.end(1), val, 0.92))
    return results


def detect_gstin(text: str) -> list[Entity]:
    results: list[Entity] = []
    for m in _GSTIN_RE.finditer(text):
        val = m.group(1)
        if is_valid_gstin(val):
            results.append(_entity("GSTIN", m.start(1), m.end(1), val, 0.95))
    return results


def detect_email(text: str) -> list[Entity]:
    return [
        _entity("EMAIL", m.start(1), m.end(1), m.group(1), 0.95)
        for m in _EMAIL_RE.finditer(text)
    ]


def detect_phone(text: str) -> list[Entity]:
    results: list[Entity] = []
    for m in _PHONE_RE.finditer(text):
        val = m.group(1)
        start, end = m.start(1), m.end(1)
        digits = re.sub(r"\D", "", val)
        # Reject if part of a longer digit sequence or preceded by order/invoice label without +91
        if not val.startswith("+91"):
            prefix = text[max(0, start - 30) : start]
            if _PHONE_FALSE_PREFIX_RE.search(prefix):
                continue
        conf = 0.90 if val.startswith("+91") or len(digits) == 12 else 0.85
        results.append(_entity("PHONE", start, end, val, conf))
    return results


def detect_credit_card(text: str) -> list[Entity]:
    results: list[Entity] = []
    for m in _CREDIT_CARD_RE.finditer(text):
        val = m.group(1)
        if is_valid_credit_card(val):
            results.append(_entity("CREDIT_CARD", m.start(1), m.end(1), val, 0.95))
    return results


def detect_ifsc(text: str) -> list[Entity]:
    results: list[Entity] = []
    for m in _IFSC_RE.finditer(text):
        val = m.group(1)
        if is_valid_ifsc(val):
            results.append(_entity("IFSC", m.start(1), m.end(1), val, 0.92))
    return results


def detect_bank_account(text: str) -> list[Entity]:
    results: list[Entity] = []
    for m in _BANK_ACCOUNT_RE.finditer(text):
        val = m.group(1)
        start, end = m.start(1), m.end(1)
        # Avoid matching valid Aadhaar or credit cards as bank accounts unless context is explicit
        window_before = text[max(0, start - 45) : start]
        window_after = text[end : min(len(text), end + 25)]
        if _BANK_KEYWORD_RE.search(window_before) or _BANK_KEYWORD_RE.search(window_after):
            results.append(_entity("BANK_ACCOUNT", start, end, val, 0.85))
    return results


def detect_ip_address(text: str) -> list[Entity]:
    results: list[Entity] = []
    for m in _IPV4_RE.finditer(text):
        val = m.group(1)
        start, end = m.start(1), m.end(1)
        if not is_valid_ipv4(val):
            continue
        prefix = text[max(0, start - 20) : start]
        suffix = text[end : min(len(text), end + 15)]
        if _VERSION_PREFIX_RE.search(prefix) or _VERSION_SUFFIX_RE.search(suffix):
            continue
        results.append(_entity("IP_ADDRESS", start, end, val, 0.88))
    return results


def detect_api_key(text: str) -> list[Entity]:
    results: list[Entity] = []
    seen_spans: set[tuple[int, int]] = set()
    for m in _API_KEY_PREFIX_RE.finditer(text):
        span = (m.start(1), m.end(1))
        seen_spans.add(span)
        results.append(_entity("API_KEY", span[0], span[1], m.group(1), 0.95))
    for m in _API_KEY_LABELED_RE.finditer(text):
        span = (m.start(1), m.end(1))
        if span not in seen_spans and any(c.isdigit() for c in m.group(1)) and any(c.isalpha() for c in m.group(1)):
            seen_spans.add(span)
            results.append(_entity("API_KEY", span[0], span[1], m.group(1), 0.85))
    return results


def detect_employee_id(text: str, pattern: str | None = None) -> list[Entity]:
    pat_str = pattern if pattern is not None else get_settings().employee_id_pattern
    compiled = re.compile(pat_str)
    return [
        _entity("EMPLOYEE_ID", m.start(0), m.end(0), m.group(0), 0.88)
        for m in compiled.finditer(text)
    ]


def detect_amount(text: str) -> list[Entity]:
    results: list[Entity] = []
    occupied: list[tuple[int, int]] = []
    for m in _AMOUNT_CURRENCY_RE.finditer(text):
        span = (m.start(1), m.end(1))
        occupied.append(span)
        results.append(_entity("AMOUNT", span[0], span[1], m.group(1), 0.88))

    for m in _AMOUNT_NUMBER_RE.finditer(text):
        start, end = m.start(1), m.end(1)
        if any(s <= start and end <= e or (start < e and end > s) for s, e in occupied):
            continue
        window = text[max(0, start - 35) : min(len(text), end + 20)]
        if _AMOUNT_KEYWORD_RE.search(window):
            results.append(_entity("AMOUNT", start, end, m.group(1), 0.82))
    return results


def run_regex_recognizers(text: str) -> list[Entity]:
    """Run all structured regex recognizers on text."""
    entities: list[Entity] = []
    entities.extend(detect_aadhaar(text))
    entities.extend(detect_pan(text))
    entities.extend(detect_gstin(text))
    entities.extend(detect_email(text))
    entities.extend(detect_phone(text))
    entities.extend(detect_credit_card(text))
    entities.extend(detect_ifsc(text))
    entities.extend(detect_bank_account(text))
    entities.extend(detect_ip_address(text))
    entities.extend(detect_api_key(text))
    entities.extend(detect_employee_id(text))
    entities.extend(detect_amount(text))
    return entities
