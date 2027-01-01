"""Show a checked fact in the app: the panel it opens, the rounds to jump to and what little homie draws.

Plain code runs these on the rows an answer cites. The model never asks for one, so no place, round or number on
screen passes through it (D-059)."""

import math
from collections.abc import Mapping, Sequence
from typing import Literal

from pydantic import BaseModel, Field

from ..models import Position, RoundRef, Side
from ..places import MapPlace
from ..store import (
    DuelView,
    EconomyChartView,
    HeatChoice,
    HeatMapView,
    MapRegion,
    ReplayMapView,
    RoundMoment,
    SnapshotView,
    UtilityChoice,
    UtilityMapView,
)
from .ability_count import AbilityCount, AbilityRow, CastMention
from .count import DuelRow, EconomyRow, HeatCount, HeatRow
from .draft import Option
from .match_counts import RoundWinRow
from .results import CountResult, CountRow, RoundMention, RoundSet
from .sentences import claim_events
from .spike_count import SpikeRow
from .weapon_count import WeaponRow

# Game units are centimetres. These are only drawing sizes: a ring around a named place, the arrow for the way a player
# faced, and the piece of the map shown around a place.
RING = 900.0
FACING = 700.0
AROUND = 1800.0
# Uses drawn for one fact. The ticks and the panel have the rest.
MAX_USES = 5

# What the maps call the attackers' way in to an area, the closest to it first.
WAYS_IN = ("Main", "Long", "Garage", "Lobby")

type Sides = Mapping[tuple[str, int], Side]
# The layer the Heatmap calls each of its units.
LAYERS = {"moments": "positions", "kills": "kills", "deaths": "deaths"}


class Mark(BaseModel):
    """One thing little homie draws, in game coordinates. A `cast` is where a player stood and the way they faced. A
    `plan` is an idea for the coach's team. Neither is where an ability landed: the records don't have that."""

    shows: Literal["place", "cast", "plan"]
    kind: Literal["Circle", "Arrow", "Text"]
    points: list[Position] = Field(min_length=1, max_length=2)
    label: str | None = None


class RoundTick(RoundMention):
    """A round a fact was counted over, and whether what the fact says happened in it. `seconds` is a recorded
    moment of it to open the round at, not a claim that it was the first."""

    found: bool


class AnswerOption(Option):
    plan: list[Mark] = Field(
        default_factory=list, description="What Show on map draws. Empty when the answer names no place to plan for."
    )


def draw_on_map(marks: Sequence[Mark], casts: Sequence[CastMention] = ()) -> list[Mark]:
    """The marks as they may be drawn. An ability from the data goes only where a player stood when using it."""
    stood = [cast.cast_position for cast in casts if cast.cast_position is not None]
    for mark in marks:
        if mark.shows == "cast" and mark.points[0] not in stood:
            raise ValueError("An ability from the data can only be drawn where the player stood.")
    return list(marks)


def jump_to_round(row: CountRow) -> list[RoundTick]:
    """Every round the row was counted over, in order, with the moment to open the ones its sentence is about."""
    events = claim_events(row) if row.count else []
    first: dict[RoundRef, float | None] = {}
    for event in events:
        ref = RoundRef(game_id=event.game_id, round_number=event.round_number)
        known = first.get(ref)
        times = [seconds for seconds in (known, event.seconds) if seconds is not None]
        first[ref] = min(times) if times else None
    return [
        RoundTick(game_id=ref.game_id, round_number=ref.round_number, seconds=first.get(ref), found=ref in first)
        for ref in row.sample.rounds
    ]


def side_of(
    row_team: str | None, round_set: RoundSet, ticks: list[RoundTick], sides: Sides, open_game_id: str
) -> Side | None:
    """The side of the row's team, for a panel that shows one side at a time. When the rounds are of both sides, it is
    the side in the first round the fact is about, or in the first one counted when it happened in none."""
    if round_set.side is not None:
        if row_team is None or round_set.team_id in (None, row_team):
            return round_set.side
        return "attacker" if round_set.side == "defender" else "defender"
    if row_team is None:
        return None
    here = [tick for tick in ticks if tick.game_id == open_game_id]
    in_order = sorted(here, key=lambda tick: not tick.found)
    return next((side for tick in in_order if (side := sides.get((row_team, tick.round_number)))), None)


def region_around(place: MapPlace | None) -> MapRegion | None:
    if place is None:
        return None
    return MapRegion(x_min=place.x - AROUND, y_min=place.y - AROUND, x_max=place.x + AROUND, y_max=place.y + AROUND)


def place_named(places: Sequence[MapPlace], name: str | None) -> MapPlace | None:
    return next((place for place in places if name is not None and place.name == name), None)


