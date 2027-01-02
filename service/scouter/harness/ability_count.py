"""Ability rows from the Utility panel's evidence."""

from collections import defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, replace
from typing import Literal

from pydantic import Field

from ..abilities import ability_name, catalog_ability
from ..agents import known_agent, name_key
from ..duels import names_a_player
from ..models import AbilityUse, Observation, Position, RoundRef, UsualTime
from ..places import MapPlace, faced_place
from ..round_parts import RoundPart
from ..teams import nonblank_text, plain_text
from ..utility import GameEvidence, PlayerKey, count_utility, usual_time
from .find import exclude
from .results import CountResult, CountRow, DuelCountPlayer, ExcludedRound, RoundMention, Sample

UNKNOWN_PLAYER = "Unknown player"


class CastMention(RoundMention):
    seconds_after_buy_phase: float | None = Field(description="The round did not record when the barriers dropped.")
    player_id: str
    area: str | None = Field(description="No named place was recorded for where the player stood.")
    facing: str | None = Field(description="No named place was recorded in the direction the player faced.")
    cast_position: Position | None = Field(description="No caster position was recorded.")
    cast_direction: Position | None = Field(description="No reliable horizontal cast direction was recorded.")


class PanelPick(Observation):
    """A player's ability as the Utility panel lists it, in the IDs of the records."""

    player_id: str
    agent: str | None = Field(description="The player's agent was not recorded.")
    ability_id: str


class AbilityRow(CountRow):
    subject: str
    agent: str | None = Field(description="The player's agent was not recorded.")
    player_id: str | None = Field(
        description="This row groups players on the same agent. One with no recorded agent has their own row."
    )
    ability: str | None = Field(description="The records do not give this ability a readable name.")
    panel: PanelPick | None = Field(None, description="No player's record holds this ability, so no panel shows it.")
    area: str | None = Field(description="The row does not select a place where the player stood.")
    facing: str | None = Field(description="The row does not select a place the player faced.")
    team_id: str
    on_both_teams: bool = Field(description="Whether the other team also played this agent in a counted game.")
    use_count: int | None = Field(
        description="No round could be counted, or some uses in the counted rounds may or may not belong to this row. "
        "`uncertain_uses` says why for each of those rounds."
    )
    # The rounds that count anyway and also have a use that may be this row's, with the reason the records can't say.
    uncertain_uses: list[ExcludedRound]
    usual_time: UsualTime | None = Field(description="No use had a recorded time after the barriers dropped.")
    time_text: str | None = Field(description="No use had a recorded time after the barriers dropped.")
    uses: list[CastMention]
    players: list[DuelCountPlayer]


class AbilityCount(CountResult):
    part: RoundPart | None = Field(description="The whole round is counted.")
    split_by: Literal["area", "facing"] | None = Field(description="Rows are not split by place.")
    map: str | None = Field(description="No map was needed or no rounds were available on the map.")
    areas: list[str]
    rule: str
    game_players: list[DuelCountPlayer]
    team_names: list[str]


def _clock(seconds: int) -> str:
    return f"{seconds // 60}:{seconds % 60:02}"


def time_text(time: UsualTime, noun: str = "use") -> str:
    start, stop = time.from_seconds, time.to_seconds
    if stop < 0:
        text = f"{-start} seconds" if start == stop else f"between {-start} and {-stop} seconds"
        text += " before the barriers dropped"
    elif start < 0:
        text = f"from {-start} seconds before the barriers dropped to {_clock(stop)} after"
    else:
        text = f"at {_clock(start)}" if start == stop else f"between {_clock(start)} and {_clock(stop)}"
        text += " after the barriers dropped"
    unit = noun if time.uses_timed == 1 else f"{noun}s"
    return f"{text} in {time.uses_in_range} of {time.uses_timed} timed {unit}"


def recorded_names(players: Iterable[DuelCountPlayer]) -> dict[str, str]:
    """Each player's name by ID, from the first game that has one."""
    names: dict[str, str] = {}
    for player in players:
        if name := nonblank_text(player.player_name):
            names.setdefault(player.player_id, name)
    return names


