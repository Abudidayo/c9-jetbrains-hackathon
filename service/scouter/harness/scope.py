"""Which rounds a question asks about, and whether a count is about them."""

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Self

from ..models import Side
from ..places import known_maps
from ..weapons import GUNS_BY_KEY, SIDEARMS
from .asked_count import match_question
from .checker import BUY_LEVEL_WORDS, SIDE_WORDS
from .count import DuelRow, EconomyRow
from .find import side_label
from .match_counts import KillTotalRow, RoundWinRow
from .results import CountRow, RoundSet
from .weapon_count import WeaponRow

# Not "me", as "show me" says nothing about a team.
WE = re.compile(r"\b(?:we|us|ours?|i|my|mine)\b", re.IGNORECASE)
THEY = re.compile(r"\b(?:they|them|theirs?)\b", re.IGNORECASE)
# "On attack and defense", where only the first side has its "on".
BOTH_SIDES = re.compile(
    r"\b(?:attack|offen[cs]e)\s+(?:and|or|vs\.?|versus|compared\s+(?:to|with))\s+defen[cs]e\b|"
    r"\bdefen[cs]e\s+(?:and|or|vs\.?|versus|compared\s+(?:to|with))\s+(?:attack|offen[cs]e)\b",
    re.IGNORECASE,
)
NOT_PISTOL = re.compile(
    r"\b(?:non[ -]?|(?:not|no|without|except|excluding|besides|outside|apart\s+from)\s+"
    r"(?:(?:for|on|in)\s+)?(?:the\s+)?)pistols?\b",
    re.IGNORECASE,
)
# Gun descriptions such as "the default pistol", "with their pistols", "their sidearm" or "pistol kills". Not "their
# pistol" alone: "they won their pistol" means the pistol round.
SIDEARM_NAMES = "|".join(map(re.escape, SIDEARMS))
PISTOL_AS_GUN = re.compile(
    rf"\b(?:sidearms?\b|(?:(?:with|using|use|used|buy|bought|have|had)\s+"
    rf"(?:(?:a|the|any|their|our|my|your|his|her)\s+)?|(?:{SIDEARM_NAMES}|default|starting|starter|standard|stock|spawn)\s+)"
    r"pistols?\b(?!\s+rounds?\b)|(?<!non-)(?<!non\s)pistol\s+(?=kills?\b))",
    re.IGNORECASE,
)
PISTOL_WORD = re.compile(r"\bpistols?\b", re.IGNORECASE)
# "When they're saving", "did they force?". The words have other uses too, as in "force them off the site".
LOOSE_BUY_WORDS = {
    "eco": re.compile(r"\bsav(?:e|es|ed|ing)\b", re.IGNORECASE),
    "half buy": re.compile(r"\bforc(?:e|es|ed|ing)\b", re.IGNORECASE),
}
# "The round after a pistol" isn't a pistol round. "After planting on ecos" still means ecos.
NEXT_TO_A_BUY = re.compile(
    r"\b(?:after|before|following)\s+(?:(?!(?:on|in|during|when)\b)[\w'\u2019-]+\s+){0,4}?"
    r"(?:pistols?|ecos?|(?:half|full|force)[ -]?buys?|sav(?:e|es|ed|ing)|forc(?:e|es|ed|ing))\b",
    re.IGNORECASE,
)
# "The rounds we won", "rounds that Sentinels lost". Not "rounds we lost the first duel", where the round isn't lost.
WON_OR_LOST = re.compile(
    r"\brounds?\s+(\S+(?:\s+\S+){0,3}?)\s+(win|wins|won|lose|loses|lost)"
    r"(?=\s*(?:$|[^\w\s])|\s+(?:on|in|as|at|to|with|without|by|for|from|against|during|after|before|when|while|where|"
    r"what|who|which|how|if|and|or|but|did|do|does|is|are|was|were)\b)",
    re.IGNORECASE,
)
# "The rounds we should have won", "the round after we lost".
OTHER_ROUNDS = re.compile(
    r"\b(?:after|before|until|should|could|would|might|may|must|can|to|almost|nearly)\b", re.IGNORECASE
)
# "Where did we get kills", "how often do they plant": the counts have to be about that team. "How do we" asks for
# advice, which needs the other team's counts, and "did they kill Kite" is as much about where Kite died.
DONE = (
    r"(?:(?:get|got|getting|keep|kept|usually|mostly|often|always|ever|first|our|their|the|most|a|more|any)\s+){0,3}"
    r"(?:kills|(?<=\sa\s)kill|(?<=first\s)kill|die|died|dying|deaths?|plant|planted|planting|defuse|defused|defusing|"
    r"buy|bought|buying|stand|stood|standing)\b"
)
ASKS_WHAT_WAS_DONE = re.compile(
    rf"(?<!\bhow\s)\b(?:do|does|did|have|has|had|are|were)\s+(?:the\s+)?(\S+(?:\s+\S+){{0,2}}?)\s+{DONE}", re.IGNORECASE
)
# "Do they plant more than we do?" needs both teams' counts.
COMPARES = re.compile(
    r"\b(?:than|compared?|versus|vs|differen(?:t|tly|ce)(?:\s+\w+){0,2}\s+(?:from|between))\b", re.IGNORECASE
)
NOT = re.compile(r"\b(?:not|never)\b|n['\u2019]t\b", re.IGNORECASE)
# Words that point at the round open in the review, at the moment the coach asks. A "Now" that starts the question
# only leads into it, as in "Now, how do we get onto B?".
OPEN_ROUND = re.compile(
    r"\b(?:right\s+now|now|this\s+round|like\s+this|at\s+this\s+(?:point|moment|time)|currently)\b", re.IGNORECASE
)
HERE = re.compile(r"\bhere\b", re.IGNORECASE)
THIS_ROUND = re.compile(r"\b(?:this\s+round|like\s+this)\b", re.IGNORECASE)
LEADING_NOW = re.compile(r"^\W*now\b", re.IGNORECASE)
# "Why did we lose?", "how come they won B?", "what made us lose that round?". The counts say what happened, never why
# a round or the game was won or lost, so these get no answer before the model is asked. In doubt, a question is turned
# away: the coach then gets a question that can be answered. Left to the model, since the counts cover them: fights
# and duels won or lost ("how come Kite won so many fights?"), a win or loss right after a when word, which only says
# which rounds ("why do they save after they lose the pistol?"), and a remark on a loss beside another question.
_WORD = re.compile(r"\w+(?:['\u2019]\w+)*")
# "Why'd" and "what's" read as "why" and "what"; "won't" stays itself.
_CONTRACTION = re.compile(r"['\u2019](?:d|s|re|ve|ll|m)$")
_WINS_OR_LOSSES = frozenset(
    "win wins winning won lose loses losing lost loss losses beat beats beaten beating succeed succeeded success "
    "successful fail fails failed failing work works worked working collapse collapsed crumble crumbled".split()
)
# Nothing named after the verb, as in "how did we lose?" and "why does it work so well?", but not "work mid first".
_NO_OBJECT = (
    r"(?=\s*(?:$|[^\w\s])|\s+(?:on|in|at|to|with|without|for|from|against|after|before|when|while|if|and|or|but|up|"
    r"so(?!\s+many\b)|out|like|again|here|there|every|everytime|anymore|any\s+more|well|better|badly|now|today|because|"
    r"as|even|despite|once|twice|sometimes|often|properly|longer|enough|until|till|since|all|most|half|more|last|"
    r"anyway|either|too|yet|the\s+way|(?:this|that)\s+(?:rounds?|half|game|match|map|time|way|well))\b)"
)
# "The second half", "so many B rounds" and "13-5", which a team wins or loses as a whole. "The retake" only when lost,
# as how one was won is what the team did. Not "Kite that round" or "mid in the first half".
_WHICH = (
    r"(?:(?:the|that|this|those|these|our|their|an?|both|each|of|other|whole|same|so|many|first|second|third|last|final|"
    r"next|few|straight|two|three|four|five|\d+(?:st|nd|rd|th)?|[abc]|pistol|bonus|eco|save|buy|full|force|gun|"
    r"attack(?:ing)?|defen[cs]e|defending)\s+){0,5}"
)
_ROUNDS = (
    rf"{_WHICH}(?:rounds?|half|halves|games?|match|map(?!\s+(?:control|presence))|series|pistols?|(?:anti[- ]?)?ecos?|"
    r"bonus|overtime|\d+\s?-\s?\d+)\b"
)
_LEADS = rf"{_WHICH}(?:retakes?|post[- ]?plants?|clutch(?:es)?|lead|in\s+a\s+row)\b"
# More ways to say the same, and the plain words each is read as.
_READ_AS = (
    (rf"(?:drop(?:p\w+)?|thr[eo]w\w*)(?=\s+(?:{_ROUNDS}|{_LEADS}))", "lose"),
    # Not "how did they win mid?" or "how did we lose Kite?", which the counts can answer, nor "beat us to B".
    (
        r"how(?:['\u2019]?d|\s+(?:did|are|were|do(?=\s+\S+\s+keep\b)))\s+(?=(?:the\s+)?(?:\S+\s+){1,2}?"
        rf"(?:los(?:e|ing)\s+{_LEADS}|(?:los(?:e|ing)|win(?:ning)?|(?:beat(?:ing)?\s+(?:us|them)|fail(?:ing)?)"
        rf"(?!\s+to\b))(?:(?:\s+(?:it|this|that)(?:\s+one)?)?{_NO_OBJECT}|\s+{_ROUNDS})))",
        "why ",
    ),
    (
        r"what\s+(?:went\s+(?:so\s+)?wrong|was\s+(?:the|our|their)\s+turning\s+point|"
        rf"(?:cost|lost|won)\s+(?:us|them)\s+(?:{_ROUNDS}|the\s+site))\b",
        "why fail",
    ),
    (r"(?:f[ae]ll(?:s|ing|en)?\s+apart|br(?:eak|eaks|eaking|oke)\s+down|go(?:es|ing)?\s+(?:so\s+)?wrong)\b", "fail"),
    # "Why can't we hold B?", "why doesn't their setup hold?". Not "why don't they hold B?", which is their choice.
    (r"(?:cannot|can\s+not|could\s+not|(?:ca|could)n['\u2019]?t)\s+(?:\S+\s+){0,2}?(?:hold|close)\b", "fail"),
    (rf"(?:not|never|(?:did|do|does)n['\u2019]?t)\s+(?:\S+\s+){{0,2}}?hold{_NO_OBJECT}", "fail"),
    (
        r"(?:(?:did|do|does)n['\u2019]?t\s+(?:we|our\s+\S+)|(?:we|our\s+\S+)\s+(?:not|never|(?:did|do|does)n['\u2019]?t))"
        r"\s+(?:\S+\s+){0,2}?hold\b",
        "fail",
    ),
    (rf"work(?:s|ed|ing)?\b(?!{_NO_OBJECT})", "play"),
)
_WHEN = frozenset("after when whenever before if once until while time".split())
# A when clause set off by commas, as in "why, if we got more kills, did we lose?", is left out.
_ASIDE = re.compile(rf",\s*(?:{'|'.join(sorted(_WHEN))})\b[^,.?!;]*,", re.IGNORECASE)
_FIGHTS = re.compile(r"(?:gun|fire)?fights?|duels?|trades?|1v1s?|engagements?")
# What can come between a win or loss and the fights it is of: "won so many fights", "beat us in most of our duels".
_BEFORE_FIGHTS = frozenset(
    "us them in so many much most more of our their his her the that this those these a an all every few half some "
    "first opening".split()
)
# Before "why", these make the sentence a remark rather than a question: "I don't see why we keep losing it".
_REMARKS = frozenset("see understand get know sure idea".split())


