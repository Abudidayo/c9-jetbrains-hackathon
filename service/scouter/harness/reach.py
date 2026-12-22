"""How far beyond the open game a question looks, and whose games it reads (docs/research/assistant-harness.md,
section 7). Plain code decides this from the question's words, before the model starts."""

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Literal

from ..catalog import Entry
from ..models import Side
from ..places import known_maps
from ..teams import game_date_key, map_key, nonblank_text
from .whose import names_map, read_whose

# C9-71 decides both (section 12). A wider look reads at most this many games on the same map besides the open one, and
# this many on other maps, newest first. No patch or roster change cuts off older games.
MAX_OTHER_GAMES = 5
# Rule 14 counts other games over one buy level. A question that names none gets this one, and the answer says so.
DEFAULT_BUY = "full buy"

type Look = Literal["this_game", "same_map", "other_maps"]

HABIT = re.compile(
    r"\b(?:usual(?:ly)?|always|tend(?:s|ed)?\s+to|tendenc(?:y|ies)|habits?|ever|normally|typical(?:ly)?|generally|"
    r"last\s+time|against\s+other\s+teams|normal\s+for(?!\s+(?:an?|teams|people)\b))\b",
    re.IGNORECASE,
)
# "Games" are always more than the open one, while "all game" and "the game we have open" are this one. A team or a map
# can come first, as in "the last Paper Rex vs Sentinels match".
NAMES = r"(?:(?:{names})(?:['\u2019]s?)?\s+(?:(?:vs\.?|versus|against|and)\s+)?){{0,3}}"
OTHER_GAMES = (
    r"\b(?:games|(?:the|our|my|your)\s+library|"
    rf"(?:other|previous|past|earlier|recent|older|every|each|any|last(?:\s+\w+)?)\s+{NAMES}(?:game(?!\s+plan)|match(?:es)?)|"
    rf"all\s+(?:of\s+)?(?:(?:their|our|the)\s+)?{NAMES}matches)\b"
)
# "What do they usually do in this game?" still asks about one game.
THIS_GAME = re.compile(r"\b(?:this|today's|the\s+open|the\s+current)\s+(?:game|match)\b|\btoday\b", re.IGNORECASE)
OTHER_MAPS = re.compile(r"\b(?:(?:other|different|all|any|every|across)\s+(?:the\s+)?maps?)\b", re.IGNORECASE)


@dataclass(frozen=True)
class Reach:
    """A wider look at one team. `map` is the map its games are on, and the open game counts only on that map."""

    team_id: str
    team: str
    side: Side
    buy: str
    map: str | None
    opponent_id: str | None = None
    other_maps: bool = False
    names_buy: bool = True
    side_note: str | None = None
    buy_note: str | None = None
    # Why the question can't be answered from these games, in words for the coach.
    problem: str | None = None


@dataclass(frozen=True)
class OtherGames:
    """The team's games besides the open one, newest first."""

    same_map: list[Entry]
    older: list[Entry]
    other_maps: list[Entry]
    removed: list[Entry]


def asks_beyond_the_game(question: str, names: Iterable[str]) -> bool:
    """ "How does this game compare to their other games?" does, though it names this game too. `names` are the teams
    and maps a question can name before "games"."""
    longest_first = sorted(names, key=len, reverse=True)
    other_games = OTHER_GAMES.format(names="|".join(map(re.escape, longest_first)))
    habit = HABIT.search(question) is not None and not THIS_GAME.search(question)
    return habit or re.search(other_games, question, re.IGNORECASE) is not None


def _library_teams(entries: Iterable[Entry], open_entry: Entry) -> dict[str, str]:
    """Each team's name by id, the open game's teams first, then as in its newest game. Invented games and the coach's
    own are never read together."""
    ordered = sorted(entries, key=lambda entry: (entry is open_entry, game_date_key(entry.game)), reverse=True)
    names: dict[str, str] = {}
    for entry in ordered:
        if entry.game.source == open_entry.game.source:
            for team in entry.game.teams:
                if nonblank_text(team.id) and (name := nonblank_text(team.name)):
                    names.setdefault(team.id, name)
    return names


