"""Whose habits a question is about, and whose sides and buys its words name.

"What do they usually do when we save?" is about them, and the save is ours. So each word for a side or a buy goes to
the team last named before it, and the team the question is about is the one that does something outside its "when"."""

import re
from collections.abc import Mapping
from dataclasses import dataclass, field

from ..abilities import ability_texts
from ..models import Side
from .checker import ABILITY_THINGS, SIDE_WORDS
from .scope import BOTH_SIDES, NEXT_TO_A_BUY, buys_in

NO_CASE = re.IGNORECASE
AGAINST = r"\b(?:against|vs\.?|versus|facing)\s+(?:the\s+)?"
# "When we save, ..." and "... when we save". Not the question word in "When do they save?".
CONDITION = re.compile(
    r"\b(?:when(?:ever)?|while|if|once|after|before|as\s+soon\s+as)\b(?!\s+(?:do|does|did|are|will|would)\b)[^,?]*",
    NO_CASE,
)
# "Do we know what they usually do?" and "what should we expect from them?" are about them: we only look on.
LOOKING_ON = (
    r"(?!(?:['’]\w+)?\s+(?:(?:need|want|like|love|have|would|should|can|really|already|ever|to|usually)\s+)*"
    r"(?:know|see|seen|look\s+at|tell|show|say|expect|think|learn|notice|understand)\b)"
)
# A question about what we should do is answered with what the other team does, as in the open game.
HABIT_OF_OURS = r"(?!\s+(?:\w+\s+)?(?:usually|always|tend|normally|typically|generally)\b(?!\s+expect\b))"
US = r"(?:we|i|(?:our|my)\s+team)"
ADVICE = re.compile(
    rf"\b(?:(?:should|can|could|might|must)\s+{US}|how\s+(?:do|would)\s+{US}|how\s+to)\b{HABIT_OF_OURS}"
    r"(?!\s+(?:know|see|look\s+at|tell|show|say)\b)",
    NO_CASE,
)
# Not "us" or "them": "how do they stop us on defense" is about their defense. "I" is the coach, not a team.
WE = re.compile(rf"\b(?:we{LOOKING_ON}|ours?|my\s+(?:team|players?)|(?:(?<=expect\s)|(?<=normal\sfor\s))us)\b", NO_CASE)
# Words that say which games, not whose: "from the games we have, how often do they save?" is about them. "The games we
# have lost" are ours.
GAMES_WE_HAVE = re.compile(
    r"\b(?:games?|match(?:es)?)\s+(?:that\s+)?we(?:(?:['’]ve|\s+have)?\s+(?:got|loaded|played|watched|added)|\s+have)\b"
    r"(?!\s+(?:been|won|lost|\w+ed)\b)",
    NO_CASE,
)
# "Every time we play them they rush B" is about them, but "what went wrong last time we played them?" is about us.
WHEN_WE_PLAY = re.compile(
    r"\b(?:when(?:ever)?|(?:every|each|last)\s+time)\s+we\s+(?:play(?:ed)?|faced?|meet|met)\b", NO_CASE
)
COACH = re.compile(r"\b(?:i|my|mine)\b", NO_CASE)
THEY = re.compile(
    r"\b(?:they|theirs?|(?:(?:our|the)\s+|(?<=do\s))(?:opponents?|opposition|enem(?:y|ies))|the\s+other\s+team|"
    r"(?:(?<=from\s)|(?<=for\s)|(?<=expect\s))them|them(?=\s+to\b))\b",
    NO_CASE,
)
# "We struggle on B how do they hold it?" asks about them, and "how we can beat it" asks nothing new.
ASKS = re.compile(
    r"[,.;:]\s*(?:(?:so|but|and)\s+)?(?:what|where|how|which|who|why|when|do|does|did)\b|"
    r"\b(?:what|where|how|which|who|why|when)\s+(?:do|does|did)\b",
    NO_CASE,
)
# "How do teams get onto B against Sentinels?" is answered with what Sentinels do there.
ANYONE = re.compile(r"\b(?:(?:other|most)\s+)?(?:teams|people)\b", NO_CASE)

