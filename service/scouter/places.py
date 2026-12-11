"""The nearest named place on the map, for saying where an ability was used.

The map's own data has named points (callouts), not area shapes, so a place is the nearest named point within
`PLACE_RADIUS` of where the player stood. A use farther than that from every named point is elsewhere. The named
points are the public map data the web app also draws (`web/src/map/data/map-metadata.json`).
"""

import json
import math
from functools import cache
from pathlib import Path

from pydantic import BaseModel

from .models import PlaceStatus, Position

MAP_DATA = Path(__file__).resolve().parents[2] / "web/src/map/data/map-metadata.json"
# Game units are centimetres, so this is 15 metres. Named points on a map are about 12 to 19 metres apart.
PLACE_RADIUS = 1500.0


class MapPlace(BaseModel):
    name: str
    x: float
    y: float


def place_name(region: str, super_region: str) -> str:
    """ "A Main", "Mid Top", "Attacker Side Spawn": the same rule as the map's labels (web/src/map/callouts.ts)."""
    if super_region in ("", region):
        return region
    if region == "":
        return super_region
    return f"{super_region} {region}"


@cache
def _maps() -> dict[str, tuple[MapPlace, ...]]:
    data = json.loads(MAP_DATA.read_text())
    return {
        entry["name"].lower(): tuple(
            MapPlace(name=place_name(c["region"], c["superRegion"]), x=c["x"], y=c["y"]) for c in entry["callouts"]
        )
        for entry in data["maps"]
    }


def places_for_map(map_name: str | None) -> list[MapPlace]:
    """The named places of a map, or none when the map is unknown."""
    return list(_maps().get((map_name or "").strip().lower(), ()))


def nearest_place(places: list[MapPlace], position: Position | None) -> tuple[str | None, PlaceStatus]:
    """The nearest named place within `PLACE_RADIUS`. With no position or no named places, the place is unknown."""
    if position is None or not places:
        return None, "unknown"
    distance, nearest = min((math.hypot(p.x - position.x, p.y - position.y), p.name) for p in places)
    return (nearest, "named") if distance <= PLACE_RADIUS else (None, "elsewhere")
