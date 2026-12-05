"""Layered detection pipeline combining regex, dictionary, NER, and merge."""

import logging
from dataclasses import dataclass
from typing import Literal

from app.config import get_settings
from app.detect.dictionary import run_dictionary_recognizer
from app.detect.merge import merge_entities
from app.detect.models import DictionaryTerm, Entity
from app.detect.ner import NerEngine, get_ner_engine
from app.detect.regex_recognizers import run_regex_recognizers

logger = logging.getLogger("sentinel.sidecar")


@dataclass(frozen=True)
class PipelineResult:
    """Full pipeline output including accepted and low-confidence flagged entities."""

    entities: list[Entity]
    flagged: list[Entity]
    mode: Literal["full", "regex_only"]


def detect_entities(
    text: str,
    dictionary: list[DictionaryTerm] | None = None,
    *,
    detect_mode: str | None = None,
    confidence_threshold: float | None = None,
    use_ner: bool = True,
    use_dictionary: bool = True,
    ner_engine: NerEngine | None = None,
) -> PipelineResult:
    """Run layered detection and return merged entities plus low-confidence flags."""
    settings = get_settings()
    requested_mode = (detect_mode or settings.detect_mode).lower()
    threshold = (
        confidence_threshold
        if confidence_threshold is not None
        else settings.confidence_threshold
    )

    candidates: list[Entity] = []
    candidates.extend(run_regex_recognizers(text))

    if use_dictionary and dictionary:
        candidates.extend(run_dictionary_recognizer(text, dictionary))

    actual_mode: Literal["full", "regex_only"] = "regex_only"
    if requested_mode == "full" and use_ner:
        engine = ner_engine or get_ner_engine()
        if engine.is_available():
            candidates.extend(engine.analyze_ner(text))
            actual_mode = "full"
        else:
            actual_mode = "regex_only"

    merged = merge_entities(candidates, confidence_threshold=threshold)
    if merged.flagged:
        logger.debug(
            "Flagged %d low-confidence entity(ies) below threshold %.2f",
            len(merged.flagged),
            threshold,
        )

    return PipelineResult(
        entities=merged.entities,
        flagged=merged.flagged,
        mode=actual_mode,
    )
