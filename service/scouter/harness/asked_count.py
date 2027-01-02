"""The count a question asks for, where the real model has been seen to send another one, or none.

It once answered who got kills with a gun with who had it, and whether players were in a place with their kills there.
Each fact is true, but a coach reads it as the answer to the question. So the model is asked about such rows once, and
its second choice stands: a word list can't be sure what a question means. It reads common wordings only."""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from functools import cache

from ..abilities import ability_names
from ..models import Side
from ..teams import plain_text
from ..weapons import GUNS_BY_KEY
from .match_counts import KillKind
from .results import CountResult

NO_CASE = re.IGNORECASE
# A word list can't be sure, so the model's second choice stands.
IF_THEY_DO = "If these rows do answer it, send them again."
# Words that only say when, such as "before the plant" and "when Pell has the Operator".
WHEN = re.compile(
    r"\b(?:before|after)\s+(?:(?:the|a|our|their)\s+)?(?:spike\s+)?plant(?:s|ed|ing)?\b|"
    r"\b(?:when(?:ever)?|while|if|once)\b(?!\s+(?:do|does|did|is|are|was|were|will)\b)[^,.;?!]*",
    NO_CASE,
)
# Advice, and what goes well or badly, can be answered with either count.
ADVICE = re.compile(
    r"\b(?:should|could|would|how\s+to|where\s+to|how\s+(?:do|can)\s+(?:we|i)|best|better|worst|worse|good|bad|worth)\b",
    NO_CASE,
)
GUN = re.compile(rf"\b(?:{'|'.join(GUNS_BY_KEY.values())}|gun|weapon|rifle|op|awp)s?\b", NO_CASE)
KILLS = re.compile(r"\b(?:kill(?:s|ed|ing)?|frag(?:s|ged|ging)?)\b", NO_CASE)
GUN_ROUNDS = re.compile(r"\b(?:gun|rifle) rounds?\b", NO_CASE)
HAD = re.compile(
    r"\b(?:ha(?:d|ve|s|ving)|h(?:old|olds|olding|eld)|carr(?:y|ies|ied|ying)|bu(?:y|ys|ying)|bought)\b", NO_CASE
)
# "Were they recorded in B Site?", "are they on A?", "where do they stand?". A small "a" is the word, as in "on a buy".
PLACE = r"(?:the\s+)?(?:(?-i:[ABCbc])|mid|site|here|there)\b"
BEING_THERE = re.compile(
    rf"\brecorded\b|\bwhere\b[^.;?!]*\bst(?:and|ands|ood|anding)\b(?!\s+out)|"
    rf"\b(?:do|does|did)\s+\S+\s+stand\b(?!\s+out)|"
    # Not "how strong are they on B?" or "who is best on A?".
    rf"(?:^|[.,;?!]\s*|\bhow\s+often\s+|\brounds\s+)(?:is|are|was|were)\s+[\w'\u2019-]+\s+"
    rf"(?:(?:ever|usually|often|always|all)\s+)?(?:in|on|at)\s+{PLACE}",
    NO_CASE,
)
FIGHTS = re.compile(
    r"\b(?:kill\w*|frag\w*|pick(?:s|ed)?|die|dies|died|dying|deaths?|dead|fights?|duels?|trade\w*|caught|punish\w*|"
    r"first\s+blood\w*|win|wins|won|lose|loses|lost|losing)\b",
    NO_CASE,
)
ORDER = re.compile(
    r"\b(?:before|after|then|first|follow\w*|together|combo\w*|combin\w*|same\s+time|in\s+a\s+row)\b", NO_CASE
)


@dataclass(frozen=True)
class AskedCount:
    # What counts it, for a model that gives up.
    hint: str
    # The tool, and its action, whose rows it gets mistaken for, and what to ask the model about them.
    mistakes: tuple[tuple[str, str | None, str], ...] = ()

    def doubt(self, results: Sequence[CountResult]) -> str | None:
        """Ask again when the question names a count and none of the results fits."""
        for tool, action, words in self.mistakes:
            if results and all(
                result.tool == tool and action in (None, getattr(result, "action", result.filters.get("kind")))
                for result in results
            ):
                return words
        return None


