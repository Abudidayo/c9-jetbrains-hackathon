"""Round counts for pairs of team abilities, from the Utility panel's evidence."""

from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import timedelta
from itertools import combinations
from typing import Literal

from pydantic import Field

from ..abilities import ability_name, catalog_ability
from ..agents import name_key
from ..duels import names_a_player
from ..models import AbilityUse, Observation, RoundRef
from ..round_parts import RoundPart
from ..utility import GameEvidence
from .ability_count import (
    UNKNOWN_PLAYER,
    AgentAbility,
    has_recorded_ability,
    known_agent,
    possible_uses,
    recorded_abilities,
    recorded_names,
)
from .find import exclude
from .results import CountResult, CountRow, DuelCountPlayer, ExcludedRound, RoundMention, Sample


class PairAbility(Observation):
    agent: str | None = Field(description="The player's agent was not recorded.")
    player_id: str | None = Field(description="The records name the agent or do not identify the caster.")
    ability: str | None = Field(description="The records do not give this ability a readable name.")


class AbilityPairRow(CountRow):
    team_id: str
    order: Literal["either", "then"]
    first: PairAbility
    second: PairAbility


class AbilityOrderCount(CountResult):
    part: RoundPart | None = Field(description="The whole round is counted.")
    within_seconds: int
    # The rounds where a pair or an order that has no row may have been used all the same, with what the records lack.
    unlisted: list[ExcludedRound]
    rule: str
    game_players: list[DuelCountPlayer]
    team_names: list[str]


type Group = tuple[str, str | None, str | None]  # team ID, agent, or player ID when the agent is missing
type Uses = list[tuple[AbilityUse, str | None]]
type PairKey = tuple[Literal["either", "then"], AgentAbility, AgentAbility]
SAME_MOMENT = "the two were used at the same recorded moment, so their order is not known"
NOT_RECORDED = "the player was not recorded in this round"
NO_INVENTORY = "the player's ability inventory was not recorded"
NO_ABILITY = "this ability was not recorded in these rounds"


@dataclass
class GroupRounds:
    played: set[int] = field(default_factory=set)
    without_inventory: set[int] = field(default_factory=set)
    known: dict[tuple[str, int], Uses] = field(default_factory=lambda: defaultdict(list))
    possible: dict[tuple[str, int], Uses] = field(default_factory=lambda: defaultdict(list))

    def uses(self, key: str, number: int, *, wildcard: bool) -> Uses:
        known = self.known.get((key, number), [])
        possible = self.possible.get((key, number), [])
        if key and wildcard:
            return [*known, *possible, *self.possible.get(("", number), ())]
        return known + possible


@dataclass
class PairRounds:
    counted: dict[RoundRef, float] = field(default_factory=dict)
    left_out: dict[RoundRef, str] = field(default_factory=dict)
    over: list[RoundRef] = field(default_factory=list)
    show: bool = False


