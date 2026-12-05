"""Unit tests for all 12 structured regex recognizers (valid, invalid, and traps)."""

from app.detect.regex_recognizers import (
    detect_aadhaar,
    detect_amount,
    detect_api_key,
    detect_bank_account,
    detect_credit_card,
    detect_email,
    detect_employee_id,
    detect_gstin,
    detect_ifsc,
    detect_ip_address,
    detect_pan,
    detect_phone,
)
from app.detect.validators import generate_aadhaar, verhoeff_check_digit


def _assert_single_match(fn, text: str, expected_type: str, expected_val: str) -> None:
    hits = fn(text)
    assert len(hits) == 1, f"Expected 1 match for {expected_val!r} in {text!r}, got {hits}"
    e = hits[0]
    assert e.type == expected_type
    assert e.text == expected_val
    assert text[e.start : e.end] == expected_val
    assert e.detector == "regex"


def test_aadhaar_valid_and_invalid() -> None:
    valid_nums = [
        generate_aadhaar("23456789012"),
        generate_aadhaar("39876543210"),
        generate_aadhaar("50011223344"),
        generate_aadhaar("77889900112"),
        generate_aadhaar("91234567890"),
    ]
    for idx, num in enumerate(valid_nums):
        formatted = f"{num[:4]} {num[4:8]} {num[8:]}" if idx % 2 == 0 else num
        _assert_single_match(detect_aadhaar, f"Aadhaar: {formatted}.", "AADHAAR", formatted)

    invalid_cases = [
        f"Aadhaar: {valid_nums[0][:-1]}{int(valid_nums[0][-1]) ^ 1}",  # bad Verhoeff
        f"ID: 01234567890{verhoeff_check_digit('01234567890')}",  # starts with 0
        f"ID: 11234567890{verhoeff_check_digit('11234567890')}",  # starts with 1
        "Number: 23456789012",  # 11 digits
        "Number: 2345678901234",  # 13 digits
        "Trap: 4567 8901 2345",  # fails Verhoeff
    ]
    for text in invalid_cases:
        assert detect_aadhaar(text) == [], f"Unexpected Aadhaar in {text!r}"


def test_pan_valid_and_invalid() -> None:
    for pan in ["ABCDE1234F", "AAPFU0939F", "BGLPS4321K", "CHMPA9999Z", "DELHI0001A"]:
        _assert_single_match(detect_pan, f"PAN is {pan} on file.", "PAN", pan)

    for bad in ["ABCDE12345", "abcde1234f", "ABCD1234EF", "ABCDE123F", "27AAPFU0939F1ZV"]:
        assert detect_pan(f"Value {bad} here") == [], f"Unexpected PAN in {bad!r}"


def test_gstin_valid_and_invalid() -> None:
    # Construct 5 valid GSTINs using gstin_check_char
    from app.detect.validators import gstin_check_char

    prefixes = [
        "27AAPFU0939F1Z",
        "29ABCDE1234F1Z",
        "07BGLPS4321K1Z",
        "36CHMPA9999Z2Z",
        "19DELHI0001A1Z",
    ]
    for p in prefixes:
        g = p + gstin_check_char(p)
        _assert_single_match(detect_gstin, f"GSTIN: {g}", "GSTIN", g)

    bad_cases = [
        "27AAPFU0939F1ZW",  # wrong checksum
        "27AAPFU0939F1Z0",  # wrong checksum
        "99AAPFU0939F1ZV",  # invalid state code 99
        "27aapfu0939f1zv",  # lowercase
        "27AAPFU0939F1AV",  # missing Z at pos 14
    ]
    for bad in bad_cases:
        assert detect_gstin(f"GSTIN: {bad}") == []


def test_email_valid_and_invalid() -> None:
    emails = [
        "priya.sharma@nimbus.example",
        "rahul_verma+hr@company.co.in",
        "admin@sub.domain.org",
        "test123@example.com",
        "a.b-c@corp.io",
    ]
    for em in emails:
        _assert_single_match(detect_email, f"Mail {em} now", "EMAIL", em)

    for bad in ["not-an-email", "user@", "@domain.com", "user@domain", "user@domain.c"]:
        assert detect_email(bad) == []


def test_phone_valid_and_traps() -> None:
    phones = [
        "+91 98765 43210",
        "+91-9876543210",
        "9876543210",
        "87654 32109",
        "07123456789",
    ]
    for ph in phones:
        _assert_single_match(detect_phone, f"Call {ph} today.", "PHONE", ph)

    traps = [
        "Order #9876543210",
        "Invoice 9876543210",
        "INV-9876543210",
        "Ref: 8765432109",
        "Number 5123456789",  # starts with 5 (not Indian mobile 6-9)
        "Code 123456789",  # 9 digits
    ]
    for trap in traps:
        assert detect_phone(trap) == [], f"False positive phone in {trap!r}"