KILLS_WITH_A_GUN = AskedCount(
    "weapon_use with action kill counts kills with a gun.",
    (
        (
            "weapon_use",
            "had",
            "These rows count who had the gun. If the question asks about kills with it, run weapon_use with action "
            "kill and send its rows. If these rows do answer it, send them again.",
        ),
        (
            "count_kills",
            "kills",
            "These rows count kills with any gun. If the question asks about kills with a particular gun, run "
            "weapon_use with action kill and send its rows. If these rows do answer it, send them again.",
        ),
    ),
)
HAD_A_GUN = AskedCount(
    "weapon_use with action had counts who had a gun.",
    (
        (
            "weapon_use",
            "kill",
            "These rows count kills with the gun. If the question asks who had it, run weapon_use with action had and "
            "send its rows. If these rows do answer it, send them again.",
        ),
    ),
)
WHERE_THEY_WERE = AskedCount(
    "position_heat counts where players were.",
    (
        (
            "count_kills",
            None,
            "These rows count kills or deaths. If the question only asks where players were, not where they got kills "
            "or died, run position_heat for the same rounds and place and send its rows. If these rows do answer it, "
            "send them again.",
        ),
    ),
)


@cache
def _abilities() -> tuple[re.Pattern[str], dict[str, str]]:
    """The ability names, however a coach spaces them: "ZERO/point" is also "zero point"."""
    names = {re.sub(r"[\W_]+", "", name).casefold(): name for name in ability_names()}
    spelled = [r"[\W_]*".join(re.split(r"[\W_]+", name)) for name in sorted(ability_names(), key=len, reverse=True)]
    return re.compile(rf"\b(?:{'|'.join(spelled)})\b", NO_CASE), names


def _named_abilities(question: str) -> list[str]:
    pattern, names = _abilities()
    return list(
        dict.fromkeys(names[re.sub(r"[\W_]+", "", found[0]).casefold()] for found in pattern.finditer(question))
    )


SIDE_NAME = r"(?:attack|defen[cs]e|offen[cs]e)"
SIDE = r"(?:attack(?:ing)?|defen[cs](?:e|ive)|defending|offen[cs](?:e|ive))"
BUY = r"(?:non[ -]?pistol|pistols?|ecos?|sav(?:e|ing) rounds?|(?:half|force|full)[ -]?buys?|force rounds?)"
KIND = r"(?:kills|frags|deaths)"
FREQUENCY = r"(?:(?:usually|normally|often) )?"
RANK_WORD = r"(?:the )?(?:most|least|fewest)"
TOPIC = r"(?:our|their) team"


@dataclass(frozen=True)
class MatchQuestion:
    tool: str
    measures: tuple[tuple[KillKind, bool | None], ...] = ()
    team_id: str | None = None
    player: str | None = None


def match_name(text: str) -> str:
    return plain_text(text.replace("’", "'"))


