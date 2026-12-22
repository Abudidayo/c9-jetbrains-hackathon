"""Rounds that look like the open one, and what the other side did in them (assistant-harness.md, sections 5 and 6).

A round looks like another by recorded facts alone: the side, the abilities that side used while standing in the area
and when, and how many of its players were recorded there."""

from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from math import ceil

from ..abilities import ability_name
from ..agents import name_key
from ..heatmap import LEAD_SECONDS, GameHeat, collect_heat_evidence
from ..models import RoundRef, Side, Spike
from ..places import MapPlace, places_for_map
from ..round_parts import RoundPart, round_part
from ..teams import map_key, nonblank_text
from ..utility import PLANT_ACTION, GameEvidence, collect_utility_evidence, recorded_side
from .ability_count import AbilityRow, known_agent
from .count import HEAT_PART_LABELS, HEAT_ROUND_REASONS, CountTools, heat_area, mention
from .find import (
    FindTools,
    SideQuery,
    exclude,
    round_ending,
    round_team,
    side_label,
    side_value,
    spike_was_planted,
    unsure_end,
)
from .results import CountResult, CountRow, ExcludedGame, GameSet, RoundSet, Sample

# A team starts the same play a little earlier or later each round. The three below are starting values, not yet checked
# on real games.
NEAR_SECONDS = 10
# Half of the abilities still shows the same play when a player died early or kept one back.
SAME_ABILITIES = 0.5
# One player more or fewer is still the same play, as the records only have a player where something happened.
PLAYER_DIFFERENCE = 1
TEAM_SIZE = 5
# The most used abilities each count lists, so a team's rows fit in the 15 the model sees.
MAX_ABILITIES = 6

OPEN_ROUND = "the open round itself"
NOT_ALIKE = "not like the open round"
ENDINGS = {
    "eliminated": "by elimination",
    "defused": "with a defuse",
    "exploded": "when the spike exploded",
    "time ran out": "when time ran out",
    "surrendered": "by surrender",
}


class ResponseRow(CountRow):
    team_id: str


class ResponseCount(CountResult):
    rule: str
    team_names: list[str]


@dataclass
class Seen:
    """What the records show of one side in an area in one part of a round."""

    abilities: dict[str, list[float]] = field(default_factory=lambda: defaultdict(list))
    names: dict[str, str] = field(default_factory=dict)
    # Uses that may belong here: the ability and time as far as they are known, and why the records can't say.
    unsure: list[tuple[str | None, float | None, str]] = field(default_factory=list)
    players: int = 0  # zero-ok: a tally of recorded players, and `unplaced` has the ones with no place
    unplaced: int = 0  # zero-ok: a tally of players recorded with no place


def _near(first: float, second: float | None) -> bool:
    return second is None or abs(first - second) <= NEAR_SECONDS


def _players_allowed(setup: Seen) -> tuple[int, int]:
    """The fewest and most players a round like this has there. A play with someone there is not like an empty area, and
    a player whose place wasn't recorded may have been there too."""
    most = setup.players + setup.unplaced
    return max(min(setup.players, 1), setup.players - PLAYER_DIFFERENCE), min(
        most + PLAYER_DIFFERENCE, max(most, TEAM_SIZE)
    )


def why_unlike(setup: Seen, other: Seen) -> str | None:
    """None when the round looks like the setup, NOT_ALIKE when it doesn't, or what is missing to tell."""
    missing = None
    needed = ceil(len(setup.abilities) * SAME_ABILITIES)
    found, maybe = 0, []
    for key, times in setup.abilities.items():
        if any(_near(time, at) for time in times for at in other.abilities.get(key, ())):
            found += 1
        elif reason := next(
            (why for name, at, why in other.unsure if name in (None, key) and any(_near(time, at) for time in times)),
            None,
        ):
            maybe.append(reason)
    if found < needed:
        if found + len(maybe) < needed:
            return NOT_ALIKE
        missing = maybe[0]
    fewest, most = _players_allowed(setup)
    if other.players > most or other.players + other.unplaced < fewest:
        return NOT_ALIKE
    if other.players < fewest or other.players + other.unplaced > most:
        missing = missing or "some moments have no recorded place"
    return missing