A_SITE = r"(?:(?:the\s+)?(?:bomb\s*)?site|(?-i:[ABC])\b)"
SIDE_VERBS: dict[Side, re.Pattern[str]] = {
    "attacker": re.compile(
        r"\b(?:attack(?:s|ed|ing)?|offen[cs]e|execut\w+|rush\w*|"
        r"(?:get|gets|getting|got|take|takes|taking|took|hit|hits|hitting|enter|enters|entering|split|splits|splitting)"
        rf"\s+(?:(?:on|onto|into|to|up)\s+)*{A_SITE}|"
        r"(?:hold(?:s|ing)?|held)\s+(?:\w+\s+){0,3}?(?:post[- ]?plant|after\s+(?:the\s+|a\s+)?plant)|"
        r"(?<!the\s)(?<!a\s)(?<!post\s)(?<!post-)(?<!after\s)(?<!before\s)plant|plants|planted|planting)\b",
        NO_CASE,
    ),
    "defender": re.compile(
        r"\b(?:defend(?:s|ed|ing)?|defen[cs]e|(?:hold(?:s|ing)?|held)(?!\s+(?:an?|the|their|our)\s+(?!site))|"
        r"stack(?:s|ed|ing)?|retak\w+|retook|defus(?:e|es|ed|ing)|anchor\w*)\b",
        NO_CASE,
    ),
}
# "How do they play against ecos?" is about what the other team bought.
AGAINST_A_BUY = re.compile(
    r"\b(?:anti[- ]?ecos?|(?:against|vs\.?|versus|facing|handl\w+|punish\w*|beat|los(?:e|es|ing)\s+to|deal\s+with)\s+"
    r"(?:(?:an?|the)\s+)?(?:teams?\s+on\s+(?:an?\s+)?)?(?:ecos?|saves?|forces?|(?:half|full|force)[ -]?buys?))\b",
    NO_CASE,
)
# "Force us off B", "save their ult" and "save both smokes" aren't buys.
NOT_A_BUY = re.compile(
    r"\bforc\w+\s+(?:(?:us|them|the|an?|our|their|people|players?|fights?|rotat\w+)\b|\w+\s+(?:off|out|into|to)\b)|"
    rf"\bsav\w+\s+(?:us|them|the|an?|our|their|(?:both\s+)?{ABILITY_THINGS})\b",
    NO_CASE,
)
GENERIC_WORDS = {"team", "gaming", "esports", "club", "squad", "clan"}
# Words written like a team's short name that never are one.
NOT_SHORT_NAMES = {"CT", "OP", "AWP", "KAY", "IGL", "ECO", "TP", "LAN"}
# "What does PRX usually do?", but not "what do they usually do on attack?".
DOER = re.compile(
    r"(?<!usually\s)(?<!always\s)(?<!normally\s)(?<!they\s)(?<!we\s)\b(?:do|does|did|would|will)\s+(?P<name>[\w./'’-]+(?:\s+(?-i:[A-Z0-9])[\w.-]*)*?)\s+"
    r"(?:usually|always|ever|tend|normally|typically|generally|play|hold|defend|attack|save|buy|do)\b",
    NO_CASE,
)
NOBODY_NAMED = set(
    "we they you i it this that these those one each every both either neither any anyone everyone someone nobody he "
    "she people players teams opponents attackers defenders rounds usually not".split()
)


@dataclass(frozen=True)
class Whose:
    team_id: str
    opponent_id: str | None
    # The sides that team plays and the buys it has in the rounds asked about, in the order to count them.
    sides: list[Side] = field(default_factory=list)
    buys: list[str] = field(default_factory=list)
    names_their_buy: bool = False
    unknown: str | None = None


def _whole(name: str) -> str:
    return rf"(?<!\w){re.escape(name)}(?!\w)"


