"""Where and when each ability was used, and the rule that names the part of the round (DECISIONS D-033).

The position of a use is where the player stood when casting. The feed has no landing point, so none is given.
Times are kept unrounded while they are compared and are rounded only when they are put in the response.
"""

import math
from collections import defaultdict
from collections.abc import Callable, Iterable, Set
from dataclasses import dataclass, field
from datetime import datetime
from typing import get_args

from .agents import name_key
from .feed import RoundData
from .models import (
    AbilityUse,
    Cast,
    GameDetail,
    Kill,
    PartRule,
    PartUsage,
    PlaceRule,
    PlaceStatus,
    PlaceUsage,
    RoundRef,
    Side,
    SideUsage,
    Spike,
    Timeline,
    UsualTime,
    UtilityAbility,
    UtilityCount,
    UtilityExcludedRound,
    UtilityExcludedUse,
    UtilityFilters,
    UtilityGameScope,
    UtilityPlayer,
    UtilityScope,
    UtilityStats,
)
from .places import PLACE_RADIUS, nearest_place, places_for_map
from .round_parts import RoundPart, round_part

SIDES: tuple[Side, ...] = get_args(Side.__value__)
PARTS: tuple[RoundPart, ...] = get_args(RoundPart)
PLANT_ACTION = "player-completed-plantbomb"  # Compared in lower case, as the Replay does.

RULE = PartRule(
    parts=list(PARTS),
    plant_event="player-completed-plantBomb",
    summary=(
        "A use is before the plant or after it. A moment at or after the spike is planted is after the plant. "
        "A round with no plant is all before the plant. Times are seconds since the round started, as in the Replay."
    ),
)

PLACE_RULE = PlaceRule(
    radius=PLACE_RADIUS,
    summary=(
        f"A use is at the nearest named place on the map to where the player stood, if one is within "
        f"{PLACE_RADIUS / 100:g} metres, else elsewhere. It is where the player stood, not where it landed."
    ),
)
# Fewer timed uses than this give the range of all of them; more give the middle half.
MIDDLE_HALF_FROM = 4
TIME_STEP = 5

type PlayerKey = tuple[str, str, str | None]  # team ID, player ID, agent
type AbilityKey = tuple[str, str, str | None, str]  # team ID, player ID, agent, ability ID
type SidedRound = tuple[Side | None, RoundRef]


@dataclass
class GameEvidence:
    scope: UtilityGameScope
    names: dict[PlayerKey, str | None] = field(default_factory=dict)
    played: dict[PlayerKey, list[SidedRound]] = field(default_factory=dict)
    without_inventory: dict[PlayerKey, list[SidedRound]] = field(default_factory=dict)
    planted: set[RoundRef] = field(default_factory=set)
    held: dict[PlayerKey, set[str]] = field(default_factory=dict)
    uses: list[AbilityUse] = field(default_factory=list)
    excluded_rounds: list[UtilityExcludedRound] = field(default_factory=list)
    excluded_uses: list[UtilityExcludedUse] = field(default_factory=list)
    roster: dict[PlayerKey, str | None] = field(default_factory=dict)
    team_of: dict[str, str] = field(default_factory=dict)
    ambiguous_players: set[str] = field(default_factory=set)
    # The excluded uses again, with their part and place and no team: where a use was can still say what it isn't.
    excluded_casts: list[AbilityUse] = field(default_factory=list)
    # The abilities each player ID held or used in any round of the game, also in rounds that were not asked for.
    recorded: dict[str, set[str]] = field(default_factory=lambda: defaultdict(set))


def seconds_since(started: datetime, at: datetime) -> float:
    """Exact seconds, for comparing. Use `shown` for the response."""
    return (at - started).total_seconds()


def shown(seconds: float) -> float:
    return round(seconds, 3)


def plant_seconds(events, started: datetime) -> float | None:
    """When the spike was planted, on the Replay's round clock, or None when the round had no plant."""
    for event in events:
        if isinstance(event, Spike) and event.action.lower() == PLANT_ACTION:
            return seconds_since(started, event.at)
    return None


