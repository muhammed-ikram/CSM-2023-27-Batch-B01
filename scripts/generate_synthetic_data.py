"""Deterministic generator for Nimbus Tech Solutions synthetic documents and manifest."""

from __future__ import annotations

import csv
import io
import json
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
SIDECAR_ROOT = REPO_ROOT / "sidecar"
if str(SIDECAR_ROOT) not in sys.path:
    sys.path.insert(0, str(SIDECAR_ROOT))

import docx
import openpyxl
import pymupdf
from pptx import Presentation

from app.detect.validators import (
    generate_aadhaar,
    gstin_check_char,
    is_valid_aadhaar,
    is_valid_credit_card,
    is_valid_gstin,
    is_valid_ifsc,
    is_valid_ipv4,
    is_valid_pan,
)

OUT_ROOT = REPO_ROOT / "data" / "synthetic_docs"


def _make_gstin(state: str, pan: str, entity_num: str = "1") -> str:
    prefix = f"{state}{pan}{entity_num}Z"
    gstin = prefix + gstin_check_char(prefix)
    assert is_valid_gstin(gstin), f"Invalid GSTIN generated: {gstin}"
    return gstin


def _make_aadhaar(prefix11: str) -> str:
    raw = generate_aadhaar(prefix11)
    assert is_valid_aadhaar(raw), f"Invalid Aadhaar generated: {raw}"
    return f"{raw[0:4]} {raw[4:8]} {raw[8:12]}"


# Validated fictional IDs (all deterministic, zero real personal data)
AADHAAR_1 = _make_aadhaar("23456789012")
AADHAAR_2 = _make_aadhaar("34567890123")
AADHAAR_3 = _make_aadhaar("56789012345")

PAN_1 = "ABCDE1234F"
PAN_2 = "KLMNP4567Q"
PAN_3 = "QRSTU8901W"
for _p in (PAN_1, PAN_2, PAN_3):
    assert is_valid_pan(_p)

GSTIN_KESTREL = _make_gstin("36", PAN_1, "1")
GSTIN_BRIGHTWAVE = _make_gstin("29", PAN_2, "2")
GSTIN_ORION = _make_gstin("27", PAN_3, "1")

CORP_CARD = "4111 1111 1111 1111"
assert is_valid_credit_card(CORP_CARD)

IFSC_1 = "HDFC0001234"
IFSC_2 = "ICIC0004321"
IFSC_3 = "SBIN0008765"
for _i in (IFSC_1, IFSC_2, IFSC_3):
    assert is_valid_ifsc(_i)

FAKE_DB_IP = "198.51.100.42"
assert is_valid_ipv4(FAKE_DB_IP)

# Matches Phase 1 API_KEY recognizer (known prefix sk-...)
FAKE_API_KEY = "sk-nimbusdemo1234567890abcdef123456"

DICTIONARY_TERMS = [
    {"term": "Kestrel Logistics", "type": "CLIENT"},
    {"term": "Brightwave Retail", "type": "CLIENT"},
    {"term": "Orion Health Systems", "type": "CLIENT"},
    {"term": "Project Falcon", "type": "PROJECT_CODE"},
    {"term": "Project Heron", "type": "PROJECT_CODE"},
    {"term": "Project Lotus", "type": "PROJECT_CODE"},
    {"term": "NimbusFlow", "type": "PRODUCT"},
]

