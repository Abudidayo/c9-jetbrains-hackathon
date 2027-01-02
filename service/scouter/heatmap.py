"""Where players were, counted over a grid of the map: positions, kills and deaths.

The feed records a player's position only when something happened (an ability, damage, a spike action), so the
unit is a moment, never a second. Moments use the same corrected round replay and game coordinates as the Replay
map, so the heat agrees with where Replay shows the same players.
"""

from bisect import bisect_right
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Literal, get_args

from .feed import SIDES, RoundData
from .models import (
    GameDetail,
    HeatBounds,
    HeatCell,
    HeatDeath,
    HeatExcludedRound,
    HeatFilters,
    HeatGameScope,
    HeatGrid,
    HeatLayer,
    HeatLayerKind,
    HeatPlayer,
    HeatRule,
    HeatScope,
    HeatStats,
    HeatTeam,
    HeatUnassigned,
    Kill,
    Position,
    Side,
    Spike,
)
from .round_parts import RoundPart, round_part

CELL_SIZE = 400  # Game units, about 4 metres. A map is some 12,000 to 15,000 units across.
LEAD_SECONDS = 2  # Counting starts this long before the barriers drop, as in the prototype.
# The spike action Replay treats as planted (web/src/map/frame.ts), compared in lower case.
PLANT_ACTION = "player-completed-plantbomb"
LAYERS: tuple[HeatLayerKind, ...] = get_args(HeatLayerKind.__value__)
UNITS = {"positions": "moments", "kills": "kills", "deaths": "deaths"}

RULE = HeatRule(
    unit="moments",
    cell_size=CELL_SIZE,
    lead_seconds=LEAD_SECONDS,
    summary=(
        "A moment is one recorded position of a player. The feed records a position only when something happened, "
        "so this counts moments, not seconds. "
        f"Moments count from {LEAD_SECONDS} seconds before the barriers drop. Where each living player is when "
        "counting starts, the last position recorded by then, is their first moment, as the feed does not always "
        "record it again. After that, a position that repeats the player's last moment is not a new moment, even "
        "when the player died and came back in between. Positions recorded while a player is dead are not counted. "
        "A kill or a death is drawn where that player was last recorded at the kill, never after it."
    ),
)

type Cell = tuple[int, int]
type Point = tuple[float, float]
type Extent = tuple[int, int, int, int]  # Lowest and highest cell_x, then lowest and highest cell_y.


class MapMismatch(ValueError):
    """The selected games are not all on one known map, so one grid cannot be built from them."""