def recorded_side(value: str | None) -> Side | None:
    return value if value in SIDES else None


def actors(event) -> tuple[str | None, ...]:
    """The players an action shows were in the round: the caster, the killer and the one killed, or the player who
    picked up, dropped, planted or defused the spike."""
    if isinstance(event, Cast):
        return (event.player_id,)
    if isinstance(event, Kill):
        return (event.killer_id, event.victim_id)
    if isinstance(event, Spike):
        return (event.player_id,)
    return ()


def sort_key(key: tuple) -> tuple:
    """Order keys by team, player, agent, then ability. A player with no recorded agent comes first."""
    return (key[0], key[1], key[2] or "", *key[3:])


def screen_deployments(timeline: Timeline) -> dict[str, Cast]:
    """Match Replay's screenDeploys before part or place filters can hide the first use of the round."""
    seen = set()
    deployments = {}
    # The timeline orders casts and player reports by time. A later switch-on cannot replace an unlocated deployment.
    for event in timeline.events or []:
        if not isinstance(event, Cast) or event.player_id in seen or name_key(event.ability_id) != "toxicscreen":
            continue
        seen.add(event.player_id)
        if not event.time_recorded or not event.cast_position:
            continue
        earlier = next(
            (p for p in reversed(timeline.players or []) if p.player_id == event.player_id and p.at < event.at), None
        )
        if earlier and any(name_key(a.id) == "toxicscreen" and a.charges == 0 for a in earlier.abilities or []):
            continue
        deployments[event.player_id] = event
    return deployments


