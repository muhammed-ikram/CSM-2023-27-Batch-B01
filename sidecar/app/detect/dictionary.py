"""Company dictionary recognizer (whole-word, case-insensitive)."""

import re
from app.detect.models import DictionaryTerm, Entity


def run_dictionary_recognizer(
    text: str, terms: list[DictionaryTerm]
) -> list[Entity]:
    """Match company dictionary terms case-insensitively on whole-word boundaries."""
    if not text or not terms:
        return []

    results: list[Entity] = []
    for entry in terms:
        term = entry.term.strip()
        if not term:
            continue
        pattern = re.compile(rf"(?<!\w){re.escape(term)}(?!\w)", re.IGNORECASE)
        for match in pattern.finditer(text):
            results.append(
                Entity(
                    type=entry.type,
                    start=match.start(),
                    end=match.end(),
                    text=match.group(0),
                    detector="dictionary",
                    confidence=0.95,
                )
            )
    return results