def asks_who_played_better(question: str) -> bool:
    """A count alone cannot judge who played better."""
    return bool(
        re.fullmatch(
            r"(?:who|which (?:team|player)) (?:played|performed) (?:better|best|worse|worst)"
            r"(?: (?:on|in|during|overall)\b[^?!.]*)?[?!.]?",
            question.strip(),
            re.IGNORECASE,
        )
    )


def asks_why_won_or_lost(question: str) -> bool:
    """Whether the question asks why a round or the game was won or lost. A sentence that only remarks on a loss
    beside another question, as in "How do they hold B? I don't see why we keep losing it", leaves the question to
    the model. A why that is asked itself doesn't, as in "Why did we lose? Was it our economy?"."""
    # "How did we lose Ascent?", but not "Ascent mid".
    maps = "|".join(map(re.escape, known_maps()))
    question = re.sub(rf"\b(?:{maps})\b(?!\s+\w)", "map", question, flags=re.IGNORECASE)
    asked = remarked = asks_more = False
    for sentence in re.split(r"(?<=[.?!;])\s+", question.strip()):
        said = _ASIDE.sub(" ", sentence).casefold()
        for words, plainly in _READ_AS:
            said = re.sub(rf"\b{words}", plainly, said)
        words = [_CONTRACTION.sub("", word) for word in _WORD.findall(said)]
        at = _why_at(words)
        if at is None:
            asks_more |= sentence.endswith("?")
        elif not sentence.endswith("?") and _REMARKS.intersection(words[:at]):
            remarked = True
        else:
            asked = True
    return asked or (remarked and not asks_more)