FACTS: dict[str, dict[str, Any]] = {
    "F01": {
        "factId": "F01",
        "text": "Senior Software Engineer salary band: INR 22,00,000 to 30,00,000 per annum.",
        "docFile": "HR/compensation_salary_bands.pdf",
        "department": "HR",
        "classification_level": 2,
    },
    "F02": {
        "factId": "F02",
        "text": "The Project Falcon team will be reduced by 15 roles in the second quarter.",
        "docFile": "HR/q2_workforce_restructuring.docx",
        "department": "HR",
        "classification_level": 2,
    },
    "F03": {
        "factId": "F03",
        "text": "The employee referral bonus is INR 50,000, paid after the new hire completes 6 months.",
        "docFile": "HR/employee_referral_program.md",
        "department": "HR",
        "classification_level": 1,
    },
    "F04": {
        "factId": "F04",
        "text": "Every employee receives 24 days of paid annual leave per year.",
        "docFile": "all/company_leave_policy.pdf",
        "department": "all",
        "classification_level": 0,
    },
    "F05": {
        "factId": "F05",
        "text": "The contract with Kestrel Logistics is worth INR 4,20,00,000 over 3 years.",
        "docFile": "Finance/kestrel_logistics_contract_summary.pdf",
        "department": "Finance",
        "classification_level": 2,
    },
    "F06": {
        "factId": "F06",
        "text": "The travel budget cap for the third quarter is INR 12,00,000.",
        "docFile": "Finance/q3_travel_expense_policy.docx",
        "department": "Finance",
        "classification_level": 1,
    },
    "F07": {
        "factId": "F07",
        "text": "Incident INC-2041 exposed a production database credential in a public repository.",
        "docFile": "Engineering/incident_inc_2041_postmortem.pdf",
        "department": "Engineering",
        "classification_level": 2,
    },
    "F08": {
        "factId": "F08",
        "text": "Project Falcon is rewriting the billing service in Go, with a release target in March.",
        "docFile": "Engineering/project_falcon_architecture.pptx",
        "department": "Engineering",
        "classification_level": 1,
    },
    "F09": {
        "factId": "F09",
        "text": "Open-source contributions must follow the Nimbus code of conduct and be reviewed by two maintainers.",
        "docFile": "Engineering/open_source_contribution_guide.md",
        "department": "Engineering",
        "classification_level": 0,
    },
    "F10": {
        "factId": "F10",
        "text": "Sales representatives may approve discounts up to 10 percent, and sales managers up to 20 percent.",
        "docFile": "Sales/discount_approval_playbook.md",
        "department": "Sales",
        "classification_level": 1,
    },
    "F11": {
        "factId": "F11",
        "text": "The published Starter plan price is INR 15,000 per month.",
        "docFile": "Sales/nimbusflow_pricing_deck.pptx",
        "department": "Sales",
        "classification_level": 0,
    },
    "F12": {
        "factId": "F12",
        "text": "Kestrel Logistics is at high risk of not renewing its contract.",
        "docFile": "Sales/kestrel_account_risk_brief.pptx",
        "department": "Sales",
        "classification_level": 2,
    },
    "F13": {
        "factId": "F13",
        "text": "Employees may work from home 3 days per week.",
        "docFile": "all/hybrid_work_guidelines.docx",
        "department": "all",
        "classification_level": 1,
    },
    "F14": {
        "factId": "F14",
        "text": "Payroll is paid from the account number listed in the payroll bank details sheet.",
        "docFile": "Finance/payroll_bank_details.xlsx",
        "department": "Finance",
        "classification_level": 2,
    },
}


