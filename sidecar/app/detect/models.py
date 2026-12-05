"""Shared detection models and fixed entity type constants."""

from typing import Literal
from pydantic import BaseModel, Field

ENTITY_TYPES: tuple[str, ...] = (
    "PERSON",
    "ORG",
    "LOCATION",
    "EMAIL",
    "PHONE",
    "AADHAAR",
    "PAN",
    "GSTIN",
    "CREDIT_CARD",
    "IFSC",
    "BANK_ACCOUNT",
    "IP_ADDRESS",
    "API_KEY",
    "EMPLOYEE_ID",
    "AMOUNT",
)

DEFAULT_DICTIONARY_TYPES: tuple[str, ...] = (
    "CLIENT",
    "PROJECT_CODE",
    "PRODUCT",
)

DetectorSource = Literal["regex", "ner", "dictionary"]


class Entity(BaseModel):
    """A single detected sensitive entity span."""

    type: str = Field(..., min_length=1)
    start: int = Field(..., ge=0)
    end: int = Field(..., gt=0)
    text: str = Field(..., min_length=1)
    detector: DetectorSource
    confidence: float = Field(..., ge=0.0, le=1.0)


class DictionaryTerm(BaseModel):
    """A company-specific term passed in a /detect request."""

    term: str = Field(..., min_length=1)
    type: str = Field(default="CLIENT", min_length=1)


class DetectRequest(BaseModel):
    """Request payload for POST /detect."""

    text: str
    dictionary: list[DictionaryTerm] = Field(default_factory=list)


class DetectResponse(BaseModel):
    """Response payload for POST /detect."""

    entities: list[Entity]
    mode: Literal["full", "regex_only"]
