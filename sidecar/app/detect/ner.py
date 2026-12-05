"""Presidio + spaCy NER wrapper with graceful fallback to regex_only."""

from __future__ import annotations

import logging
from typing import Any

from app.detect.models import Entity
from app.detect.regex_recognizers import run_regex_recognizers

logger = logging.getLogger("sentinel.sidecar")

_PRESIDIO_TO_SENTINEL: dict[str, str] = {
    "PERSON": "PERSON",
    "ORGANIZATION": "ORG",
    "ORG": "ORG",
    "LOCATION": "LOCATION",
    "GPE": "LOCATION",
    "LOC": "LOCATION",
}


class NerEngine:
    """Lazy-loaded Presidio AnalyzerEngine backed by spaCy en_core_web_sm."""

    def __init__(self, model_name: str = "en_core_web_sm") -> None:
        self._model_name = model_name
        self._analyzer: Any = None
        self._available: bool | None = None

    def is_available(self) -> bool:
        if self._available is not None:
            return self._available
        try:
            from presidio_analyzer import AnalyzerEngine, EntityRecognizer, RecognizerResult
            from presidio_analyzer.nlp_engine import NlpEngineProvider
            from presidio_analyzer.predefined_recognizers import SpacyRecognizer

            class SentinelRegexRecognizer(EntityRecognizer):
                """Presidio EntityRecognizer wrapping Sentinel's validated regex recognizers."""

                def __init__(self) -> None:
                    super().__init__(
                        supported_entities=[
                            "AADHAAR",
                            "PAN",
                            "GSTIN",
                            "EMAIL",
                            "PHONE",
                            "CREDIT_CARD",
                            "IFSC",
                            "BANK_ACCOUNT",
                            "IP_ADDRESS",
                            "API_KEY",
                            "EMPLOYEE_ID",
                            "AMOUNT",
                        ],
                        supported_language="en",
                        name="SentinelRegexRecognizer",
                    )

                def load(self) -> None:
                    return None

                def analyze(self, text: str, entities: list[str], nlp_artifacts=None):
                    hits = run_regex_recognizers(text)
                    return [
                        RecognizerResult(
                            entity_type=h.type,
                            start=h.start,
                            end=h.end,
                            score=h.confidence,
                        )
                        for h in hits
                        if not entities or h.type in entities
                    ]

            provider = NlpEngineProvider(
                nlp_configuration={
                    "nlp_engine_name": "spacy",
                    "models": [{"lang_code": "en", "model_name": self._model_name}],
                    "ner_model_configuration": {
                        "model_to_presidio_entity_mapping": {
                            "PER": "PERSON",
                            "PERSON": "PERSON",
                            "ORG": "ORGANIZATION",
                            "LOC": "LOCATION",
                            "GPE": "LOCATION",
                            "FAC": "LOCATION",
                        },
                        "low_confidence_score_multiplier": 0.4,
                        "low_score_entity_names": [],
                    },
                }
            )
            nlp_engine = provider.create_engine()
            analyzer = AnalyzerEngine(nlp_engine=nlp_engine, supported_languages=["en"])
            analyzer.registry.add_recognizer(
                SpacyRecognizer(supported_entities=["PERSON", "ORGANIZATION", "LOCATION"])
            )
            analyzer.registry.add_recognizer(SentinelRegexRecognizer())
            self._analyzer = analyzer
            self._available = True
        except Exception as exc:  # pragma: no cover - fallback path
            logger.warning(
                "Presidio/spaCy unavailable (%s); falling back to regex_only mode",
                exc,
            )
            self._analyzer = None
            self._available = False
        return self._available

    def analyze_ner(self, text: str) -> list[Entity]:
        """Run Presidio spaCy NER for PERSON, ORG, and LOCATION."""
        if not text or not self.is_available():
            return []

        results = self._analyzer.analyze(
            text=text,
            language="en",
            entities=["PERSON", "ORGANIZATION", "LOCATION"],
        )
        entities: list[Entity] = []
        for res in results:
            mapped = _PRESIDIO_TO_SENTINEL.get(res.entity_type)
            if not mapped:
                continue
            entities.append(
                Entity(
                    type=mapped,
                    start=res.start,
                    end=res.end,
                    text=text[res.start : res.end],
                    detector="ner",
                    confidence=round(float(res.score), 4),
                )
            )
        return entities


_default_ner_engine = NerEngine()


def get_ner_engine() -> NerEngine:
    """Return the singleton NerEngine instance."""
    return _default_ner_engine