_FIRST_KILL = (
    r"\b(?:(?:first|1st|opening)[\s-]*(?:kills?|bloods?|frags?|deaths?|duels?|(?:gun\s?)?fights?|engagements?)|"
    r"opening\s+picks?|entry\s+(?:kills?|frags?|duels?)|f[bk]s?|"
    # Not "their first pick", which is a map or an agent.
    r"(?:get|gets|getting|got)\s+(?:(?:the|a|our|their)\s+)?first\s+picks?"
    r"(?!\s+(?:of|in|on)\s+(?:the\s+)?(?:maps?|veto))|"
    # Not "where did they die first half?".
    r"(?:die|dies|died|dying|killed)\s+first(?!\s+(?:half|rounds?|pistols?|time))|"
    r"first\s+(?:\w+\s+)?(?:to\s+(?:die|fall|get\s+(?:a\s+|the\s+)?kill(?:ed)?)|killed))\b"
)
_FIRST_KILLS = re.compile(_FIRST_KILL, re.IGNORECASE)
# Something else to count in the same list, as in "kills and first kills" or "first bloods, plants and saves".
_COUNTED = r"\b(?:kills?|deaths?|trades?|plants?|defuses?|saves?|buys?|guns?|weapons?|abilities|utility)"
_THEN = r"(?:\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+)(?:(?:get|gets|got|their|our|the)\s+)?"
_LISTED = re.compile(
    rf"(?<!first )(?<!opening ){_COUNTED}{_THEN}{_FIRST_KILL}|{_FIRST_KILL}{_THEN}{_COUNTED}\b", re.IGNORECASE
)
# Where a sentence starts asking something, with at least two more words: "and where?" goes with what is before it.
_ASKS = re.compile(
    r"(?:^|[,:]\s*|\s(?:and|or|but|then|plus)\s+)(?=(?:(?:in|on|at|from|to|with|by|so|also|ok|then|and)\s+)*"
    r"(?:who|whos|what|whats|which|where|how|why|when(?=\s+(?:do|does|did|is|are|was|were))|do|does|did|is|are|was|"
    r"were|has|have|can|could|should|show|tell|give|list|walk|compare)\b(?:['\u2019]\w+)?(?:\s+[^\s,]+){2})",
    re.IGNORECASE,
)


def asks_about_first_kills(question: str) -> bool:
    """Whether the question mentions first kills or opening duels, which are out of the product."""
    return bool(_FIRST_KILLS.search(question))


def asks_only_about_first_kills(question: str) -> bool:
    """Whether nothing in the question can be answered without first kills. "After the first kill, where do they go?"
    can't, but part of "What did we buy, and who got the first kill?" or "How many kills and first kills?" can."""
    if not asks_about_first_kills(question) or _LISTED.search(question):
        return False
    for sentence in re.split(r"(?<=[.?!;])\s+", question.strip()):
        starts = [match.end() for match in _ASKS.finditer(sentence)]
        # What comes before the first part belongs to it, as in "when we got first blood, how often did we win?".
        ends = [*starts[1:], len(sentence)]
        parts = [sentence[start:end] for start, end in zip([0, *starts[1:]], ends, strict=True)] if starts else []
        if not all(map(asks_about_first_kills, parts)):
            return False
    return True


def _why_at(words: list[str]) -> int | None:
    """Where one sentence's words start asking why something was won or lost: "why", "how come", "what made" or
    "reason", with a win or loss up to nine words after it."""
    starts = [(at, at) for at, word in enumerate(words) if word in ("why", "reason", "reasons")]
    starts += [
        (at, at + 1)
        for at in range(len(words))
        if words[at : at + 2] in (["how", "come"], ["what", "made"], ["what", "caused"], ["the", "cause"])
    ]
    for first, last in sorted(starts):
        for at in range(last + 1, min(last + 11, len(words))):
            if (
                words[at] in _WINS_OR_LOSSES
                and not _names_rounds(words[last + 1 : at])
                and not _about_fights(words[at + 1 :])
            ):
                return first
    return None


def _names_rounds(between: list[str]) -> bool:
    """Whether the win or loss only says which rounds: it comes right after a when word, or one word after it, as in
    "after losing", "after they lose" or "every time they lose". Further on, as in "how come when they eco we lose?",
    the loss is what the question asks about."""
    return any(word in _WHEN for word in between[-2:])


def _about_fights(after: list[str]) -> bool:
    """Whether the win or loss is of fights: a fight word follows it, with only words like "so many" or "most of our"
    between, as in "won so many fights" but not "lose despite winning more fights"."""
    for word in after[:6]:
        if _FIGHTS.fullmatch(word):
            return True
        if word not in _BEFORE_FIGHTS:
            return False
    return False


