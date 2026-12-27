"""What an option's line says its ability does, held to Riot's own text of that ability (D-049).

On Abdullah's Mac the model sent a Prowler "through walls" and had a Fault Line "knock enemies away". So each effect
here has the words in Riot's text that back it, and the words that claim it in a line. It reads common wordings only:
an effect it doesn't know, or can't be sure is claimed, stays in the line."""

import re
from collections.abc import Iterable
from dataclasses import dataclass

# Who an ability does something to. "Slow enemy pushes" and "block the defenders' view" name what is theirs.
THEIRS = (
    r"(?:push(?:es)?|rush(?:es)?|rotat(?:es?|ions?)|advances?|retakes?|attacks?|execut(?:es?|ions?)|util\w*|abilit\w+|"
    r"setups?|positions?|vision|sight\w*|views?|lines?|angles?)\b"
)
WHO = (
    r"(?:(?:all|every|each|any|of|the|their|our|your|a|an|these|those|whole|other|nearby|enemy|opposing|incoming|"
    r"hidden|visible|first|closest)\s+){0,3}"
    r"(?:enem(?:y|ies)|players?|defenders?|attackers?|opponents?|targets?|holders?|anchors?|lurkers?|flankers?|"
    r"rotators?|duelists?|planters?|defusers?|teammates?|ally|allies|squad|team|them|him|her|people|"
    rf"any(?:one|body|thing)|every(?:one|body)|whoever|those)\b(?!'|\s+{THEIRS})"
)
# "Deafen, decay, and tether enemies": the players come after the last word of the list.
LISTED = r"(?:(?:\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or|then)\s+)[\w-]+)*"
# Not "send it through a wall", which makes no wall.
MAKES = (
    r"\b(?:creat|mak|form|rais|build|put|plac|deploy|drop|throw|set|send|launch|cast|leav|lay|act|spawn)\w*\s+"
    r"(?:(?:up|down|out|forward|as|like)\s+)?(?:(?:a|an|another|its)\s+)?"
    r"(?:(?!(?:through|to|from|on|onto|off|into|at|against|behind|near|by|above|over|along|between|past|around|under|"
    r"beside|across|of|in|with|and|or|that|which|the|so)\b)[\w-]+\s+){0,3}?"
)


def _to(verbs: str) -> str:
    return rf"\b(?:{verbs})(?:\s+(?:up|down|back|away))?{LISTED}\s+{WHO}"


def _left(how: str) -> str:
    """ "Leave them concussed", "whoever it hits gets concussed"."""
    return (
        rf"\b(?:(?:leav|mak|keep|hold|get|render)(?:e?s|ing|e)?\s+{WHO}|gets?|getting|is|are|stays?|left)\s+"
        rf"(?:[\w-]+\s+(?:and\s+)?){{0,2}}?(?:{how})\b"
    )


@dataclass(frozen=True)
class Effect:
    backed_by: re.Pattern[str]
    claims: re.Pattern[str]

    @classmethod
    def of(cls, backed_by: str, *claims: str):
        return cls(re.compile(rf"\b(?:{backed_by})", re.IGNORECASE), re.compile("|".join(claims), re.IGNORECASE))


