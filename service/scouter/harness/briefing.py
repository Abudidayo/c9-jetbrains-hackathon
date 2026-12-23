"""The briefing card: a few facts about one team in the open game. Plain code picks the counts, so no model is asked."""

import re
from collections.abc import Callable, Iterable, Iterator, Sequence
from dataclasses import dataclass

from ..models import Side
from ..places import MapPlace
from .find import side_label
from .results import CountResult, CountRow
from .runner import ToolResult

MAX_FACTS = 5
# "Give me a briefing on Sentinels", "brief us on B", "summarise how they play".
ASKS = re.compile(
    r"\b(?:briefings?|brief\s+(?:me|us)|brief(?=\s+(?:on|about|of|for)\b)|summary|summari[sz]e|sum\s+up|overview|run-?down|scouting\s+(?:report|card))\b",
    re.IGNORECASE,
)
# Who asks, and which game it is for, which say nothing about whom the card is about. A team's name is "our" or "their"
# by the time this is read. The side in "before we play defense" is ours, not the side of the team the card is about.
WHO_ASKS = re.compile(
    r"\b(?:(?:for|give|write|make|get|show|send|tell|prepare|create)\s+(?:me|us|our\s+(?:team|side|players?)|our(?=\s+an?\b))|(?:can|could|would|will)\s+you|"
    r"(?:can|could|may)\s+(?:i|we)\s+(?:have|get|see)|(?:i|we)(?:'d|\s+would)?\s+(?:need|want|like)(?=\s+an?\b)|"
    r"before\s+we\s+(?:play|face|meet|attack|defend)(?:\s+(?:on\s+)?(?:attack|defen[cs]e))?|the\s+other\s+team|"
    r"(?:our|the)\s+(?:next\s+)?(?:games?|match(?:es)?|opponents?|enem(?:y|ies))|"
    r"(?:our|their)\s+(?:vs\.?|versus)\s+(?:our|their)|(?:against|vs\.?|versus)\s+(?:us|our|them|their)(?!\s+(?:\w\s+)?(?:attack|defen)))\b",
    re.IGNORECASE,
)
# Everything else a question for a card may say. One word more, such as "retakes", "should", a player or a team that
# isn't in this game, and it asks for something this card doesn't answer.
WORDS = set(
    "a an the of on about for at in and how play plays played attack attacks attacked defense defence defend defends "
    "defended both side sides we us our ours they them their theirs s team opponent opponents enemy game match map "
    "this today write make give show prepare create please thanks hi hey little homie short quick brief card".split()
)
# "A briefing for our attack on B" and "we attack B next" are about what we do. "How we attack B" is about us.
FOR_US = re.compile(r"\bfor\s+our\b|(?<!\bhow\s)\bwe\b", re.IGNORECASE)
OURS = re.compile(r"\b(?:we|us|ours?)\b", re.IGNORECASE)
THEIRS = re.compile(r"\b(?:they|them|theirs?)\b", re.IGNORECASE)
# "A" is an article when it leads to the card, the game or the team, as in "a quick Sentinels summary", and the site
# everywhere else, as in "their a defense" and "on a please".
SITE_LETTER = re.compile(
    rf"\b(?:site\s+)?(?:([bc])|(?:(?<=\ban\s)|(?<=\bthe\s)|(?<=\bour\s)|(?<=\btheir\s))(a)|"
    rf"(a)(?!\s+(?:(?:short|quick|brief|little|their|our|attack|defen[cs]e|map|game|match|[bc])\s+)*"
    rf"(?:{ASKS.pattern}|brief|card|game|match|team)\b))\b",
    re.IGNORECASE,
)

BOTH: list[Side] = ["defender", "attacker"]

type Fact = tuple[CountResult, CountRow]
type Run = Callable[[str, dict], ToolResult]


def _named(names: Iterable[str | None]) -> re.Pattern[str]:
    longest_first = sorted({name for name in names if name}, key=len, reverse=True)
    return re.compile(rf"(?<!\w)(?:{'|'.join(map(re.escape, longest_first)) or '(?!)'})(?!\w)", re.IGNORECASE)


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
    teams: dict[str, str | None],
    coach_team_id: str,
    highlighted: Sequence[str],
    places: Sequence[MapPlace],
    map_name: str | None,
) -> Briefing | None:
    """The card a question asks for, or None unless every word of it is about one: a team, a place, a side, or the
    asking. Anything else is a question for the model."""
    text = " ".join(question.replace("\u2019", "'").split())
    other_id = next((key for key in teams if key != coach_team_id), None)
    if other_id is None or not ASKS.search(text):
        return None
    ids = {name.casefold(): key for key, name in teams.items() if name}
    if len(ids) == sum(name is not None for name in teams.values()):
        named = re.compile(rf"({_named(ids).pattern})(?:'s|'(?!\w))?", re.IGNORECASE)
        text = named.sub(lambda name: "our" if ids.get(name[1].casefold()) == coach_team_id else "their", text)

    by_name = {place.name.casefold(): place for place in places}
    named_place = _named(by_name)
    wanted = {name.casefold() for name in named_place.findall(text)}
    text = WHO_ASKS.sub(" ", named_place.sub(" ", text))
    wanted |= {f"{''.join(filter(None, letters))} site".casefold() for letters in SITE_LETTER.findall(text)}
    text = SITE_LETTER.sub(" ", text)
    if not wanted:
        wanted = {name.casefold() for name in highlighted}
        if wanted:
            text = re.sub(r"\bhere\b", " ", text, flags=re.IGNORECASE)
    # A card is about one place, and a site this map doesn't have is none.
    if len(wanted) > 1 or not wanted <= by_name.keys():
        return None

    text = ASKS.sub(" ", _named([map_name]).sub(" ", text))
    if set(re.findall(r"\w+", text.casefold())) - WORDS or FOR_US.search(" ".join(text.split())):
        return None
    ours, theirs = bool(OURS.search(text)), bool(THEIRS.search(text))
    if ours and theirs:
        return None
    attack, defense = (re.search(rf"\b{word}", text, re.IGNORECASE) for word in ("attack", "defen"))
    return Briefing(
        team_id=coach_team_id if ours else other_id,
        place=next((by_name[name] for name in wanted), None),
        sides=["attacker"] if attack and not defense else ["defender"] if defense and not attack else BOTH,
        spawns=frozenset(place.name for place in places if place.region == "Spawn"),
    )