def collect_utility_evidence(
    detail: GameDetail,
    rounds: dict[int, RoundData],
    *,
    round_numbers: Set[int] | None = None,
    check_time: Callable[[], None] | None = None,
) -> GameEvidence:
    game = detail.game
    team_ids = {team.id for team in game.teams}
    evidence = GameEvidence(scope=UtilityGameScope(game_id=game.id, round_numbers=[]))
    timelines = {}
    places = places_for_map(game.map)

    # As in Duels, a player seen on two teams anywhere in the game is ambiguous for the whole game. That includes one
    # observation that lists the player on both teams, which the replayed state keeps only one of.
    memberships: dict[str, set[str]] = defaultdict(set)
    game_names: dict[str, str] = {}
    game_agents: dict[str, set[str]] = defaultdict(set)
    for number in sorted(rounds):
        if check_time is not None:
            check_time()
        timeline = rounds[number].timeline(game.id)
        if round_numbers is None or number in round_numbers:
            timelines[number] = timeline
        for player_id, found in rounds[number].reported_teams.items():
            memberships[player_id] |= found
        for sample in timeline.players or []:
            if sample.team_id:
                memberships[sample.player_id].add(sample.team_id)
            if sample.name:
                game_names[sample.player_id] = sample.name
            if sample.agent:
                game_agents[sample.player_id].add(sample.agent)
            if sample.player_id.strip() and sample.team_id in team_ids:
                key = (sample.team_id, sample.player_id, sample.agent)
                evidence.roster[key] = sample.name or evidence.roster.get(key)
            evidence.recorded[sample.player_id].update(ability.id for ability in sample.abilities or [])
        for event in timeline.events or []:
            if isinstance(event, Cast):
                evidence.recorded[event.player_id].add(event.ability_id)
    ambiguous = {player_id for player_id, found in memberships.items() if len(found) > 1}
    team_of = {
        player_id: next(iter(found))
        for player_id, found in memberships.items()
        if len(found) == 1 and next(iter(found)) in team_ids
    }
    evidence.team_of = team_of
    evidence.ambiguous_players = ambiguous
    # A round whose observations do not name a player's agent or name falls back to the one seen in the game.
    agent_in_game = {player_id: next(iter(found)) for player_id, found in game_agents.items() if len(found) == 1}

    for number, timeline in timelines.items():
        if check_time is not None:
            check_time()
        data = rounds[number]
        if timeline.events is None or data.started_at is None or data.times_unusable:
            evidence.excluded_rounds.append(
                UtilityExcludedRound(
                    game_id=game.id,
                    round_number=number,
                    reason="times_unusable" if data.times_unusable else "no_timeline",
                )
            )
            continue
        evidence.scope.round_numbers.append(number)
        here = RoundRef(game_id=game.id, round_number=number)

        names: dict[str, tuple[str | None, str | None]] = {}
        inventories: dict[str, set[str]] = {}
        for sample in timeline.players or []:
            if sample.player_id not in team_of:
                continue
            name, agent = names.get(sample.player_id, (None, None))
            names[sample.player_id] = (sample.name or name, sample.agent or agent)
            inventory = inventories.setdefault(sample.player_id, set())
            if sample.abilities is not None:
                inventory.update(ability.id for ability in sample.abilities)
        for event in timeline.events:
            for player_id in actors(event):
                # As a kill does in Duels, any action proves the player played the round, on their team for the game.
                if player_id in team_of:
                    names.setdefault(player_id, (None, None))
        names = {
            player_id: (name or game_names.get(player_id), agent or agent_in_game.get(player_id))
            for player_id, (name, agent) in names.items()
        }

        started = data.started_at
        planted = plant_seconds(timeline.events, started)
        if planted is not None:
            evidence.planted.add(here)
        barriers_dropped = seconds_since(started, data.barriers_dropped_at) if data.barriers_dropped_at else None

        agent_of = {player_id: agent for player_id, (_, agent) in names.items()}
        for player_id, (name, agent) in names.items():
            key = (team_of[player_id], player_id, agent)
            evidence.names[key] = name or evidence.names.get(key)
            side = recorded_side(data.sides.get(key[0]))
            evidence.played.setdefault(key, []).append((side, here))
            if player_id in data.reported_inventory:
                evidence.held.setdefault(key, set()).update(inventories.get(player_id, set()))
            else:
                evidence.without_inventory.setdefault(key, []).append((side, here))
        for team_id in sorted({team_of[player_id] for player_id in names}):
            if recorded_side(data.sides.get(team_id)) is None:
                evidence.excluded_rounds.append(
                    UtilityExcludedRound(game_id=game.id, round_number=number, reason="no_side", team_id=team_id)
                )

        deployments = screen_deployments(timeline)
        for event in timeline.events:
            if not isinstance(event, Cast):
                continue
            team_id = team_of[event.player_id] if event.player_id in names else None
            seconds = seconds_since(started, event.at)
            after_buy_phase = None if barriers_dropped is None else seconds - barriers_dropped
            place, place_status = nearest_place(places, event.cast_position)
            use = AbilityUse(
                game_id=game.id,
                round_number=number,
                at=event.at,
                seconds=shown(seconds),
                seconds_after_buy_phase=None if after_buy_phase is None else shown(after_buy_phase),
                team_id=team_id or "",
                player_id=event.player_id,
                agent=agent_of.get(event.player_id),
                ability_id=event.ability_id,
                side=recorded_side(data.sides.get(team_id)),
                part=round_part(seconds, planted),
                cast_position=event.cast_position,
                cast_direction=event.cast_direction,
                screen_deploy=deployments.get(event.player_id) is event,
                position_source=event.position_source,
                place=place,
                place_status=place_status,
            )
            use._exact_after_buy_phase = after_buy_phase
            if team_id is None:
                # No known team in this game, or seen on two teams in this game.
                reason = "ambiguous_team" if event.player_id in ambiguous else "unknown_team"
                evidence.excluded_uses.append(
                    UtilityExcludedUse(
                        game_id=game.id,
                        round_number=number,
                        at=event.at,
                        player_id=event.player_id,
                        ability_id=event.ability_id,
                        reason=reason,
                    )
                )
                evidence.excluded_casts.append(use)
                continue
            evidence.uses.append(use)
    return evidence


