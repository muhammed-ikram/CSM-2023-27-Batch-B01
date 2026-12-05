"""Unit tests for checksum and format validators (including known-answer tests)."""

import pytest
from app.detect.validators import (
    generate_aadhaar,
    is_valid_aadhaar,
    is_valid_credit_card,
    is_valid_gstin,
    is_valid_ifsc,
    is_valid_ipv4,
    is_valid_luhn,
    is_valid_pan,
    is_valid_verhoeff,
    verhoeff_check_digit,
)


def test_luhn_known_answers() -> None:
    assert is_valid_luhn("79927398713") is True
    assert is_valid_luhn("79927398710") is False
    assert is_valid_luhn("4111111111111111") is True
    assert is_valid_credit_card("4111 1111 1111 1111") is True
    assert is_valid_credit_card("4111 1111 1111 1112") is False


def test_verhoeff_known_answers() -> None:
    assert verhoeff_check_digit("236") == "3"
    assert is_valid_verhoeff("2363") is True
    assert is_valid_verhoeff("2360") is False


@pytest.mark.parametrize(
    "prefix",
    [
        "23456789012",
        "34567890123",
        "51234567890",
        "78901234567",
        "90123456789",
    ],
)
def test_aadhaar_generator_and_wrong_last_digit(prefix: str) -> None:
    valid = generate_aadhaar(prefix)
    assert len(valid) == 12
    assert is_valid_aadhaar(valid) is True
    wrong_last = valid[:-1] + str((int(valid[-1]) + 1) % 10)
    assert is_valid_aadhaar(wrong_last) is False


def test_aadhaar_never_starts_with_0_or_1() -> None:
    with pytest.raises(ValueError):
        generate_aadhaar("01234567890")
    with pytest.raises(ValueError):
        generate_aadhaar("11234567890")
    assert is_valid_aadhaar("01234567890" + verhoeff_check_digit("01234567890")) is False
    assert is_valid_aadhaar("11234567890" + verhoeff_check_digit("11234567890")) is False


def test_gstin_known_answers() -> None:
    assert is_valid_gstin("27AAPFU0939F1ZV") is True
    assert is_valid_gstin("27AAPFU0939F1ZW") is False
    assert is_valid_gstin("27AAPFU0939F1Z0") is False
    assert is_valid_gstin("99AAPFU0939F1ZV") is False


def test_pan_known_answers() -> None:
    assert is_valid_pan("ABCDE1234F") is True
    assert is_valid_pan("ABCDE12345") is False
    assert is_valid_pan("abcde1234f") is False
    assert is_valid_pan("ABCD1234EF") is False


def test_ifsc_and_ipv4() -> None:
    assert is_valid_ifsc("HDFC0001234") is True
    assert is_valid_ifsc("HDFC1001234") is False
    assert is_valid_ipv4("192.168.1.10") is True
    assert is_valid_ipv4("256.1.1.1") is False
    assert is_valid_ipv4("192.168.01.1") is False
