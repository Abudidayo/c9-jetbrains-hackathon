"""The briefing card: a few facts about one team in the open game. Plain code picks the counts, so no model is asked."""

import re
from collections.abc import Callable, Iterable, Iterator, Sequence
from dataclasses import dataclass

from ..catalog import Entry
from ..models import Side
from ..places import MapPlace
from ..teams import nonblank_text
from .checker import SIDE_WORDS
from .find import side_label
from .results import CountResult, CountRow, GameRow
from .runner import ToolResult
from .scope import AskedRounds, buys_in, sides_in

MAX_FACTS = 5
# "Give me a briefing on Sentinels", "brief us on B", "summarise how they play". Common wordings only, as the checker's.
ASKS = re.compile(
    r"\b(?:briefings?|brief\s+(?:me|us)|summary|summari[sz]e|sum\s+up|overview|run-?down|scouting\s+(?:report|card))\b",
    re.IGNORECASE,
)
# A summary of one thing, such as "a summary of their buys" or "of where they plant", is a question of its own.
ONE_THING = re.compile(
    r"\b(?:where|when|which|who|why|how\s+(?:many|much|often)|kills?|deaths?|fights?|duels?|guns?|weapons?|econom\w+|"
    r"buys?|credits?|abilit(?:y|ies)|utility|plants?|planted|defuses?|players?|won|lost|"
    r"(?:this|last|first|next)\s+round|rounds?\s+\d+)\b",
    re.IGNORECASE,
)
# "We" and "our" that say who asks, or which game it is, not whom the card is about.
WHO_ASKS = re.compile(
    r"\b(?:i|my|(?:for|give|write|make|get|show|send|tell|brief)\s+us|(?:can|could|may|before|when|if)\s+we|"
    r"we(?:'d)?\s+(?:need|want|like)|our\s+(?:\w+\s+)?(?:games?|match(?:es)?|opponents?|enem(?:y|ies)))\b",
    re.IGNORECASE,
)
SITE_LETTER = re.compile(r"\b(?i:on|onto|into|at|for|of|about|attack|defend|hold|hit|take)\s+([A-C])\b")
# What is left after the names this game has, such as a team that isn't in it.
SOMEONE_ELSE = re.compile(r"\b(?i:on|about|of)\s+(?:the\s+)?[A-Z][\w'-]+")

type Fact = tuple[CountResult, CountRow]
type Run = Callable[[str, dict], ToolResult]


def _named(names: Iterable[str | None]) -> re.Pattern[str]:
    longest_first = sorted({name for name in names if name}, key=len, reverse=True)
    return re.compile(rf"(?<!\w)(?:{'|'.join(map(re.escape, longest_first)) or '(?!)'})(?!\w)", re.IGNORECASE)


def _is_ours(question: str, teams: dict[str, str | None], coach_team_id: str) -> bool:
    """The card is about the other team, unless the question asks about ours: "on how we play against them"."""
    question = WHO_ASKS.sub(" ", question)
    ours = re.escape(teams.get(coach_team_id) or "us")
    if re.search(
        rf"\b(?:on|about|of|how)\s+(?:how\s+)?(?:us|we|our|{ours})\b(?!\s+(?:vs|versus|and)\b)", question, re.I
    ):
        return True
    return AskedRounds.of(question, teams, coach_team_id).team_ids == {coach_team_id}


def _sides(question: str, teams: dict[str, str | None]) -> list[Side]:
    """The sides a card is limited to. "Their defense" and "how they attack" say it too in a question for a card."""
    named = _named(["their", "our", *teams.values()]).pattern
    side = re.search(rf"(?:{named}(?:'s|')?|\bhow\s+(?:they|we))\s+(?:(attack)|defen(?:[cs]e|d))\b", question, re.I)
    said = ["attacker" if side[1] else "defender"] if side else []
    return sides_in(question) or said or ["defender", "attacker"]