def open_view(
    row: CountRow,
    result: CountResult,
    round_set: RoundSet,
    ticks: list[RoundTick],
    *,
    places: Sequence[MapPlace],
    sides: Sides,
    open_game_id: str,
    coach_team_id: str,
) -> SnapshotView | None:
    """The panel that shows the row, with its filters set, or None when no panel does. Utility can't pick rounds, so it
    shows every round of the side."""
    here = [tick for tick in ticks if tick.game_id == open_game_id]
    start = next((tick for tick in here if tick.found), None)
    # zero-ok: a moment on the round bar, not a count. A round with no recorded time opens at its start.
    moment = RoundMoment(round_number=start.round_number, seconds=max(0.0, start.seconds or 0.0)) if start else None
    team_id = getattr(row, "team_id", None)
    side = side_of(team_id, round_set, ticks, sides, open_game_id)
    if isinstance(result, HeatCount) and isinstance(row, HeatRow) and side is not None:
        narrowed = any(
            value is not None
            for value in (round_set.buy_level, round_set.pistol, round_set.winner, round_set.plant_site)
        )
        others = [game_id for game_id in result.sample.game_ids if game_id != open_game_id]
        return HeatMapView(
            kind="heat_map",
            region=region_around(place_named(places, row.area)),
            drawings=[],
            moment=moment,
            heatmap=HeatChoice(
                team_id=team_id,
                player_id=row.player_id,
                side=side,
                part=result.part,
                kind=LAYERS[result.unit],
                rounds=[tick.round_number for tick in here] if narrowed and not others else None,
                other_games=others,
            ),
        )
    if isinstance(result, AbilityCount) and isinstance(row, AbilityRow) and side is not None and row.panel is not None:
        return UtilityMapView(
            kind="utility_map",
            region=region_around(place_named(places, row.area)),
            drawings=[],
            moment=moment,
            utility=UtilityChoice(
                side=side,
                part=result.part,
                team_id=team_id,
                player_id=row.panel.player_id,
                agent=row.panel.agent,
                ability_id=row.panel.ability_id,
                place=f"named:{row.area}" if row.area else None,
            ),
        )
    if isinstance(row, DuelRow):
        ours = {player.player_id for player in row.players if player.team_id == coach_team_id}
        left, right = sorted(row.player_ids, key=lambda player_id: player_id not in ours)
        return DuelView(kind="duel", row_player_id=left, col_player_id=right, moment=moment)
    if isinstance(row, EconomyRow) or (isinstance(row, WeaponRow) and result.opens_in == "Economy"):
        return EconomyChartView(kind="economy_chart", moment=moment)
    if isinstance(row, (RoundWinRow, SpikeRow)) and moment is not None:
        return ReplayMapView(
            kind="replay_map",
            region=region_around(place_named(places, row.area)) if isinstance(row, SpikeRow) else None,
            drawings=[],
            round_number=moment.round_number,
            seconds=moment.seconds,
        )
    return None


def fact_marks(row: CountRow, places: Sequence[MapPlace], open_game_id: str) -> list[Mark]:
    """What a fact looks like on the map: a ring around its place, or where the player stood and the way they faced."""
    if isinstance(row, AbilityRow):
        uses = [use for use in row.uses if use.game_id == open_game_id and use.cast_position is not None][:MAX_USES]
        marks = []
        for use in uses:
            stood, faced = use.cast_position, use.cast_direction
            length = math.hypot(faced.x, faced.y) if faced else 0.0  # zero-ok: no direction draws a ring, below
            if faced and length:
                tip = Position(x=stood.x + FACING * faced.x / length, y=stood.y + FACING * faced.y / length)
                marks.append(Mark(shows="cast", kind="Arrow", points=[stood, tip]))
            else:
                marks.append(
                    Mark(shows="cast", kind="Circle", points=[stood, Position(x=stood.x + RING / 4, y=stood.y)])
                )
        if uses:
            marks.append(
                Mark(shows="cast", kind="Text", points=[uses[0].cast_position], label=f"{row.subject}: {row.ability}")
            )
        return draw_on_map(marks, uses)
    here = any(ref.game_id == open_game_id for ref in row.rounds)
    if isinstance(row, HeatRow | SpikeRow) and here and (place := place_named(places, row.area)):
        middle = Position(x=place.x, y=place.y)
        return draw_on_map(
            [
                Mark(shows="place", kind="Circle", points=[middle, Position(x=place.x + RING, y=place.y)]),
                Mark(shows="place", kind="Text", points=[middle], label=place.name),
            ]
        )
    return []


def plan_marks(option: Option, target: MapPlace | None, places: Sequence[MapPlace], our_side: Side) -> list[Mark]:
    """An option as a plan for the coach's team: an arrow into the place the answer is about, from the attackers' way in
    to that area, or else from the nearest named place on our half of the map. It says who and which ability, never
    where the ability lands."""
    if target is None:
        return []
    spawns = {place.super_region: place for place in places if place.region == "Spawn"}
    attackers, defenders = spawns.get("Attacker Side"), spawns.get("Defender Side")
    if attackers is None or defenders is None:
        return []
    ours, theirs = (attackers, defenders) if our_side == "attacker" else (defenders, attackers)

    def away(a: MapPlace, b: MapPlace) -> float:
        return math.hypot(a.x - b.x, a.y - b.y)

    before = [place for place in places if place.name != target.name and away(place, ours) < away(target, ours)]
    our_half = [place for place in before if away(place, ours) < away(place, theirs)]
    # Into a way in itself, the next one back has to be on our half: Haven's C Garage is beyond C Long, not before it.
    ways_in = [
        place
        for region in (WAYS_IN if our_side == "attacker" else ())
        for place in (our_half if target.region in WAYS_IN else before)
        if place.super_region == target.super_region and place.region == region
    ]
    start = next(iter(ways_in), None) or min(our_half, key=lambda place: away(place, target), default=None)
    if start is None:
        return []
    from_, to = Position(x=start.x, y=start.y), Position(x=target.x, y=target.y)
    return draw_on_map(
        [
            Mark(shows="plan", kind="Arrow", points=[from_, to]),
            Mark(shows="plan", kind="Text", points=[from_], label=f"Plan: {option.agent}, {option.ability}"),
        ]
    )


def our_side(round_set: RoundSet, coach_team_id: str) -> Side:
    """The side the coach's team plays in the counted rounds. Rounds of both sides are planned for on attack."""
    if round_set.side is None:
        return "attacker"
    if round_set.team_id == coach_team_id:
        return round_set.side
    return "attacker" if round_set.side == "defender" else "defender"