# "How to get past this setup?" asks for advice without a "we".
ASKS_HOW = re.compile(r"\b(?:how\s+to|options?|ideas?|another\s+agent)\b", re.IGNORECASE)
# "How many kills did we get here?" is about us, but asks what happened.
ASKS_WHAT_HAPPENED = re.compile(
    r"\b(?:how\s+(?:many|much|often)|who|when|(?:did|have|had|were|was)\s+(?:we|our|i))\b", re.IGNORECASE
)


def may_need_options(question: str, *, about_us: bool) -> bool:
    return (about_us or bool(ASKS_HOW.search(question))) and not ASKS_WHAT_HAPPENED.search(question)


# Read from left to right by `asks_to_get_past`. "Us" is whoever plans to go in: "we", or a word that asks for a plan,
# such as "how". "Them" is the other team, or something else we do about a place, such as holding it. "Our" and "their"
# only count before either: in "They break our smoke and push into B", ours is what they break. Then come the words for
# getting onto, into or past a place, and last a doer only the sentence tells, such as Jett in "Jett pushing into B".
_INTO = r"(?:onto|into|past|through)"
_WAYS = r"(?:ways?|options?|ideas?|plans?|paths?|routes?)"
_WHO_GOES_IN = re.compile(
    r"\b(?:(?P<us>"
    r"(?:walk|talk|take|run|guide)\s+(?:me|us)\s+through|(?:can|could|should|would|will|do|does)\s+(?:our|my)|"
    rf"we|i|how(?!\s+their\b)|whats?|which|best|(?<!['\u2019]s\s){_WAYS}"
    r")|(?P<them>"
    r"they|them|enem(?:y|ies)|opponents?|other\s+(?:team|side)|(?:a|any)\s+team|how\s+their|"
    # "Their way into B", "against the entry", "a B rush", "the way into B".
    rf"(?:their|against|vs|versus)\s+(?:\S+\s+){{0,3}}?(?:attack|hit|push|rush|exec\w*|take|entry|{_WAYS})|"
    r"(?:(?-i:an?)|the|this|that)\s+(?:(?!to\b)\S+\s+){0,2}?(?:attack|hit|push|rush|exec\w*)|"
    rf"the\s+(?:{_WAYS}|entry|entrances?)\s+(?:in|{_INTO})|"
    # "Does Juno get onto B", "so Juno can't get in", "let Juno get past", "Raze gets onto B".
    r"(?:does|did|so(?:\s+that)?|let(?:ting)?)\s+(?!(?:we|us|our|i|me|my|you)\b)\w+|"
    r"(?<!\bour\s)(?:gets|goes|runs|walks|comes|pushes|rushes|breaks|sneaks|dashes|hits|executes|entries)"
    rf"(?=\s+(?:{_INTO}|in|up)\b)|"
    # What else we do about a place, or do once or while we take it.
    r"(?:after|once|while)\s+(?:we|i|you|\w+ing)|"
    r"(?:about|when|whenever|if|before|until|as|after|once|while)(?!\s+\w+ing\b)|"
    r"hold(?:ing)?|held|defend(?:ing)?|defen[cs]e|stop(?:ping)?(?!\s+(?:us|\w+ing)\b)|keep(?:ing)?|back|hard(?:er)?|"
    r"dangerous|clos(?:e|ing)|"
    r"(?:block|cut|cover|guard|watch|protect|deny|prevent|retak|rotat|delay|slow|stall|punish|trap|catch|lock|shut|"
    r"contain|disrupt|spot|hear|deal|handl|answer|counter|respond|react)\w*"
    # "Cover both ways into B".
    rf"(?:\s+(?:\S+\s+){{0,4}}?{_WAYS}(?=\s+{_INTO}\b))?|"
    rf"(?:see|look|shoot|throw)\w*\s+(?:(?!to\b)\S+\s+){{0,3}}?{_INTO}"
    r")|(?P<ours>our|us|my|me)|(?P<theirs>their)|(?P<going_in>"
    rf"(?:{_INTO}|get(?:ting)?\s+(?:in|inside|on|to(?=\s+(?:the\s+|a\s+|[abc]\s+)?site)|up|by|around|across|"
    r"(?:\w+\s+)?control)|(?:go|walk|split)(?:t?ing)?\s+(?:in|inside|up|[bc]|(?-i:A))|"
    r"tak(?:e|ing)(?!\s*$|\s+(?:in|(?:\w+\s+){0,3}?(?:long|back))\b)|(?<!on\s)attack(?:ing)?|"
    r"(?<!get\s)(?:hit(?:ting)?|push(?:ing)?)(?!\s+(?:them|him|her|back)\b)|rush(?:ing)?|exec|execut(?:e|ing)|"
    r"enter(?:ing)?|entry|break(?:ing)?|crack(?:ing)?|clear(?:ing)?|open(?:ing)?)"
    # Not "through the pistol round", "take better fights" or "break their push".
    r"(?!\s+(?:(?!(?:on|in|with|at|for|and|to)\b)\S+\s+){0,2}?"
    r"(?:rounds?|half|econ\w*|kills?|picks?|duels?|fights?|push|rush|attack)\b)"
    # "Jett pushing into B", but not "before pushing" or "of taking".
    r")|(?P<doer>(?!(?:for|by|before|when|while|of|on|about|with|without|from|to|in|at|than|and|or|then|up|off|re|keep|"
    r"start|stop|avoid|try|consider|worth|are|is|be|not|just|even|always|team|you|tips?)\b)\w[\w'\u2019-]*\s+"
    rf"(?=(?:\w+ing\s+(?:{_INTO}|in|up|by|around)|taking|attacking|hitting|pushing|rushing|executing|entering|breaking)"
    r"\b)))\b",
    re.IGNORECASE,
)
# "How do we watch flank while we take B?" is about watching a place.
_FLANK = re.compile(r"\bflank", re.IGNORECASE)