def duel_labels(players: list[DuelCountPlayer], game_ids: set[str]) -> dict[str, str]:
    """Each player's name by ID. A game with no roster, as when none of its rounds could be read, has the player's
    name from the round set's other games. As in kill totals, when two players of these games share a name, the agent
    beside it tells them apart, and a player nothing tells apart has no name."""
    local = [player for player in players if player.game_id in game_ids]
    names = recorded_names([*local, *players])
    namesakes: dict[str, set[str]] = defaultdict(set)
    for player_id in {player.player_id for player in local} & names.keys():
        namesakes[plain_text(names[player_id])].add(player_id)
    agents: dict[str, set[str]] = defaultdict(set)
    for player in local:
        if agent := known_agent(player.agent):
            agents[player.player_id].add(agent)
    labels = {}
    for player_id, name in names.items():
        others = namesakes[plain_text(name)] - {player_id}
        if not others:
            labels[player_id] = name
        elif len(agents[player_id]) == 1 and not any(agents[player_id] & agents[other] for other in others):
            labels[player_id] = f"{name} ({next(iter(agents[player_id]))})"
    return labels


type AgentAbility = tuple[str, str | None, str | None, str]  # team ID, agent, player ID with no agent, ability


def recorded_abilities(games: Iterable[GameEvidence]) -> set[AgentAbility]:
    """The abilities any game records for an agent, held or used in any of its rounds, as on the Utility panel. One
    that no game records is not known to be unused."""
    return {
        (team, known_agent(agent), None if known_agent(agent) else player, name_key(item))
        for game in games
        for team, player, agent in {*game.roster, *game.names}
        for item in game.recorded.get(player, ())
    }


def has_recorded_ability(games: Iterable[GameEvidence], ability: str) -> bool:
    key = name_key(ability)
    return bool(key) and any(
        name_key(item) == key for game in games for items in game.recorded.values() for item in items
    )


def possible_uses(
    evidence: GameEvidence,
    team_id: str,
    agent: str | None,
    players: set[str],
    keys: set[PlayerKey],
    part: RoundPart | None,
    ability: str | None = None,
):
    """Casts that may be the group's, with their reason and whether they identify an ability for this group."""
    excluded = zip(evidence.excluded_casts, evidence.excluded_uses, strict=True)
    for use, left_out in (
        *((use, None) for use in evidence.uses),
        *((use, why.reason) for use, why in excluded),
    ):
        key = name_key(use.ability_id)
        if part not in (None, use.part):
            continue
        if key and ability is not None and key != name_key(ability):
            continue
        if not names_a_player(use.player_id):
            if left_out is None and use.team_id != team_id:
                continue
            reason = "a use of this ability does not say who used it"
            theirs = agent in dict(catalog_ability(use.ability_id))
        elif left_out == "unknown_team":
            # The player it names is in neither team's records, so the ID itself may be wrong.
            reason = "a use of this ability names a player on neither team"
            theirs = agent in dict(catalog_ability(use.ability_id))
        elif left_out == "ambiguous_team" and use.player_id in players:
            reason = "the records put a player who used this ability on more than one team"
            theirs = True
        elif not key and (use.team_id, use.player_id, use.agent) in keys:
            reason = "a use by this player does not say which ability it was"
            theirs = True
        else:
            continue
        yield key, use, reason, theirs


@dataclass
class SeenCast:
    use: AbilityUse
    mention: CastMention
    facing_status: str

    @property
    def ref(self) -> RoundRef:
        return RoundRef(game_id=self.use.game_id, round_number=self.use.round_number)

    def unknown(self, area: str | None, facing: str | None) -> str | None:
        """Why this use may belong to the row though the records don't say so."""
        if (area or facing) and self.use.place_status == "no_position":
            return "a use has no recorded caster position"
        # A known different area already rules out this row.
        if area and area != self.mention.area:
            return None
        if facing and self.facing_status == "no_direction":
            return "a use has no reliable cast direction"
        return None

    def matches(self, area: str | None, facing: str | None) -> bool:
        return (area is None or area == self.mention.area) and (facing is None or facing == self.mention.facing)


def located(use: AbilityUse, places: list[MapPlace]) -> SeenCast:
    facing, status = faced_place(places, use.cast_position, use.cast_direction, use.place)
    return SeenCast(
        use,
        CastMention(
            game_id=use.game_id,
            round_number=use.round_number,
            seconds=use.seconds,
            seconds_after_buy_phase=use.seconds_after_buy_phase,
            player_id=use.player_id,
            area=use.place,
            facing=facing,
            cast_position=use.cast_position,
            cast_direction=use.cast_direction,
        ),
        status,
    )