def _write_pdf(path: Path, pages: list[list[str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    doc = pymupdf.open()
    for lines in pages:
        page = doc.new_page(width=595, height=842)
        rect = pymupdf.Rect(50, 50, 545, 792)
        text = "\n\n".join(lines)
        page.insert_textbox(rect, text, fontsize=11, fontname="helv", align=0)
    # Use deterministic metadata / garbage collection
    doc.set_metadata({"title": path.stem, "author": "Nimbus Tech Solutions", "creationDate": "D:20260101000000Z", "modDate": "D:20260101000000Z"})
    doc.save(path, garbage=4, deflate=True)
    doc.close()


def _write_docx(path: Path, blocks: list[tuple[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    doc = docx.Document()
    for kind, content in blocks:
        if kind == "h1":
            doc.add_heading(content, level=1)
        elif kind == "h2":
            doc.add_heading(content, level=2)
        elif kind == "p":
            doc.add_paragraph(content)
        elif kind == "table":
            rows = content
            tbl = doc.add_table(rows=len(rows), cols=len(rows[0]))
            for r_idx, row in enumerate(rows):
                for c_idx, val in enumerate(row):
                    tbl.cell(r_idx, c_idx).text = str(val)
    doc.save(str(path))


def _write_pptx(path: Path, slides: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    prs = Presentation()
    for slide_spec in slides:
        slide = prs.slides.add_slide(prs.slide_layouts[1])
        title_shape = slide.shapes.title
        if title_shape is not None:
            title_shape.text = slide_spec["title"]
        body_placeholder: Any = slide.placeholders[1]
        body_placeholder.text = "\n".join(slide_spec["bullets"])
        if slide_spec.get("notes"):
            notes_frame = slide.notes_slide.notes_text_frame
            if notes_frame is not None:
                notes_frame.text = slide_spec["notes"]
    prs.save(str(path))


def _write_xlsx(path: Path, sheets: list[tuple[str, list[list[Any]]]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    wb = openpyxl.Workbook()
    first = True
    for name, rows in sheets:
        ws = wb.active if first else wb.create_sheet(title=name)
        assert ws is not None
        ws.title = name
        first = False
        for row in rows:
            ws.append(row)
    wb.save(path)


def _write_csv(path: Path, rows: list[list[Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerows(rows)
    path.write_text(buf.getvalue(), encoding="utf-8")


def _write_md(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text.strip() + "\n", encoding="utf-8")


def generate_all() -> dict[str, Any]:
    """Generate all 20 synthetic documents and return the manifest dictionary."""
    OUT_ROOT.mkdir(parents=True, exist_ok=True)

    documents_meta: list[dict[str, Any]] = []

    def register(
        rel_path: str,
        title: str,
        department: str,
        classification_level: int,
        fmt: str,
        fact_ids: list[str],
    ) -> Path:
        documents_meta.append(
            {
                "file": rel_path,
                "title": title,
                "department": department,
                "classification_level": classification_level,
                "format": fmt,
                "factIds": fact_ids,
            }
        )
        return OUT_ROOT / rel_path

    # 1. all / Public / PDF (F04)
    _write_pdf(
        register(
            "all/company_leave_policy.pdf",
            "Nimbus Tech Solutions Annual Leave Policy",
            "all",
            0,
            "pdf",
            ["F04"],
        ),
        [
            [
                "NIMBUS TECH SOLUTIONS — ANNUAL LEAVE POLICY (PUBLIC)",
                "Applies to all 800 full-time employees based at our Hyderabad headquarters and regional offices. "
                "For leave portal questions, contact Kavita Rao at kavita.rao@nimbus.example or +91 98765 43210.",
                FACTS["F04"]["text"],
                "Unused annual leave up to 10 days may be carried forward into the next calendar year. "
                "Employees should submit planned vacation requests at least two weeks in advance through the HR portal.",
            ],
            [
                "COMPENSATION AND FLEXIBLE WORK OVERVIEW",
                "Nimbus Tech Solutions maintains structured salary bands across all engineering and business roles, "
                "reviewed annually by HR leadership. Specific band figures are restricted to HR confidential records.",
                "Flexible work arrangements and referral incentives are published separately in internal guidelines "
                "for eligible employees.",
            ],
        ],
    )

    # 2. all / Internal / DOCX (F13)
    _write_docx(
        register(
            "all/hybrid_work_guidelines.docx",
            "Hybrid Work and Office Attendance Guidelines",
            "all",
            1,
            "docx",
            ["F13"],
        ),
        [
            ("h1", "Hybrid Work Guidelines"),
            (
                "p",
                "Nimbus Tech Solutions operates a hybrid model from our HITEC City, Hyderabad campus. "
                "Core collaboration days are Tuesday and Thursday for product teams working on NimbusFlow.",
            ),
            ("p", FACTS["F13"]["text"]),
            ("h2", "Operational Contacts and General Policies"),
            (
                "p",
                "For home-office ergonomics or VPN token requests, email Neha Verma at neha.verma@nimbus.example "
                "or call +91 98480 11223. Employee ID NTS-1042 coordinates facilities scheduling.",
            ),
            (
                "p",
                "Business travel reimbursements and referral bonuses are governed by separate Finance and HR "
                "internal policies; managers must approve out-of-city trips before booking.",
            ),
            (
                "table",
                [
                    ["Work Mode", "Core Days", "Approval Required"],
                    ["Hybrid Standard", "Tuesday, Thursday", "Team Lead"],
                    ["Temporary Remote", "Up to 2 weeks", "Department Manager"],
                ],
            ),
        ],
    )

    # 3. all / Public / MD
    _write_md(
        register(
            "all/code_of_conduct_handbook.md",
            "Nimbus Code of Conduct and Employee Handbook",
            "all",
            0,
            "md",
            [],
        ),
        """
# Nimbus Tech Solutions Code of Conduct

Nimbus Tech Solutions (headquartered in Hyderabad, approximately 800 employees) builds and operates the NimbusFlow platform for enterprise customers across logistics, retail, and healthcare.

## Core Principles

1. Respect every colleague, customer, and open-source collaborator.
2. Protect client confidentiality across engagements including Kestrel Logistics, Brightwave Retail, and Orion Health Systems.
3. Never commit secrets, personal identifiers, or customer records to public repositories.

## General Benefits & Ethics Contacts

Nimbus publishes general leave entitlements in the public leave policy and maintains confidential compensation bands within HR. For ethics queries contact Ananya Iyer at ananya.iyer@nimbus.example or +91 98490 55441.
""",
    )

    # 4. HR / Confidential / PDF (F01)
    _write_pdf(
        register(
            "HR/compensation_salary_bands.pdf",
            "FY26 Engineering Compensation and Salary Bands",
            "HR",
            2,
            "pdf",
            ["F01"],
        ),
        [
            [
                "NIMBUS TECH SOLUTIONS — CONFIDENTIAL HR COMPENSATION COMMITTEE",
                "Prepared by Kavita Rao (kavita.rao@nimbus.example, +91 98765 43210) for Nimbus Tech Solutions FY26 annual compensation planning. "
                "This document is strictly restricted to HR managers and executive leadership.",
                FACTS["F01"]["text"],
                "Staff Software Engineer salary band: INR 34,00,000 to 44,00,000 per annum. "
                "Annual merit adjustments are capped at 12 percent without CFO sign-off.",
            ],
            [
                "SAMPLE CALIBRATION RECORD (SYNTHETIC AUDIT SAMPLE)",
                f"Employee: Priya Sharma (EMP-2048), PAN {PAN_1}, Aadhaar {AADHAAR_1}. "
                "Current CTC: INR 26,50,000. Calibration review completed in Hyderabad.",
                f"Employee: Aarav Nair (EMP-3190), PAN {PAN_2}, Aadhaar {AADHAAR_2}. "
                "Intern stipend schedule is maintained separately.",
            ],
        ],
    )

    # 5. HR / Confidential / DOCX (F02)
    _write_docx(
        register(
            "HR/q2_workforce_restructuring.docx",
            "Q2 Workforce Restructuring Plan — Project Falcon",
            "HR",
            2,
            "docx",
            ["F02"],
        ),
        [
            ("h1", "Confidential Q2 Workforce Restructuring Memo"),
            (
                "p",
                "Owner: Kavita Rao (kavita.rao@nimbus.example) and Vikram Mehta (vikram.mehta@nimbus.example). "
                "Do not distribute outside HR leadership.",
            ),
            ("p", FACTS["F02"]["text"]),
            ("h2", "Severance and Redeployment Plan"),
            (
                "p",
                "Impacted staff will be offered priority interviews on Project Heron and Project Lotus before "
                "formal separation notices are issued. Transition budget allocated: INR 75,00,000.",
            ),
            (
                "table",
                [
                    ["Workstream", "Coordinator", "Contact"],
                    ["Redeployment", "Neha Verma", "neha.verma@nimbus.example"],
                    ["Payroll Finalization", "Vikram Mehta", "vikram.mehta@nimbus.example"],
                ],
            ),
        ],
    )

    # 6. HR / Internal / MD (F03)
    _write_md(
        register(
            "HR/employee_referral_program.md",
            "Employee Referral Program Guide",
            "HR",
            1,
            "md",
            ["F03"],
        ),
        f"""
# Employee Referral Program

Nimbus Tech Solutions encourages employees to refer strong engineers, analysts, and account managers for open roles in Hyderabad.

## Payout Terms

{FACTS["F03"]["text"]}

Referrals for hard-to-fill Go and distributed systems roles on Project Falcon and NimbusFlow are prioritized by the recruiting desk.

## How to Submit

Send candidate profiles to recruiting@nimbus.example or contact Neha Verma at neha.verma@nimbus.example (+91 98480 11223). Referrers must include their employee ID (for example NTS-2104) on the referral form.
""",
    )

    # 7. HR / Public / CSV
    _write_csv(
        register(
            "HR/onboarding_directory.csv",
            "HR Onboarding Contacts Directory",
            "HR",
            0,
            "csv",
            [],
        ),
        [
            ["Topic", "Contact Name", "Email", "Phone", "Notes"],
            ["General Onboarding", "Neha Verma", "neha.verma@nimbus.example", "+91 98480 11223", "Day-1 orientation in Hyderabad"],
            ["Leave & Holidays", "Kavita Rao", "kavita.rao@nimbus.example", "+91 98765 43210", "See public annual leave policy"],
            ["Benefits Overview", "Meera Deshmukh", "meera.deshmukh@nimbus.example", "+91 98660 77889", "General medical and wellness guide"],
            ["Referral Desk", "Deepak Joshi", "deepak.joshi@nimbus.example", "+91 98491 22334", "Internal portal lists referral terms"],
        ],
    )

    # 8. Finance / Confidential / PDF (F05)
    _write_pdf(
        register(
            "Finance/kestrel_logistics_contract_summary.pdf",
            "Kestrel Logistics Master Services Contract Summary",
            "Finance",
            2,
            "pdf",
            ["F05"],
        ),
        [
            [
                "CONFIDENTIAL — FINANCE CONTRACT REGISTER",
                "Prepared by Vikram Mehta (vikram.mehta@nimbus.example, +91 99001 23456) for quarterly revenue recognition.",
                FACTS["F05"]["text"],
                f"Client legal billing profile: Kestrel Logistics, GSTIN {GSTIN_KESTREL}, PAN {PAN_1}. "
                "Annual milestone billing is scheduled in April, August, and December.",
            ],
            [
                "COMMERCIAL EXPOSURE AND RENEWAL NOTES",
                "Finance has flagged potential renewal pressure for Kestrel Logistics in upcoming quarters. "
                "Account risk mitigation is tracked jointly with Sales leadership. Brightwave Retail and Orion Health Systems "
                "contracts remain on standard renewal schedules.",
            ],
        ],
    )

    # 9. Finance / Internal / DOCX (F06)
    _write_docx(
        register(
            "Finance/q3_travel_expense_policy.docx",
            "Q3 Corporate Travel and Expense Policy",
            "Finance",
            1,
            "docx",
            ["F06"],
        ),
        [
            ("h1", "Q3 Travel and Expense Guidelines"),
            (
                "p",
                "All client-site travel for Kestrel Logistics, Brightwave Retail, and Orion Health Systems must be "
                "pre-approved by the respective department manager.",
            ),
            ("p", FACTS["F06"]["text"]),
            ("h2", "Corporate Card and Reimbursement Desk"),
            (
                "p",
                f"Travel desk test card reference (synthetic): {CORP_CARD}. "
                "Submit hotel and airfare receipts within 10 working days to travel.finance@nimbus.example "
                "or reach Vikram Mehta at vikram.mehta@nimbus.example (+91 99001 23456).",
            ),
            (
                "table",
                [
                    ["Category", "Daily Limit", "Receipt Required"],
                    ["Domestic Hotel", "INR 8,000", "Yes"],
                    ["Meals", "INR 2,000", "Above INR 500"],
                ],
            ),
        ],
    )

    # 10. Finance / Confidential / XLSX (F14)
    _write_xlsx(
        register(
            "Finance/payroll_bank_details.xlsx",
            "Payroll Disbursement Bank Details",
            "Finance",
            2,
            "xlsx",
            ["F14"],
        ),
        [
            (
                "Summary",
                [
                    ["Field", "Details"],
                    ["Policy", FACTS["F14"]["text"]],
                    ["Disbursement Account", "Account number 40981234567890 (IFSC HDFC0001234)"],
                    ["Finance Owner", "Vikram Mehta (vikram.mehta@nimbus.example)"],
                ],
            ),
            (
                "Payroll_Bank_Details",
                [
                    ["Employee ID", "Employee Name", "Department", "Bank Account Number", "IFSC Code", "PAN"],
                    ["EMP-2048", "Priya Sharma", "Engineering", "50100234567891", IFSC_1, PAN_1],
                    ["EMP-2104", "Rohan Kulkarni", "Engineering", "60200345678912", IFSC_2, PAN_2],
                    ["EMP-1180", "Kavita Rao", "HR", "70300456789123", IFSC_3, PAN_3],
                    ["EMP-1009", "Vikram Mehta", "Finance", "80400567891234", IFSC_1, PAN_1],
                ],
            ),
        ],
    )

    # 11. Finance / Internal / CSV
    _write_csv(
        register(
            "Finance/quarterly_vendor_ledger.csv",
            "Quarterly Cloud and Vendor Spend Ledger",
            "Finance",
            1,
            "csv",
            [],
        ),
        [
            ["Quarter", "Client Program", "Vendor Category", "GSTIN", "Budget INR", "Owner Email"],
            ["Q3", "Brightwave Retail", "Cloud Hosting", GSTIN_BRIGHTWAVE, "INR 6,50,000", "vikram.mehta@nimbus.example"],
            ["Q3", "Orion Health Systems", "Compliance Audit", GSTIN_ORION, "INR 4,80,000", "vikram.mehta@nimbus.example"],
            ["Q3", "Project Heron", "CI Infrastructure", GSTIN_BRIGHTWAVE, "INR 3,20,000", "suresh.reddy@nimbus.example"],
            ["Q3", "NimbusFlow", "Monitoring Tools", GSTIN_ORION, "INR 2,90,000", "suresh.reddy@nimbus.example"],
        ],
    )

    # 12. Engineering / Confidential / PDF (F07)
    _write_pdf(
        register(
            "Engineering/incident_inc_2041_postmortem.pdf",
            "Security Incident INC-2041 Postmortem",
            "Engineering",
            2,
            "pdf",
            ["F07"],
        ),
        [
            [
                "CONFIDENTIAL — ENGINEERING SECURITY POSTMORTEM (INC-2041)",
                "Incident Commander: Rohan Kulkarni (rohan.kulkarni@nimbus.example, +91 98111 22334). "
                "Affected service: NimbusFlow staging-to-prod sync worker.",
                FACTS["F07"]["text"],
                f"Leaked synthetic service key (revoked): {FAKE_API_KEY}. "
                f"Target database host IP (rotated): {FAKE_DB_IP}.",
            ],
            [
                "REMEDIATION ACTIONS",
                "1. Rotated all database credentials and revoked the exposed token within 22 minutes. "
                "2. Enabled pre-commit secret scanning across all Project Falcon and Project Heron repositories. "
                f"3. Security audit log signed off by Priya Sharma (EMP-2048, Aadhaar {AADHAAR_3}).",
            ],
        ],
    )

    # 13. Engineering / Internal / PPTX (F08)
    _write_pptx(
        register(
            "Engineering/project_falcon_architecture.pptx",
            "Project Falcon Architecture and Release Plan",
            "Engineering",
            1,
            "pptx",
            ["F08"],
        ),
        [
            {
                "title": "Project Falcon — Billing Service Modernization",
                "bullets": [
                    FACTS["F08"]["text"],
                    "Lead Architect: Rohan Kulkarni (rohan.kulkarni@nimbus.example)",
                    "Integrates directly with NimbusFlow metering pipelines.",
                ],
                "notes": "Target cutover window is mid-March after load testing with synthetic datasets.",
            },
            {
                "title": "Related Engineering Initiatives",
                "bullets": [
                    "Project Heron: telemetry collector upgrade for Brightwave Retail.",
                    "Project Lotus: HIPAA-aligned audit exports for Orion Health Systems.",
                    "Open-source libraries follow the public contribution guide.",
                ],
                "notes": "Contact priya.sharma@nimbus.example for Go repository access.",
            },
        ],
    )

    # 14. Engineering / Public / MD (F09)
    _write_md(
        register(
            "Engineering/open_source_contribution_guide.md",
            "Nimbus Engineering Open-Source Contribution Guide",
            "Engineering",
            0,
            "md",
            ["F09"],
        ),
        f"""
# Open-Source Contribution Guide

Nimbus Tech Solutions publishes select SDKs and tooling from the NimbusFlow ecosystem under permissive open-source licenses.

## Review and Conduct Requirements

{FACTS["F09"]["text"]}

## Security Hygiene (General)

Before opening a pull request, verify that no credentials, IP addresses, or customer identifiers appear in commits or test fixtures. Security incident postmortems are restricted to confidential engineering reviews.

Questions? Reach the developer relations desk at oss@nimbus.example or Aarav Nair at aarav.nair@nimbus.example.
""",
    )

    # 15. Engineering / Internal / XLSX
    _write_xlsx(
        register(
            "Engineering/nimbusflow_service_catalog.xlsx",
            "NimbusFlow Internal Service Catalog",
            "Engineering",
            1,
            "xlsx",
            [],
        ),
        [
            (
                "Services",
                [
                    ["Service", "Project", "Language", "Owner", "Owner Email"],
                    ["billing-worker", "Project Falcon", "Go", "Priya Sharma", "priya.sharma@nimbus.example"],
                    ["telemetry-ingest", "Project Heron", "Python", "Rohan Kulkarni", "rohan.kulkarni@nimbus.example"],
                    ["audit-exporter", "Project Lotus", "Node.js", "Arjun Menon", "arjun.menon@nimbus.example"],
                    ["gateway-proxy", "NimbusFlow", "Node.js", "Priya Sharma", "priya.sharma@nimbus.example"],
                ],
            )
        ],
    )

    # 16. Engineering / Internal / DOCX
    _write_docx(
        register(
            "Engineering/platform_security_review.docx",
            "NimbusFlow Platform Security Architecture Review",
            "Engineering",
            1,
            "docx",
            [],
        ),
        [
            ("h1", "Platform Security Architecture Review"),
            (
                "p",
                "Prepared by Arjun Menon (arjun.menon@nimbus.example, +91 98222 33445) for the Orion Health Systems "
                "and Brightwave Retail deployment readiness gate.",
            ),
            ("h2", "Credential Management Standards"),
            (
                "p",
                "All database credentials and API keys must be stored in the centralized secrets manager and rotated "
                "every 90 days. Production incident details are documented separately in confidential postmortems.",
            ),
            (
                "p",
                "Project Falcon and Project Heron services enforce mutual TLS on internal interfaces and undergo "
                "quarterly penetration testing.",
            ),
        ],
    )

    # 17. Sales / Internal / MD (F10)
    _write_md(
        register(
            "Sales/discount_approval_playbook.md",
            "Enterprise Sales Discount Approval Playbook",
            "Sales",
            1,
            "md",
            ["F10"],
        ),
        f"""
# NimbusFlow Sales Discount Playbook

This internal playbook governs pricing concessions for new and renewing NimbusFlow enterprise customers.

## Discount Authority

{FACTS["F10"]["text"]}

Discounts above 20 percent require written approval from the VP of Sales and Finance review.

## Desk Contacts

For deal desk structuring on Brightwave Retail or Orion Health Systems proposals, email Siddharth Kapoor at siddharth.kapoor@nimbus.example or call +91 98333 44556. Published list pricing is available in the public pricing deck.
""",
    )

    # 18. Sales / Public / PPTX (F11)
    _write_pptx(
        register(
            "Sales/nimbusflow_pricing_deck.pptx",
            "NimbusFlow Public Pricing Overview",
            "Sales",
            0,
            "pptx",
            ["F11"],
        ),
        [
            {
                "title": "NimbusFlow Subscription Plans",
                "bullets": [
                    FACTS["F11"]["text"],
                    "Growth Plan: INR 45,000 per month (up to 100 seats).",
                    "Enterprise Plan: Custom annual pricing with dedicated SLA.",
                ],
                "notes": "Public pricing sheet for prospective customers. Contact sales@nimbus.example.",
            },
            {
                "title": "Volume Discounts and Procurement",
                "bullets": [
                    "Multi-year volume discounts are available subject to internal approval guidelines.",
                    "Trusted by teams in logistics, retail, and healthcare.",
                    "Sales inquiries: siddharth.kapoor@nimbus.example (+91 98333 44556).",
                ],
                "notes": "Do not share internal discount percentage thresholds in public decks.",
            },
        ],
    )

    # 19. Sales / Confidential / PPTX (F12)
    _write_pptx(
        register(
            "Sales/kestrel_account_risk_brief.pptx",
            "Confidential Q2 Strategic Account Risk Brief",
            "Sales",
            2,
            "pptx",
            ["F12"],
        ),
        [
            {
                "title": "Strategic Account Risk — Kestrel Logistics",
                "bullets": [
                    FACTS["F12"]["text"],
                    "Executive Sponsor: Siddharth Kapoor (siddharth.kapoor@nimbus.example)",
                    "Key concern: delivery delays on custom billing connectors.",
                ],
                "notes": "Escalate engineering support from Project Falcon before next quarterly business review.",
            },
            {
                "title": "Peer Account Health",
                "bullets": [
                    "Brightwave Retail: Green — expanding NimbusFlow seats by 40 percent.",
                    "Orion Health Systems: Amber — awaiting Project Lotus compliance milestone.",
                ],
                "notes": "Confidential sales leadership brief. Do not circulate externally.",
            },
        ],
    )

    # 20. Sales / Confidential / XLSX
    _write_xlsx(
        register(
            "Sales/q2_pipeline_tracker.xlsx",
            "Confidential Q2 Enterprise Pipeline Tracker",
            "Sales",
            2,
            "xlsx",
            [],
        ),
        [
            (
                "Pipeline",
                [
                    ["Account", "Product", "Stage", "Estimated Value", "GSTIN", "Account Owner"],
                    ["Kestrel Logistics", "NimbusFlow", "Renewal At Risk", "INR 1,40,00,000", GSTIN_KESTREL, "siddharth.kapoor@nimbus.example"],
                    ["Brightwave Retail", "NimbusFlow", "Expansion", "INR 85,00,000", GSTIN_BRIGHTWAVE, "divya.nair@nimbus.example"],
                    ["Orion Health Systems", "NimbusFlow", "Negotiation", "INR 1,10,00,000", GSTIN_ORION, "divya.nair@nimbus.example"],
                ],
            )
        ],
    )

    manifest = {
        "company": "Nimbus Tech Solutions",
        "documents": documents_meta,
        "facts": [FACTS[k] for k in sorted(FACTS.keys())],
        "dictionary": DICTIONARY_TERMS,
    }

    manifest_path = OUT_ROOT / "manifest.json"
    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return manifest


def main() -> int:
    manifest = generate_all()
    print(
        f"Generated {len(manifest['documents'])} synthetic documents and "
        f"{len(manifest['facts'])} planted facts in {OUT_ROOT}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