def asks_to_get_past(question: str, their_names: Iterable[str] = ()) -> bool:
    """Whether the question is about us getting onto, into or past a place, by common wordings: in one of its sentences,
    the one named last before a word for going in is us. A sentence about our defense never is. This only decides which
    abilities are named first."""
    for name in their_names:
        question = re.sub(rf"(?<!\w){re.escape(name)}(?!\w)", "they", question, flags=re.IGNORECASE)
    for sentence in re.split(r"[.;?!]", question):
        # "On defense" is their side in "How do we get past them on defense?".
        we_defend = "defender" in sides_in(sentence) and not THEY.search(sentence)
        if we_defend or _FLANK.search(sentence):
            continue
        we_go = None
        for word in _WHO_GOES_IN.finditer(sentence):
            if word["going_in"]:
                if we_go:
                    return True
            elif we_go is None or not (word["ours"] or word["theirs"]):
                we_go = bool(word["us"] or word["ours"])
    return False


RETAKES = re.compile(r"\b(?:retak(?:e|es|en|ing)|retook)\b", re.IGNORECASE)
_THE_SPIKE = r"(?:(?:the|our|their)\s+)?(?:planted\s+)?(?:spike|bomb|plant)"
_AFTER_PLANT = re.compile(
    rf"\b(?:retak\w+|retook|defus\w+|post[- ]?plants?|planted|(?:after|once)\s+(?:\S+\s+){{0,3}}?(?:plant\w*|down)|"
    rf"(?:protect|guard|defend|hold|watch)\w*\s+{_THE_SPIKE}|{_THE_SPIKE}(?:['\u2019]?s|\s+is|\s+goes)?\s+down)\b",
    re.IGNORECASE,
)
_BEFORE_PLANT = re.compile(r"\b(?:before|until)\s+(?:\S+\s+){0,3}?plant\w*", re.IGNORECASE)


def asks_after_plant(question: str) -> bool:
    return bool(_AFTER_PLANT.search(_BEFORE_PLANT.sub(" ", question)))