@dataclass(frozen=True)
class Briefing:
    team_id: str
    place: MapPlace | None
    sides: list[Side]
    spawns: frozenset[str]

    def title(self, team: str) -> str:
        place = f" at {self.place.name}" if self.place else ""
        side = f" on {side_label(self.sides[0])}" if len(self.sides) == 1 else ""
        return f"Briefing on {team}{place}{side} - this game only"

    def facts(self, run: Run, game_set: str) -> Iterator[Fact]:
        """For each side, where the team was before the plant and the ability it used in most rounds from there. Then
        where it planted. A count that found nothing is left out."""
        rounds = {
            side: run("find_rounds", {"game_set": game_set, "team": self.team_id, "side": side}).name
            for side in self.sides
        }
        plants = self._plants(run, rounds.get("attacker"))
        room = MAX_FACTS - len(plants)
        for round_set in rounds.values():
            for fact in self._before_the_plant(run, round_set):
                if room:
                    yield fact
                    room -= 1
        yield from plants

    def _before_the_plant(self, run: Run, round_set: str) -> Iterator[Fact]:
        area = {"area": self.place.name} if self.place else {}
        args = {"round_set": round_set, "part": "before_plant"}
        places = [
            (result, row)
            for result, row in _found(run, "position_heat", args | area)
            # Every round starts at the spawn.
            if self.place or row.area not in self.spawns
        ]
        if not places:
            return
        # Between places with as many rounds, the one with more of the team's recorded moments.
        held = max(places, key=lambda fact: (fact[1].count, -1 if fact[1].area_share is None else fact[1].area_share))
        yield held
        yield from _found(run, "ability_use", args | {"area": held[1].area})[:1]

    def _plants(self, run: Run, round_set: str | None) -> list[Fact]:
        if round_set is None or (self.place and self.place.region != "Site"):
            return []
        where = {"area": self.place.name} if self.place else {"split_by": "area"}
        plants = _found(run, "spike", {"round_set": round_set, "action": "plant", **where})
        # Sites with as many plants are all shown, so one of them doesn't look like the usual one.
        return [fact for fact in plants if fact[1].count == plants[0][1].count]


def _found(run: Run, tool: str, args: dict) -> list[Fact]:
    """The rows that found something, most rounds first."""
    try:
        result = run(tool, args)
    except ValueError:
        return []
    rows = [row for row in result.rows if row.count and row.names]
    return [(result, row) for row in sorted(rows, key=lambda row: row.count, reverse=True)]


def briefing_card(
    question: str,
    game: GameRow,
    teams: dict[str, str | None],
    coach_team_id: str,
    highlighted: Sequence[str],
    places: Sequence[MapPlace],
    library: Iterable[Entry],
) -> Briefing | None:
    """The card a question asks for, or None when it asks for something else."""
    question = question.replace("\u2019", "'")
    other_id = next((key for key in teams if key != coach_team_id), None)
    if other_id is None or not ASKS.search(question) or ONE_THING.search(question) or buys_in(question, loosely=True):
        return None
    if _named([name for player in game.players or [] for name in (player.player_name, player.agent)]).search(question):
        return None
    by_name = {place.name.casefold(): place for place in places}
    # A team of another game, or a name nobody here has. The card would be about the wrong team.
    rest = _named([*teams.values(), *by_name, game.label.map]).sub(" ", question)
    others = _named(nonblank_text(team.name) for entry in library for team in entry.game.teams)
    if others.search(rest) or SOMEONE_ELSE.search(
        SIDE_WORDS["attacker"].sub(" ", SIDE_WORDS["defender"].sub(" ", rest))
    ):
        return None
    if match := _named(by_name).search(question):
        place = by_name[match[0].casefold()]
    elif letter := SITE_LETTER.search(question):
        place = by_name.get(f"{letter[1]} Site".casefold())
    else:
        place = by_name.get(highlighted[0].casefold()) if highlighted else None
    return Briefing(
        team_id=coach_team_id if _is_ours(question, teams, coach_team_id) else other_id,
        place=place,
        sides=_sides(question, teams),
        spawns=frozenset(place.name for place in places if place.region == "Spawn"),
    )
