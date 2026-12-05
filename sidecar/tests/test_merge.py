"""Unit tests for dictionary matching, overlap merge priority, and confidence threshold."""

from app.detect.dictionary import run_dictionary_recognizer
from app.detect.merge import merge_entities
from app.detect.models import DictionaryTerm, Entity


def test_dictionary_whole_word_case_insensitive() -> None:
    text = "We discussed project falcon and Project Falconry with Acme Corp."
    terms = [
        DictionaryTerm(term="Project Falcon", type="PROJECT_CODE"),
        DictionaryTerm(term="Acme Corp", type="CLIENT"),
    ]
    hits = run_dictionary_recognizer(text, terms)
    assert [(h.type, h.text) for h in hits] == [
        ("PROJECT_CODE", "project falcon"),
        ("CLIENT", "Acme Corp"),
    ]


def test_merge_priority_regex_beats_ner_and_dictionary_beats_ner() -> None:
    # Regex vs NER overlap -> regex wins
    regex_ent = Entity(
        type="EMAIL", start=0, end=25, text="priya.sharma@nimbus.local", detector="regex", confidence=0.95
    )
    ner_overlap_email = Entity(
        type="ORG", start=13, end=25, text="nimbus.local", detector="ner", confidence=0.85
    )
    # Dictionary vs NER overlap -> dictionary wins even if NER has equal/longer span
    dict_ent = Entity(
        type="PROJECT_CODE", start=30, end=44, text="Project Falcon", detector="dictionary", confidence=0.95
    )
    ner_overlap_dict = Entity(
        type="ORG", start=30, end=44, text="Project Falcon", detector="ner", confidence=0.99
    )

    merged = merge_entities([ner_overlap_email, regex_ent, ner_overlap_dict, dict_ent])
    assert [(e.type, e.detector) for e in merged.entities] == [
        ("EMAIL", "regex"),
        ("PROJECT_CODE", "dictionary"),
    ]


def test_merge_longer_span_wins_same_priority() -> None:
    short = Entity(type="ORG", start=0, end=6, text="Nimbus", detector="ner", confidence=0.9)
    long = Entity(type="ORG", start=0, end=21, text="Nimbus Tech Solutions", detector="ner", confidence=0.8)
    merged = merge_entities([short, long])
    assert len(merged.entities) == 1
    assert merged.entities[0].text == "Nimbus Tech Solutions"


def test_confidence_threshold_flags_low_confidence() -> None:
    high = Entity(type="PERSON", start=0, end=12, text="Priya Sharma", detector="ner", confidence=0.85)
    low = Entity(type="ORG", start=20, end=26, text="Falcon", detector="ner", confidence=0.35)
    merged = merge_entities([high, low], confidence_threshold=0.5)
    assert [e.text for e in merged.entities] == ["Priya Sharma"]
    assert [e.text for e in merged.flagged] == ["Falcon"]
