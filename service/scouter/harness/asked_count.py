"""What a question asks to have counted, when its own words leave no doubt.

The real model sometimes answers one question with the count for another: who had a gun for who got kills with it, or
kills in a place for being there. Each fact is true, but a coach reads it as the answer to the question. This reads
common wordings only, as the checker does, and says nothing about a question it can't place."""

import re
from dataclasses import dataclass
from functools import cache

from ..abilities import ability_names
from ..weapons import GUNS_BY_KEY
from .results import CountResult

NO_CASE = re.IGNORECASE
# Words that only say when, such as "before the plant", "after they get a kill" and "when Pell has the Operator".
WHEN = re.compile(
    r"\b(?:before|after)\s+(?:(?:the|a|our|their)\s+)?(?:spike\s+)?plant(?:s|ed|ing)?\b|"
    r"\b(?:(?:before|after)\s+(?:(?:they|we|he|she|i|you)\s+(?!(?:us|throw|cast)|threw)|(?:los|winn|gett|kill|sav)ing\b)|"
    r"(?:when(?:ever)?|while|if|once)\b(?!\s+(?:do|does|did|is|are|was|were|will)\b))[^,.;?!]*",
    NO_CASE,
)
# "How do we stop their Operator kills?" is answered with where they are, not with those kills.
ADVICE = re.compile(
    r"\b(?:how|what)\s+(?:to|(?:do|can|could|should|would)\s+(?:we|i))\b|\b(?:should|can|could)\s+(?:we|i)\b", NO_CASE
)
GUNS = rf"(?:{'|'.join(GUNS_BY_KEY.values())}|gun|weapon|rifle|op|awp)s?"
GUN = re.compile(rf"\b{GUNS}\b", NO_CASE)
KILLS = re.compile(r"\b(?:kill(?:s|ed|ing)?|frag(?:s|ged|ging)?)\b", NO_CASE)
# "Who had the Operator?" and "which guns do they buy?". Not "how do they hold B with the Operator?" or "a full buy".
HAD = re.compile(
    rf"\b(?:had|have|has|having|hold(?:s|ing)?|held|carr(?:y|ies|ied|ying)|buy(?:s|ing)?|bought)\s+"
    rf"(?:(?!with\b)[\w'\u2019-]+\s+){{0,3}}{GUNS}\b|"
    rf"\b{GUNS}\b[^.;?!]*?\b(?:do|does|did)\s+(?:[\w'\u2019-]+\s+){{1,3}}(?:have|hold|carry|buy)\b",
    NO_CASE,
)
WHERE = re.compile(r"\bwhere\b", NO_CASE)
USED = re.compile(r"\b(?:use|uses|used|using|util\w*)\b", NO_CASE)
STOOD = re.compile(
    r"\brecorded\b|\bwhere\b[^.;?!]*\b(?:stand|stood|standing|sit|sits|sitting|play|plays|playing|hold|holds|holding|"
    r"positioned|set\s+up|setting\s+up)\b",
    NO_CASE,
)
# Anything else a question about a place can ask to have counted there.
SOMETHING_ELSE = re.compile(
    r"\b(?:kill\w*|frag\w*|die|dies|died|dying|deaths?|dead|fights?|duels?|trade\w*|plant\w*|defus\w*|buy\w*|bought|"
    r"sav(?:e|es|ed|ing)|abilit\w*|util\w*|ult\w*|smok\w*|flash\w*|moll\w*|drones?|use|uses|used|using|throw\w*|threw|"
    r"cast\w*|win|wins|won|lose|loses|lost|losing)\b",
    NO_CASE,
)
ORDER = re.compile(
    r"\b(?:before|after|then|first|follow\w*|together|combo\w*|combin\w*|same\s+time|in\s+a\s+row)\b", NO_CASE
)


@dataclass(frozen=True)
class AskedCount:
    what: str
    tools: tuple[str, ...]
    run: str
    # Whether guns held or kills with them were asked for.
    action: str | None = None

    def counted_by(self, result: CountResult) -> bool:
        return result.tool in self.tools and self.action in (None, getattr(result, "action", None))

    @property
    def wrong_count(self) -> str:
        return f"The question asks {self.what}, and these rows don't count that. {self.run}"

    @property
    def fits(self) -> str:
        return f"A count fits: the question asks {self.what}. {self.run}"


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
    question = WHEN.sub(" ", question)
    if ADVICE.search(question):
        return None
    abilities = _named_abilities(question)
    if len(abilities) == 2 and ORDER.search(question) and not WHERE.search(question):
        first, second = abilities
        return AskedCount(
            f"about {first} and {second} close together",
            ("ability_order",),
            f"Run ability_order with ability {first} and with_ability {second}, and send its rows.",
        )
    if gun := next((part for part in re.split(r"[.;?!]", question) if GUN.search(part)), None):
        killed, had = KILLS.search(gun), HAD.search(gun)
        # No count says where a gun was, and "which guns have they used?" can mean either.
        if killed and not had and not WHERE.search(gun):
            return AskedCount(
                "about kills with a gun", ("weapon_use",), "Run weapon_use with action kill, and send its rows.", "kill"
            )
        if had and not killed and not WHERE.search(gun) and not USED.search(gun):
            return AskedCount(
                "who had a gun", ("weapon_use",), "Run weapon_use with action had, and send its rows.", "had"
            )
        return None
    if STOOD.search(question) and not abilities and not SOMETHING_ELSE.search(question):
        # An ability's row says where the player stood too.
        tools = ("position_heat", "ability_use")
        return AskedCount("where players were", tools, "Run position_heat for that place, and send its rows.")
    return None