EFFECTS = (
    Effect.of(r"walls?\b", r"\bthrough\s+(?:[\w-]+\s+){0,2}?walls?\b"),
    Effect.of(
        r"(?<!through a )walls?\b|barriers", rf"{MAKES}walls?\b(?!\s+(?:of\s+smoke|to\s+wall))", r"\bwalls?\s+off\b"
    ),
    Effect.of("knock", r"\bknock(?:s|ing)?\b(?!\s+out\b)"),
    # A grenade can push them out. A smoke or a flash can't. To force them out is a plan.
    Effect.of(
        r"knock|pull|push(?! forward)|damag|decay|chase|detain|levitat|shoots",
        rf"\b(?:push|shov)(?:e?s|ing|e)?\s+{WHO}\s+(?:out|off|away|back|from|into)\b",
    ),
    Effect.of("pull", rf"\b(?:pull|drag)(?:s|ging|ing)?\s+{WHO}\s+(?:together|(?:in)?to(?:wards?)?\s+(?:the|its)\b)"),
    Effect.of("slow|hinder", _to("slow(?:s|ing)?"), r"\bslow(?:ing)?\s+(?:zone|field|area)\b", _left("slowed")),
    Effect.of(
        "reveal|mark(?!er)|snapshot|track",
        r"\breveal(?:s|ing)?\b(?!\s+(?:our|your|us|you|itself)\b)",
        rf"\b(?:show|mark)(?:s|ing)?\s+(?:us\s+)?(?:where|who|{WHO})\b",
        _left("revealed|marked"),
    ),
    Effect.of(
        "flash|blind|nearsight",
        r"\bnear[\s-]?sight(?:s|ing)?\b",
        _to("(?:flash|blind)(?:es|s|ing)?"),
        _left(r"near[\s-]?sighted|blinded|flashed"),
    ),
    Effect.of("concuss", r"\bconcuss(?:es|ing)?\b", _to("stun(?:s|ning)?"), _left("concussed|stunned")),
    Effect.of(
        "concuss|flash|blind|nearsight|deafen",
        r"\bdisorient(?:s|ing)?\b",
        _to("daz(?:e|es|ing)"),
        _left("disoriented|dazed"),
    ),
    Effect.of(
        r"tether|detain|cocoon|net\b|levitat",
        r"\bdetain(?:s|ing)?\b",
        _to("(?:tether|immobili[sz]|root)(?:e?s|ing|e)?"),
        rf"\b(?:hold|pin|lock|trap|freez)(?:s|es|ing|e)?\s+{WHO}\s+in\s+place\b",
        _left("tethered|detained|immobili[sz]ed|rooted"),
    ),
    Effect.of(
        "suppress", r"\bsuppress(?:es|ing)?\b(?!\s+fire)", r"\bsilenc(?:e|es|ing)\b", _left("suppressed|silenced")
    ),
    Effect.of("deafen", r"\bdeafen(?:s|ing)?\b", _left("deaf(?:ened)?")),
    Effect.of("decay", r"\bdecay(?:s|ing)?\b", _left("decayed")),
    # "Leaves them vulnerable to a push" says they are open to it.
    Effect.of("vulnerable", _left(r"vulnerable(?!\s+to\b)"), r"\bappl(?:y|ies|ying)\s+vulnerab\w+"),
    Effect.of(r"\w*heal", r"\bheal(?:s|ing)?\b", r"\brestor\w+\s+(?:\w+\s+){0,3}?health\b"),
    Effect.of(
        "damag|shoot|decay",
        _to("damag(?:e|es|ing)|burn(?:s|ing)?|hurts|hurting|(?:to|and)\\s+hurt"),
        r"\b(?:deal|do|inflict|take)(?:s|es|ing)?\s+(?:(?!(?:less|no|more|extra)\b)\w+\s+){0,3}?damage\b",
        r"\bdamaging\s+(?:\w+\s+)?(?:zone|area|field|wall|cloud|smoke)\b",
    ),
    Effect.of("vulnerable|damag|shoot|decay", r"\b(?:deal|do|inflict|tak)(?:s|e|es|ing)?\s+(?:more|extra)\s+damage\b"),
    Effect.of(
        "smoke|cloud|vision",
        rf"{MAKES}(?:smokes?|smokescreen)\b",
        r"\bsmok(?:e|es|ing)\s+(?:(?:it|them)\s+)?(?:off|out)\b",
    ),
    Effect.of(
        "vision|smoke|cloud|wall|flash|blind|nearsight",
        r"\b(?:vision|sight)-block\w*",
        r"\bblock(?:s|ing)?\s+(?:[\w'-]+\s+){0,3}?(?:vision|sight\w*|views?|lines?\s+of\s+sight|angles?)\b",
    ),
    Effect.of(
        r"\w*block|vision|smoke|cloud|wall|barrier|shield|zone|damag|decay|tether|detain|concuss|slow|hinder|net\b|"
        r"destroy any",
        r"\bblock(?:s|ing)?\b",
    ),
    Effect.of("teleport|travel|return", r"\bteleport(?:s|ing)?\b"),
    Effect.of(r"\w*resurrect|re-stabilized|full health", r"\b(?:reviv|resurrect)(?:e|es|s|ing)?\b"),
    # "A nearby teammate", "one of your fallen teammates", and not "yourself near your teammates".
    Effect.of(
        "dead ally",
        r"\b(?:reviv|resurrect)(?:e|es|s|ing)?\s+"
        r"(?:(?:(?:a|an|the|your|our|any|another|one|two|both|all|every|each|of|first|last|dead|fallen|downed|nearby)"
        r"\s+){1,3}(?:\w+\s+)?)?(?:teammates?|ally|allies)\b",
    ),
    Effect.of("haste|combat stim", r"\bhaste\b", r"\bspeed\s+boost\b"),
    Effect.of("invisib|stealth", r"\binvisib\w+"),
    Effect.of("intangible|immun", r"\bintangib\w+", r"\bimmun\w+"),
)
# "EQUIP", "HOLD FIRE" and the like are the keys to press.
KEYS = re.compile(r"\b[A-Z]{2,}\b")
SO_WE = r"so\s+(?:that\s+)?(?:you|we|your|our|the\s+team|teammates?)"
# What else happens: "after Breach flashes the choke", "while they are concussed", "so your team can push them out". And
# what we avoid: "so we don't get flashed", but not the rest of "so we don't face-check and it goes through walls".
WHEN = re.compile(
    rf"\b(?:after|before|once|while|when(?:ever)?|if|until|without|avoid(?:s|ing)?|{SO_WE}(?=[^,.;:!?]*\bpush))\b"
    r"[^,.;:!?]*|"
    rf"\b{SO_WE}\s+(?:[\w'-]+\s+){{0,2}}?(?:(?:can)?not|\w+n't)\b"
    r"(?:(?!\b(?:and|as|because|since|but|then)\b|\s[-\u2013\u2014]\s)[^,.;:!?])*",
    re.IGNORECASE,
)


def unbacked(line: str, riots_texts: Iterable[str]) -> list[str]:
    """The words of an option's line that claim an effect none of these texts of Riot's has. In the line, players, teams
    and agents are "them", and the names of places are taken out."""
    line = WHEN.sub(" ", line)
    texts = [KEYS.sub(" ", text) for text in riots_texts]
    found = (
        effect.claims.search(line) for effect in EFFECTS if not any(effect.backed_by.search(text) for text in texts)
    )
    return list(dict.fromkeys(" ".join(claim[0].split()) for claim in found if claim))