def _groups(
    games: dict[str, GameEvidence],
    roster: list[DuelCountPlayer],
    part: RoundPart | None,
    refs: dict[str, list[RoundRef]],
    check_time: Callable[[], None],
):
    members: dict[tuple[str, Group], set[str]] = defaultdict(set)
    subjects: dict[Group, str] = {}
    player_names = recorded_names(roster)
    for player in roster:
        check_time()
        group = player.team_id, player.agent, None if player.agent else player.player_id
        members[player.game_id, group].add(player.player_id)
        subjects[group] = player.agent or player_names.get(player.player_id, UNKNOWN_PLAYER)

    names: dict[AgentAbility, str | None] = {}
    by_game: dict[str, dict[Group, GroupRounds]] = defaultdict(dict)
    for (game_id, group), ids in members.items():
        check_time()
        team, agent, _ = group
        game = games[game_id]
        rounds = by_game[game_id][group] = GroupRounds()
        keys = {
            key
            for key in {*game.roster, *game.names}
            if key[0] == team and key[1] in ids and known_agent(key[2]) == agent
        }
        for key in keys:
            rounds.played.update(ref.round_number for _, ref in game.played.get(key, ()))
            rounds.without_inventory.update(ref.round_number for _, ref in game.without_inventory.get(key, ()))
            for item in sorted(game.held.get(key, ())):
                names.setdefault((*group, name_key(item)), ability_name(agent, item))
        for use in game.uses:
            check_time()
            if (use.team_id, use.player_id, use.agent) in keys and names_a_player(use.player_id):
                item = name_key(use.ability_id)
                names.setdefault((*group, item), ability_name(agent, use.ability_id))
                if item and part in (None, use.part):
                    rounds.known[item, use.round_number].append((use, None))
        for item, use, reason, theirs in possible_uses(game, team, agent, ids, keys, part):
            check_time()
            rounds.possible[item, use.round_number].append((use, reason))
            if theirs:
                names.setdefault((*group, item), ability_name(agent, use.ability_id))
            elif not item:
                # With no known caster or ability, a use can only be an anonymous half of a pair.
                anonymous = team, None, None
                unknown = by_game[game_id].setdefault(anonymous, GroupRounds())
                casts = unknown.possible["", use.round_number]
                if not any(cast is use for cast, _ in casts):
                    casts.append((use, reason))
                unknown.played.update(ref.round_number for ref in refs.get(game_id, ()))
                subjects.setdefault(anonymous, UNKNOWN_PLAYER)
                names.setdefault((*anonymous, ""), None)
    return by_game, names, subjects


def _fits(first: Uses, second: Uses, window: timedelta):
    """The first known pair and any uncertain pairs, for either order and both directions."""
    known = [None, None, None]
    possible = [None, None, None]
    tied = False
    for a, why_a in first:
        for b, why_b in second:
            if a is b or abs(delta := b.at - a.at) > window:
                continue
            earlier, later = (a, b) if delta >= timedelta(0) else (b, a)
            directions = (0, 1) if a.at < b.at else (0, 2) if b.at < a.at else (0,)
            if why_a or why_b:
                # Either may have been first when the two are at the same moment.
                for index in directions if len(directions) > 1 else (0, 1, 2):
                    if possible[index] is None:
                        possible[index] = (why_a, why_b)
            else:
                tied |= len(directions) == 1
                for index in directions:
                    best = known[index]
                    if best is None or (earlier.at, later.at) < (best[0].at, best[1].at):
                        known[index] = (earlier, later)
    return known, possible, tied


def _count_pair(
    refs: list[RoundRef],
    first: GroupRounds,
    second: GroupRounds,
    a: AgentAbility,
    b: AgentAbility,
    recorded: set[AgentAbility],
    subjects: dict[Group, str],
    phrases: dict[AgentAbility, str],
    window: timedelta,
    check_time: Callable[[], None],
) -> tuple[PairRounds, PairRounds, PairRounds]:
    rows = PairRounds(), PairRounds(), PairRounds()
    unrecorded = next((f"{phrases[key]}: {NO_ABILITY}" for key in (a, b) if key[-1] and key not in recorded), None)
    missing_first = f"{subjects[a[:3]]}: {NOT_RECORDED}"
    missing_second = f"{subjects[b[:3]]}: {NOT_RECORDED}"
    for ref in refs:
        check_time()
        number = ref.round_number
        uses_a = first.uses(a[-1], number, wildcard=True)
        uses_b = second.uses(b[-1], number, wildcard=True)
        if uses_a and uses_b:
            known, possible, tied = _fits(uses_a, uses_b, window)
            # A cast with no ability ID can make an existing row uncertain. Only identified casts (or an
            # explicitly unnamed half) can bring a row into the result.
            _, visible, visible_tie = (
                _fits(first.uses(a[-1], number, wildcard=False), second.uses(b[-1], number, wildcard=False), window)
                if (a[-1] and ("", number) in first.possible) or (b[-1] and ("", number) in second.possible)
                else (known, possible, tied)
            )
        else:
            known = possible = visible = (None, None, None)
            tied = visible_tie = False
        absent = (
            missing_first if number not in first.played else missing_second if number not in second.played else None
        )
        # A known use doesn't rule out another one, nearer to the other ability, that the records don't have.
        missing_a = number in first.without_inventory
        missing_b = number in second.without_inventory
        inventory = None
        if missing_a and (uses_b or missing_b):
            inventory = f"{phrases[a]}: {NO_INVENTORY}"
        elif missing_b and uses_a:
            inventory = f"{phrases[b]}: {NO_INVENTORY}"

        for index, row in enumerate(rows):
            hit = known[index]
            row.show |= hit is not None or visible[index] is not None or (index != 0 and visible_tie)
            if hit is not None:
                row.counted[ref] = hit[0].seconds
                row.over.append(ref)
                continue
            reason = absent
            if reason is None and (uncertain := possible[index]) is not None:
                reason = " / ".join(f"{phrases[key]}: {why}" for key, why in zip((a, b), uncertain, strict=True) if why)
            reason = reason or inventory or unrecorded or (SAME_MOMENT if index and tied else None)
            if reason is None:
                row.over.append(ref)
            else:
                row.left_out[ref] = reason
    return rows