def _listed(names: list[str]) -> str:
    return " and ".join(filter(None, (", ".join(names[:-1]), names[-1])))


class SimilarTools:
    def __init__(self, find: FindTools, counts: CountTools):
        self.find = find
        self.counts = counts
        self._games: dict[str, tuple[GameEvidence, GameHeat]] = {}

    def _evidence(self, game_id: str) -> tuple[GameEvidence, GameHeat]:
        if game_id not in self._games:
            (detail, rounds), _ = self.find.read(game_id)
            uses = collect_utility_evidence(detail, rounds, check_time=self.find.check_time)
            self._games[game_id] = uses, collect_heat_evidence(detail, rounds)
            self.find.check_time()
        return self._games[game_id]

    def _seen(self, ref: RoundRef, team_id: str, area: str, part: RoundPart, places: list[MapPlace]) -> Seen | str:
        """What the team did in the area, or why the records can't say."""
        uses, game_heat = self._evidence(ref.game_id)
        heat = game_heat.rounds.get(ref.round_number)
        if heat is None or heat.problem:
            return HEAT_ROUND_REASONS[heat.problem if heat else "no_timeline"]
        if heat.live_from is None:
            return HEAT_ROUND_REASONS["no_barrier_time"]
        members = [player_id for player_id, found in heat.teams.items() if found == team_id]
        if not members:
            return "no player of the team was recorded in this round"
        zero = heat.live_from + LEAD_SECONDS
        if part == "after_plant":
            if heat.plant_at is None:
                return HEAT_ROUND_REASONS["no_plant"]
            zero = heat.plant_at
        seen = Seen()

        def here(use) -> bool:
            return use.round_number == ref.round_number and use.part == part

        # What was set up before the barriers dropped is there when they do, whenever in the buy phase it was used.
        def seconds(use) -> float:
            return max(0.0, use.at.timestamp() - zero)

        used = set()
        for use in uses.uses:
            if not here(use) or use.team_id != team_id:
                continue
            key = name_key(use.ability_id)
            used.add((use.player_id, key))
            if use.place_status == "no_position":
                seen.unsure.append((key or None, seconds(use), "a use has no recorded caster position"))
            elif use.place == area and not key:
                seen.unsure.append((None, seconds(use), "a use does not say which ability it was"))
            elif use.place == area:
                seen.abilities[key].append(seconds(use))
                seen.names[key] = ability_name(known_agent(use.agent), use.ability_id) or "an unnamed ability"
        for use in uses.excluded_casts:
            if here(use) and (use.place == area or use.place_status == "no_position"):
                key = name_key(use.ability_id) or None
                seen.unsure.append((key, seconds(use), "a use does not say which team used it"))
        # With no use and no inventory, the records don't show whether a player used what they have in other rounds.
        for (team, player_id, _), rounds in uses.without_inventory.items():
            if team == team_id and any(found == ref for _, found in rounds):
                for key in {name_key(item) for item in uses.recorded.get(player_id, ())}:
                    if (player_id, key) not in used:
                        seen.unsure.append((key, None, "a player's ability inventory was not recorded"))
        for player_id in members:
            cells = {
                moment.cell
                for moment in heat.moments.get(player_id, ())
                if round_part(moment.at, heat.plant_at) == part
            }
            if any(cell is not None and heat_area(cell, places) == area for cell in cells):
                seen.players += 1
            elif None in cells:
                seen.unplaced += 1
        return seen

    def find_similar_rounds(
        self,
        name: str,
        game_set: GameSet,
        /,
        *,
        team: str,
        side: SideQuery,
        round_number: int,
        area: str,
        part: RoundPart = "before_plant",
    ) -> RoundSet:
        """The rounds in which this team, on this side, faced what the open game's round shows in the area. Each
        responding team has its own round set, so no count blends two teams."""
        chosen = side_value(side)
        facing: Side = "attacker" if chosen == "defender" else "defender"
        open_id = self.find.open_game_id
        open_game = self.find.source.entries[open_id].game
        places = [place for place in places_for_map(open_game.map) if place.name.strip()]
        if area not in {place.name for place in places}:
            raise ValueError(f"{area} is not a named place on {open_game.map or 'this map'}.")
        setup, label = self._setup(open_id, round_number, facing, area, part, places)
        matches_team = self.find.team_matcher(team)
        refs, excluded, problems = [], [], list(game_set.unavailable_games)
        team_id, display = None, team
        for row in game_set.games:
            self.find.check_time()
            game = self.find.source.entries[row.label.game_id].game
            matches = [(found, matches_team(found, game)) for found in game.teams]
            selected = next((found for found, same in matches if same and nonblank_text(found.id)), None)
            if selected is None:
                if any(same is None for _, same in matches):
                    problems.append(ExcludedGame(label=row.label, reason="team not recorded"))
                continue
            others = [found for found in game.teams if found is not selected]
            if team_id is None:
                team_id, display = selected.id, self.find.team_label(selected)
            if map_key(game.map) != map_key(open_game.map):
                problems.append(ExcludedGame(label=row.label, reason="the game is not known to be on the open map"))
                continue
            if len(others) != 1 or not nonblank_text(others[0].id) or others[0].id == selected.id:
                problems.append(ExcludedGame(label=row.label, reason="the game does not record one other team"))
                continue
            replay, problem = self.find.read(row.label.game_id)
            if problem:
                problems.append(ExcludedGame(label=row.label, reason=problem))
            records = {record.number: record for record in replay[0].rounds or []} if replay else {}
            for ref in row.rounds or []:
                self.find.check_time()
                if (ref.game_id, ref.round_number) == (open_id, round_number):
                    excluded.append(exclude(ref, OPEN_ROUND))
                    continue
                record = records.get(ref.round_number)
                if record is None or ref.round_number not in replay[1]:
                    excluded.append(exclude(ref, problem or "round records not available"))
                    continue
                ours, theirs = (round_team(record, found) for found in (selected, others[0]))
                sides = [recorded_side(found.side) if found else None for found in (ours, theirs)]
                if sides[0] not in (None, chosen) or sides[1] not in (None, facing):
                    excluded.append(exclude(ref, "different side"))
                    continue
                if None in sides:
                    excluded.append(exclude(ref, "side not recorded"))
                    continue
                reason = self._no_plant(record, replay[1][ref.round_number], ref) if part == "after_plant" else None
                if reason is None:
                    other = self._seen(ref, others[0].id, area, part, places)
                    reason = other if isinstance(other, str) else why_unlike(setup, other)
                if reason is None:
                    refs.append(ref)
                else:
                    excluded.append(exclude(ref, reason))
        sample = Sample(rounds=refs, game_ids=[])
        return RoundSet(
            name=name,
            game_set=game_set.name,
            definition=f"{display} on {side_label(chosen)}, in rounds with {label}",
            team_id=team_id,
            team_label=display if team_id else None,
            side=chosen,
            like=self._like(setup, round_number, facing, area, part),
            rounds=sample.rounds,
            excluded_rounds=excluded,
            unavailable_games=problems,
            sample=sample,
        )

    def _setup(
        self, game_id: str, number: int, side: Side, area: str, part: RoundPart, places: list[MapPlace]
    ) -> tuple[Seen, str]:
        replay, problem = self.find.read(game_id)
        record = (
            next((record for record in replay[0].rounds or [] if record.number == number), None) if replay else None
        )
        if record is None:
            raise ValueError(f"Round {number} is not in this game's record{f': {problem}' if problem else ''}.")
        words = side_label(side)
        team = next((found for found in record.teams if recorded_side(found.side) == side), None)
        if team is None or not nonblank_text(team.team_id):
            raise ValueError(f"The records don't say who was on {words} in round {number}, so I can't compare it.")
        seen = self._seen(RoundRef(game_id=game_id, round_number=number), team.team_id, area, part, places)
        if isinstance(seen, str):
            raise ValueError(f"I can't compare round {number} with other rounds: {seen}.")
        if not (seen.abilities or seen.players) and (gaps := self._gaps(seen)):
            raise ValueError(f"I can't compare round {number} with other rounds: {gaps}.")
        if not (seen.abilities or seen.players):
            raise ValueError(
                f"Nothing was recorded for the {words} in {area} {HEAT_PART_LABELS[part]} in round {number}, so there "
                "is nothing to compare other rounds with."
            )
        return seen, f"{'an' if words == 'attack' else 'a'} {words} in {area} like round {number}'s"

    @staticmethod
    def _gaps(seen: Seen) -> str:
        """What the round's own record misses, so there may have been more there than was compared."""
        reasons = dict.fromkeys(why for _, _, why in seen.unsure)
        if seen.unplaced:
            reasons["a player has no recorded place"] = None
        return _listed(list(reasons)) if reasons else ""

    @classmethod
    def _like(cls, setup: Seen, number: int, side: Side, area: str, part: RoundPart) -> str:
        """What counted as like the open round, for the coach to read."""
        fewest, most = _players_allowed(setup)
        players = f"had {fewest} to {most} players recorded there {HEAT_PART_LABELS[part]}"
        text = f"A round counts as like round {number} when its {side_label(side)}"
        gaps = cls._gaps(setup)
        more = f" There may be more to compare in round {number}: {gaps}." if gaps else ""
        if not setup.abilities:
            players = players.replace("there", f"in {area}")
            none = "can be placed there" if setup.unsure else "was recorded there"
            return f"{text} {players}. No ability {none} in round {number}, so none was compared.{more}"
        names = [setup.names[key] for key in setup.abilities]
        needed = ceil(len(names) * SAME_ABILITIES)
        some = names[0] if len(names) == 1 else f"at least {needed} of {_listed(names)}"
        return (
            f"{text} used {some} from {area} within {NEAR_SECONDS} seconds of when round {number} did, and {players}."
            f"{more}"
        )

    def _no_plant(self, record, data, ref: RoundRef) -> str | None:
        """Why a round without a recorded plant can't be compared after it: not alike, unless one may be missing."""
        events = data.timeline(ref.game_id).events or []
        if any(isinstance(event, Spike) and event.action.lower() == PLANT_ACTION for event in events):
            return None
        return "spike plant not recorded" if spike_was_planted(record, data, events) else unsure_end(data) or NOT_ALIKE

    def responses_to(
        self, name: str, round_set: RoundSet, /, *, area: str, part: RoundPart = "before_plant"
    ) -> ResponseCount:
        """What the round set's team did in its rounds: abilities used in the area or facing it and where the player
        stood, how many of its players were recorded there, and how each round ended."""
        _, refs_by_game, selected, replays, excluded, _, _, places, area_names = self.counts._count_sources(
            round_set, None, spatial=True
        )
        if area not in area_names.values():
            raise ValueError(f"{area} is not a named place in these rounds.")
        when = HEAT_PART_LABELS[part]
        label = round_set.team_label or "Unknown team"
        # A team with no name has nothing a sentence can call it, so its rows can't be shown.
        team = next(filter(None, (nonblank_text(found.name) for found in selected.values())), None)
        uses = [
            self.counts.ability_use(name, round_set, facing=area, split_by="area", part=part),
            self.counts.ability_use(name, round_set, area=area, part=part),
        ]
        top = sorted(
            (row for count in uses for row in count.rows if row.count and row.names), key=lambda row: -row.count
        )
        phrases = {self._used(row, when): None for row in top[:MAX_ABILITIES]}

        # Each fact of a round, with None and a reason when the records can't say.
        facts: dict[RoundRef, dict[str, tuple[object, str | None]]] = {}
        for game_id, (detail, data, refs) in replays.items():
            records = {record.number: record for record in detail.rounds or []}
            for ref in refs:
                self.find.check_time()
                record, info = records[ref.round_number], data[ref.round_number]
                facts[ref] = self._round_facts(record, info, ref, selected[game_id].id, area, part, places)
        sample = Sample(rounds=list(facts), game_ids=[])
        attacking = round_set.side == "attacker"
        checks: dict[str, tuple[str, Callable[[object], bool]]] = {}
        for number in sorted({found for item in facts.values() if (found := item["players"][0]) is not None}):
            players = "no player" if number == 0 else "1 player" if number == 1 else f"{number} players"
            checks[f"had {players} recorded in {area} {when}"] = "players", lambda found, n=number: found == n
        if part == "before_plant":
            planted = "planted the spike" if attacking else "had the spike planted against them"
            checks[planted] = "planted", lambda found: found is True
        checks["won the round"] = "won", lambda found: found is True
        for won, ending in sorted({found for item in facts.values() if (found := item["ending"][0]) is not None}):
            result = "won" if won else "lost"
            checks[f"{result} the round {ENDINGS[ending]}"] = "ending", lambda found, e=(won, ending): found == e

        def rows_for(game_ids: list[str], scope: Sample) -> list[CountRow]:
            rows = []
            for phrase, (kind, holds) in checks.items():
                known = [ref for ref in scope.rounds if facts[ref][kind][0] is not None]
                hits = [ref for ref in known if holds(facts[ref][kind][0])]
                left_out = [exclude(ref, facts[ref][kind][1]) for ref in scope.rounds if facts[ref][kind][0] is None]
                rows.append(self._row(team, round_set.team_id, phrase, known, [mention(ref) for ref in hits], left_out))
            return rows

        def ability_rows(found: list[list[CountRow]]) -> list[CountRow]:
            rows = {self._used(row, when): row for group in found for row in group if isinstance(row, AbilityRow)}
            return [
                self._row(team, round_set.team_id, phrase, row.sample.rounds, row.rounds, row.left_out)
                for phrase in phrases
                if (row := rows.get(phrase)) is not None
            ]

        games, by_game, by_opponent, without = self.counts._team_breakdown(refs_by_game, selected, sample, rows_for)
        for splits, *of_uses in (
            (by_game, *(count.by_game for count in uses)),
            (by_opponent, *(count.by_opponent for count in uses)),
        ):
            for split, *found in zip(splits, *of_uses, strict=True):
                split.rows = [*ability_rows([same.rows for same in found]), *split.rows]
        return ResponseCount(
            name=name,
            tool="responses_to",
            round_set=round_set.name,
            definition=f"What {label} did in {round_set.name} ({round_set.definition}).",
            filters={"area": area, "part": part},
            games=games,
            rows=[*ability_rows([count.rows for count in uses]), *rows_for(list(refs_by_game), sample)],
            by_game=by_game,
            by_opponent=by_opponent,
            games_without_opponent=without,
            sample=sample,
            excluded_rounds=excluded,
            opens_in="chat",
            rule=(
                f"Lists the {MAX_ABILITIES} abilities used in the most rounds. A place is where the player stood or "
                "faced, not where the ability landed."
            ),
            team_names=[label],
        )

    @staticmethod
    def _used(row: AbilityRow, when: str) -> str:
        where = f" from {row.area}" if row.area else ""
        facing = f", facing {row.facing}," if row.area and row.facing else f" facing {row.facing}" if row.facing else ""
        return f"used {row.subject}'s {row.ability}{where}{facing} {when}"

    @staticmethod
    def _row(team, team_id, phrase, over, hits, left_out) -> ResponseRow:
        return ResponseRow(
            label=f"{team or 'Unknown team'} {phrase}",
            names=[team, phrase] if team else [],
            count=len(hits) if over else None,
            out_of=len(over),
            rounds=hits,
            left_out=left_out,
            sample=Sample(rounds=over, game_ids=[]),
            team_id=team_id,
        )

    def _round_facts(self, record, data, ref, team_id, area, part, places) -> dict[str, tuple[object, str | None]]:
        seen = self._seen(ref, team_id, area, part, places)
        if isinstance(seen, str):
            players = None, seen
        elif seen.unplaced:
            players = None, "some moments have no recorded place"
        else:
            players = seen.players, None
        events = data.timeline(ref.game_id).events or []
        planted = any(isinstance(event, Spike) and event.action.lower() == PLANT_ACTION for event in events)
        planted = planted or spike_was_planted(record, data, events)
        unsure = None if planted else unsure_end(data)
        won = record.winner_team_id == team_id if record.winner_team_id in {t.team_id for t in record.teams} else None
        ending = round_ending(record.end_reason)
        return {
            "players": players,
            "planted": (None if unsure else planted, unsure),
            "won": (won, None if won is not None else "winner not recorded"),
            "ending": ((won, ending), None)
            if won is not None and ending
            else (None, "how the round ended was not recorded"),
        }
