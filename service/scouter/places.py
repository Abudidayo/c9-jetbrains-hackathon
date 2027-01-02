"""The nearest named place on the map, for saying where an ability was used.

The map's own data has named points (callouts), not area shapes, so a place is the nearest named point within
`PLACE_RADIUS` of where the player stood. A use farther than that from every named point is elsewhere. The named
points are the public map data the web app also draws (`web/src/map/data/map-metadata.json`).
"""

import json
import math
from functools import cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel

from .models import PlaceStatus, PlantSiteStatus, Position

# The web app's tracked snapshot of the public map data, so a use's place and the map's labels always agree.
MAP_DATA = Path(__file__).resolve().parents[2] / "web/src/map/data/map-metadata.json"
# A few names the public data puts off the map, each with the room it belongs in. The web app reads the same file.
NAME_FIXES = MAP_DATA.with_name("callout-fixes.json")
# Game units are centimetres, so this is 15 metres. On Ascent each named point's nearest neighbour is 6.8 to 25 metres
# away, about 17 at the median, so the closest pair is nearer than the radius and the nearest point decides.
PLACE_RADIUS = 1500.0
# The closest two Site callouts on the public maps are about 42.7 m apart (Haven).
# Within 30 m, require a clear lead over the next site where those distances can overlap.
SITE_RADIUS = 3000.0
SITE_MARGIN = 1.5


class MapPlace(BaseModel):
    name: str
    region: str = ""
    super_region: str = ""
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
    # A name is moved only from the spot known to be wrong, so a corrected source is left as it is.
    moved = {
        (fix["map"], fix["superRegion"], fix["region"], fix["from"]["x"], fix["from"]["y"]): fix["to"]
        for fix in json.loads(NAME_FIXES.read_text())
    }
    for entry in data["maps"]:
        for c in entry["callouts"]:
            c.update(moved.get((entry["name"], c["superRegion"], c["region"], c["x"], c["y"]), {}))
    return {
        entry["name"].lower(): tuple(
            MapPlace(
                name=place_name(c["region"], c["superRegion"]),
                region=c["region"],
                super_region=c["superRegion"],
                x=c["x"],
                y=c["y"],
            )
            for c in entry["callouts"]
        )
        for entry in data["maps"]
    }


def known_maps() -> list[str]:
    """The names of the maps in the map data, in lower case."""
    return list(_maps())


def places_for_map(map_name: str | None) -> list[MapPlace]:
    """The named places of a map, or none when the map is unknown."""
    return list(_maps().get((map_name or "").strip().lower(), ()))


def nearest_place(places: list[MapPlace], position: Position | None) -> tuple[str | None, PlaceStatus]:
    """The nearest named place within `PLACE_RADIUS`, else why there is none. A use with no position is not on the
    map at all, so that is the reason given even on a map with no named places."""
    if position is None:
        return None, "no_position"
    if not places:
        return None, "no_named_places"
    distance, nearest = min((math.hypot(p.x - position.x, p.y - position.y), p.name) for p in places)
    return (nearest, "named") if distance <= PLACE_RADIUS else (None, "elsewhere")


def plant_site(places: list[MapPlace], position: Position | None) -> tuple[str | None, PlantSiteStatus]:
    """Name the closest site when it is nearby and clearly closer than the other sites."""
    if position is None:
        return None, "no_position"
    sites = sorted(
        (math.hypot(place.x - position.x, place.y - position.y), place_name("Site", place.super_region))
        for place in places
        if place.region == "Site"
    )
    if not sites:
        return None, "no_named_places"
    distance, site = sites[0]
    if distance > SITE_RADIUS:
        return None, "far_from_a_site"
    if any(other != site and away < SITE_MARGIN * distance for away, other in sites[1:]):
        return None, "between_sites"
    return site, "named"


FACED_DEGREES = 20
FACED_RULE = (
    f"The faced place is the nearest other named place within {FACED_DEGREES} degrees either side of where the "
    "player faced. It describes their aim when they used the ability."
)


def faced_place(
    places: list[MapPlace], position: Position | None, direction: Position | None, own_place: str | None
) -> tuple[str | None, Literal["named", "none_that_way", "no_direction", "no_position"]]:
    if position is None:
        return None, "no_position"
    if direction is None or not all(map(math.isfinite, (direction.x, direction.y))) or not (direction.x or direction.y):
        return None, "no_direction"
    aim = math.atan2(direction.y, direction.x)
    nearby = []
    for place in places:
        dx, dy = place.x - position.x, place.y - position.y
        if place.name != own_place and (dx or dy):
            difference = math.remainder(math.atan2(dy, dx) - aim, math.tau)
            if abs(difference) <= math.radians(FACED_DEGREES) + 1e-12:
                nearby.append((math.hypot(dx, dy), place.name))
    return (min(nearby)[1], "named") if nearby else (None, "none_that_way")
