"""The parts of a round, shared by Utility and Heatmap (DECISIONS D-033)."""

from typing import Literal

RoundPart = Literal["before_plant", "after_plant"]


def round_part(seconds: float, plant_seconds: float | None) -> RoundPart:
    """Name the part of the round a moment falls in. A round with no plant is all before the plant."""
    return "after_plant" if plant_seconds is not None and seconds >= plant_seconds else "before_plant"