def names_map(question: str, maps: list[str]) -> str | None:
    """The map a question names. "They split onto B" is a play, not the map."""
    for name in maps:
        if name != "split" and re.search(_whole(name), question, NO_CASE):
            return name
    split = r"\b(?:on|in|at)\s+split\b|(?<=\w\s)(?-i:Split)\b(?!\s+(?:on|onto|into|[ABC])\b)"
    return "split" if "split" in maps and re.search(split, question, NO_CASE) else None


def full_names(question: str, names: Mapping[str, str]) -> str:
    """The question with each team's short name written in full: "PRX", or "Thieves" for "100 Thieves"."""
    in_full = [found.span() for name in names.values() for found in re.finditer(_whole(name), question, NO_CASE)]
    doers = {found["name"].casefold() for found in DOER.finditer(question)}

    def full(found: re.Match[str]) -> str:
        word = found[0]
        if any(start <= found.start() < end for start, end in in_full) or word.upper() in NOT_SHORT_NAMES:
            return word
        letters = "".join(f"{re.escape(letter)}.*" for letter in word)
        # Only letters in capitals, or a word doing something, is a short name. "sen" elsewhere may be anything.
        short = 2 <= len(word) <= 4 and (word.isupper() or word.casefold() in doers - NOBODY_NAMED)
        matches = {
            name
            for name in names.values()
            if (short and re.match(letters, "".join(filter(str.isalnum, name)), NO_CASE))
            or (
                len(word) > 3
                and (word[0].isupper() or word.casefold() in doers)
                and word.casefold() not in GENERIC_WORDS
                and word.casefold() in name.casefold().split()
            )
        }
        return matches.pop() if len(matches) == 1 else word

    return re.sub(r"[^\W_]+", full, question)


def _blank(text: str, pattern: re.Pattern[str]) -> str:
    return pattern.sub(lambda found: " " * len(found[0]), text)


