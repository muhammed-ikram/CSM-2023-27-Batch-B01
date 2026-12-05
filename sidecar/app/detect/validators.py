"""Checksum and format validators for structured sensitive data."""

import re

# Verhoeff multiplication table (d)
_VERHOEFF_D = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 2, 3, 4, 0, 6, 7, 8, 9, 5),
    (2, 3, 4, 0, 1, 7, 8, 9, 5, 6),
    (3, 4, 0, 1, 2, 8, 9, 5, 6, 7),
    (4, 0, 1, 2, 3, 9, 5, 6, 7, 8),
    (5, 9, 8, 7, 6, 0, 4, 3, 2, 1),
    (6, 5, 9, 8, 7, 1, 0, 4, 3, 2),
    (7, 6, 5, 9, 8, 2, 1, 0, 4, 3),
    (8, 7, 6, 5, 9, 3, 2, 1, 0, 4),
    (9, 8, 7, 6, 5, 4, 3, 2, 1, 0),
)

# Verhoeff permutation table (p)
_VERHOEFF_P = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 5, 7, 6, 2, 8, 3, 0, 9, 4),
    (5, 8, 0, 3, 7, 9, 6, 1, 4, 2),
    (8, 9, 1, 6, 0, 4, 3, 5, 2, 7),
    (9, 4, 5, 3, 1, 2, 6, 8, 7, 0),
    (4, 2, 8, 6, 5, 7, 3, 9, 0, 1),
    (2, 7, 9, 3, 8, 0, 6, 4, 1, 5),
    (7, 0, 4, 6, 9, 1, 3, 2, 5, 8),
)

# Verhoeff inverse table (inv)
_VERHOEFF_INV = (0, 4, 3, 2, 1, 5, 6, 7, 8, 9)

_GSTIN_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
_GSTIN_PATTERN = re.compile(
    r"^(0[1-9]|[12][0-9]|3[0-8])[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$"
)
_PAN_PATTERN = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
_IFSC_PATTERN = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")


def verhoeff_check_digit(number_without_check: str) -> str:
    """Compute the Verhoeff check digit for a string of digits."""
    if not number_without_check.isdigit():
        raise ValueError("Input must contain only ASCII digits")
    c = 0
    for i, ch in enumerate(reversed(number_without_check), start=1):
        c = _VERHOEFF_D[c][_VERHOEFF_P[i % 8][int(ch)]]
    return str(_VERHOEFF_INV[c])


def is_valid_verhoeff(number: str) -> bool:
    """Return True if the digit string has a valid Verhoeff check digit."""
    if not number or not number.isdigit():
        return False
    c = 0
    for i, ch in enumerate(reversed(number)):
        c = _VERHOEFF_D[c][_VERHOEFF_P[i % 8][int(ch)]]
    return c == 0


def generate_aadhaar(eleven_digits: str) -> str:
    """Generate a valid 12-digit Aadhaar number from an 11-digit prefix."""
    digits = re.sub(r"[\s-]", "", eleven_digits)
    if len(digits) != 11 or not digits.isdigit():
        raise ValueError("Aadhaar prefix must be exactly 11 digits")
    if digits[0] in ("0", "1"):
        raise ValueError("Aadhaar numbers never start with 0 or 1")
    return digits + verhoeff_check_digit(digits)


def is_valid_aadhaar(value: str) -> bool:
    """Validate a 12-digit Aadhaar number (never starts with 0 or 1, Verhoeff checksum)."""
    digits = re.sub(r"[\s-]", "", value)
    if len(digits) != 12 or not digits.isdigit():
        return False
    if digits[0] in ("0", "1"):
        return False
    return is_valid_verhoeff(digits)


def is_valid_luhn(number: str) -> bool:
    """Validate a digit string (or space/hyphen-separated card number) using Luhn."""
    digits = re.sub(r"[\s-]", "", number)
    if not digits.isdigit() or len(digits) < 2:
        return False
    total = 0
    reverse_digits = digits[::-1]
    for idx, ch in enumerate(reverse_digits):
        n = int(ch)
        if idx % 2 == 1:
            n *= 2
            if n > 9:
                n -= 9
        total += n
    return total % 10 == 0


def is_valid_credit_card(value: str) -> bool:
    """Validate a credit/debit card number (13-19 digits and valid Luhn)."""
    digits = re.sub(r"[\s-]", "", value)
    if not (13 <= len(digits) <= 19) or not digits.isdigit():
        return False
    return is_valid_luhn(digits)


def is_valid_pan(value: str) -> bool:
    """Validate an Indian PAN (strictly uppercase 5 letters, 4 digits, 1 letter)."""
    return bool(_PAN_PATTERN.match(value))


def gstin_check_char(first_14: str) -> str:
    """Compute the 15th check character for a 14-character GSTIN prefix."""
    if len(first_14) != 14:
        raise ValueError("GSTIN prefix must be 14 characters")
    total = 0
    for idx, ch in enumerate(first_14):
        code_point = _GSTIN_CHARSET.index(ch)
        factor = 2 if idx % 2 == 1 else 1
        product = code_point * factor
        quotient, remainder = divmod(product, 36)
        total += quotient + remainder
    check_val = (36 - (total % 36)) % 36
    return _GSTIN_CHARSET[check_val]


def is_valid_gstin(value: str) -> bool:
    """Validate a 15-character Indian GSTIN (format + checksum)."""
    if not _GSTIN_PATTERN.match(value):
        return False
    return value[14] == gstin_check_char(value[:14])


def is_valid_ifsc(value: str) -> bool:
    """Validate an 11-character Indian IFSC code."""
    return bool(_IFSC_PATTERN.match(value))


def is_valid_ipv4(value: str) -> bool:
    """Validate a dotted-quad IPv4 address (each octet 0-255, no leading zeros unless '0')."""
    parts = value.split(".")
    if len(parts) != 4:
        return False
    for part in parts:
        if not part.isdigit():
            return False
        if len(part) > 1 and part.startswith("0"):
            return False
        if not (0 <= int(part) <= 255):
            return False
    return True