def read_reach(
    question: str,
    look: Look | None,
    entries: Mapping[str, Entry],
    open_game_id: str,
    coach_team_id: str,
    their_side: Side | None = None,
    players: Mapping[str, str] | None = None,
) -> Reach | None:
    """The wider look a question asks for, or None for a question about the open game alone. The side is the one the
    question names, or else the one the team plays in the open round. `players` are the open game's, with their team."""
    open_entry = entries[open_game_id]
    names = _library_teams(entries.values(), open_entry)
    open_ids = {team.id for team in open_entry.game.teams}
    their_id = next((team.id for team in open_entry.game.teams if team.id != coach_team_id), coach_team_id)
    whose = read_whose(question, names, coach_team_id, their_id, players or {})
    team_id, opponent_id = whose.team_id, whose.opponent_id
    if look == "this_game" and team_id in open_ids:
        return None
    open_map = nonblank_text(open_entry.game.map)
    named_map = names_map(question, known_maps())
    other_maps = OTHER_MAPS.search(question) is not None
    elsewhere = (
        team_id not in open_ids
        or (opponent_id is not None and opponent_id not in open_ids)
        or other_maps
        or named_map not in (None, map_key(open_map))
    )
    beyond = asks_beyond_the_game(question, [*names.values(), *known_maps()])
    if not (look or elsewhere or beyond) or team_id not in names:
        return None

    team, sides, buys = names[team_id], whose.sides, whose.buys
    problem = None
    if whose.unknown:
        problem = f"I don't know {whose.unknown}. Name a team in the Library or a player in this game."
    elif whose.names_their_buy:
        problem = f"I can only pick rounds by what {team} bought, not by what the team they played bought."
    if their_side is None:
        their_side = "defender"
    ours = "attacker" if their_side == "defender" else "defender"
    side = sides[0] if sides else ours if team_id == coach_team_id else their_side
    side_note = buy_note = None
    if len(sides) != 1:
        counted, other = ("defense", "attack") if side == "defender" else ("attack", "defense")
        side_note = f"These are {counted} rounds only. Ask about {other} to see the other side."
    buy = buys[0] if buys else DEFAULT_BUY
    if not buys:
        buy_note = f"The question names no buy level, so these are {buy} rounds. Ask about ecos to see those."
    elif len(buys) > 1:
        buy_note = f"These are {buy} rounds only. Ask about {' or '.join(buys[1:])} rounds on their own."
    return Reach(
        team_id=team_id,
        team=team,
        side=side,
        buy=buy,
        map=open_map if named_map is None or named_map == map_key(open_map) else named_map.title(),
        opponent_id=opponent_id,
        other_maps=look == "other_maps" or other_maps,
        names_buy=bool(buys),
        side_note=side_note,
        buy_note=buy_note,
        problem=problem,
    )


def other_games(
    entries: Mapping[str, Entry],
    open_game_id: str,
    team_id: str | None,
    map_name: str | None,
    opponent_id: str | None = None,
    leave_out: Iterable[str] = (),
) -> OtherGames:
    """The team's other games in the library, or every team's, by their details alone: no match file is read."""
    source, left_out = entries[open_game_id].game.source, set(leave_out)
    games = [
        entry
        for entry in sorted(entries.values(), key=lambda entry: game_date_key(entry.game), reverse=True)
        if entry.game.id != open_game_id
        and entry.game.source == source
        and (team_id is None or {team_id, opponent_id or team_id} <= {team.id for team in entry.game.teams})
    ]
    kept = [entry for entry in games if entry.game.id not in left_out]
    same_map = [entry for entry in kept if map_key(entry.game.map) == map_key(map_name)]
    return OtherGames(
        same_map=same_map[:MAX_OTHER_GAMES],
        older=same_map[MAX_OTHER_GAMES:],
        other_maps=[entry for entry in kept if entry not in same_map and map_key(entry.game.map)],
        removed=[entry for entry in games if entry.game.id in left_out],
    )
