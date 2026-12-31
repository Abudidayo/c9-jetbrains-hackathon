"""The count a question asks for, where the real model has been seen to send another one, or none.

It once answered who got kills with a gun with who had it, and whether players were in a place with their kills there.
Each fact is true, but a coach reads it as the answer to the question. So the model is asked about such rows once, and
its second choice stands: a word list can't be sure what a question means. It reads common wordings only."""

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from functools import cache

from ..abilities import ability_names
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


SIDE = r"(?:attack|defen[cs]e|offen[cs]e)"
BUY = (
    r"(?:ecos?|sav(?:e|ing) rounds?|half[ -]?buys?|force[ -]?(?:buys?|rounds?)|full[ -]?buys?|pistols?|non[ -]?pistol)"
)
LEVEL = rf"(?:the )?{BUY}(?: rounds?)?"
SLOTS = (
    rf"(?: (?:on |in )?(?:the )?{SIDE}(?: (?:and|or) {SIDE})?(?: rounds?)?"
    rf"| (?:on |in )?(?:our |their )?{LEVEL}"
    r"| in this game| overall| on (?:our|their) team| for (?:us|them|{team}))*"
)
KIND = r"(?P<kind>kills|frags|deaths)"


@dataclass(frozen=True)
class MatchQuestion:
    tool: str
    kind: KillKind | None = None
    # None means a total, False means highest, True means lowest.
    least: bool | None = None
    subject: str | None = None


def match_question(question: str, teams: Iterable[str] = (), players: Iterable[str] = ()) -> MatchQuestion | None:
    """Read simple whole-game or whole-round counts. Every word must have a place in the question."""
    words = " ".join(question.strip().casefold().replace("’", "'").split()).rstrip("?.!")
    teams = tuple(teams)
    named = "|".join(re.escape(name.casefold()) for name in (*teams, *players) if name)
    team = "|".join(re.escape(name.casefold()) for name in teams if name) or r"(?!)"
    subject = rf"(?:we|they|our team|their team|the other team|{named or '(?!)'})"
    owner = rf"(?:our|their|(?:{team})'s?)"
    slot = SLOTS.format(team=f"(?:{team})")
    rounds = rf"(?:{SIDE} )?(?:{BUY} )?rounds?"
    for pattern in (
        rf"how many (?:of {owner} )?{rounds} (?:did|do|does|have|has) (?P<subject>{subject}) "
        rf"(?:win|won|lose|lost){slot}",
        rf"what(?: is| was|'s) (?P<subject>{owner}) record{slot}",
        rf"did (?P<subject>{subject}) win more rounds on {SIDE} or {SIDE}{slot}",
    ):
        if outcome := re.fullmatch(pattern, words):
            owner_word = outcome["subject"].removesuffix("'s").removesuffix("'")
            return MatchQuestion("rounds_won", subject=owner_word)
    who = r"(?:who|which player)(?: on (?:our|their) team)?"
    # In a ranking, a named team can only occur in a permitted team or buy slot.
    if rank := re.fullmatch(rf"{who} (?:got|had|has|gets|ended with) (?:the )?(most|least|fewest) {KIND}{slot}", words):
        return MatchQuestion("kill_totals", "deaths" if rank["kind"] == "deaths" else "kills", rank[1] != "most")
    if re.fullmatch(rf"{who} top fragged{slot}", words):
        return MatchQuestion("kill_totals", "kills", False)
    if rank := re.fullmatch(rf"{who} died (?:the )?(most|least){slot}", words):
        return MatchQuestion("kill_totals", "deaths", rank[1] == "least")
    if total := re.fullmatch(rf"how many {KIND} (?:did|do|does) (?P<subject>{subject}) (?:get|have){slot}", words):
        return MatchQuestion(
            "kill_totals", "deaths" if total["kind"] == "deaths" else "kills", subject=total["subject"]
        )
    if total := re.fullmatch(rf"how many times did (?P<subject>{subject}) die{slot}", words):
        return MatchQuestion("kill_totals", "deaths", subject=total["subject"])
    return None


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
