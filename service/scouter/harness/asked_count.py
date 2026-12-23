"""The count a question asks for, where the real model has been seen to send another one, or none.

It once answered who got kills with a gun with who had it, and whether players were in a place with their kills there.
Each fact is true, but a coach reads it as the answer to the question. Only those two mistakes are sent back: any other
rows may be the better answer, so they stay the model's choice. This reads common wordings only, as the checker does."""

import re
from collections.abc import Sequence
from dataclasses import dataclass
from functools import cache

from ..abilities import ability_names
from ..weapons import GUNS_BY_KEY
from .results import CountResult

NO_CASE = re.IGNORECASE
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
HAD = re.compile(
    r"\b(?:ha(?:d|ve|s|ving)|h(?:old|olds|olding|eld)|carr(?:y|ies|ied|ying)|bu(?:y|ys|ying)|bought)\b", NO_CASE
)
# "Were they recorded in B Site?", "are they on A?", "where do they stand?". A small "a" is the word, as in "on a buy".
PLACE = r"(?:the\s+)?(?:(?-i:[ABCbc])|mid|site|here|there)\b"
BEING_THERE = re.compile(
    rf"\brecorded\b|\bwhere\b[^.;?!]*\bst(?:and|ands|ood|anding)\b|\b(?:do|does|did)\s+\S+\s+stand\b|"
    rf"\b(?:is|are|was|were)\s+[\w'\u2019-]+\s+(?:(?:ever|usually|often|always|all)\s+)?(?:in|on|at)\s+{PLACE}",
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
    # The tool, and its action, whose rows were sent instead, and what to tell the model about them.
    mistaken_tool: str | None = None
    mistaken_action: str | None = None
    reason: str = ""

    def mistaken(self, results: Sequence[CountResult]) -> bool:
        """Whether every result is the count this one gets mistaken for. A row of any other kind lets them all stay."""
        return bool(results) and all(
            result.tool == self.mistaken_tool and self.mistaken_action in (None, getattr(result, "action", None))
            for result in results
        )


KILLS_WITH_A_GUN = AskedCount(
    "weapon_use with action kill counts kills with a gun.",
    "weapon_use",
    "had",
    "These rows count who had the gun, and the question asks about kills with it. Run weapon_use with action kill, "
    "and send its rows.",
)
WHERE_THEY_WERE = AskedCount(
    "position_heat counts where players were.",
    "count_kills",
    None,
    "These rows count kills or deaths, and the question asks where players were. Run position_heat for the same "
    "rounds and place, and send its rows.",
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
    if GUN.search(asked) and KILLS.search(asked) and not HAD.search(asked):
        return KILLS_WITH_A_GUN
    if BEING_THERE.search(asked) and not FIGHTS.search(question):
        return WHERE_THEY_WERE
    return None