def cell_of(position: Position | None) -> Cell | None:
    """The grid cell holding a game position. Cells are exact floor divisions, so negative positions work."""
    if position is None:
        return None
    return int(position.x // CELL_SIZE), int(position.y // CELL_SIZE)


@dataclass(frozen=True, slots=True)
class Reading:
    """One recorded position of a player. A position the feed reports as unknown has a `cell` of None."""

    at: float
    cell: Cell | None
    position: Position | None = field(default=None, kw_only=True)
    # The feed frame it was recorded in, which orders readings and kills within one instant.
    order: int = 0  # zero-ok: a frame number, not a count; readings built without one share the first frame


@dataclass(frozen=True, slots=True)
class Strike:
    """A kill seen from one player's side: when it happened and where that player was last recorded."""

    at: float
    player_id: str
    cell: Cell | None
    death: HeatDeath | None = None


@dataclass(slots=True)
class RoundHeat:
    number: int
    # no_timeline: nothing was recorded. no_player_records: events, but no player of the game's teams was recorded.
    problem: Literal["no_timeline", "times_unusable", "no_player_records"] | None = None
    plant_at: float | None = None
    live_from: float | None = None  # None when the barrier drop was not recorded: no counting window for positions.
    sides: dict[str, str | None] = field(default_factory=dict)
    teams: dict[str, str] = field(default_factory=dict)
    moments: dict[str, list[Reading]] = field(default_factory=dict)  # Inside the counting window only.
    kills: list[Strike] = field(default_factory=list)
    deaths: list[Strike] = field(default_factory=list)


@dataclass(slots=True)
class GameHeat:
    game_id: str
    team_ids: list[str]
    rounds: dict[int, RoundHeat]
    roster: dict[tuple[str, str], tuple[str | None, str | None]]
    map: str | None = None
    extent: Extent | None = None  # Every cell any reading of this game falls in, whatever the filters.


def shared_map(games: Iterable[GameHeat]) -> str:
    """The one map all the games are on. Games on different maps, or on an unknown map, cannot share a grid."""
    maps = {game.map for game in games}
    if None in maps:
        raise MapMismatch("Map not recorded")
    if len(maps) != 1:
        raise MapMismatch("Selected games are on different maps")
    return maps.pop()


def last_reading(series: list[Reading] | None, at: float, order: int) -> Reading | None:
    """The latest reading at or before the feed frame `order` at `at`, or None when there was none yet.

    A reading recorded after the kill in the same instant comes later in the feed, so it is not used."""
    index = bisect_right(series or (), (at, order), key=lambda reading: (reading.at, reading.order))
    return series[index - 1] if series and index else None


@dataclass(frozen=True, slots=True)
class Sighting:
    """A reading with what the moment rule needs: the exact place and whether the player was alive."""

    player_id: str
    reading: Reading
    point: Point | None
    alive: bool


def window_moments(live_from: float, sightings: list[Sighting]) -> dict[str, list[Reading]]:
    """The moments of one round, from sightings in time order.

    Where each living player is when the window opens (their last reading at or before `live_from`) is their first
    moment. The feed reports every player at the barrier drop, but Replay keeps no sample for a reading that changes
    nothing, so that place cannot be left to a later reading. After that, only a change of place is a new moment,
    judged against the player's last moment, so dying and coming back at the same spot adds nothing. A dead player's
    readings are not moments."""
    opens = next((i for i, sighting in enumerate(sightings) if sighting.reading.at > live_from), len(sightings))
    at_start = {sighting.player_id: sighting for sighting in sightings[:opens]}  # The last one of each player wins.
    last_moment: dict[str, Point | None] = {}
    moments: dict[str, list[Reading]] = {}
    for player_id, sighting in at_start.items():
        if sighting.alive:
            last_moment[player_id] = sighting.point
            moments[player_id] = [Reading(live_from, sighting.reading.cell, sighting.reading.order)]
    for sighting in sightings[opens:]:
        if not sighting.alive:
            continue
        if sighting.player_id in last_moment and last_moment[sighting.player_id] == sighting.point:
            continue
        last_moment[sighting.player_id] = sighting.point
        moments.setdefault(sighting.player_id, []).append(sighting.reading)
    return moments


def collect_heat_evidence(detail: GameDetail, rounds: dict[int, RoundData]) -> GameHeat:
    """Read every round once. The result does not depend on any filter, so it is kept per game."""
    game = detail.game
    team_ids = [team.id for team in game.teams]
    sides = {round_.number: {team.team_id: team.side for team in round_.teams} for round_ in detail.rounds or []}
    evidence = GameHeat(game.id, team_ids, {}, {}, game.map)
    extent: Extent | None = None
    for number in sorted(rounds):
        data = rounds[number]
        heat = evidence.rounds[number] = RoundHeat(number, sides=sides.get(number, {}))
        # Sorted by time as Replay shows them. The sort is stable, so the feed order holds within one instant.
        frames = list(data.replay())
        samples = sorted(
            ((sample, order) for order, (frame, _) in enumerate(frames) for sample in frame), key=lambda s: s[0].at
        )
        events = sorted(((e, order) for order, (_, e) in enumerate(frames) if e is not None), key=lambda e: e[0].at)
        for sample, _ in samples:
            if sample.team_id not in team_ids:
                continue
            heat.teams[sample.player_id] = sample.team_id
            name, agent = evidence.roster.get((sample.team_id, sample.player_id), (None, None))
            evidence.roster[sample.team_id, sample.player_id] = (sample.name or name, sample.agent or agent)
        if data.times_unusable:
            heat.problem = "times_unusable"
            continue
        if not data.started_at or not (samples or events):
            heat.problem = "no_timeline"
            continue
        if not heat.teams:
            heat.problem = "no_player_records"  # Its kills and deaths have no team to go on, so they are unassigned.
        if data.barriers_dropped_at is not None:
            heat.live_from = data.barriers_dropped_at.timestamp() - LEAD_SECONDS
        heat.plant_at = next(
            (e.at.timestamp() for e, _ in events if isinstance(e, Spike) and e.action.lower() == PLANT_ACTION),
            None,
        )
        trail: dict[str, list[Reading]] = {}  # Every reading, dead or alive, to place kills and deaths.
        sightings: list[Sighting] = []
        for sample, order in samples:
            if sample.team_id not in team_ids:
                continue
            at = sample.at.timestamp()
            cell = cell_of(sample.position)
            if cell is not None:
                low_x, high_x, low_y, high_y = extent or (cell[0], cell[0], cell[1], cell[1])
                extent = (min(low_x, cell[0]), max(high_x, cell[0]), min(low_y, cell[1]), max(high_y, cell[1]))
            reading = Reading(at, cell, order, position=sample.position)
            trail.setdefault(sample.player_id, []).append(reading)
            point = (sample.position.x, sample.position.y) if sample.position else None
            sightings.append(Sighting(sample.player_id, reading, point, sample.alive is not False))
        if heat.live_from is not None:
            heat.moments = window_moments(heat.live_from, sightings)
        for event, order in events:
            if isinstance(event, Kill):
                at = event.at.timestamp()
                if counts_as_kill(heat, event):
                    killer = last_reading(trail.get(event.killer_id), at, order)
                    heat.kills.append(Strike(at, event.killer_id, killer.cell if killer else None))
                victim = last_reading(trail.get(event.victim_id), at, order)
                death = death_detail(evidence, heat, event, victim)
                heat.deaths.append(Strike(at, event.victim_id, victim.cell if victim else None, death))
    evidence.extent = extent
    return evidence


def counts_as_kill(heat: RoundHeat, event: Kill) -> bool:
    """Teamkills and self-kills are deaths but not kills (D-031). As in Duels, the teams decide: a kill on a teammate is
    a teamkill whatever the feed labels it."""
    killer_team, victim_team = heat.teams.get(event.killer_id), heat.teams.get(event.victim_id)
    return event.label == "kill" and (killer_team is None or killer_team != victim_team)


def death_detail(game: GameHeat, heat: RoundHeat, event: Kill, reading: Reading | None) -> HeatDeath | None:
    if not reading or not reading.position or reading.cell is None:
        return None
    team = heat.teams[event.victim_id]
    victim, victim_agent = game.roster[team, event.victim_id]
    killer_team = heat.teams.get(event.killer_id)
    killer, killer_agent = game.roster[killer_team, event.killer_id] if killer_team is not None else (None, None)
    at = event.at.timestamp()
    drop = heat.live_from + LEAD_SECONDS if heat.live_from is not None else None
    return HeatDeath(
        game_id=game.game_id,
        round_number=heat.number,
        seconds_from_drop=int(at - drop) if drop is not None else None,
        side=heat.sides.get(team),
        part=round_part(at, heat.plant_at),
        team_id=team,
        victim_id=event.victim_id,
        victim=victim,
        victim_agent=victim_agent,
        killer=killer,
        killer_agent=killer_agent,
        label=event.label,
        cell_x=reading.cell[0],
        cell_y=reading.cell[1],
        position=reading.position,
    )


@dataclass(frozen=True, slots=True)
class HeatQuery:
    side: Side | None = None
    part: RoundPart | None = None
    rounds: tuple[int, ...] = ()
    team_id: str | None = None
    player_ids: tuple[str, ...] = ()
    show: tuple[HeatLayerKind, ...] = LAYERS

    def filters(self) -> HeatFilters:
        return HeatFilters(
            side=self.side,
            part=self.part,
            rounds=sorted(self.rounds) or None,
            team_id=self.team_id,
            player_ids=list(self.player_ids) or None,
            show=[kind for kind in LAYERS if kind in self.show],
        )


def unknown_filter(games: Iterable[GameHeat], query: HeatQuery) -> str | None:
    """Say which asked-for team, player or round is in none of the games, or None when all are known."""
    games = list(games)
    if query.team_id is not None and not any(query.team_id in game.team_ids for game in games):
        return "Team not found."
    players = {player_id for game in games for _, player_id in game.roster}
    if not players.issuperset(query.player_ids):
        return "Player not found."
    if query.team_id is not None:
        members = {player_id for game in games for team_id, player_id in game.roster if team_id == query.team_id}
        if not members.issuperset(query.player_ids):
            return "Player not found in this team."
    if not set(query.rounds).issubset({number for game in games for number in game.rounds}):
        return "Round not found."
    return None


type Rounds = dict[str, set[int]]  # Round numbers by game ID.


def scope_of(rounds: Rounds, game_order: list[str]) -> HeatScope:
    """The games, in the order asked for, and the rounds of each that counted. Games with no round are left out."""
    games = [HeatGameScope(game_id=g, round_numbers=sorted(rounds[g])) for g in game_order if rounds.get(g)]
    return HeatScope(games=games, round_count=sum(len(game.round_numbers) for game in games))


@dataclass(slots=True)
class Layer:
    cells: Counter[Cell] = field(default_factory=Counter)
    unplaced: int = 0  # zero-ok: a tally that starts at none counted; layer_result nulls it with no round
    rounds: Rounds = field(default_factory=dict)  # The rounds this layer was counted over.

    def add(self, cell: Cell | None) -> None:
        if cell is None:
            self.unplaced += 1
        else:
            self.cells[cell] += 1

    def count_round(self, game_id: str, number: int) -> None:
        self.rounds.setdefault(game_id, set()).add(number)

    def merge(self, other: Layer) -> None:
        self.cells.update(other.cells)
        self.unplaced += other.unplaced
        for game_id, numbers in other.rounds.items():
            self.rounds.setdefault(game_id, set()).update(numbers)


@dataclass(slots=True)
class Tally:
    layers: dict[str, Layer] = field(default_factory=lambda: {kind: Layer() for kind in LAYERS})

    def rounds(self) -> Rounds:
        """Every round any layer was counted over."""
        rounds: Rounds = {}
        for layer in self.layers.values():
            for game_id, numbers in layer.rounds.items():
                rounds.setdefault(game_id, set()).update(numbers)
        return rounds


def layer_result(kind: str, layer: Layer, game_order: list[str]) -> HeatLayer:
    # A layer with no round behind it is missing. A layer with rounds behind it and nothing recorded is a real zero.
    # Positions can have fewer rounds behind them than kills and deaths: a round with no barrier time counts for those.
    counted = any(layer.rounds.values())
    cells = [HeatCell(cell_x=x, cell_y=y, count=n) for (x, y), n in sorted(layer.cells.items())]
    return HeatLayer(
        unit=UNITS[kind],
        total=sum(layer.cells.values()) if counted else None,
        unplaced=layer.unplaced if counted else None,
        cells=cells,
        counted_over=scope_of(layer.rounds, game_order),
    )


type Exclusion = Literal[
    "times_unusable",
    "no_timeline",
    "no_plant",
    "no_player_records",
    "no_barrier_time",
    "no_barrier_time_positions_only",
]
# Reasons that leave the round out of every layer. The others still count what the round can give.
WHOLE_ROUND = {"times_unusable", "no_timeline", "no_plant", "no_barrier_time"}


def exclusion(heat: RoundHeat, query: HeatQuery) -> Exclusion | None:
    """Why a round is left out of the layers asked for, in whole or in part, or None when it counts in full."""
    if heat.problem in ("no_timeline", "times_unusable"):
        return heat.problem
    if query.part == "after_plant" and heat.plant_at is None:
        return "no_plant"
    if heat.problem == "no_player_records":
        return "no_player_records"  # No player to count it for. Its kills and deaths still add to `unassigned`.
    if heat.live_from is None and "positions" in query.show:
        # Only positions need the counting window. Kills and deaths of the round still count.
        return "no_barrier_time" if query.show == ("positions",) else "no_barrier_time_positions_only"
    return None


def count_heat(games: list[GameHeat], query: HeatQuery) -> HeatStats:
    map_name = shared_map(games)
    wanted = set(query.rounds)
    chosen = set(query.player_ids)
    tallies: dict[tuple[str, str], Tally] = {}
    excluded: list[HeatExcludedRound] = []
    death_details: list[HeatDeath] = []
    # Kills and deaths of a player with no recorded team in the round, by kind, with the rounds they happened in.
    unassigned: Counter[str] = Counter()
    unassigned_rounds: dict[str, Rounds] = {"kills": {}, "deaths": {}}

    for game in games:
        for number, heat in game.rounds.items():
            if wanted and number not in wanted:
                continue
            reason = exclusion(heat, query)
            if reason:
                excluded.append(
                    HeatExcludedRound(game_id=game.game_id, round_number=number, team_id=None, reason=reason)
                )
                if reason in WHOLE_ROUND:
                    continue
            counts_positions = "positions" in query.show and heat.live_from is not None

            admitted: dict[str, str] = {}
            skipped_sides: set[str] = set()
            for player_id, team_id in heat.teams.items():
                if query.team_id not in (None, team_id) or (chosen and player_id not in chosen):
                    continue
                if query.side is not None:
                    side = heat.sides.get(team_id)
                    if side not in SIDES:
                        if team_id not in skipped_sides:
                            skipped_sides.add(team_id)
                            excluded.append(
                                HeatExcludedRound(
                                    game_id=game.game_id,
                                    round_number=number,
                                    team_id=team_id,
                                    reason="side_not_recorded",
                                )
                            )
                        continue
                    if side != query.side:
                        continue
                admitted[player_id] = team_id

            def in_part(at: float, heat: RoundHeat = heat) -> bool:
                return query.part in (None, round_part(at, heat.plant_at))

            for player_id, team_id in admitted.items():
                tally = tallies.setdefault((team_id, player_id), Tally())
                for kind in query.show:
                    if kind != "positions" or counts_positions:
                        tally.layers[kind].count_round(game.game_id, number)
                if counts_positions:
                    positions = tally.layers["positions"]
                    for reading in heat.moments.get(player_id, ()):
                        if in_part(reading.at):
                            positions.add(reading.cell)
            for kind, strikes in (("kills", heat.kills), ("deaths", heat.deaths)):
                if kind not in query.show:  # Not asked for, so not counted, and not part of `unassigned` either.
                    continue
                for strike in strikes:
                    if not in_part(strike.at):
                        continue
                    if strike.player_id in admitted:
                        tallies[admitted[strike.player_id], strike.player_id].layers[kind].add(strike.cell)
                        if strike.death is not None:
                            death_details.append(strike.death)
                    elif strike.player_id not in heat.teams and (not chosen or strike.player_id in chosen):
                        # The player has no recorded team in this round, so no side or team to place it on.
                        unassigned[kind] += 1
                        unassigned_rounds[kind].setdefault(game.game_id, set()).add(number)

    team_order = list(dict.fromkeys(team_id for game in games for team_id in game.team_ids))
    roster: dict[tuple[str, str], tuple[str | None, str | None]] = {}
    for game in games:
        for key, (name, agent) in game.roster.items():
            old_name, old_agent = roster.get(key, (None, None))
            roster[key] = (name or old_name, agent or old_agent)

    game_order = [game.game_id for game in games]
    teams, game_rounds = [], {game_id: set() for game_id in game_order}
    for team_id in team_order:
        if query.team_id not in (None, team_id):
            continue
        members = sorted(player_id for (t, player_id) in roster if t == team_id and (not chosen or player_id in chosen))
        team_tally = Tally()
        players = []
        for player_id in members:
            tally = tallies.get((team_id, player_id), Tally())
            for kind in LAYERS:
                team_tally.layers[kind].merge(tally.layers[kind])
            rounds = tally.rounds()
            for game_id, numbers in rounds.items():
                game_rounds[game_id].update(numbers)
            name, agent = roster[team_id, player_id]
            players.append(
                HeatPlayer(
                    player_id=player_id,
                    team_id=team_id,
                    name=name,
                    agent=agent,
                    counted_over=scope_of(rounds, game_order),
                    **{
                        kind: layer_result(kind, tally.layers[kind], game_order) if kind in query.show else None
                        for kind in LAYERS
                    },
                )
            )
        teams.append(
            HeatTeam(
                team_id=team_id,
                counted_over=scope_of(team_tally.rounds(), game_order),
                players=players,
                **{
                    kind: layer_result(kind, team_tally.layers[kind], game_order) if kind in query.show else None
                    for kind in LAYERS
                },
            )
        )

    return HeatStats(
        game_ids=[game.game_id for game in games],
        map=map_name,
        rule=RULE,
        filters=query.filters(),
        grid=grid_of(games),
        counted_over=HeatScope(  # Every requested game, even one that counted nothing.
            games=[HeatGameScope(game_id=g, round_numbers=sorted(n)) for g, n in game_rounds.items()],
            round_count=sum(len(n) for n in game_rounds.values()),
        ),
        excluded_rounds=excluded,
        unassigned=unassigned.total(),
        unassigned_by_kind=[
            HeatUnassigned(kind=kind, count=unassigned[kind], rounds=scope_of(rounds, game_order))
            for kind, rounds in unassigned_rounds.items()
            if unassigned[kind]
        ],
        teams=teams,
        death_details=death_details,
    )


def grid_of(games: list[GameHeat]) -> HeatGrid:
    """One frame for the selected games: every cell any reading falls in, so it does not move with the filters."""
    extents = [game.extent for game in games if game.extent is not None]
    bounds = None
    if extents:
        bounds = HeatBounds(
            min_x=min(e[0] for e in extents) * CELL_SIZE,
            max_x=(max(e[1] for e in extents) + 1) * CELL_SIZE,
            min_y=min(e[2] for e in extents) * CELL_SIZE,
            max_y=(max(e[3] for e in extents) + 1) * CELL_SIZE,
        )
    return HeatGrid(cell_size=CELL_SIZE, bounds=bounds)
