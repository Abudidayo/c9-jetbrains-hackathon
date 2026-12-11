"""Where and when each ability was used, and the rule that names the part of the round (DECISIONS D-033).

The position of a use is where the player stood when casting. The feed has no landing point, so none is given.
"""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import get_args

from .feed import RoundData
from .models import (
    AbilityUse,
    Cast,
    GameDetail,
    PartRule,
    PartUsage,
    RoundRef,
    Side,
    SideUsage,
    Spike,
    UtilityAbility,
    UtilityExcludedRound,
    UtilityExcludedUse,
    UtilityFilters,
    UtilityGameScope,
    UtilityPlayer,
    UtilityScope,
    UtilityStats,
)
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

type PlayerKey = tuple[str, str]  # team ID, player ID
type AbilityKey = tuple[str, str, str]  # team ID, player ID, ability ID


@dataclass
class GameEvidence:
    scope: UtilityGameScope
    players: dict[PlayerKey, UtilityPlayer] = field(default_factory=dict)
    played: dict[PlayerKey, dict[Side | None, list[RoundRef]]] = field(default_factory=dict)
    held: dict[PlayerKey, set[str]] = field(default_factory=dict)
    uses: list[AbilityUse] = field(default_factory=list)
    excluded_rounds: list[UtilityExcludedRound] = field(default_factory=list)
    excluded_uses: list[UtilityExcludedUse] = field(default_factory=list)


def plant_seconds(events, started: datetime) -> float | None:
    """When the spike was planted, on the Replay's round clock, or None when the round had no plant."""
    for event in events:
        if isinstance(event, Spike) and event.action.lower() == PLANT_ACTION:
            return seconds_since(started, event.at)
    return None


def seconds_since(started: datetime, at: datetime) -> float:
    return round((at - started).total_seconds(), 3)


def recorded_side(value: str | None) -> Side | None:
    return value if value in SIDES else None


def collect_utility_evidence(detail: GameDetail, rounds: dict[int, RoundData]) -> GameEvidence:
    game = detail.game
    team_ids = {team.id for team in game.teams}
    evidence = GameEvidence(scope=UtilityGameScope(game_id=game.id, round_numbers=[]))
    for number in sorted(rounds):
        data = rounds[number]
        timeline = data.timeline(game.id)
        if timeline.events is None or data.started_at is None:
            evidence.excluded_rounds.append(
                UtilityExcludedRound(game_id=game.id, round_number=number, reason="no_timeline")
            )
            continue
        evidence.scope.round_numbers.append(number)
        here = RoundRef(game_id=game.id, round_number=number)

        teams: dict[str, set[str]] = defaultdict(set)
        names: dict[str, tuple[str | None, str | None]] = {}
        inventories: dict[str, set[str]] = defaultdict(set)
        for sample in timeline.players or []:
            if sample.team_id not in team_ids:
                continue
            teams[sample.player_id].add(sample.team_id)
            name, agent = names.get(sample.player_id, (None, None))
            names[sample.player_id] = (sample.name or name, sample.agent or agent)
            inventories[sample.player_id].update(ability.id for ability in sample.abilities or [])
        # A player on two teams in one round cannot be placed on a side, so that round is not counted for them.
        team_of = {player_id: next(iter(found)) for player_id, found in teams.items() if len(found) == 1}

        for player_id, team_id in team_of.items():
            key = (team_id, player_id)
            name, agent = names[player_id]
            player = evidence.players.setdefault(
                key, UtilityPlayer(team_id=team_id, player_id=player_id, name=None, agent=None)
            )
            player.name, player.agent = name or player.name, agent or player.agent
            side = recorded_side(data.sides.get(team_id))
            evidence.played.setdefault(key, {}).setdefault(side, []).append(here)
            evidence.held.setdefault(key, set()).update(inventories[player_id])

        started = datetime.fromisoformat(data.started_at)
        planted = plant_seconds(timeline.events, started)
        for event in timeline.events:
            if not isinstance(event, Cast):
                continue
            team_id = team_of.get(event.player_id)
            if team_id is None:
                reason = "ambiguous_team" if len(teams.get(event.player_id, ())) > 1 else "unknown_team"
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
                continue
            seconds = seconds_since(started, event.at)
            evidence.uses.append(
                AbilityUse(
                    game_id=game.id,
                    round_number=number,
                    at=event.at,
                    seconds=seconds,
                    team_id=team_id,
                    player_id=event.player_id,
                    ability_id=event.ability_id,
                    side=recorded_side(data.sides.get(team_id)),
                    part=round_part(seconds, planted),
                    cast_position=event.cast_position,
                    position_source=event.position_source,
                )
            )
    return evidence