def read_whose(
    question: str,
    names: Mapping[str, str],
    coach_team_id: str,
    their_id: str,
    players: Mapping[str, str],
) -> Whose:
    """`names` are the teams to know by id, and `players` the open game's players, each with their team's id."""
    text = full_names(question, names)
    by_length = sorted(names.items(), key=lambda item: -len(item[1]))
    opponent_id = None
    named = "|".join(re.escape(name) for _, name in by_length)
    pair = re.search(rf"(?<!\w)({named})\s+(?:vs\.?|versus)\s+({named})(?:['’]s)?\s+(?:game|match)", text, NO_CASE)
    for team_id, name in by_length:
        faced = re.compile(rf"{AGAINST}{re.escape(name)}(?!\w|['’]s)", NO_CASE)
        if faced.search(text):
            opponent_id, text = opponent_id or team_id, _blank(text, faced)
    faced = re.compile(rf"{AGAINST}(us|them)\b", NO_CASE)
    if found := faced.search(text):
        opponent_id = opponent_id or (coach_team_id if found[1].casefold() == "us" else their_id)
        text = _blank(text, faced)
    advice = ADVICE.search(text) is not None

    # Every word for a team, with the team it means. "They" are the team named before it, unless that is ours.
    said: list[tuple[int, str]] = []
    rest = text
    for team_id, name in [*by_length, *((team_id, name) for name, team_id in players.items())]:
        # A player's name may also be a word, so it has to be written as recorded.
        pattern = re.compile(_whole(name), 0 if name in players else NO_CASE)
        said += [(found.start(), team_id) for found in pattern.finditer(rest)]
        rest = _blank(rest, pattern)
    others = sorted(item for item in said if item[1] != coach_team_id)
    first_they = opponent_id if advice and opponent_id not in (None, coach_team_id) else their_id
    for found in THEY.finditer(rest):
        said.append((found.start(), next((team for at, team in reversed(others) if at < found.start()), first_they)))
    rest_of_us = _blank(rest, GAMES_WE_HAVE) if said else rest
    if THEY.search(rest):
        rest_of_us = _blank(_blank(rest_of_us, THEY), WHEN_WE_PLAY)
    said += [(found.start(), coach_team_id) for found in WE.finditer(rest_of_us)]
    if advice or not said:
        said += [(found.start(), coach_team_id) for found in COACH.finditer(rest_of_us)]
    if opponent_id not in (None, coach_team_id) and not said and (anyone := ANYONE.search(rest)):
        advice, said = True, [(anyone.start(), coach_team_id)]
    said.sort()
    # "Paper Rex and Sentinels" share what follows, so it counts as the first one's.
    said = [
        item
        for before, item in zip([None, *said], said, strict=False)
        if before is None or rest[before[0] : item[0]].split() not in (["and"], ["or"])
    ]

    main = _blank(text, CONDITION)
    asks = ASKS.search(main)
    outside = [(asks is not None and at < asks.start(), team) for at, team in said if main[at] != " "]
    outside = [team for _, team in sorted(outside, key=lambda item: item[0])]
    team_id = next(iter(outside), said[0][1] if said else their_id)
    if advice:
        team_id = next((team for team in outside if team != coach_team_id), opponent_id or their_id)
        team_id = team_id if team_id != coach_team_id else their_id
    if opponent_id == team_id:
        # "In the last Paper Rex vs Sentinels match, what did Sentinels do?" names whom they played before the "vs".
        other = pair[1].casefold() if pair and pair[2].casefold() == names.get(team_id, "").casefold() else None
        opponent_id = next((key for key, name in names.items() if name.casefold() == other), None)

    def owner(at: int) -> str:
        return next((team for start, team in reversed(said) if start <= at), team_id)

    def sides_by(words: Mapping[Side, re.Pattern[str]]) -> list[Side]:
        found = []
        for side, pattern in words.items():
            other: Side = "defender" if side == "attacker" else "attacker"
            found += [side if owner(match.start()) == team_id else other for match in pattern.finditer(text)]
        return list(dict.fromkeys(found))

    sides = sides_by(SIDE_WORDS) or sides_by(SIDE_VERBS)
    if BOTH_SIDES.search(text):
        sides = ["attacker", "defender"]

    # The same length throughout, so each word keeps its place and its team.
    bought = _blank(_blank(text, NEXT_TO_A_BUY), NOT_A_BUY)
    anti = AGAINST_A_BUY.search(bought) is not None
    bought = _blank(bought, AGAINST_A_BUY)
    ends = [at for at, _ in said[1:]] + [len(bought)]
    parts = [(bought[: said[0][0]], team_id)] if said else [(bought, team_id)]
    parts += [(bought[at:end], team) for (at, team), end in zip(said, ends, strict=False)]
    buys: dict[bool, list[str]] = {True: [], False: []}
    for part, team in parts:
        buys[team == team_id] += [buy for buy in buys_in(part, loosely=True) if buy != "non-pistol"]
    # Both teams play a pistol round, so it doesn't matter whose it is called.
    own = [*buys[True], *(buy for buy in buys[False] if buy == "pistol")]
    return Whose(
        team_id=team_id,
        opponent_id=opponent_id,
        sides=sides,
        buys=list(dict.fromkeys(own)),
        names_their_buy=anti or any(buy != "pistol" for buy in buys[False]),
        unknown=_unknown(text, names, players),
    )


def _unknown(text: str, names: Mapping[str, str], players: Mapping[str, str]) -> str | None:
    """A name the question asks about that isn't a team in the Library, a player in the open game or an agent."""
    for found in DOER.finditer(text):
        name = found["name"]
        words = name.casefold().split()
        # Only a name in capitals is sure to be one: "where do fights usually happen?" names nobody.
        if name.islower() or words[0] in NOBODY_NAMED | {"the", "a", "an", "our", "their", "my", "your", "his", "her"}:
            continue
        # One letter is a site, as in "how does B usually get held".
        if len(words[0]) == 1 or ability_texts(name) or name.casefold() in {player.casefold() for player in players}:
            continue
        if not any(re.search(_whole(team), name, NO_CASE) for team in names.values()):
            return name
    return None