def rounds_of(uses: Iterable[AbilityUse | UtilityExcludedUse]) -> list[RoundRef]:
    """The rounds these uses happened in, each once, in the order they were counted."""
    return list(dict.fromkeys(RoundRef(game_id=u.game_id, round_number=u.round_number) for u in uses))


def rounds_for_part(part: RoundPart, rounds: list[RoundRef], planted: set[RoundRef]) -> list[RoundRef]:
    """The rounds a part is counted over. Every round has a part before the plant; only a round with a plant has one
    after it, so "after the plant in 4 of 5 rounds" is over the 5 that had a plant."""
    return rounds if part == "before_plant" else [r for r in rounds if r in planted]


def usual_time(times: Iterable[float | None]) -> UsualTime | None:
    """When uses usually happen, from unrounded times after the buy phase (`UsualTime` says how)."""
    times = list(times)
    timed = sorted(t for t in times if t is not None)
    if not timed:
        return None
    if len(timed) < MIDDLE_HALF_FROM:
        low, high, covers = timed[0], timed[-1], "all"
    else:
        low, high = timed[math.ceil(len(timed) / 4) - 1], timed[math.ceil(len(timed) * 3 / 4) - 1]
        covers = "middle_half"
    start, end = math.floor(low / TIME_STEP) * TIME_STEP, math.ceil(high / TIME_STEP) * TIME_STEP
    return UsualTime(
        from_seconds=start,
        to_seconds=end,
        covers=covers,
        uses_timed=len(timed),
        uses_in_range=sum(1 for t in timed if start <= t <= end),
    )


PLACE_ORDER: dict[PlaceStatus, int] = {"named": 0, "elsewhere": 1, "no_position": 2, "no_named_places": 3}


def places_of(uses: list[AbilityUse]) -> list[PlaceUsage]:
    """Uses grouped by place: most rounds first, then most uses, then by name; the uses with no place last."""
    groups: dict[tuple[str, str | None], list[AbilityUse]] = defaultdict(list)
    for use in uses:
        groups[(use.place_status, use.place)].append(use)
    rows = [
        PlaceUsage(place=place, status=status, use_count=len(found), rounds_used=rounds_of(found))
        for (status, place), found in groups.items()
    ]
    return sorted(rows, key=lambda r: (PLACE_ORDER[r.status], -len(r.rounds_used), -r.use_count, r.place or ""))