def match_question(
    question: str,
    teams: Mapping[str, str | None],
    coach: str,
    players: Mapping[str, str | None] | None = None,
) -> MatchQuestion | None:
    """Match a question, then read only whole-round qualifiers from its remaining words."""

    words = match_name(question).rstrip("?.!")
    other = next((team for team in teams if team != coach), None) if len(teams) == 2 else None
    names = {match_name(name): team for team, name in teams.items() if name}
    people = {match_name(name): team for name, team in (players or {}).items()}
    aliases = names | dict.fromkeys(("we", "us", "our", "our team"), coach)
    aliases.update(dict.fromkeys(("they", "them", "their", "their team", "the other team"), other))
    team = "|".join(re.escape(name) for name in sorted(aliases, key=len, reverse=True))
    player = "|".join(re.escape(name) for name in sorted(people.keys() - names.keys(), key=len, reverse=True))
    owner = rf"(?:our|their|(?:{team})'s?)"
    rounds = rf"(?:{SIDE} )?(?:{BUY} )?rounds?"
    tail = r"(?P<tail>(?: .*)?)"
    who = rf"(?:who|which player)(?: on (?P<subject>{TOPIC}))?"
    shapes = (
        (
            "rounds_won",
            rf"how many (?:of (?P<owner>{owner}) )?{rounds} (?:did|do|does|have|has) "
            rf"(?P<subject>{team}) {FREQUENCY}(?:win|won|lose|lost)",
        ),
        ("rounds_won", rf"what(?: is| was|'s) (?P<subject>{owner}) record"),
        ("rounds_won", rf"did (?P<subject>{team}) {FREQUENCY}win more rounds on {SIDE_NAME} or {SIDE_NAME}"),
        (
            "rank",
            rf"{who} {FREQUENCY}(?:got|had|has|gets|ended with) "
            rf"(?P<measures>{RANK_WORD} {KIND}(?: and {RANK_WORD} {KIND})?)",
        ),
        ("top", rf"{who} {FREQUENCY}top fragged"),
        ("died", rf"{who} {FREQUENCY}died (?:the )?(?P<order>most|least)"),
        (
            "total",
            rf"how many (?P<measures>{KIND}(?: and (?:how many )?{KIND})?) (?:did|do|does) "
            rf"(?P<subject>{player or '(?!)'}) {FREQUENCY}(?:get|have)",
        ),
        ("times", rf"how many times did (?P<subject>{player or '(?!)'}) {FREQUENCY}die"),
    )
    for label, pattern in shapes:
        if core := re.fullmatch(pattern + tail, words):
            form = label
            break
    else:
        return None

    def team_of(word: str) -> str | None:
        return aliases.get(word, aliases.get(word.removesuffix("'s").removesuffix("'")))

    fields = core.groupdict()
    subject = fields.get("subject")
    person = subject if form in ("total", "times") else None
    team_id = people.get(person) if person else team_of(subject) if subject else None
    if subject and team_id is None:
        return None
    buy_owners = [team_of(fields["owner"])] if fields.get("owner") else []
    # "Against their ecos" is about whose buy it was, so "our" and "their" don't name the team here.
    whom = "|".join(re.escape(name) for name in sorted(aliases.keys() - {"our", "their"}, key=len, reverse=True))
    slots = re.compile(
        rf"(?:on|in) (?:the )?(?:{SIDE_NAME} (?:and|or) {SIDE_NAME}(?: rounds?)?|{SIDE} rounds?|{SIDE_NAME})"
        rf"|as (?:the )?(?:attackers|defenders)"
        rf"|(?:(?:on|in) )?(?:(?P<owner>{owner}) )?(?:the )?{BUY}(?: rounds?)?"
        rf"|(?:on (?P<on>{TOPIC})|for (?P<for>{whom})|against (?P<against>{whom})(?! {BUY}\b))"
        r"|(?:in )?this game|overall"
    )
    remaining = fields["tail"].strip()
    while remaining:
        item = slots.match(remaining)
        if item is None or remaining[item.end() : item.end() + 1] not in ("", " "):
            return None
        if item["owner"]:
            buy_owners.append(team_of(item["owner"]))
        if group := item["on"] or item["for"] or item["against"]:
            named = team_of(group)
            if named is None:
                return None
            if item["against"]:
                if len(teams) != 2:
                    return None
                named = next(key for key in teams if key != named)
            if team_id and named != team_id:
                return None
            team_id = named
        remaining = remaining[item.end() :].lstrip()
    if any(owner_id is None or owner_id != team_id for owner_id in buy_owners):
        return None
    if form == "rounds_won":
        return MatchQuestion(form, team_id=team_id)
    if form == "top":
        measures = (("kills", False),)
    elif form in ("died", "times"):
        measures = (("deaths", fields.get("order") == "least" if form == "died" else None),)
    else:
        measures = tuple(
            dict.fromkeys(
                (
                    "deaths" if part.endswith("deaths") else "kills",
                    bool(re.search(r"\b(?:least|fewest)\b", part)) if form == "rank" else None,
                )
                for part in fields["measures"].split(" and ")
            )
        )
    return MatchQuestion("kill_totals", measures, team_id, person)


def names_sides(question: str, sides: Sequence[Side]) -> bool:
    """Whether these are all the sides the question's words name. "Attack non-pistol rounds" can be read without its
    side, which the model may still see and plain code must not miss."""
    words = match_name(question)
    named = {"attacker": r"\b(?:attack|offen[cs])", "defender": r"\bdefen[cds]"}
    return {side for side, word in named.items() if re.search(word, words)} == set(sides)


def buy_words(question: str) -> list[str]:
    """Each kind of buy the question names, in its own words."""
    return re.findall(rf"\b{BUY}\b", match_name(question))


def asked_count(question: str) -> AskedCount | None:
    asked = WHEN.sub(" ", question)
    if len(abilities := _named_abilities(asked)) == 2 and ORDER.search(asked):
        first, second = abilities
        return AskedCount(
            f"ability_order with ability {first} and with_ability {second} counts how often they were used close "
            "together, and which came first. ability_use counts each on its own."
        )
    if ADVICE.search(asked):
        return None
    gun_questions = [part for part in re.split(r"[.;?!]", asked) if GUN.search(GUN_ROUNDS.sub(" ", part))]
    if any(KILLS.search(part) and not HAD.search(part) for part in gun_questions):
        return KILLS_WITH_A_GUN
    if not KILLS.search(question) and any(map(HAD.search, gun_questions)):
        return HAD_A_GUN
    if BEING_THERE.search(asked) and not FIGHTS.search(question):
        return WHERE_THEY_WERE
    return None