def _rounds_lacking(
    refs: dict[str, list[RoundRef]],
    groups: dict[str, dict[Group, GroupRounds]],
    subjects: dict[Group, str],
    asked: list[AgentAbility] | None,
    check_time: Callable[[], None],
) -> dict[RoundRef, str]:
    """The rounds where a player's missing records may hide a pair, of an ability asked about when there is one. The
    records may never show the ability they miss, and then no row can say so."""
    lacking: dict[RoundRef, str] = {}
    for game_id, here in groups.items():
        for ref in refs[game_id]:
            check_time()
            number = ref.round_number
            missing = {
                group: NO_INVENTORY if number in rounds.played else NOT_RECORDED
                for group, rounds in here.items()
                if number not in rounds.played or number in rounds.without_inventory
            }
            may_pair = asked is None or any(
                key[:3] in missing or here[key[:3]].uses(key[-1], number, wildcard=True)
                for key in asked
                if key[:3] in here
            )
            if missing and may_pair:
                group, why = next(iter(missing.items()))
                lacking[ref] = f"{subjects[group]}: {why}"
    return lacking


def pair_rows(
    sample: Sample,
    games: dict[str, GameEvidence],
    roster: list[DuelCountPlayer],
    team_labels: dict[str, str],
    ability: str | None,
    with_ability: str | None,
    within_seconds: int,
    part: RoundPart | None,
    unread: bool,
    check_time: Callable[[], None],
) -> tuple[Callable[[list[str], Sample], list[CountRow]], list[ExcludedRound]]:
    refs: dict[str, list[RoundRef]] = defaultdict(list)
    for ref in sample.rounds:
        refs[ref.game_id].append(ref)
    groups, names, subjects = _groups(games, roster, part, refs, check_time)
    recorded = recorded_abilities(games.values())
    for key in sorted(recorded, key=lambda key: tuple(piece or "" for piece in key)):
        check_time()
        if key[:3] in subjects and key[-1]:
            names.setdefault(key, ability_name(key[1], key[-1]))

    wanted = {name_key(selector) for selector in (ability, with_ability) if selector is not None}
    eligible: list[AgentAbility] = []
    for selector in (ability, with_ability):
        if selector is None:
            continue
        agents = dict(catalog_ability(selector))
        key = name_key(selector)
        if not agents and not has_recorded_ability(games.values(), selector) and not unread:
            raise ValueError(f"No ability matches {selector!r}. Leave it out, or take a name from agent_abilities.")
        eligible = []
        for team, agent, player in subjects:
            if (
                agent in agents
                or (agent is None and player is not None and agents)
                or (team, agent, player, key) in recorded
            ):
                eligible.append((team, agent, player, key))
                names[(team, agent, player, key)] = agents.get(agent) or (
                    next(iter(agents.values())) if agents and agent is None else ability_name(agent, selector)
                )
        if roster and not eligible and not unread:
            raise ValueError(f"No player this would count was recorded on an agent with {selector!r} in these games.")

    phrases = {key: f"{subjects[key[:3]]}'s {name or 'unnamed ability'}" for key, name in names.items()}
    sides = {key: PairAbility(agent=key[1], player_id=key[2], ability=name) for key, name in names.items()}
    window = timedelta(seconds=within_seconds)
    unit = "second" if within_seconds == 1 else "seconds"
    results: dict[PairKey, dict[str, PairRounds]] = {}
    kept: set[PairKey] = set()
    keys = sorted(names, key=lambda key: (phrases[key].casefold(), phrases[key], tuple(piece or "" for piece in key)))
    for a, b in combinations(keys, 2):
        check_time()
        if a[0] != b[0] or (a[-1] and a[-1] == b[-1]) or (wanted and not wanted <= {a[-1], b[-1]}):
            continue
        orders: tuple[PairKey, ...] = (("either", a, b), ("then", a, b), ("then", b, a))
        for game_id, here in groups.items():
            if a[:3] not in here or b[:3] not in here:
                continue
            rows = _count_pair(
                refs[game_id], here[a[:3]], here[b[:3]], a, b, recorded, subjects, phrases, window, check_time
            )
            for key, row in zip(orders, rows, strict=True):
                results.setdefault(key, {})[game_id] = row
                if with_ability is not None or row.show:
                    kept.add(key)
    if with_ability is not None and roster and not kept and not unread:
        raise ValueError(f"No game here has both {ability!r} and {with_ability!r} on the team this would count.")

    # Every pair of the two abilities asked for has a row.
    unlisted: dict[RoundRef, str] = {}
    if with_ability is None:
        unlisted = _rounds_lacking(refs, groups, subjects, None if ability is None else eligible, check_time)
    for key, by_game in results.items():
        if key not in kept:
            for row in by_game.values():
                for ref, reason in row.left_out.items():
                    unlisted.setdefault(ref, reason)

    def rows_for(game_ids: list[str], scope: Sample) -> list[CountRow]:
        rows = []
        for order, a, b in results:
            if (order, a, b) not in kept:
                continue
            check_time()
            found = [results[order, a, b][game_id] for game_id in game_ids if game_id in results[order, a, b]]
            if not found:
                continue
            over = Sample(rounds=[ref for row in found for ref in row.over], game_ids=[])
            counted = {ref: seconds for row in found for ref, seconds in row.counted.items()}
            reasons = {ref: reason for row in found for ref, reason in row.left_out.items()}
            join = " and " if order == "either" else ", then "
            # Without "of each other", "within 5 seconds after the plant" would say when in the round the two were used.
            phrase = f"{phrases[a]}{join}{phrases[b]} within {within_seconds} {unit} of each other"
            label = team_labels[a[0]]
            row = AbilityPairRow(
                label=f"{label}, {phrase}",
                # A player with no recorded name has nothing a claim can call them: the ID is never said.
                names=[label, phrase]
                if all(names[key] and subjects[key[:3]] != UNKNOWN_PLAYER for key in (a, b))
                else [],
                count=len(counted) if over.round_count else None,
                out_of=over.round_count,
                rounds=[
                    RoundMention(game_id=ref.game_id, round_number=ref.round_number, seconds=counted[ref])
                    for ref in scope.rounds
                    if ref in counted
                ],
                left_out=[exclude(ref, reasons[ref]) for ref in scope.rounds if ref in reasons],
                sample=over,
                team_id=a[0],
                first=sides[a],
                second=sides[b],
                order=order,
            )
            # Rank equal counts by the pair's names, keeping either order first within the pair.
            pair_names = tuple(sorted((phrases[a].casefold(), phrases[b].casefold())))
            rows.append(((-len(counted), label, pair_names, order, phrase), row))
        return [row for _, row in sorted(rows, key=lambda item: item[0])]

    return rows_for, [exclude(ref, unlisted[ref]) for ref in sample.rounds if ref in unlisted]