@dataclass(frozen=True)
class AbilityScope:
    area: str | None
    facing: str | None
    split_by: Literal["area", "facing"] | None
    part: RoundPart | None
    ability: str | None

    def places(self, uses: list[SeenCast]) -> set[tuple[str | None, str | None]]:
        candidates = {
            (
                use.mention.area if self.split_by == "area" else self.area,
                use.mention.facing if self.split_by == "facing" else self.facing,
            )
            for use in uses
            if use.matches(self.area, self.facing)
        }
        named = {
            (area, facing)
            for area, facing in candidates
            if (self.split_by != "area" or area) and (self.split_by != "facing" or facing)
        }
        # With no named place to split it by, an ability keeps its row without the split.
        return named or {(self.area, self.facing)}


def rows_of(
    sample: Sample,
    games: dict[str, GameEvidence],
    players: list[DuelCountPlayer],
    player_names: dict[str, str],
    player_id: str | None,
    ability_agents: dict[str, str],
    recorded: set[AgentAbility],
    kept: dict[tuple[str, str | None, str | None, str | None], set[tuple[str | None, str | None]]],
    scope: AbilityScope,
    places: dict[str, list[MapPlace]],
    check_time: Callable[[], None],
) -> list[AbilityRow]:
    groups = defaultdict(list)
    for member in players:
        agent = known_agent(member.agent)
        # A player without an agent still has their own row.
        groups[member.team_id, agent, member.player_id if player_id or agent is None else None].append(member)

    rows = []
    for (team_id, agent, individual), members in groups.items():
        check_time()
        said = agent if individual is None else player_names.get(individual)
        subject = said or UNKNOWN_PLAYER
        in_games = defaultdict(set)
        for member in members:
            in_games[member.game_id].add(member.player_id)

        records = {}
        for game_id, ids in in_games.items():
            evidence = games[game_id]
            keys = {
                key for key in evidence.played if key[0] == team_id and key[1] in ids and known_agent(key[2]) == agent
            }
            records[game_id] = (evidence, keys)
        names = {}
        used: dict[str, PanelPick] = {}
        held: dict[str, PanelPick] = {}
        unnamed_player = individual if agent is None else None
        if scope.ability is not None and (agent in ability_agents or (agent is None and ability_agents)):
            # A player whose agent was not recorded may have had it.
            names[name_key(scope.ability)] = ability_agents.get(agent) or next(iter(ability_agents.values()))
        elif scope.ability is not None and (team_id, agent, unnamed_player, name_key(scope.ability)) in recorded:
            names[name_key(scope.ability)] = ability_name(agent, scope.ability)
        for evidence, keys in records.values():
            for key in keys:
                for item in sorted(evidence.held.get(key, ())):
                    if scope.ability is None or name_key(item) == name_key(scope.ability):
                        names.setdefault(name_key(item), ability_name(agent, item))
                        held.setdefault(name_key(item), PanelPick(player_id=key[1], agent=key[2], ability_id=item))
            for use in evidence.uses:
                if (use.team_id, use.player_id, use.agent) in keys:
                    if scope.ability is None or name_key(use.ability_id) == name_key(scope.ability):
                        names.setdefault(name_key(use.ability_id), ability_name(agent, use.ability_id))
                        used.setdefault(
                            name_key(use.ability_id),
                            PanelPick(player_id=use.player_id, agent=use.agent, ability_id=use.ability_id),
                        )

        # The rows of the whole result are also in each game and for each opponent, so the games add up to it.
        in_total = {
            name: spots
            for (team, character, player, name), spots in kept.items()
            if (team, character, player) == (team_id, agent, individual)
        }
        for name in in_total.keys() - {None}:
            names.setdefault(name_key(name), name)

        # The uses that may be this row's though the records don't say so, by ability, with the reason. A use with no
        # ability ID, under "", may be of any ability.
        uncertain: dict[str, list[tuple[str, SeenCast]]] = defaultdict(list)
        for game_id, (evidence, keys) in records.items():
            for key, use, reason, theirs in possible_uses(
                evidence, team_id, agent, in_games[game_id], keys, scope.part, scope.ability
            ):
                uncertain[key].append((reason, located(use, places[game_id])))
                if theirs and (key or scope.ability is None):
                    names.setdefault(key, ability_name(agent, use.ability_id))

        # Supply each requested key to Utility even in games where this player had no record of that ability.
        # `recorded` keeps an ability that no game records unknown, not unused.
        tallies = defaultdict(list)
        all_uses = defaultdict(list)
        for game_id, (evidence, keys) in records.items():
            check_time()
            view = replace(
                evidence,
                held={key: items.copy() for key, items in evidence.held.items()},
                uses=[use for use in evidence.uses if names_a_player(use.player_id)],
            )
            for key in keys:
                view.held.setdefault(key, set()).update(names)
            for use in view.uses:
                if (use.team_id, use.player_id, use.agent) in keys:
                    if (ability_key := name_key(use.ability_id)) in names:
                        all_uses[ability_key].append(located(use, places[game_id]))
            for row in count_utility([view], team_id=team_id, part=scope.part).abilities:
                ability_key = name_key(row.ability_id)
                if (row.team_id, row.player_id, row.agent) in keys and ability_key in names:
                    tallies[ability_key].append(row.overall)

        # A player's row names one team. An agent's row doesn't when the other team played the agent too.
        both_teams = {
            game_id
            for game_id, (evidence, _) in records.items()
            for other_team, _, character in (*evidence.roster, *evidence.names)
            if individual is None and other_team != team_id and known_agent(character) == agent
        }
        wanted_refs = {ref for ref in sample.rounds if ref.game_id in in_games}
        for key, name in names.items():
            check_time()
            played = {ref for tally in tallies[key] for ref in tally.rounds_played}
            inventory_missing = {ref for tally in tallies[key] for ref in tally.rounds_unknown}
            utility_used = {ref for tally in tallies[key] for ref in tally.rounds_used}
            uses = [cast for cast in all_uses[key] if cast.ref in utility_used and scope.part in (None, cast.use.part)]
            for area, facing in in_total.get(name) or scope.places(uses):
                found = [cast for cast in uses if cast.matches(area, facing)]
                first = {}
                for cast in sorted(found, key=lambda cast: cast.use.at):
                    first.setdefault(cast.ref, cast.mention.seconds)
                possible = {
                    **{
                        cast.ref: reason
                        for reason, cast in (*(uncertain[""] if key else ()), *uncertain[key])
                        if cast.matches(area, facing) or cast.unknown(area, facing)
                    },
                    **{cast.ref: reason for cast in uses if (reason := cast.unknown(area, facing))},
                }
                # An ability nobody asked for has a row only when the result has a use of it, or may have.
                if not first and not possible and scope.ability is None and name not in in_total:
                    continue
                reasons = {ref: "the player was not recorded in this round" for ref in wanted_refs - played}
                reasons.update({ref: "the player's ability inventory was not recorded" for ref in inventory_missing})
                reasons.update(possible)
                if (team_id, agent, unnamed_player, key) not in recorded:
                    for ref in played:
                        reasons.setdefault(ref, "this ability was not recorded in these rounds")
                over = Sample(
                    rounds=[
                        ref for ref in sample.rounds if ref in wanted_refs and (ref in first or ref not in reasons)
                    ],
                    game_ids=[],
                )
                unsure = [exclude(ref, possible[ref]) for ref in over.rounds if ref in possible]
                typical = usual_time(cast.use._exact_after_buy_phase for cast in found)
                place_label = (f", from {area}" if area else "") + (f", facing {facing}" if facing else "")
                rows.append(
                    AbilityRow(
                        label=f"{subject}, {name or 'an unnamed ability'}{place_label}",
                        # A player with no recorded name has nothing a claim can call them: the ID is never said.
                        names=[said, name, *(place for place in (area, facing) if place)] if said and name else [],
                        count=len(first) if over.round_count else None,
                        out_of=over.round_count,
                        rounds=[
                            RoundMention(game_id=ref.game_id, round_number=ref.round_number, seconds=first[ref])
                            for ref in sample.rounds
                            if ref in first
                        ],
                        left_out=[
                            exclude(ref, reasons[ref]) for ref in sample.rounds if ref in reasons and ref not in first
                        ],
                        sample=over,
                        subject=subject,
                        player_id=individual,
                        agent=agent,
                        ability=name,
                        panel=used.get(key) or held.get(key),
                        area=area,
                        facing=facing,
                        team_id=team_id,
                        on_both_teams=any(ref.game_id in both_teams for ref in over.rounds),
                        use_count=len(found) if over.rounds and not unsure else None,
                        uncertain_uses=unsure,
                        usual_time=typical,
                        time_text=time_text(typical) if typical else None,
                        uses=[cast.mention for cast in found],
                        players=members,
                    )
                )
    # zero-ok: only the order of the rows, where an unknown count goes with the zeros
    return sorted(rows, key=lambda row: (-(row.count or 0), -(row.use_count or 0), row.names, row.label))