def rounds_of(uses: Iterable[AbilityUse]) -> list[RoundRef]:
    """The rounds these uses happened in, each once, in the order they were counted."""
    return list(dict.fromkeys(RoundRef(game_id=u.game_id, round_number=u.round_number) for u in uses))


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
    a side also narrows the rounds to that side, so "used in X of Y rounds" always compares like with like."""
    scopes: list[UtilityGameScope] = []
    excluded_rounds: list[UtilityExcludedRound] = []
    excluded_uses: list[UtilityExcludedUse] = []
    players: dict[PlayerKey, UtilityPlayer] = {}
    played: dict[PlayerKey, dict[Side | None, list[RoundRef]]] = defaultdict(lambda: defaultdict(list))
    held: dict[PlayerKey, set[str]] = defaultdict(set)
    uses: dict[AbilityKey, list[AbilityUse]] = defaultdict(list)

    for game in games:
        scopes.append(game.scope)
        excluded_rounds.extend(game.excluded_rounds)
        excluded_uses.extend(game.excluded_uses)
        for key, player in game.players.items():
            merged = players.setdefault(key, UtilityPlayer(team_id=key[0], player_id=key[1], name=None, agent=None))
            merged.name, merged.agent = player.name or merged.name, player.agent or merged.agent
        for key, by_side in game.played.items():
            for recorded, found in by_side.items():
                played[key][recorded].extend(found)
        for key, abilities in game.held.items():
            held[key] |= abilities
        for use in game.uses:
            uses[(use.team_id, use.player_id, use.ability_id)].append(use)

    keys = {key for key in uses} | {(*key, ability_id) for key, abilities in held.items() for ability_id in abilities}
    wanted = sorted(
        key for key in keys if team_id in (None, key[0]) and player_id in (None, key[1]) and ability in (None, key[2])
    )
    sides = [wanted_side for wanted_side in SIDES if side in (None, wanted_side)]
    parts = [wanted_part for wanted_part in PARTS if part in (None, wanted_part)]

    abilities = []
    for key in wanted:
        found = [u for u in uses.get(key, []) if side in (None, u.side) and part in (None, u.part)]
        rows = []
        for row_side in sides:
            rounds_played = played[key[:2]].get(row_side, [])
            if not rounds_played:
                continue
            on_side = [u for u in found if u.side == row_side]
            rows.append(
                SideUsage(
                    side=row_side,
                    rounds_played=rounds_played,
                    rounds_used=rounds_of(on_side),
                    use_count=len(on_side),
                    parts=[
                        PartUsage(
                            part=row_part,
                            use_count=sum(1 for u in on_side if u.part == row_part),
                            rounds_used=rounds_of(u for u in on_side if u.part == row_part),
                        )
                        for row_part in parts
                    ],
                )
            )
        abilities.append(UtilityAbility(team_id=key[0], player_id=key[1], ability_id=key[2], uses=found, sides=rows))

    return UtilityStats(
        rule=RULE,
        filters=UtilityFilters(side=side, part=part, team_id=team_id, player_id=player_id, ability=ability),
        counted_over=UtilityScope(games=scopes),
        players=[players[key] for key in sorted(players) if team_id in (None, key[0]) and player_id in (None, key[1])],
        abilities=abilities,
        excluded_rounds=excluded_rounds,
        excluded_uses=[
            u for u in excluded_uses if player_id in (None, u.player_id) and ability in (None, u.ability_id)
        ],
    )