# What a team does on one side, read from left to right by `side_to_count`. A plant turns the jobs round: the team that
# planted holds the site and the other one takes it back.
_STOP = r"(?:stop|den(?:y|ie)|delay|prevent|contest|slow|stall)(?:s|p?ed|p?ing|d)?"
# What we stop when we are the ones going in: "stop them from rotating", "slow their setup". Not what we do it with.
_THEIR_DEFENSE = (
    r"(?:(?!with\b|using\b)\S+\s+){0,3}?(?:rotat|flank|hold|defen[cds]|set-?up|stack|anchor|crossfire|trip|turret|smok|"
    r"util|stall|fall|camp|hid(?:e|ing)|sitting|peek|wall)\w*"
)
# "Where did Kite die holding the Operator?" names no side.
_A_GUN = (
    rf"(?:(?:an?|the|his|her|their|our)\s+)?(?:{'|'.join(GUNS_BY_KEY.values())}|gun|weapon|rifle|op|awp|ult|util|"
    r"flashe?|smoke)s?\b"
)
_PLAYING = r"(?:play|run|set)(?:s|ed|ting|n?ing)?\s+(?:up\s+)?(?:(?:an?|the|his|good|better)\s+)?"
_PLAYS = re.compile(
    rf"\b(?:(?P<defends>{_STOP}\s+(?:\S+\s+){{0,3}}?(?:plant(?:s|ed|ing)?|(?:get|put)\w*\s+{_THE_SPIKE}\s+down))|"
    rf"(?P<planted>{_STOP}\s+(?:\S+\s+){{0,3}}?(?:retak|defus)\w+|(?:protect|guard|defend|hold|watch)\w*\s+{_THE_SPIKE}|"
    rf"(?:gets?|got|have|has|puts?)\s+{_THE_SPIKE}\s+down|post[- ]?plants?|plant(?:s|ed|ing)?)|"
    r"(?P<retakes>retak\w+|retook|defus\w+|(?:get|tak(?:e|ing)|win)\w*\s+(?:\S+\s+){0,2}?back|com(?:e|es|ing)\s+back)|"
    rf"(?P<attacks>attack(?:s|ed|ing)?|exec(?:ut\w+|s)?|t[- ](?:side|half)|{_PLAYING}offen[cs]e)|"
    r"(?P<goes_in>push(?:es|ed|ing)?(?!\s+out)|rush(?:es|ed|ing)?|hit(?:s|ting)?(?!\s+(?:\w+\s+)?shots)|"
    r"tak(?:e|es|ing)|took|(?:com|go|get|walk|run)\w*\s+(?:in|into|onto|through|mid|(?-i:[ABC])|[bc]))|"
    rf"(?P<holds>(?:hold(?:s|ing)?(?!\s+(?:back|flank))|held)(?!\s+(?:on\s?to\s+)?{_A_GUN})|"
    r"defend(?:s|ed|ing)?|wait(?:s|ed|ing)?\s+for\s+(?:us|them)|"
    r"anchor(?:s|ed|ing)?|(?<!too\s)stack(?:s|ed|ing)?|ct[- ](?:side|half)|"
    rf"{_PLAYING}defen[cs]e|"
    rf"{_STOP}(?!\s+{_THEIR_DEFENSE})"
    r"(?=\s+(?:us\b|(?:\S+\s+){0,3}?(?:them|him|it|this|that|push\w*|rush\w*|hits?|exec\w*|entry|attack\w*|lurk\w*)|"
    r"(?:\S+\s+){2,4}?(?:onto|into)))))\b",
    re.IGNORECASE,
)
# "Their defense", "our B offense". Not "how do we beat aggressive defense?", which is theirs.
_WHOSE_SIDE = re.compile(
    r"\b(?:(?P<us>(?:our|my|we['\u2019]s)\s+(?:\S+\s+){0,2}?|we\s+)|"
    r"(?:their|(?:they|enem(?:y|ies)|opponents?|other\s+team)['\u2019]s?)\s+(?:\S+\s+){0,2}?|"
    r"(?:they|enem(?:y|ies)|opponents?|other\s+team)\s+)(?:(?P<attacks>offen[cs]e)|defen[cs]e)\b",
    re.IGNORECASE,
)
# "Our B hit", "our split onto A". A push without a site can be one out of a place we hold.
_OUR_HIT = re.compile(
    r"\bour\s+(?:(?!(?:retake|defen[cs]e|hold)\b)[\w-]+\s+){0,2}?(?:hits?|execut(?:es?|ions?)|execs?|"
    r"(?:rush(?:es)?|splits?|tak(?:es?|ing))(?=\s+(?:in|on|to|into|onto|at|of)\b)|"
    r"(?:(?-i:[ABC])|[bc])(?:[- ]site)?\s+(?:push(?:es)?|rush(?:es)?|splits?|takes?|attacks?|entry))\b",
    re.IGNORECASE,
)
# "How do we break their A execute?", "beat their default": they come in, and we aren't the ones who break in.
_ON_THEIR_HIT = re.compile(
    r"\b(?:break|beat|stop|counter|punish|shut|handl|deal|read|crack|slow|delay)\w*\s+(?:(?:up|down|with)\s+)?their\s+"
    r"(?:(?!(?:retake|defen[cs]e|hold)\b)[\w-]+\s+){0,2}?"
    r"(?:hits?|execut(?:es?|ions?)|execs?|rush(?:es)?|push(?:es)?|splits?|defaults?|attacks?|entry)\b"
    r"(?!\s+(?:set-?ups?|holds?|positions?|spots?|smokes?|util\w*|defen[cs]e)\b)",
    re.IGNORECASE,
)
# "How do we get to site for the retake?": the way in is back in, so it isn't the attack that `asks_to_get_past` reads.
# Not "do they do that during our hits, or only for the retake?", where "our" is of something else.
_FOR_A_RETAKE = re.compile(r"\bfor\s+(?:the|a)\s+(?:(?:[abc]|site)\s+)?retake\b", re.IGNORECASE)
_US = re.compile(r"\s+us\b", re.IGNORECASE)
_DEFENDERS_TOO = re.compile(r"push|rush|tak|took", re.IGNORECASE)
# "How many kills do they get in B Main?" is no way in.
_GETS_KILLS = re.compile(r"\b(?:kills?|frags?|picks?|deaths?)\b", re.IGNORECASE)
# "The push" and "a quick hit" are no play of the team named before them. Nor is "take a duel" going in.
_A_NOUN = re.compile(
    r"\b(?:the|an?)\s+(?:(?!(?:and|or|but|then|to|of|in|on|at|from|with|for|after|when|if|while|we|they|team|enemy|"
    r"opponents?|players?|guys?|defenders?|attackers?)\b)[\w-]+\s+){0,2}$",
    re.IGNORECASE,
)
_TAKES_A_FIGHT = re.compile(
    r"\b(?:tak(?:e|es|ing)|took)\s+(?:(?:(?!with|in\b)\w+\s+){0,3}(?:duels?|fights?|damage|time|picks?|shots?|op|operator)|too)\b",
    re.IGNORECASE,
)
_DOES = (
    r"(?=\s+(?:(?:to|from|for|into)\s+)?(?:hold|defend|anchor|stack|stop|delay|slow|retak|defus|plant|attack|push|rush|"
    r"hit|exec|tak|com|go|get|walk|run))"
)
_DOER = re.compile(
    rf"\b(?:(?P<us>we|i|our|my|us{_DOES}|should\s+they)|"
    rf"(?P<them>they(?:re)?|theirs?|them{_DOES}|enem(?:y|ies)|opponents?|other\s+team)|"
    r"(?:some|any)(?:one|body)|who(?!\s+should)|(?:the|that)\s+(?:guy|player|one))\b",
    re.IGNORECASE,
)
# "How do we beat them on defense?" can mean either team's.
_THEM_ON = re.compile(r"\bthem\s+(?:on|in|as|playing)\s+(?:the\s+)?\S+$", re.IGNORECASE)
_DONE_BY = re.compile(r"\s+(?:\S+\s+){0,2}?(?:for|by)\s+(us|them)\b", re.IGNORECASE)
_ADVICE = re.compile(
    r"\b(?:how\s+to|wh(?:ere|at)\s+to|best|options?|ideas?|plans?|ways?|tips?|help|give\s+me|should|need|worth|good|"
    r"advice)\b",
    re.IGNORECASE,
)
# "How do we hold B after we take it?", "once we're in", "after our entry", "we took B, how do we hold it?": we came in
# on attack. Not "once we have it back" or "when we get pushed".
_ONCE_TAKEN = re.compile(
    r"\b(?:(?:after|once|when|if)\s+(?:we|i)(?:['\u2019](?:ve|re))?\s+(?:(?:have|are|finally|already)\s+)?"
    r"(?:tak(?:e|en)|took|captured?|clear(?:ed)?|secured?|enter(?:ed)?|gain(?:ed)?|br(?:eak|oke)\s+in|"
    r"(?:push|rush|hit)(?:ed)?(?!\s+(?:out|them|him|back))|(?:g[eo]t|have|win|won|on|in|onto|into)"
    r"(?=\s*(?:$|[^\w\s])|\s+(?:it|this|that|here|there|in|on|onto|into|inside|control|space|mid|(?:the\s+)?site|[abc])\b))|"
    r"after\s+(?:taking|capturing|clearing|securing|entering|gaining|getting\s+(?:in|on)(?:to)?|"
    r"(?:our|an?|the)\s+(?:\S+\s+)?entry|our\s+(?:\S+\s+)?(?:hit|push|rush|execute))|"
    r"once\s+it['\u2019]?s\s+ours|we(?:['\u2019]ve|\s+have)?\s+(?:took|taken))\b(?!\s+(?:\S+\s+){0,2}?back\b)|"
    r"\b(?:tak(?:e|ing)|get(?:ting)?)\s+(?:\S+\s+){1,3}?and\s+(?:then\s+)?(?:hold|defend)",
    re.IGNORECASE,
)
# In "My players get stuck in A Main. How can they get through it?", "they" can be either team.
_OUR_PLAYERS = re.compile(
    r"^(?:(?!\b(?:they|their|them|enemy|opponents?)\b).)*?\b(?:my|our)\s+(?:players|guys|boys)\b", re.IGNORECASE
)


