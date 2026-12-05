"""Overlap resolution and confidence thresholding for detected entities."""

from dataclasses import dataclass
from app.detect.models import Entity

# Higher number = higher priority when resolving overlapping spans
DETECTOR_PRIORITY: dict[str, int] = {
    "regex": 3,
    "dictionary": 2,
    "ner": 1,
}


@dataclass(frozen=True)
class MergeResult:
    """Result of merging entity candidates and applying confidence filtering."""

    entities: list[Entity]
    flagged: list[Entity]


def _overlaps(a: Entity, b: Entity) -> bool:
    return a.start < b.end and b.start < a.end


def merge_entities(
    candidates: list[Entity],
    confidence_threshold: float = 0.5,
) -> MergeResult:
    """Resolve overlapping spans and split by confidence threshold.

    Overlap resolution order:
      1. Detector priority: regex > dictionary > ner
      2. Span length: longer span wins
      3. Higher confidence
      4. Earlier start offset

    Entities with confidence < confidence_threshold are placed in `flagged`
    and excluded from `entities` (so they are flagged but not masked).
    """
    if not candidates:
        return MergeResult(entities=[], flagged=[])

    # Partition by confidence threshold first?
    # Wait: if a low-confidence NER entity overlaps a high-confidence regex entity,
    # the regex entity should win and we shouldn't even keep the suppressed NER overlap.
    # So resolve overlaps on all candidates, or resolve high-confidence first then check flagged?
    # Resolving on high-confidence (>= threshold) first ensures a low-confidence candidate
    # never blocks a valid >= threshold candidate, and then any remaining low-confidence
    # candidates that don't overlap an accepted entity are returned in `flagged`.
    passing = [e for e in candidates if e.confidence >= confidence_threshold]
    below = [e for e in candidates if e.confidence < confidence_threshold]

    def _sort_key(e: Entity) -> tuple[int, int, float, int]:
        return (
            -DETECTOR_PRIORITY.get(e.detector, 0),
            -(e.end - e.start),
            -e.confidence,
            e.start,
        )

    accepted: list[Entity] = []
    for cand in sorted(passing, key=_sort_key):
        if any(_overlaps(cand, kept) for kept in accepted):
            continue
        accepted.append(cand)

    flagged: list[Entity] = []
    for cand in sorted(below, key=_sort_key):
        if any(_overlaps(cand, kept) for kept in accepted):
            continue
        if any(_overlaps(cand, f) for f in flagged):
            continue
        flagged.append(cand)

    accepted.sort(key=lambda e: (e.start, e.end))
    flagged.sort(key=lambda e: (e.start, e.end))
    return MergeResult(entities=accepted, flagged=flagged)