def count_utility(
    games: Iterable[GameEvidence],
    *,
    side: Side | None = None,
    part: RoundPart | None = None,
    team_id: str | None = None,
    player_id: str | None = None,
    ability: str | None = None,
) -> UtilityStats:
    """Count the uses of the selected games. A filter narrows the uses, not the rounds a player played, except that
    a side narrows the rounds to that side and a part to the rounds that have that part, so "used in X of Y rounds"
    always compares like with like."""
    scopes: list[UtilityGameScope] = []
    excluded_rounds: list[UtilityExcludedRound] = []
    excluded_uses: list[UtilityExcludedUse] = []
    names: dict[PlayerKey, str | None] = {}
    played: dict[PlayerKey, list[SidedRound]] = defaultdict(list)
    without_inventory: dict[PlayerKey, list[SidedRound]] = defaultdict(list)
    planted: set[RoundRef] = set()
    held: dict[PlayerKey, set[str]] = defaultdict(set)
    uses: dict[AbilityKey, list[AbilityUse]] = defaultdict(list)

    for game in games:
        scopes.append(game.scope)
        excluded_rounds.extend(game.excluded_rounds)
        excluded_uses.extend(game.excluded_uses)
        planted |= game.planted
        for key, name in game.names.items():
            names[key] = name or names.get(key)
        for key, found in game.played.items():
            played[key].extend(found)
        for key, found in game.without_inventory.items():
            without_inventory[key].extend(found)
        for key, abilities in game.held.items():
            held[key] |= abilities
        for use in game.uses:
            uses[(use.team_id, use.player_id, use.agent, use.ability_id)].append(use)

    def on_side(found: list[SidedRound], wanted: Side | None) -> list[RoundRef]:
        return [round_ref for recorded, round_ref in found if wanted in (None, recorded)]

    def counted_over(found: list[SidedRound], wanted: Side | None) -> list[RoundRef]:
        rounds = on_side(found, wanted)
        return rounds if part is None else rounds_for_part(part, rounds, planted)

    keys = {key for key in uses} | {(*key, ability_id) for key, abilities in held.items() for ability_id in abilities}
    wanted = sorted(
        (
            key
            for key in keys
            if team_id in (None, key[0]) and player_id in (None, key[1]) and ability in (None, key[3])
        ),
        key=sort_key,
    )
    sides = [wanted_side for wanted_side in SIDES if side in (None, wanted_side)]
    parts = [wanted_part for wanted_part in PARTS if part in (None, wanted_part)]

    abilities = []
    for key in wanted:
        found = [u for u in uses.get(key, []) if side in (None, u.side) and part in (None, u.part)]
        rows = []
        for row_side in sides:
            rounds_played = on_side(played[key[:3]], row_side)
            if not rounds_played:
                continue
            on_row = [u for u in found if u.side == row_side]
            rows.append(
                SideUsage(
                    side=row_side,
                    rounds_played=counted_over(played[key[:3]], row_side),
                    rounds_used=rounds_of(on_row),
                    use_count=len(on_row),
                    parts=[
                        PartUsage(
                            part=row_part,
                            rounds_played=rounds_for_part(row_part, rounds_played, planted),
                            use_count=sum(1 for u in on_row if u.part == row_part),
                            rounds_used=rounds_of(u for u in on_row if u.part == row_part),
                        )
                        for row_part in parts
                    ],
                )
            )
        # The count the screen shows: every side unless one is asked for, and only rounds with a plant after it.
        every_round = on_side(played[key[:3]], side)
        rounds_played = rounds_for_part(part, every_round, planted) if part else every_round
        rounds_used = rounds_of(found)
        # A round with no use and no recorded inventory says nothing about whether it was used.
        no_inventory = set(on_side(without_inventory[key[:3]], side))
        overall = UtilityCount(
            rounds_played=rounds_played,
            rounds_used=rounds_used,
            rounds_unknown=[r for r in rounds_played if r in no_inventory and r not in rounds_used],
            use_count=len(found),
            parts=[
                PartUsage(
                    part=row_part,
                    rounds_played=rounds_for_part(row_part, every_round, planted),
                    use_count=sum(1 for u in found if u.part == row_part),
                    rounds_used=rounds_of(u for u in found if u.part == row_part),
                )
                for row_part in parts
            ],
            usual_time=usual_time(u._exact_after_buy_phase for u in found),
            uses_untimed=sum(1 for u in found if u._exact_after_buy_phase is None),
            places=places_of(found),
        )
        abilities.append(
            UtilityAbility(
                team_id=key[0],
                player_id=key[1],
                agent=key[2],
                ability_id=key[3],
                uses=found,
                sides=rows,
                overall=overall,
            )
        )

    left_out = [u for u in excluded_uses if player_id in (None, u.player_id) and ability in (None, u.ability_id)]
    return UtilityStats(
        rule=RULE,
        place_rule=PLACE_RULE,
        filters=UtilityFilters(side=side, part=part, team_id=team_id, player_id=player_id, ability=ability),
        counted_over=UtilityScope(games=scopes),
        players=[
            UtilityPlayer(
                team_id=key[0],
                player_id=key[1],
                name=names[key],
                agent=key[2],
                rounds_without_inventory=counted_over(without_inventory[key], side),
            )
            for key in sorted(names, key=sort_key)
            if team_id in (None, key[0]) and player_id in (None, key[1])
        ],
        abilities=abilities,
        excluded_rounds=[r for r in excluded_rounds if r.team_id is None or team_id in (None, r.team_id)],
        excluded_uses=left_out,
        excluded_use_rounds=rounds_of(left_out),
    )