def _doer(clause: str, play: re.Match[str]) -> str | None:
    """Us or them: the team named last before the play, or right after it, as in "who anchors A for them?". When no
    team is named, it is us if the question asks for advice or starts with the play, as in "Holding A with two?"."""
    if by := _DONE_BY.match(clause, play.end()):
        return by[1].lower()
    if _THEM_ON.search(clause[: play.end()]):
        return None
    before = [team for team in _DOER.finditer(clause) if team.end() <= play.start()]
    if before:
        return before[-1].lastgroup
    starts = play[0].endswith("ing") and not clause[: play.start()].strip(" ,:")
    return "us" if starts or _ADVICE.search(clause) else None


def side_to_count(
    question: str, their_names: Iterable[str] = (), our_names: Iterable[str] = (), *, firmly: bool = False
) -> Side | None:
    """The other team's side in the rounds a question about a place is about, by common wordings. None when its words
    don't say, or don't agree. It decides which rounds are counted before the model starts, and whether the model is
    asked once about rows from the other side. It never turns an answer down. Firmly leaves out what defenders do as
    well, such as "they push"."""
    for names, team in ((their_names, "they"), (our_names, "we")):
        for name in names:
            question = re.sub(rf"(?<!\w){re.escape(name)}(?!\w)", team, question, flags=re.IGNORECASE)
    if BOTH_SIDES.search(question):
        return None
    if _OUR_PLAYERS.search(question):
        question = re.sub(r"\bthey\b", "people", question, flags=re.IGNORECASE)
    done: list[tuple[str, str]] = []
    for clause in re.split(r"[.;?!]", question):
        for play in _PLAYS.finditer(clause):
            before = clause[: play.start()]
            if play[0].lower().startswith("get") and _GETS_KILLS.search(before):
                continue
            # "What's waiting for us there?", "what do they use to slow us down?"
            by_them = play["holds"] and (play[0].lower().endswith(" us") or _US.match(clause, play.end()))
            if _A_NOUN.search(before) or (team := "them" if by_them else _doer(clause, play)) is None:
                continue
            if firmly and team != "us" and _DEFENDERS_TOO.match(play[0]):
                continue
            # Whether we go in is for `asks_to_get_past` to say.
            if play["goes_in"] and (team == "us" or _TAKES_A_FIGHT.match(clause, play.start())):
                continue
            done.append((play.lastgroup, team))
        done += [
            ("attacks" if said["attacks"] else "holds", "us" if said["us"] else "them")
            for said in _WHOSE_SIDE.finditer(clause)
        ]
        for side, words in SIDE_WORDS.items():
            done += [
                ("attacks" if side == "attacker" else "holds", team)
                for said in words.finditer(clause)
                if (team := _doer(clause, said))
            ]
        our_hit = _OUR_HIT.search(clause)
        if _ON_THEIR_HIT.search(clause):
            done.append(("attacks", "them"))
        elif our_hit or asks_to_get_past(_TAKES_A_FIGHT.sub(" ", clause)):
            done.append(("attacks", "us"))
        if not our_hit:
            done += [("retakes", team) for said in _FOR_A_RETAKE.finditer(clause) if (team := _doer(clause, said))]
    if after := [(play, team) for play, team in done if play in ("planted", "retakes")]:
        done = after
    elif asks_after_plant(question):
        done = [("planted", team) for play, team in done if play == "holds"] or done
    sides: set[Side] = {
        "defender" if (play in ("attacks", "goes_in", "planted")) == (team == "us") else "attacker"
        for play, team in done
    }
    side = sides.pop() if len(sides) == 1 else None
    return None if side == "attacker" and _ONCE_TAKEN.search(_TAKES_A_FIGHT.sub(" ", question)) else side


def asks_about_the_open_round(question: str, *, place_shown: bool = True) -> bool:
    """Whether the question points at the round open in the review. A question that names a side asks about that side,
    as in "Do they hold B like this on defense too?", so it keeps it. "Here" is the highlighted place, and the open
    round when no place is highlighted, as in "What did we buy here?"."""
    if sides_in(question):
        return False
    question = LEADING_NOW.sub("", question, count=1)
    return bool(OPEN_ROUND.search(question) or (not place_shown and HERE.search(question)))


def sides_in(question: str) -> list[Side]:
    both = BOTH_SIDES.search(question)
    return [side for side, words in SIDE_WORDS.items() if both or words.search(question)]


def buys_in(question: str, *, loosely: bool = False) -> list[str]:
    """The buy levels a question names. Loosely is enough to get their rounds ready, not to refuse an answer."""
    question = PISTOL_AS_GUN.sub(" ", question)
    question = NEXT_TO_A_BUY.sub(" ", question)
    rest = NOT_PISTOL.sub(" ", question)
    levels = [
        level
        for level, words in BUY_LEVEL_WORDS.items()
        # "The defense pistol" doesn't say "pistol rounds" the way a claim has to, but the coach means them.
        if words.search(rest)
        or (level == "pistol" and PISTOL_WORD.search(rest))
        or (loosely and level in LOOSE_BUY_WORDS and LOOSE_BUY_WORDS[level].search(rest))
    ]
    return [*levels, "non-pistol"] if rest != question else levels


def buy_filter(level: str) -> dict[str, object]:
    """The `find_rounds` argument for a buy level from `buys_in`."""
    return {"pistol": level == "pistol"} if level in ("pistol", "non-pistol") else {"buy_level": level}


def _teams_in(question: str, teams: dict[str, str | None], coach_team_id: str) -> set[str]:
    """The teams a question is about, by name or as "we" and "they"."""
    return {
        team_id
        for team_id, name in teams.items()
        if (WE if team_id == coach_team_id else THEY).search(question)
        or (name and re.search(rf"(?<!\w){re.escape(name)}(?!\w)", question, re.IGNORECASE))
    }