def test_credit_card_valid_and_invalid() -> None:
    cards = [
        "4111 1111 1111 1111",
        "4111-1111-1111-1111",
        "4111111111111111",
        "5500000000000004",
        "378282246310005",
    ]
    for cc in cards:
        _assert_single_match(detect_credit_card, f"Card {cc} used", "CREDIT_CARD", cc)

    bad_cards = [
        "4111 1111 1111 1112",  # fails Luhn
        "5500000000000005",  # fails Luhn
        "411111111111",  # 12 digits
        "1234567890123456",  # fails Luhn
        "9999 8888 7777 6666",  # fails Luhn
    ]
    for bad in bad_cards:
        assert detect_credit_card(f"Card {bad}") == []


def test_ifsc_valid_and_invalid() -> None:
    for code in ["HDFC0001234", "SBIN0000300", "ICIC0009876", "UTIB0CCH274", "KKBK0000958"]:
        _assert_single_match(detect_ifsc, f"IFSC {code}", "IFSC", code)

    for bad in ["HDFC1001234", "hdfc0001234", "HDF0001234", "HDFC000123", "HDFC00012345"]:
        assert detect_ifsc(f"IFSC {bad}") == []


def test_bank_account_valid_and_invalid() -> None:
    valid = [
        ("Account number 123456789012", "123456789012"),
        ("A/C: 98765432109876", "98765432109876"),
        ("NEFT to 1122334455", "1122334455"),
        ("Bank acct 556677889900", "556677889900"),
        ("Transfer to 443322110099 (beneficiary)", "443322110099"),
    ]
    for text, expected in valid:
        _assert_single_match(detect_bank_account, text, "BANK_ACCOUNT", expected)

    invalid = [
        "Serial 123456789012",  # no bank keyword
        "Account 12345678",  # 8 digits (too short)
        "Account 1234567890123456789",  # 19 digits (too long)
        "Order ID 998877665544",  # no bank keyword
        "Ticket 112233445566",  # no bank keyword
    ]
    for text in invalid:
        assert detect_bank_account(text) == []


def test_ip_address_valid_and_version_traps() -> None:
    for ip in ["10.0.12.45", "192.168.1.100", "172.16.0.1", "8.8.8.8", "255.255.255.0"]:
        _assert_single_match(detect_ip_address, f"Host {ip} up", "IP_ADDRESS", ip)

    traps = [
        "Upgraded to v1.2.3.4",
        "Running version 2.10.4.1",
        "Release 10.0.2.1-beta",
        "Invalid 256.100.1.1",
        "Leading zero 192.168.01.1",
    ]
    for trap in traps:
        assert detect_ip_address(trap) == [], f"False positive IP in {trap!r}"


def test_api_key_valid_and_invalid() -> None:
    keys = [
        "sk-proj-abcdefghijklmnop123456",
        "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ1234",
        "AKIAIOSFODNN7EXAMPLE",
        "AIzaSyDaGmWKa4JsXZ-HjGw7ISLn_3namBGt5x0",
        "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    ]
    for k in keys:
        _assert_single_match(detect_api_key, f"Use {k} here", "API_KEY", k)

    invalid = [
        "sk-short",
        "ghp_12345",
        "AKIA123",
        "api_key = hello_world_only",
        "token = 12345678901234567890",  # digits only, no alpha
    ]
    for bad in invalid:
        assert detect_api_key(bad) == []


def test_employee_id_valid_and_invalid() -> None:
    for eid in ["EMP-1024", "EMP_45678", "NTS-0042", "NTS12345", "EMP999999"]:
        _assert_single_match(detect_employee_id, f"Staff {eid} joined", "EMPLOYEE_ID", eid)

    for bad in ["EMP-123", "EMP-1234567", "XYZ-1234", "emp-1234", "COMPANY-1234"]:
        assert detect_employee_id(bad) == []


def test_amount_valid_and_invalid() -> None:
    valid = [
        ("budget is Rs 18,50,000.", "Rs 18,50,000"),
        ("CTC of INR 12,00,000", "INR 12,00,000"),
        ("Bonus ₹45,000 approved", "₹45,000"),
        ("Quote $120,000 USD", "$120,000"),
        ("salary of 24.5 LPA", "24.5 LPA"),
    ]
    for text, expected in valid:
        _assert_single_match(detect_amount, text, "AMOUNT", expected)

    invalid = [
        "There are 1500 tickets open",
        "Port 8080 is listening",
        "Year 2026 report",
        "Count is 42 items",
        "Build 12,345 completed",  # no currency or money keyword
    ]
    for bad in invalid:
        assert detect_amount(bad) == []