def winner_in(question: str, teams: dict[str, str | None], coach_team_id: str) -> str | None:
    """The team that won the rounds a question names, as in "the rounds we lost"."""
    intent = match_question(question, [name for name in teams.values() if name])
    if intent and intent.tool == "rounds_won":
        return None
    named = WON_OR_LOST.search(question)
    if named is None or OTHER_ROUNDS.search(named[1]) or len(teams) != 2:
        return None
    subject = _teams_in(named[1], teams, coach_team_id)
    if len(subject) != 1:
        return None
    won = named[2].casefold().startswith("w") != bool(NOT.search(named[1]))
    return next(team_id for team_id in teams if (team_id in subject) == won)


def doer_in(question: str, teams: dict[str, str | None], coach_team_id: str) -> str | None:
    """The one team whose kills, deaths, plants, buys or positions a question asks for, if it doesn't compare teams."""
    if COMPARES.search(question) and len(_teams_in(question, teams, coach_team_id)) > 1:
        return None
    doers = set()
    for match in ASKS_WHAT_WAS_DONE.finditer(question):
        for team_id, name in teams.items():
            words = WE if team_id == coach_team_id else THEY
            if words.fullmatch(match[1]) or (name and match[1].casefold() == name.casefold()):
                doers.add(team_id)
    return doers.pop() if len(doers) == 1 else None


@dataclass(frozen=True)
class AskedRounds:
    sides: list[Side]
    buys: list[str]
    team_ids: set[str]
    team_names: list[str]
    winner: str | None
    winner_name: str | None
    doer: str | None
    doer_name: str | None
    pistol_as_gun: bool = False
    match_team: str | None = None

    @classmethod
    def of(cls, question: str, teams: dict[str, str | None], coach_team_id: str) -> Self:
        team_ids = _teams_in(question, teams, coach_team_id)
        names = [name for team_id, name in teams.items() if team_id in team_ids and name]
        winner = winner_in(question, teams, coach_team_id)
        doer = doer_in(question, teams, coach_team_id)
        intent = match_question(question, [name for name in teams.values() if name])
        subjects = _teams_in(intent.subject, teams, coach_team_id) if intent and intent.subject else set()
        if intent and intent.least is not None:
            subjects = team_ids
        match_team = next(iter(subjects)) if len(subjects) == 1 else None
        return cls(
            sides_in(question),
            buys_in(question),
            team_ids,
            names,
            winner,
            teams.get(winner),
            doer,
            teams.get(doer),
            bool(PISTOL_AS_GUN.search(question)),
            match_team,
        )

    def by_the_doer(self, row: CountRow) -> bool:
        """Whether a row is about the team whose kills, plants or buys the question asks for, if it asks for one's."""
        # A row of fights is about both teams. A row whose team isn't known is about neither.
        if isinstance(row, (RoundWinRow, KillTotalRow)) and self.match_team is not None:
            return row.team_id == self.match_team
        return self.doer is None or isinstance(row, DuelRow) or getattr(row, "team_id", None) == self.doer

    @property
    def wrong_team(self) -> str:
        name = self.doer_name or (self.team_names[0] if len(self.team_names) == 1 else "one team")
        return f"The question asks what {name} did, and this row is about the other team. Count {name} instead."

    def _fits(self, row: CountRow, rounds: RoundSet, side: Side | None, buy: str | None) -> bool:
        """Whether one team played this side at this buy level in the counted rounds. Both teams play the same rounds,
        so "what waits for Cloud9 on defense" also fits a count of what Sentinels did in those rounds."""
        if not self.by_the_doer(row):
            return False
        if isinstance(row, WeaponRow) and self.pistol_as_gun and rounds.pistol is not None:
            if ("pistol" if rounds.pistol else "non-pistol") not in self.buys:
                return False
        if self.winner and (rounds.winner is None or (rounds.winner == "team") != (rounds.team_id == self.winner)):
            return False
        counted = getattr(row, "team_id", None) or rounds.team_id
        if len(self.team_ids) == 1:
            teams = self.team_ids
        else:
            # "How do we get past them on defense?" can mean either team's side. Without a team, it's the counted one's.
            teams = {counted, rounds.team_id} if self.team_ids else {counted}
        return any(
            side in (None, side_of(team, rounds)) and (buy is None or buy in _buys(team, row, rounds)) for team in teams
        )

    def fits(self, row: CountRow, rounds: RoundSet) -> bool:
        """Whether a count is about some of the rounds the question names."""
        return any(self._fits(row, rounds, side, buy) for side in self.sides or [None] for buy in self.buys or [None])

    def not_covered(self, counts: Sequence[tuple[CountRow, RoundSet]]) -> str | None:
        """Why the counts don't answer for every side and buy level the question names, or for the rounds one team won,
        so "on ecos" isn't answered with every round."""

        def covered(sides: list, buys: list) -> bool:
            return any(self._fits(row, rounds, side, buy) for row, rounds in counts for side in sides for buy in buys)

        sides, buys = self.sides or [None], self.buys or [None]
        if all(covered([side], buys) for side in sides) and all(covered(sides, [buy]) for buy in buys):
            return None
        named = " ".join(filter(None, (" and ".join(map(side_label, self.sides)), " and ".join(self.buys))))
        team = f" for {self.team_names[0]}" if len(self.team_names) == 1 else ""
        won = f" won by {self.winner_name or 'one team'}" if self.winner else ""
        return (
            f"The question is about {named + ' ' if named else ''}rounds{team}{won}, but these rows don't cover them. "
            "Choose a round set with only those rounds and count again."
        )


def side_of(team_id: str | None, rounds: RoundSet) -> Side | None:
    if rounds.side is None or team_id == rounds.team_id:
        return rounds.side
    return "attacker" if rounds.side == "defender" else "defender"


def _buys(team_id: str | None, row: CountRow, rounds: RoundSet) -> set[str | None]:
    buys = {None if rounds.pistol is None else "pistol" if rounds.pistol else "non-pistol"}
    if team_id == rounds.team_id:
        buys.add(rounds.buy_level)
    if isinstance(row, EconomyRow) and row.team_id == team_id:
        buys.add(row.buy_level)
    return buys
