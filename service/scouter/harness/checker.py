"""Check a draft against the tools' evidence.

MIN_ROUNDS and SMALL_SAMPLE_ROUNDS are decided in D-062.

Find and Count results have a string name and are read with model_dump(), including computed fields. Numbers can
appear anywhere in nested dicts and lists. Timing values go under seconds or a key ending in _seconds. A share is a
fraction from 0 to 1 under share or a key ending in _share, and a percentage goes under percent or a key ending in
_percent. A threshold a count used goes under at_least or a key starting with min_ when it is a lowest value, such as
"2 or more kills", and under at_most or a key starting with max_ when it is a highest value, such as "at most 1
death". A threshold that is a time also ends in _seconds, such as min_seconds for "at least 30 seconds". Round
references have game_id and round_number, with optional seconds, and can appear in samples, rows or exclusions. Every
time inside a round reference, at any depth, such as a cast's cast_seconds, is that round's, unless a round reference
further in holds it. A time outside every round reference, such as a median, is the whole result's. A round under
excluded_rounds is left out of the whole result, and one under a row's left_out is left out of that row. A round that
a row left out backs no claim about that row, even one saying it is missing. Results identify their games with game_id
and game_ids, and a sample reports round_count, game_count and game_ids.

A count row can list its names, the words that name it in prose, such as a team and a buy level ("Cloud9", "eco") or
two players. A name is a buy level only when the row's buy_level gives it, so a player called eco is a player, except
where the claim uses the name as a buy level: inside a longer one, as a player called pistol is in "a pistol round",
or after "a", "an", "the" or "on", or before "round" or "buy", as in "played an eco". On a result whose rows have
names, a claim names one row by using all of its names, and a claim that names none, or several, is turned down. Rows
with the same names, such as a result's row and its rows by game, are one row here. Each count the claim gives is that
row's count for the unit it gives. The rounds it cites are rounds the row counted, or for a count of 0, rounds it
was counted over, and its times are the row's. The rounds its text names are rounds the row counted, so the text of a
count of 0 names none. A round that the row or the whole result left out backs none of it. Its thresholds are the
row's own, from the row's at_least, at_most, min_ and max_ fields, so a claim about Cloud9's eco can't give the lowest
loadout value of a full buy.

A claim on a Count result says what happened, as the result counts it. A word such as "not", "didn't" or "without"
turns a count or a round around, so it is turned down, unless it is part of a count word such as "not every" or a
threshold such as "no more than 4", or every count the claim gives is 0, each such word is in a sentence with one of
those counts, and the text names no round, not even as "that round": "They did not hold B at all, 0 of 12 rounds". A
Count result names its tool in tool. Economy counts each round's buy level. Duels counts rounds with a fight, fights
between the pair, and each player's wins. A fight result names both players and makes the winner clear, as in
"Fern won 2 of 3 fights against Kite over 12 rounds" or "Kite died to Fern 2 times over 12 rounds". Its counts and
count words use fights, a fight count says the rounds it was counted over, and each round it names must contain a
fight with that winner. A round named with a fight count comes after "including". The sentence has a fixed shape: the
two players and the result, then only its counts, rounds, the open game and "only a few rounds". A claim with a fight
result says nothing else. A fight count without a winner gives the pair's fight total.
Duels counts over whole rounds, so a claim on it names no place, part of the round, time, weapon, the spike, ability
or what the players did.
Economy, Duels and both Heatmap counts turn down round results. A name that is also a word for an outcome, such as
a player called "won", is read as the word.

Heatmap rows name their area, which is read case-insensitively except for a capital site letter. A claim can name
only that area. A Heatmap result gives its part even for a whole-round count, and the claim must use the same part
and no time band. Position heat counts recorded moments. Kill and death counts name their own unit, including the
passive "was killed" for deaths. "Won a fight" and "won a duel" describe a kill. A death can be a self-kill or a
teamkill, so "lost a fight" is turned down. A kill or death claim names no round, half, game or map that no word such
as "in" or "of" ties to the count, and no numbered round, open game or map right after "and", as in "won a fight and
the round" or "and round 2".
"Won a fight" still counts over rounds. A share of moments, kills or deaths gives the rounds it was counted over
and must come from the area row the claim names. A Heatmap count is about its team or player alone, so a claim can't
name another player the result lists or an agent the counted player didn't play in the games of the count it gives.
It can name another team, including the round set's team, or use words such as "the other team", only
after "against" or "vs" at the end of its sentence. A count of the other team can't say eco, half buy or full buy: the
round set's buy level is what its own team bought. It can't name a weapon, the spike, an ability, or what the players
did there, such as "held" or "lurked": the words for these are lists of common wordings. Its counts are over rounds,
whatever word follows them, and "his", "its" or "their" share is of the team or player named last before it.

An ability-use claim has one sentence with the caster, "used", the ability and its round count. It names the cast
area and faced place in their own roles when the row gives them, and uses the result's part of the round. Its optional
time is the row's time text. The checker reads these pieces in place and turns down any extra words. A cast records
where the player stood and faced when they used it. The checker applies the same count, round and scope checks. When
two players in the count's games share a name, no claim can use either's count: the name doesn't say whose it is.

An ability-order claim has the team, "used", and the two abilities with their order and seconds as the cited row
writes them. The same count, round and scope checks apply. The sentence adds no place, direction or cast time.

A spike claim names who planted or defused the spike, the place when the row gives one, and its round count.
The optional plant time is the row's time text. A defuse count says "with a plant" right after its rounds.
The same count, round and scope checks apply, and the sentence makes no claim about how the round ended.

A weapon-use claim names who had the gun at the end of the buy phase or got a kill with it, and its round count.
The same count, round and scope checks apply. The sentence adds no place or time.

A buy level says what the team right after "by" or "from" bought, as in "an eco by Team Liquid", or else the team
named last before it in its sentence, or else the team named first after it. A team named only beside the one the
claim is about, after words such as "against" or "unlike", is passed over. A buy level right after it, as in "against
Team Liquid's eco", says what that team bought, and one after it with no comma between, as in "against Team Liquid
(on an eco)", may, so it names no row. Words that go on about such a team, as in "against Team Liquid, who were on an
eco in 1 of 2 rounds", are about it, buy levels and counts too. A buy level right after words such as "faced",
"against" or "lost round 2 to", as in "Cloud9 faced an eco", says what the other team bought and names no row. "After
the pistol round" says when, not what a team bought, in a sentence with no count; next to a count it says which
rounds the count is over, and rule 14 holds it to the round set. A buy level says which rounds the claim is about
instead, and rule 14 holds it to the round set, when it is inside a count, as in "1 of 2 eco rounds", when it
comes before every team in its sentence with no count between, as in "On defense eco rounds, ...", or when it gives
the round set team's own buy level while the rows count another team. On a result that counts buys, a buy level or a
count about a team the result doesn't count, or about a team the claim doesn't name, such as "their opponents", is
turned down, and so are words that compare with another team, such as "unlike Team Liquid". A sentence there with a
buy level, a count or a word such as "bought" names no other team than the counted one and the round set's team,
except at its end, after "against" or "vs", with nothing after it but round references, side words and the like:
"Cloud9 played an eco in 1 of 2 rounds against Team Liquid on defense". The round set's team is named there to say
which rounds the claim is about, so when the result doesn't count its buys, a word such as "bought" about it, as in
"while Cloud9 bought rifles", is turned down. Such a word is read as a buy level is, so "against Cloud9's rifles" and
"rifles bought by Cloud9" are about Cloud9 too, and "Team Liquid faced rifles" is about the other team. "Buy phase"
and "buy" right after a buy level, as in "eco buy", say nothing bought, but "buy level" can, as in "Cloud9's buy level
was higher".

A count row has integer count and out_of fields (a missing count is None), and counts rounds. Its own sample, when
present, supplies round_count and game_ids. Otherwise out_of supplies the round count and the result's sample supplies
the games. For rows with left_out, the games come from the result's sample.rounds after removing those round
references. A share or percentage is counted over the rounds and games of the nearest count row, sample or round_count
around it, or else the result's sample, so a row's share goes in the row. A percentage in a claim says the rounds it
was counted over. A game total describes the count nearest it. A single total can describe several counts together
when they cover the result's sample games. A Count result names its source RoundSet in round_set. A claim about
other games that cites a Count result without one is turned down (rule 14). A Count result splits its rows by the
opponent of the counted team in by_opponent, each split with the opponent's name and game_ids, the games against that
opponent's id. On such a result, every team a claim names but the counted team is an opponent with the games of its
split, and between them, the opponents that go with a count played every game of that count (rule 15). The counted
team is the other team in each game of a split, so a name it played under in one game is its name. A name with the id
the result adds to it, as in "Team Liquid (id red)", is that team alone, and a name the rows give a player is that
player, except after "against", "vs", "versus" or "facing". A list of teams after those words goes with the count
nearest its first team. A result with no split, such as one over one game, is read as a Find result is: the teams
after those words played the games of the count they go with. A team's name that is a buy level where it is, as in
"played an eco", names no team.

An option names one of its agent's abilities, as agent_abilities gave them for this question. What its sentence says the
ability does is held to what that tool says, for the common effects in effects.py.

Game labels carry game_id, team_one, team_two, map and date. Their team and map names, the player_name and agent
in player records, and the agent display names are treated as names in prose. A name inside a longer name, such as
Cloud9 in Cloud9 Blue, is read as the longer name. GameSet rows supply the players recorded in each game.
"""

import math
import re
from collections import defaultdict
from collections.abc import Callable, Iterable, Iterator, Sequence, Set
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from functools import cache, partial
from itertools import chain, combinations
from typing import NamedTuple

from pydantic import BaseModel, computed_field

from ..abilities import AbilityText, ability_names, riots_texts
from ..agents import AGENT_NAMES, agent_name, name_key
from ..places import known_maps, places_for_map
from ..weapons import MAIN_GUNS, SIDEARMS
from .compare import Comparison
from .draft import Claim, Draft, Option
from .effects import unbacked
from .find import DOES_NOT_HAVE, TEAM_NOT_IN_GAME
from .match_counts import RoundWinRow
from .reference import AgentAbilities
from .results import CountResult, Coverage, GameSet, PlayerAgent, RoundSet

MIN_ROUNDS = 4
SMALL_SAMPLE_ROUNDS = 10
NOT_IN_DATA = "This isn't in the data."


class Problem(BaseModel):
    part: str
    rule: int
    reason: str


class Verdict(BaseModel):
    problems: list[Problem]
    notes: list[str]

    @computed_field
    @property
    def passed(self) -> bool:
        return not self.problems


def _whole(pattern: str) -> re.Pattern[str]:
    return re.compile(rf"(?<!\w)(?:{pattern})(?!\w)", re.IGNORECASE)


# Curly quotes, the en dash of a range such as "rounds 1–4", and the minus sign.
QUOTES = str.maketrans("‘’“”–−", "''\"\"--")
# Habit words say how often too, so "normally" needs more than half and "frequently" at least half.
MORE_THAN_HALF = (
    *("most", "mostly", "usually", "majority", "more than half", "over half"),
    *("typically", "typical", "generally", "normally", "usual", "tend", "tends", "tended", "prefer", "prefers"),
    *("preferred", "consistently", "habit", "habits"),
    *("mainly", "primarily", "predominantly", "largely", "go-to", "their default", "favourite", "favorite", "staple"),
    *("like to", "likes to", "love to", "loves to"),
)
AT_LEAST_HALF = ("often", "at least half", "frequently", "commonly", "regularly", "routinely")
FEWER_THAN_HALF = ("less than half", "fewer than half", "under half")
ALL_COUNTS = ("every", "each", "always", "all", "whenever", "every time", "each time", "without fail", "invariably")
PARTIAL_COUNTS = ("not every", "not all", "not always")
NEARLY_ALL_COUNTS = tuple(f"{word} {count}" for word in ("almost", "nearly") for count in ("every", "all", "always"))
PLAIN_COUNTS = {"both", "neither", *PARTIAL_COUNTS}
ZERO_COUNTS = (
    "never",
    "none",
    "no round",
    "no rounds",
    "zero rounds",
    "not once",
    "not even once",
    "not a single round",
    "not in a single round",
)
# These phrases contain a number token, but their count word supplies its meaning.
MASKED_NUMBER_PHRASES = {
    "zero rounds",
    "not once",
    "not even once",
    "not a single round",
    "not in a single round",
    "all but one",
}
FRACTIONS = {
    "one half": (1, 2),
    "a quarter": (1, 4),
    "one quarter": (1, 4),
    "two quarters": (2, 4),
    "three quarters": (3, 4),
    "a fourth": (1, 4),
    "one fourth": (1, 4),
    "two fourths": (2, 4),
    "three fourths": (3, 4),
    "a third": (1, 3),
    "one third": (1, 3),
    "two thirds": (2, 3),
    "a fifth": (1, 5),
    "one fifth": (1, 5),
    "two fifths": (2, 5),
    "three fifths": (3, 5),
    "four fifths": (4, 5),
}


def _exact_share(numerator: int, denominator: int) -> Callable[[int, int], bool]:
    return lambda n, m: denominator * n == numerator * m


COUNT_WORDS = {
    **dict.fromkeys(ALL_COUNTS, lambda n, m: n == m > 0),
    **dict.fromkeys(PARTIAL_COUNTS, lambda n, m: 0 < n < m),
    **dict.fromkeys(NEARLY_ALL_COUNTS, lambda n, m: n < m < 2 * n),
    "all but one": lambda n, m: n == m - 1 and m > 0,
    "both": lambda n, m: n == m == 2,
    "neither": lambda n, m: n == 0 and m == 2,
    **dict.fromkeys(ZERO_COUNTS, lambda n, m: n == 0),
    **{word: _exact_share(*share) for word, share in FRACTIONS.items()},
    **dict.fromkeys(MORE_THAN_HALF, lambda n, m: 2 * n > m),
    **dict.fromkeys(FEWER_THAN_HALF, lambda n, m: 2 * n < m),
    **dict.fromkeys(("rarely", "seldom"), lambda n, m: 0 < n and 4 * n <= m),
    **dict.fromkeys(("sometimes", "occasionally"), lambda n, m: 0 < n < m),
    "half": lambda n, m: 2 * n == m,
    **dict.fromkeys(AT_LEAST_HALF, lambda n, m: 2 * n >= m),
    "at most half": lambda n, m: 2 * n <= m,
}
# "A third of the rounds" or "a quarter of them" is a share of a count. "A quarter of the map" is a place.
FRACTION_OF = (
    r"(?=\s+of\s+(?:them|those|these|(?:(?:the|their|those|these|its|his|her|all)\s+)?(?:[\w'-]+\s+){0,2}?"
    r"(?:rounds|games|maps|matches|series|halves|times|time|fights|duels|engagements|attempts|tries|casts|uses|kills|"
    r"deaths|plants|defuses|retakes|executes|pushes|entries|trades|buys|ecos|opportunities|chances|instances|"
    r"occasions|situations|cases|setups|scenarios))(?!\w))"
)
BUY_WORDS = r"(?:eco|pistol|full[ -]?buy|half[ -]?buy|force[ -]?buy|rifle|gun)"
ROUND_COUNT_OF = (
    rf"(?=\s+(?:(?:of\s+)?(?:the|their|those|these|our)\s+)?(?:(?:attack(?:ing)?|defen[cs](?:e|ive)|defending|"
    rf"overtime)\s+)?"
    rf"(?:{BUY_WORDS}\s+)?rounds?(?!\w))"
)
COUNT_WORD_CONTEXT = {**dict.fromkeys(FRACTIONS, FRACTION_OF), **dict.fromkeys(("both", "neither"), ROUND_COUNT_OF)}
# Longest first, so "more than half" is one count word and not "half".
COUNT_WORD_PATTERN = _whole(
    # "Not recorded in every round" says the same thing as "not every round".
    r"not\s+[\w'-]+\s+in\s+(?P<negated>every|all)|"
    + "|".join(
        word.replace(" ", r"[ -]+" if word in FRACTIONS else r"\s+") + COUNT_WORD_CONTEXT.get(word, "")
        for word in sorted(COUNT_WORDS, key=len, reverse=True)
    )
)
# "At most 5 players" is a threshold, not the count word "most". "They each got a kill" and "they went all in on B"
# count nothing either.
COUNT_WORD_EXCEPTIONS = _whole(
    r"(?:at|after|they|we|you)\s+all(?!\s+but\s+one)|(?:they|we|you)\s+each|each\s+other|all[ -]in\s+on|"
    r"half[ -]buys?|half[ -]?time|at\s+most(?!\s+half)"
)
# What each count word needs of the pair next to it, for the reason sent back to the model.
COUNT_WORD_NEEDS = {
    **dict.fromkeys(ALL_COUNTS, "all of them, such as 12 of 12"),
    **dict.fromkeys(PARTIAL_COUNTS, "some of them but not all, such as 5 of 12"),
    **dict.fromkeys(NEARLY_ALL_COUNTS, "more than half but not all, such as 11 of 12"),
    "all but one": "one fewer than all, such as 11 of 12",
    "both": "2 of 2",
    "neither": "0 of 2",
    **dict.fromkeys(ZERO_COUNTS, "none of them, such as 0 of 12"),
    **{word: f"exactly {word}, such as {n} of {m}" for word, (n, m) in FRACTIONS.items()},
    **dict.fromkeys(MORE_THAN_HALF, "more than half, such as 7 of 12"),
    **dict.fromkeys(FEWER_THAN_HALF, "fewer than half, such as 5 of 12"),
    **dict.fromkeys(("rarely", "seldom"), "a quarter or fewer but not none, such as 2 of 12"),
    **dict.fromkeys(("sometimes", "occasionally"), "some of them but not all or none, such as 5 of 12"),
    "half": "exactly half, such as 6 of 12",
    **dict.fromkeys(AT_LEAST_HALF, "at least half, such as 6 of 12"),
    "at most half": "half or fewer, such as 6 of 12",
}
HALF_OF_GAME = _whole(r"(?:first|second|1st|2nd|other|each|either|this|that)(?P<half>\s+half)")
# How a claim says which rounds a round set has: "on defense eco rounds", "attack pistol rounds".
SIDE_WORDS = {
    "attacker": _whole(
        r"(?:on|in|playing)\s+(?:the\s+)?(?:attack|offen[cs]e)|as\s+(?:the\s+)?attackers|"
        rf"(?:attack|attacking|offen[cs]e|offensive)\s+(?:{BUY_WORDS}\s+)?(?:side|half|halves|rounds?)"
    ),
    "defender": _whole(
        r"(?:on|in|playing)\s+(?:the\s+)?defen[cs]e|as\s+(?:the\s+)?defenders|"
        rf"(?:defen[cs]e|defending|defensive)\s+(?:{BUY_WORDS}\s+)?(?:side|half|halves|rounds?)"
    ),
}
BUY_LEVEL_WORDS = {
    "eco": _whole(r"ecos?|sav(?:e|ing)\s+rounds?|on\s+(?:a\s+)?save"),
    "half buy": _whole(r"half[ -]?buys?|force[ -]?buys?|forced\s+buys?|force\s+rounds?"),
    "full buy": _whole(r"full[ -]?buys?|rifle\s+rounds?|gun\s+rounds?"),
    # Not "bought pistols": a pistol is also a gun.
    "pistol": _whole(r"(?<!non-)(?<!non\s)pistol\s+rounds?|on\s+(?:the\s+)?pistols?|both\s+pistols"),
}
NON_PISTOL = _whole(r"non[ -]?pistol")
FEW_ROUNDS = _whole(r"only\s+a\s+few\s+rounds")
# What an ability is called, for "where did the bolt end up?" or "the Turret secured the round".
ABILITY_THINGS = (
    r"(?:arrows?|bolts?|darts?|orbs?|smokes?|mollys?|mollies|molotovs?|grenades?|nades?|flash(?:es)?|flashbangs?|"
    r"utility|util|abilit(?:y|ies)|ults?|ultimates?|drones?|cameras?|cams?|turrets?|traps?|wires?|satchels?|knives|"
    r"knife|shells?|bots?|walls?|stars?)"
)
AGENTS = "|".join(re.escape(name) for name in sorted(AGENT_NAMES.values(), key=len, reverse=True))
# A round result, or an advantage in one, that something is said to bring about.
OUTCOME = r"(?:win|wins|won|take|takes|took|hold|holds|held|retake|retakes|retook|lose|loses|lost|keep|keeps|kept)"
WHO = r"(?:you|them|us|him|her|the\s+team)"
# Only start a scan at the beginning of a word or compound, so a long chain is scanned once.
COMPOUND_START = r"(?<![\w'-])[\w'-]+"
HABITS = (
    r"(?:setups?|stacks?|strats?|strateg(?:y|ies)|habits?|defaults?|executes?|splits?|rotations?|retakes?|pushes|"
    r"positioning|pressure|aggression)"
)
RESULT_VERBS = (
    r"(?:won|wins?|winning|lost|loses?|losing|secured|secures?|securing|clinched|clinches|sealed|seals|decided|decides|"
    r"earned|earns?|earning)"
)
# Words ending in -ing that open a clause without being something a team does: "During round 4 they won".
NOT_HABIT_GERUNDS = (
    r"(?:during|including|regarding|following|considering|excluding|counting|according|notwithstanding|morning|evening|"
    r"nothing|something|everything|anything|opening|closing|remaining|looking|starting|beginning|going|coming|heading)"
)
# A habit or an ability that wins or loses: "their B stack won 5 of 12 rounds", "the Turret secured the round", "...,
# which sealed the game", "stacking B won 5 of 12 rounds", "Kite's crossing won the round". "Team A won the round" and
# "won 7 of 12 rounds" say what happened. Between an -ing word and the result, a name is blanked out as several spaces
# and a pronoun says who won, so neither is read as part of the habit: "during round 4 Cloud9 won".
HABIT_RESULT = (
    rf"(?:(?:{HABITS}|{ABILITY_THINGS})\s+(?:(?:on|at|in|from)\s+[\w'-]+\s+)?|(?:(?<=[,;.!?])|^)\s*(?:this|that|it|"
    r"which)\s+|"
    r"(?:(?<=[,;.!?:])|^)\s*(?:(?:and|but|while)\s+)?(?:(?:their|our|the|this|that|his|her|its|[\w-]*'s)\s+)?"
    rf"(?!{NOT_HABIT_GERUNDS}(?!\w))[^\W\d_]+ing(?: (?!(?:they|we|he|she|it|you)(?!\w))[\w'%:-]+){{0,3}}? )"
    rf"{RESULT_VERBS}"
)
# A round result and what brought it about: "won 5 of 12 rounds by stacking B", "held B with the Turret", and the
# other way round, "by stacking B, they won 5 of 12 rounds". How it came about can be anywhere later in the sentence,
# as a claim names where and when in between: "won a fight at B Site before the plant in 1 of 3 rounds, including round
# 2, by baiting". "Won by defusing" is how the round ended, which the data has.
MEANS = (
    r"(?:by\s+(?!(?:defus|detonat|eliminat)ing)[\w'-]+ing|(?:by|through|via|with|using)\s+(?:[\w'-]+\s+){0,3}?"
    rf"(?:{HABITS}|{ABILITY_THINGS}))"
)
# A fight result and what brought it about, as for a round result: "killed Kite 2 times by baiting him".
FIGHT_VERBS = (
    r"kill(?:s|ed|ing)?|beat(?:s|en|ing)?|outduel\w*|died|dies|dying|t(?:ook|akes?|aking)\s+down|eliminat\w*|"
    r"frag(?:s|ged|ging)?"
)
# What may come between the words of a result and how it came about: spaces, commas, brackets, dashes, slashes and
# quotes, but not the end of a sentence.
CAUSE_GAP = r"[^\w'%:.!?;-]+"
RESULT_THROUGH = (
    r"(?:win|wins|won|winning|lose|loses|lost|losing|take|takes|took|taking|hold|holds|held|holding|retake|retakes|"
    rf"retook|retaking|secure|secures|secured|securing|keep|keeps|kept|keeping|{FIGHT_VERBS})"
    rf"(?:{CAUSE_GAP}[\w'%:-]+)*?{CAUSE_GAP}{MEANS}|"
    rf"{MEANS}(?:{CAUSE_GAP}[\w'%:-]+){{0,5}}?{CAUSE_GAP}"
    rf"(?:won|wins?|lost|loses?|took|takes?|held|holds?|secured|secures?|kept|keeps?|retook|retakes?|{FIGHT_VERBS})"
)
DECIDED_RESULT = r"(?:wins?|loss(?:es)?|victor(?:y|ies)|outcomes?|round\s+results?)"
RESULT_NOUN = rf"(?:rounds?|games?|maps?|match(?:es)?|fights?|{DECIDED_RESULT})"
ROUND_TURN = (
    r"(?:carried|carries|carrying|swung|swings?|swinging|turned|turns?|turning|flipped|flips?|flipping)"
    rf"\s+(?:(?:the|that|this|their|a)\s+)?{RESULT_NOUN}"
)
COPULA = r"(?:is|was|are|were)"
WIN_OR_LOSS = r"(?:win|wins|won|winning|lose|loses|lost|losing)"
RESULT_OBJECT = rf"(?:(?:the|that|this|their|our|a)\s+)?(?:round\s+[\w'-]+\s+)?(?:{DECIDED_RESULT}|winning|losing)"
# The focus of "It was the Turret that won" is a habit or ability. A team can win as a plain fact.
CLEFT_RESULT = (
    rf"(?:(?:{COMPOUND_START}'s|{COPULA})\s+what\s+(?:{RESULT_VERBS}|{ROUND_TURN})|"
    rf"what\s+(?:{RESULT_VERBS}|{ROUND_TURN})(?:\s+[\w'-]+){{0,8}}?\s+{COPULA}"
    r"(?!\s+(?:unclear|unknown|unrecorded|missing|uncertain|unavailable|not\s+known)\b)|"
    rf"it(?:'s|\s+{COPULA})\s+(?:[\w'-]+\s+){{0,4}}?(?:{HABITS}|{ABILITY_THINGS}|[\w'-]+ing)"
    rf"(?:\s+[\w'-]+){{0,3}}?\s+(?:that|which)\s+(?:{RESULT_VERBS}|{ROUND_TURN}))"
)
# "Came down to the Turret", "the win came from their B stack" and "won on the back of the setup" give a cause. The
# same words can give a position or a part of a count, so they need a habit or an ability: "came down to B Main",
# "on the back of B site", "their wins came from eco rounds".
DOWN_TO = r"(?:came|comes?|coming|boil(?:s|ed|ing)?)\s+down\s+to"
HABIT_OBJECT = rf"(?:[\w'-]+\s+){{0,3}}?(?:{HABITS}|{ABILITY_THINGS}|(?!{NOT_HABIT_GERUNDS}(?!\w))[\w'-]+ing)(?!\w)"
BACK_OF = rf"on\s+the\s+back\s+of\s+{HABIT_OBJECT}|off\s+the\s+back\s+of"
OUTCOME_MEANS = (
    rf"{DECIDED_RESULT}\s+(?:{DOWN_TO}|{COPULA}\s+down\s+to)|"
    rf"{DOWN_TO}\s+(?:[\w'-]+\s+){{0,4}}?(?:{HABITS}|{ABILITY_THINGS})|"
    rf"{DECIDED_RESULT}\s+(?:came|comes?|coming)\s+from\s+{HABIT_OBJECT}|"
    rf"{RESULT_VERBS}(?:\s+[\w'%:-]+){{0,8}}?\s+(?:{BACK_OF})|{DECIDED_RESULT}\s+{COPULA}\s+(?:{BACK_OF})|"
    rf"(?:{BACK_OF}),?\s+(?:[\w'-]+\s+){{0,3}}?{RESULT_VERBS}"
)
CAUSE_OR_PROMISE = _whole(
    r"because|causes?|caused|causing|(?:due|thanks)(?:\s+[\w'-]+){0,2}?\s+to|owing\s+to|on\s+account\s+of|"
    r"as a result|results? in|resulted in|"
    r"led to|leads? to|leading to|therefore|hence|consequently|"
    # "That's why", "their B stack is why they won", "this is how they won". "This is how often they won" is a count.
    rf"{COMPOUND_START}(?:'s|\s+{COPULA})\s+why|the\s+reasons?\s+(?:why|for|they|we)|"
    rf"{COMPOUND_START}(?:'s|\s+{COPULA})\s+how(?!\s+(?:often|many|much)(?!\w))(?:\s+[\w'-]+){{0,2}}\s+{OUTCOME}|"
    r"explain(?:s|ed|ing)?\s+(?:why|how)(?!\s+(?:often|many|much)(?!\w))|"
    rf"(?:meant|means?|meaning)\s+(?:that\s+)?(?:they|we|you|he|she)\s+{WIN_OR_LOSS}|"
    rf"so(?:\s+[\w'-]+){{0,2}}\s+{OUTCOME}|enough\s+to\s+{OUTCOME}|{HABIT_RESULT}|{RESULT_THROUGH}|"
    r"behind\s+(?:the|that|this|their|its)\s+(?:round\s+)?(?:wins?|victory|victories)|"
    # "Their setup won them 5 of 12 rounds", "cost them the site", "gave them an edge", "helped them take B", "helped
    # win the round". "Cost them 4700 credits" is a price, so cost and the like need what was won or lost.
    rf"(?:won|wins?|winning|lost|loses?|losing|secured|secures?|securing)\s+{WHO}|"
    r"(?:gave|gives?|giving|got|gets?|getting|handed|hands?|handing|brought|brings?|bringing|cost|costs|costing|"
    rf"earned|earns?|earning)\s+{WHO}\s+"
    r"(?:[\w'-]+\s+){0,3}?(?:rounds?|fights?|duels?|sites?|games?|maps?|plants?|advantage|control|wins?|lead|edge|upper\s+hand)|"
    rf"(?:helped|helps?|helping)\s+(?:{WHO}\s+)?(?:to\s+)?(?:{OUTCOME}|secure|seal|clinch|decide|earn|close\s+(?:[\w'-]+\s+){{0,2}}?out)|"
    r"(?:allowed|allows?|allowing|enabled|enables?|enabling|let|lets|letting|made|makes|making)"
    rf"\s+{WHO}\s+(?:to\s+)?{OUTCOME}|set(?:s|ting)?\s+{WHO}\s+up|pav(?:e|es|ed|ing)\s+the\s+way|"
    rf"(?:set(?:s|ting)?\s+up|enabl(?:e|es|ed|ing)|produc(?:e|es|ed|ing)|deliver(?:s|ed|ing)?|"
    rf"brought|bring(?:s|ing)?|yield(?:s|ed|ing)?)\s+{RESULT_OBJECT}|"
    rf"(?:made|makes?|making)\s+{RESULT_OBJECT}\s+possible|"
    rf"(?:crucial|instrumental|pivotal|vital|essential|critical)\s+(?:to|in)\s+{RESULT_OBJECT}|"
    rf"{COPULA}\s+the\s+difference(?!\s+between\b)|"
    rf"without(?:\s+[\w'-]+){{1,12}},?(?:\s+(?:they|we|you|he|she))?\s+would\s+have\s+(?:won|lost)|"
    rf"(?:forc(?:e|es|ed|ing)\s+{WHO}\s+to|prevent(?:s|ed|ing)?\s+{WHO}\s+from|"
    rf"den(?:y|ies|ied|ying)\s+{WHO}\s+(?:[\w'-]+\s+){{0,3}}?(?:sites?|plants?|retakes?|rounds?|entry|control)|"
    r"(?:stops?|stopped|stopping)\s+(?:their|the\s+enemy's|the\s+opponent's)\s+(?:[\w'-]+\s+){0,3}?"
    r"(?:push(?:es)?|executes?|retakes?|rotations?|plants?|entries))|"
    r"contribut(?:e|es|ed|ing)\s+to|pa(?:id|ys|ying)\s+off|makes?\s+the\s+difference|made\s+the\s+difference|"
    rf"decisive|decided\s+the\s+round|key\s+to|{CLEFT_RESULT}|{ROUND_TURN}|"
    rf"responsible\s+for\s+(?:(?:the|that|this|their|a)\s+)?(?:{DECIDED_RESULT}|winning|losing)|"
    rf"deciding\s+factors?|{OUTCOME_MEANS}|"
    # "Credit for the win goes to their B stack". "Credited with the kill" is who got a kill, which the data has.
    r"credit(?:\s+[\w'-]+){0,4}?\s+(?:goes|went)\s+to|deserves?\s+(?:the\s+)?credit|"
    r"counters?|countered|countering|beats?|beaten|beating|"
    r"wins?\s+(?:the|every|each|any)\s+(?:fights?|duels?|rounds?|sites?)|"
    r"will|\w+'ll|won't|going to|guarantees?|guaranteed|ensures?|works? against|shuts? down"
)
# Amounts that stand for a count without giving it, such as "several" or "in a few rounds". "Only a few rounds" is how
# rule 3 names a small count, so "a few" after "only" is left out.
VAGUE_AMOUNTS = _whole(
    r"many|several|multiple|numerous|countless|plenty|lots|a\s+lot|a\s+handful|dozens|tens|hundreds|thousands|"
    r"multi-?kills?|(?:(?<!only\s)a\s+few|(?<!a\s)few|some)(?=\s+(?:of\s+(?:the|their|those|these)\s+)?"
    r"(?:[\w'-]+\s+){0,2}?(?:rounds?|games?|maps?|matches|times)(?!\w))"
)
# "Fade used Haunt", "they usually hold B": what someone did, which only a count can say. An ability is no one, so
# "Haunt used over the wall" is fine, and so is "enemies revealed by Haunt".
DID = r"\s+(?:(?:has|have|had|also|never|already|then|first)\s+)*"
USUALLY_OR_PAST = (
    r"(?:usually|often|always|mostly|tends?\s+to|used|threw|was|were|did|got|died|killed|held|played|pushed|placed|"
    r"stood|took|planted|defused|saw|went|came|fell|won|lost)(?!\w)"
)
# After a name or "they", any word in the past tense.
PAST = (
    r"(?:(?!(?:need|speed|feed|bleed|proceed|succeed)(?!\w))[a-z]{2,}ed|ran|sent|left|broke|caught|kept|made|found|gave|"
    r"brought|hid|shot|blew|swung|dealt|led|met)(?!\w)"
)
# These read the same in "Fade cast Haunt", which happened, and "have Fade cast Haunt", which is advice.
SAME_IN_THE_PAST = r"(?:cast|hit|put|set|cut|shut)(?!\w)"
NAME_HAPPENED = re.compile(rf"{DID}(?:{USUALLY_OR_PAST}|{PAST}|(?P<same>{SAME_IN_THE_PAST}))", re.IGNORECASE)
TOLD_TO = re.compile(r"(?<!\w)(?:have|let|get|make|help)\s+(?:(?:our|your|the)\s+)?$", re.IGNORECASE)
SOMEONE_HAPPENED = re.compile(
    rf"(?<!\w)(?:(?:they|we|he|she){DID}(?:{USUALLY_OR_PAST}|{PAST})|"
    rf"(?:enem(?:y|ies)|defenders?|attackers?|opponents?|players?|teams?){DID}{USUALLY_OR_PAST})",
    re.IGNORECASE,
)


def _reports_an_event(text: str, people: Iterable[re.Pattern[str]]) -> bool:
    """Whether an option tells what a team or player did instead of what an ability can do."""
    if SOMEONE_HAPPENED.search(text):
        return True
    for name in chain.from_iterable(pattern.finditer(text) for pattern in people):
        if (did := NAME_HAPPENED.match(text, name.end())) and not (
            did["same"] and TOLD_TO.search(text, 0, name.start())
        ):
            return True
    return False


MAP_CHOICE = (
    r"(?:picks?|picked|picking|choices?|choose|chooses|chose|chosen|choosing|selection|selects?|selected|selecting|"
    r"veto|vetoe?s|vetoed|vetoing|bans?|banned|banning|removes?|removed|removing|draft)"
)
MAP_PASSIVE = r"(?:(?:was|were|got)\s+)?(?:picked|vetoed|banned|chosen|selected|removed)"
MAP_DECISION = r"(?:(?:their|our|the|a)\s+)?(?:(?:first|second|last|next)\s+)?(?:pick|ban|choice|veto)"
TOURNAMENT = r"(?:tournaments?|playoffs?|qualifiers?|grand\s+finals?)"
SMALL_WORDS = r"(?:(?:the|our|this|next|a|upcoming)\s+){0,2}"
# What a question can say without asking for it. "This tournament match" is the open game, and "how do we beat them in
# the playoffs?" is about them, but "which tournament", "in the last tournament" and "tournament matches" are not known.
# "Walk me through round 5" asks what happened, and "before we walk in" is only when, while "how did they walk onto B?"
# and "did they walk through the smoke?" ask how someone moved.
GAP_EXCEPTIONS = _whole(
    rf"(?:this|that|the|our|a|today's)\s+{TOURNAMENT}\s+(?:match|game|opponents?)|"
    rf"(?:before|ahead\s+of|for|into)\s+{SMALL_WORDS}{TOURNAMENT}|"
    rf"(?<!do\s)(?<!did\s)(?<!will\s)we(?:'ve|'re)?\s+(?:have|got|play|playing|face|facing|meet|meeting)\s+"
    rf"(?:(?!{MAP_CHOICE}\b)[\w']+\s+){{0,2}}?(?:in\s+)?{SMALL_WORDS}{TOURNAMENT}|"
    # Not "which map do we ban in the playoffs?" or "who do we play in the playoffs?".
    rf"(?:do|should|can|could|would|will)\s+we\s+(?!(?:play|face|meet)\b)(?:(?!{MAP_CHOICE}\b)[\w']+\s+){{1,6}}?"
    rf"(?:in|at)\s+{SMALL_WORDS}{TOURNAMENT}|"
    r"(?:watched|watching|reviewed|reviewing|seen|saw)\s+(?:(?:the|their|our|this|that|a|some)\s+)?"
    r"(?:vods?|videos?|footage)|"
    r"walk(?:s|ed|ing)?\s+(?:me|us|them|him|her|every(?:one|body)|(?:the|my|our)\s+\w+)\s+(?:[\w-]+\s+){0,4}?"
    r"(?:through|thru)|walk-throughs?|walk\s+through\s+of|"
    r"(?:(?:can|could|would)\s+(?:you|we|i)|let(?:'|\s+u)?s|please|(?<!how\s)to)\s+(?:(?:just|quickly|please)\s+)?"
    r"walk\s+(?:through|thru)|(?:^|(?<=[.?!,:;]\s))walk\s+(?:through|thru)|"
    r"(?:before|after|when(?:ever)?(?!\s+(?:do|does|did|is|are|was|were|will)\b)|once|as|while|(?:every|each)\s+time)\s+"
    r"(?:[\w']+\s+){0,2}walk(?:s|ed|ing)?|if\s+(?:we|i)\s+walk"
)
# The parts of a question that ask something, or say which games it is about.
ASKING = re.compile(
    r"\b(?:what|which|who|whose|where|why|how|when\s+(?:do|does|did|is|are|was|were|will))\b|"
    r"^(?:(?:and|but|so|ok|okay|please)\s+)*(?:do|does|did|is|are|was|were|has|have|had|can|could|should|will|would|any|"
    r"show|tell|give|list|find|compare|explain|count|look|walk|"
    r"(?:in|at|during|since|from|over|across)\s+the\s+(?:last|previous|past|whole))\b",
    re.IGNORECASE,
)
DATA_GAP_PATTERNS = {
    "Continuous movement": _whole(
        r"pathing|(?<!convergent\s)paths?(?!\s+to\s+(?:win|victory|beat))|routes?|movements?|pushed up slowly"
    ),
    # The data has kills, so "landed the first kill" is not about where an ability landed. "Hit the wall" is, but
    # "hit his shots" is not.
    "Where an ability landed": _whole(
        r"(?:lands?|landed|landing)(?!\s+(?:(?:a|an|the|their|his|her|its|that|this)\s+)?"
        r"(?:(?:first|last|final|opening)\s+)?(?:kills?|shots?|headshots?|hits?|frags?|picks?|trades?))|"
        # "Sova lineups" or "smoke lineups to B" are about where an ability lands. "Our lineup" is who played.
        rf"(?:{AGENTS}|{ABILITY_THINGS})(?:'s)?\s+line-?ups?|line-?ups?\s+(?:to|onto|into)(?!\w)|"
        r"(?:hit|hits|hitting|stuck|sticks?|sticking|bounced?|bounces|bouncing)\s+(?:(?:on|off|against|into)\s+)?"
        r"(?:(?:the|a|that|this)\s+)?(?:walls?|ground|floor|ceiling|roof|box|boxes)|"
        # "Fade's Haunt ended up on B". Not "covers" or "stopped": "the Turret covers B Main" says where it faced,
        # which the data has, and "Kite ended up on B" is where a player was.
        rf"(?:{ABILITY_THINGS}(?:'s)?|(?:{AGENTS})'s\s+(?:[\w'/-]+\s+){{0,1}}[\w'/-]+)\s+"
        r"(?:(?:end|ends|ended|ending)\s+up|settled|settles?|(?:came|comes?|coming)\s+to\s+rest|reached|reaches?|"
        r"went\s+off|goes\s+off)"
    ),
    "Who could see whom, sound, or comms": _whole(
        r"lines? of sight|sight ?lines?|could see|couldn't see|could not see|(?:see|saw|seen) each other|"
        # "Can they see us?" and "who can see me?", but not "can you see them on the map?" or "do they see us as weak?".
        r"(?:can|could|do|does|did)(?:n't|'t)?\s+(?:(?!(?:you|u|ya|we|i)\b)[\w'-]+\s+)?see\s+(?:us|me|them|him|her)"
        r"(?!\s+as\b)|"
        r"visible|visibility|invisible|in\s+view|out\s+of\s+view|in\s+sight|out\s+of\s+sight|spotted|"
        r"hear|hears|heard|hearing|sounds?|footsteps?|audio|comms|voice"
    ),
    "Video": _whole(r"videos?|vods?|footage"),
}
# These count only in the part of a question that asks something. "They walked into our trap, which round was it?" and
# "they banned Haven, so where do they plant here?" just mention them.
ASKED_GAP_PATTERNS = {
    "Continuous movement": _whole(r"walk|walks|walked|walking"),
    # Veto is also an agent, so "veto" alone is not enough: "the Veto player" is about the agent. Its other forms, such
    # as "vetoed", are only ever about maps, and so is "veto" next to a map: "which map did they veto?".
    "Tournament names, map picks and bans": _whole(
        r"tournaments?|vetoes|vetoed|vetoing|bans?|banned|banning|playoffs?|brackets?|qualifiers?|grand finals?|"
        rf"picks?\s*(?:and|&|/)\s*bans?|maps?\s+(?:{MAP_CHOICE}|{MAP_PASSIVE}|(?:was|were)\s+{MAP_DECISION})|"
        rf"{MAP_CHOICE}\s+(?:(?:a|an|the|their|our|this|that|which|what|first|second|last|next)\s+){{0,2}}maps?|"
        rf"(?:which|what)\s+maps?\s+(?:[\w'-]+\s+){{0,3}}?{MAP_CHOICE}(?!\s+(?:up|{AGENTS})(?!\w))"
    ),
}


def _gaps(
    text: str, maps: re.Pattern[str], names: re.Pattern[str] | None = None, *, question: bool = False
) -> list[str]:
    text = asked = _blank(GAP_EXCEPTIONS, text.translate(QUOTES))
    if question:
        parts = re.split(r"(?<=[.,:;!?])\s+", text)
        asked = " ".join([part for part in parts if ASKING.search(part.strip())] or parts)
    map_choice = _named_map_choice(maps).search(asked)
    if names is not None:
        text, asked = _blank(names, text), _blank(names, asked)
    return [
        item
        for item in DOES_NOT_HAVE
        if (item in DATA_GAP_PATTERNS and DATA_GAP_PATTERNS[item].search(text))
        or (item in ASKED_GAP_PATTERNS and ASKED_GAP_PATTERNS[item].search(asked))
        or (item == "Tournament names, map picks and bans" and map_choice)
    ]


@cache
def _named_map_choice(maps: re.Pattern[str]) -> re.Pattern[str]:
    # Require a map-name object, so "pick Split" is a map choice and "pick a split setup" is ordinary prose.
    named_map = maps.pattern
    return _whole(
        rf"{MAP_CHOICE}\s+(?:(?:a|an|the|our|their|this|that|first|second|last|next)\s+){{0,2}}(?:map\s+)?{named_map}"
        r"(?=\s*(?:$|[,?!;.]|\s+(?:and|or|for|in|on|at|during|against|before|after|last|first|as|over|instead|to|"
        r"again|once|twice|today|yesterday)\b))|"
        rf"{named_map}\s+(?:{MAP_CHOICE}|{MAP_PASSIVE}|(?:was|were)\s+{MAP_DECISION})|"
        rf"(?:was|were)\s+{named_map}\s+{MAP_DECISION}"
    )


def data_gap(text: str) -> str | None:
    """Find the first gap in standalone text, including choices that name a known map."""
    return next(iter(_gaps(text, _names_pattern(set(known_maps())), question=True)), None)


CONTEXT_NUMBERS = {
    "pair": (2, r"(?=\s+of\b)"),
    "brace": (2, r"(?=\s+of\b)"),
    "single": (1, r"(?:(?<=a single)|(?=[ -]+(?:kills?|rounds?)\b))"),
    "quad": (4, r"(?:(?<=a quad)|(?=[ -]+kills?\b))"),
}
NUMBER_WORDS = {
    **dict(
        zip(
            "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen "
            "seventeen eighteen nineteen twenty".split(),
            range(21),
            strict=True,
        )
    ),
    **dict(zip("thirty forty fifty sixty seventy eighty ninety".split(), range(30, 100, 10), strict=True)),
    "hundred": 100,
    "thousand": 1000,
    "million": 1000000,
    "once": 1,
    "twice": 2,
    "couple": 2,
    "dozen": 12,
    # Kills in one round: "a triple kill", "an ace".
    "double": 2,
    "triple": 3,
    "quadra": 4,
    "quadruple": 4,
    "penta": 5,
    "ace": 5,
    **{word: value for word, (value, _) in CONTEXT_NUMBERS.items()},
}
ORDINAL_WORDS = {
    **dict(
        zip(
            "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth "
            "fifteenth sixteenth seventeenth eighteenth nineteenth twentieth".split(),
            range(1, 21),
            strict=True,
        )
    ),
    "thirtieth": 30,
}
NUMBER_WORD = "|".join(word + CONTEXT_NUMBERS.get(word, (None, ""))[1] for word in NUMBER_WORDS)
ORDINAL_WORD = "|".join(ORDINAL_WORDS)
# Digits grouped by commas, such as 17,500, are one number. "Rounds 1,2" lists two rounds, as a group has 3 digits.
GROUPED = r"\d{1,3}(?:,\d{3})+"
DECIMAL = rf"[+-]?(?:(?:{GROUPED}|\d+)(?:\.\d+)?|\.\d+)"
# Longest groups first, so "two thousand and five" is one number. "And" belongs inside a scaled number only.
UNITS = r"(?:one|two|three|four|five|six|seven|eight|nine)"
TENS = r"(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)"
TEENS = r"(?:ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)"
SMALL_CARDINAL = rf"(?:{TENS}(?:[ -]{UNITS})?|{TEENS}|{UNITS})"
BEFORE_SCALE = rf"(?:(?:a|{SMALL_CARDINAL})\s+)?"
AFTER_SCALE = r"(?:\s+and)?\s+"
HUNDREDS = rf"{BEFORE_SCALE}hundred(?:{AFTER_SCALE}{SMALL_CARDINAL})?"
THOUSANDS = rf"(?:(?:a|{HUNDREDS}|{SMALL_CARDINAL})\s+)?thousand"
MILLIONS = rf"(?:(?:a|{HUNDREDS}|{SMALL_CARDINAL})\s+)?million"
SCALED_WORD = (
    rf"(?:{MILLIONS}(?:{AFTER_SCALE}{THOUSANDS})?(?:{AFTER_SCALE}(?:{HUNDREDS}|{SMALL_CARDINAL}))?|"
    rf"{THOUSANDS}(?:{AFTER_SCALE}(?:{HUNDREDS}|{SMALL_CARDINAL}))?|{HUNDREDS})"
)
CARDINAL = rf"(?:{SCALED_WORD}|{SMALL_CARDINAL}|{NUMBER_WORD})"
SHORT_THOUSANDS = rf"{DECIMAL}[kK](?!\w)"
NUM = rf"(?:{SHORT_THOUSANDS}|{GROUPED}|\d+|{CARDINAL})"
MONTH_NAMES = "january february march april may june july august september october november december".split()
MONTHS = {spelling: index for index, month in enumerate(MONTH_NAMES, 1) for spelling in (month, month[:3])} | {
    "sept": 9
}
MONTH = "|".join(sorted(MONTHS, key=len, reverse=True))
DAY = r"\d{1,2}(?:st|nd|rd|th)?"
DATE = _whole(
    rf"(?P<iso>\d{{4}}-\d{{2}}-\d{{2}})|"
    rf"(?:(?P<day_first>{DAY})\s+(?P<month_last>{MONTH})|(?P<month_first>{MONTH})\s+(?P<day_last>{DAY}))"
    rf"(?:(?:,\s*|\s+)(?P<year>\d{{4}})(?!\w))?"
)
# "May hold" and "march down B Main" are ordinary prose. A year, game noun or time preposition makes these months.
MONTH_SCOPE = _whole(
    rf"(?P<month>{'|'.join(month for month in MONTHS if month not in ('may', 'march', 'mar'))}|"
    r"(?:may|march|mar)(?=\s+(?:\d{4}|games?|matches|maps?|series)\b))"
    r"(?:\s+(?P<year>\d{4})(?!\w))?|"
    r"(?:in|since|during|from|through|until|till|before|after)\s+(?:the\s+month\s+of\s+)?"
    r"(?P<ambiguous>may|march|mar)(?:\s+(?P<ambiguous_year>\d{4})(?!\w))?"
)
# A result following a "since" clause gives a cause unless "since" marks a time.
SINCE_RESULT = _whole(
    rf"since(?!\s+(?:{MONTH}|rounds?|r\d+|\d+|last|earlier|yesterday|today|then|the\s+(?:first|last|opening|start))"
    rf"(?!\w))(?:\s+[\w'-]+){{1,16}}(?:,\s+(?:(?:they|we|you|he|she)\s+)?|\s+(?:they|we|you|he|she)\s+){WIN_OR_LOSS}"
)
# A number word needs a space and a whole unit, so "tens" or "ones" is not read as a time.
TIME = _whole(
    rf"(?P<minutes>\d+):(?P<seconds>\d{{2}})|(?P<value>\d+(?:\.\d+)?|\.\d+)\s*(?:s|secs?|seconds?)|"
    rf"(?P<word>{CARDINAL}|{SHORT_THOUSANDS})\s+(?:secs?|seconds?)"
)
# "Fought for 15 seconds", "for over 15 seconds", "15 seconds long" or "a 15 second fight": how long, not when.
DURATION_BEFORE = re.compile(
    r"(?<![\w'-])(?:(?:for|lasting|lasted|lasts|took|takes|taking)\s+(?:(?:about|around|roughly|approximately|nearly|"
    r"almost|just|over|under|up\s+to|a\s+full|(?:more|less)\s+than)\s+)?|a\s+)$",
    re.IGNORECASE,
)
DURATION_AFTER = re.compile(r"\s*-?\s*(?:long|fights?|duels?|exchanges?)(?![\w'-])", re.IGNORECASE)
# A label, such as Ascent, can have been blanked out between the number and the unit.
MODIFIERS = r"(?:[^\W\d_]+(?:-[^\W\d_]+)*\s+){0,2}"
# A percentage can say the rounds it was counted over: "34% of 12 rounds".
PERCENT_VALUE = rf"(?P<value>{SHORT_THOUSANDS}|{DECIMAL}|{NUM})\s*(?:%|percent|per\s+cent)"
PERCENT_SAMPLE = rf"(?P<over>{NUM})\s+{MODIFIERS}rounds?"
PERCENTAGE = _whole(rf"{PERCENT_VALUE}(?:\s+of\s+(?:(?:the|those|these|their|its)\s+)?{PERCENT_SAMPLE})?")
# A Heatmap share is of the counted team's or player's own moments, kills or deaths: "20% of Kite's moments in 3
# rounds". The name before "'s" is blanked out where this is read.
HEAT_PERCENTAGE = _whole(
    rf"{PERCENT_VALUE}(?:\s+of\s+(?:(?P<whose>'s|his|her|their|its)\s+(?:recorded\s+)?"
    rf"(?P<unit>moments?|kills?|deaths?)\s+(?:in|across|over)\s+|(?:(?:the|those|these|their|its)\s+)?){PERCENT_SAMPLE})?"
)
# "Rounds 1 to 4" names rounds 2 and 3 too.
ROUND_RANGE = re.compile(r"\s*-\s*|\s+(?:to|through|thru)\s+", re.IGNORECASE)
# Counts are over rounds, except for the fight counts on Duels.
COUNTED_THINGS = (
    r"rounds?|games?|maps?|match(?:es)?|series|halves|times|fights?|duels?|engagements?|attempts?|tries|casts?|uses|"
    r"kills?|deaths?|plants?|defuses?|retakes?|executes?|pushes|entries|trades?|buys?|ecos?|opportunities|chances|"
    r"instances|occasions|situations|cases|setups?|scenarios|players|sites|moments?|positions?|squares?|spots?|areas?|"
    r"places?|locations?"
)
# A number after a comma in a list of rounds that a count's words follow is the count, not a round: "in round 2, 1 fight
# in total" or "round 2, 5 of 12 rounds". After "and" or "or" it is a round: "rounds 1 and 2 of 24".
ROUND_JOINER = r"(?:\s*,\s*(?:and|or)\s+|\s*[&-]\s*|\s+(?:and|or|to|through|thru)\s+)"
NOT_A_COUNT = rf"(?!\s+(?:(?:out\s+)?of\s+(?:(?:the|those|these|their|its)\s+)?{NUM}|(?:{COUNTED_THINGS}))(?![\w-]))"
ROUND = _whole(
    rf"r(?P<short>\d+)|rounds?\s+(?P<listed>{NUM}(?:\s*,\s*{NUM}{NOT_A_COUNT}|{ROUND_JOINER}{NUM})*)|"
    rf"(?P<ordinal>\d+(?:st|nd|rd|th)|{ORDINAL_WORD})\s+round"
)
UNNUMBERED_ROUND = _whole(r"(?:last|final|closing|opening)\s+round")
ROUND_VALUES = _whole(NUM)
# Up to two words between a count and what it counts, such as "12 defense rounds", but not "12 rounds in 2 games". A buy
# level of two words counts as one: "12 defense full buy rounds".
UNIT_MODIFIERS = (
    r"(?:(?!(?:in|on|at|across|over|from|of|for|both|all|the|those|these|their|its|and|or|to|with|by|"
    r"rounds?|games?|maps?|match(?:es)?)\s)(?:(?:full|half|forced?)\s+buy|[^\W\d_]+(?:-[^\W\d_]+)*)\s+){0,2}"
)
PAIR = _whole(
    rf"({NUM})\s+(?:(?:rounds?\s+)?out\s+of|of|in)\s+(?:(?:the|those|these|their|its|his|her)\s+)?({NUM})"
    rf"(?:\s+{UNIT_MODIFIERS}(?P<unit>{COUNTED_THINGS}))?"
)
FIGHT_UNITS = r"(?:fights?|duels?)"
FIGHT_COUNT = _whole(rf"({NUM})\s+(?P<unit>{FIGHT_UNITS}|times|kills?)")
HEAT_FIGHT_COUNT = _whole(rf"({NUM})\s+(?P<unit>{FIGHT_UNITS})")
# The rounds the fights on Duels were counted over: "Fern won 2 of 3 fights against Kite over 12 rounds". "In 2 rounds"
# could be the rounds the fights were in, so it isn't one.
FIGHT_SAMPLE = _whole(rf"(?:over|across)\s+({NUM})\s+rounds?")
# The words right after a count, up to the first that can't be part of what it counts, such as "in" or "was".
PAIR_STOP = (
    r"(?:in|on|at|across|over|from|of|for|and|or|but|to|with|by|before|after|during|against|vs|versus|when|while|"
    r"where|as|so|then|this|that|these|those|the|a|an|only|each|both|all|was|were|is|are|had|has|it|they|he|she|"
    r"their|his|her|its|games?|maps?|match(?:es)?|overall|total|altogether|combined|together|here|there|now|also|"
    r"too|again|apiece|per|every)(?![\w-])"
)
# "2 of 3 of the snapshots": what the count is of comes after "of".
PAIR_OF = re.compile(r"\s+of(?:\s+(?:the|those|these|their|his|her|its|all))?(?=\s)", re.IGNORECASE)
PAIR_WORDS = re.compile(
    rf"\s+((?:(?!{PAIR_STOP})[^\W\d_]+(?:-[^\W\d_]+)*\s+){{0,3}}(?!{PAIR_STOP})[^\W\d_]+(?:-[^\W\d_]+)*)",
    re.IGNORECASE,
)
ROUND_WORD = re.compile(r"rounds?", re.IGNORECASE)
GAME_COUNT = _whole(rf"(?:across|in|over|from)\s+({NUM})\s+{MODIFIERS}games?")
# Which games a claim says it is about: "in this game" is the open game, "in their other games" the rest.
THIS_GAME = _whole(r"(?:this|today's|the\s+open|the\s+current)\s+(?:game|match)|today")
OTHER_GAMES = _whole(
    r"(?:other|previous|past|earlier|prior|older)\s+(?:(?!(?:rounds?|this|that|these|the|today's)\s)[\w'-]+\s+){0,2}?"
    r"(?:games?|match|matches)"
)
MAP_CONTEXT = re.compile(r"(?<!\w)(?:on|in|at|map|played)\s+(?:the\s+map\s+)?", re.IGNORECASE)
# A claim about one round, such as "won the round" or "in that eco round", names it by its round reference.
ONE_ROUND = _whole(r"(?:the|this|that)\s+(?:[\w'-]+\s+){0,2}?round")
# How a team plays, in the present tense or as a habit noun: "They stack B", "they hold B", "their default". The past
# tense ("they stacked B") is what happened in the round a claim cites.
HABIT_STATEMENT = _whole(rf"{HABITS}|holds?|push|rotates?|rush(?:es)?|lurks?|anchors?")
# "They stack B, as in round 4" says what they usually do, with one round as an example, so it needs the count.
PRESENT_HABIT = _whole(
    r"(?:they|we|you)\s+(?:[\w'-]+ly\s+)?(?:stack|hold|push|rotate|rush|lurk|anchor|default|execute|split|retake)"
)
# The numbers that give a count or name a round or a moment in one.
COUNTED_KINDS = {"fight_count", "pair", "percentage", "threshold", "bare", "ordinal", "round", "time", "sample"}
# A lowest value, checked against at_least and min_ keys, or a highest value, checked against at_most and max_ keys.
# "More than 4" is a lowest value of 5, "fewer than 5" a highest value of 4, and "no more than 4" a highest value of 4.
# "Less than or equal to 4" and "equal to or less than 4" are a highest value of 4.
THRESHOLD = _whole(
    rf"(?:no|not)\s+more\s+than\s+(?P<no_more_than>{NUM})|(?:no|not)\s+(?:fewer|less)\s+than\s+(?P<no_fewer_than>{NUM})|"
    rf"(?:equal\s+to\s+or\s+(?:fewer|less)\s+than|(?:fewer|less)\s+than\s+or\s+equal\s+to)\s+(?P<or_less>{NUM})|"
    rf"(?:equal\s+to\s+or\s+(?:more|greater)\s+than|(?:more|greater)\s+than\s+or\s+equal\s+to)\s+(?P<or_more>{NUM})|"
    rf"(?P<at_least>{NUM})\s+or\s+more|at\s+least\s+(?P<at_least_after>{NUM})|(?P<plus>{NUM})\+|"
    rf"more\s+than\s+(?P<more_than>{NUM})|"
    rf"(?P<at_most>{NUM})\s+or\s+(?:fewer|less)|at\s+most\s+(?P<at_most_after>{NUM})|"
    rf"(?:fewer|less)\s+than\s+(?P<fewer_than>{NUM})"
)
THRESHOLD_GROUPS = {
    "no_more_than": ("highest", 0),
    "no_fewer_than": ("lowest", 0),
    "or_less": ("highest", 0),
    "or_more": ("lowest", 0),
    "at_least": ("lowest", 0),
    "at_least_after": ("lowest", 0),
    "plus": ("lowest", 0),
    "more_than": ("lowest", 1),
    "at_most": ("highest", 0),
    "at_most_after": ("highest", 0),
    "fewer_than": ("highest", -1),
}
SAMPLE_SIZE = _whole(rf"({NUM})\s+{MODIFIERS}(rounds?|games?)")
# "They stacked B in 12 rounds" or "across 12 rounds" uses the size of a round set as a count of what they did, which
# the set doesn't count. "There were 12 defense rounds", "data for 12 rounds" and "12 rounds across 2 games" say how
# big it is.
SAMPLE_AS_COUNT = re.compile(
    r"(?<!\w)(?P<size>(?:data|information|recorded|available)\s+)?(?:in|during|for|throughout|(?P<spread>across|over))"
    r"\s+(?:(?:the|those|these|its|their)\s+)?$",
    re.IGNORECASE,
)
# A time after a threshold word, such as "at least 5 seconds" or "5 seconds or more", is a threshold a count used.
TIME_THRESHOLD_BEFORE = re.compile(
    r"(?<!\w)(?:(?P<highest>(?:no|not)\s+more\s+than|at\s+most|(?:fewer|less)\s+than)|"
    r"(?P<lowest>(?:no|not)\s+(?:fewer|less)\s+than|at\s+least|more\s+than))\s+$",
    re.IGNORECASE,
)
TIME_THRESHOLD_AFTER = re.compile(r"\s+or\s+(?:(?P<lowest>more|longer)|(?P<highest>fewer|less|shorter))(?!\w)", re.I)
BARE_NUMBER = re.compile(rf"{SHORT_THOUSANDS}|{DECIMAL}(?:st|nd|rd|th)?|{_whole(CARDINAL).pattern}", re.IGNORECASE)
# A year on its own is a date when it reads as one: "in 2026", "their 2026 games".
YEAR_BEFORE = re.compile(r"(?<!\w)(?:in|of|since|during|from|through|until|till|before|after)\s+$", re.IGNORECASE)
YEAR_AFTER = re.compile(r"\s+(?:games?|matches|maps?|seasons?|series)(?!\w)", re.IGNORECASE)
# Spelled ordinals, such as "the third kill", are numbers in a claim. "First" before a number, as in "the first 30
# seconds", and in the words below is not. An option has no numbers at all, so "a second" is one there: "lingers for
# a second". In a claim it is "a moment" or "another".
ORDINAL = _whole(ORDINAL_WORD)
NOT_NUMBERS = (
    rf"no\s+one|one[ -]way|(?:first|second|1st|2nd)\s+half|at\s+first|split[ -]second|per\s+second|"
    r"double[ -](?:stack(?:s|ed|ing)?|peek(?:s|ed|ing)?|swing(?:s|ing)?|flash(?:es|ed|ing)?)|"
    rf"first(?=\s+{NUM}(?!\w))"
)
OPTION_NUMBER_EXCEPTIONS = _whole(NOT_NUMBERS)
NUMBER_EXCEPTIONS = _whole(rf"{NOT_NUMBERS}|a\s+second")
# A minus sign right before a number, as in "-34.6 seconds". "Rounds 1-4" is a range.
MINUS = re.compile(r"(?<![\w.])-$")


def _blank(pattern: re.Pattern[str], text: str, char: str = " ") -> str:
    return pattern.sub(lambda match: char * len(match[0]), text)


def _names_pattern(names: set[str], *, case: bool = False) -> re.Pattern[str]:
    """Names in prose. With case, only as the results write them, so a player called Will is not "will"."""
    names = {name.translate(QUOTES).strip() for name in names if name.strip()}
    if not names:
        return re.compile(r"(?!)")
    alternation = "|".join(re.escape(name) for name in sorted(names, key=lambda name: (-len(name), name)))
    return re.compile(rf"(?<!\w)(?:{alternation})(?!\w)", 0 if case else re.IGNORECASE)


# A name that is also a buy level, such as a player called "eco", is the buy level right after these words or right
# before these: "played an eco", "eco rounds".
LEVEL_BEFORE = re.compile(r"(?<!\w)(?:a|an|the|on)\s+$", re.IGNORECASE)
LEVEL_AFTER = re.compile(r"\s+(?:rounds?|buys?)(?!\w)", re.IGNORECASE)


def _blank_names(pattern: re.Pattern[str], text: str) -> str:
    """The text with its names blanked out, but not a name that is a buy level where it is: inside a longer buy level,
    as a player called "pistol" is in "a pistol round", or a buy level itself after "a", "an", "the" or "on" or before
    "round" or "buy", as a player called "eco" is in "played an eco"."""
    levels = [level.span() for words in BUY_LEVEL_WORDS.values() for level in words.finditer(text)]

    def blank(name: re.Match[str]) -> str:
        start, end = name.span()
        for level_start, level_end in levels:
            if (
                level_start <= start
                and end <= level_end
                and (
                    level_end - level_start > end - start
                    or LEVEL_BEFORE.search(text, max(0, start - 12), start)
                    or LEVEL_AFTER.match(text, end)
                )
            ):
                return name[0]
        return " " * len(name[0])

    return pattern.sub(blank, text)


type Number = int | float
type Report = Callable[[int, str], None]


def _number(text: str) -> Number | None:
    text = text.lower()
    if text in NUMBER_WORDS:
        return NUMBER_WORDS[text]
    if text in ORDINAL_WORDS:
        return ORDINAL_WORDS[text]
    words = re.split(r"[\s-]+", text)
    if all(word in NUMBER_WORDS or word in ("a", "and") for word in words):
        total = group = 0
        for word in words:
            value = NUMBER_WORDS.get(word, int(word == "a"))
            if value >= 1000:
                total += (group or 1) * value
                group = 0
            elif value == 100:
                group = (group or 1) * value
            else:
                group += value
        return total + group
    if text.endswith("k"):
        value = _number(text[:-1])
        return value * 1000 if value is not None else None
    value = re.sub(r"(?:st|nd|rd|th)$", "", text)
    if re.fullmatch(rf"[+-]?{GROUPED}(?:\.\d+)?", value):
        value = value.replace(",", "")
    try:
        if "." in value:
            decimal = float(value)
            return decimal if math.isfinite(decimal) else None
        return int(value)
    except ValueError:
        return None


def _is_number(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _is_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _time_values(value) -> Iterator[Number]:
    if isinstance(value, list):
        for item in value:
            yield from _time_values(item)
    elif _is_number(value):
        yield value


def _decimals(value: Number | str) -> int:
    """How many decimals a number shows: "34.6" or 34.6 shows one, "34" or 34.0 none."""
    if isinstance(value, str):
        return len(value.partition(".")[2])
    if isinstance(value, int) or not math.isfinite(value) or value.is_integer():
        return 0
    exponent = Decimal(repr(value)).as_tuple().exponent
    return -exponent if isinstance(exponent, int) and exponent < 0 else 0


def _close(value: Number | None, decimals: int, values, *, clock: bool = False) -> bool:
    """A number matches a value the result gives when it is that value rounded to as many decimals as it shows, so
    35 or 34.6 seconds matches 34.6, and 35.4 doesn't. On a clock, a whole second can also be the value rounded down,
    as "0:34" shows 34.6 seconds."""
    target = _finite(value)
    if target is None:
        return False
    half_step = 10.0**-decimals / 2
    for given in values:
        given = _finite(given)
        if given is not None and (
            abs(given - target) <= half_step + 1e-9 or (clock and decimals == 0 and target <= given < target + 1)
        ):
            return True
    return False


def _finite(value: object) -> float | None:
    if not _is_number(value):
        return None
    try:
        number = float(value)
    except OverflowError:
        return None
    return number if math.isfinite(number) else None


def _walk(value, key: str = "") -> Iterator[tuple[str, object]]:
    yield key, value
    if isinstance(value, dict):
        for child_key, child in value.items():
            yield from _walk(child, str(child_key))
    elif isinstance(value, list):
        for child in value:
            yield from _walk(child, key)


def _round_key(row: dict) -> tuple[str, int] | None:
    game_id, round_number = row.get("game_id"), row.get("round_number")
    return (game_id, round_number) if isinstance(game_id, str) and _is_int(round_number) else None


def _is_time_key(key: object) -> bool:
    return isinstance(key, str) and (key == "seconds" or key.endswith("_seconds"))


def _threshold_direction(key: object) -> str | None:
    """Which way a threshold a count used points, by its key: "lowest" for at_least and keys starting with min_,
    "highest" for at_most and keys starting with max_."""
    if not isinstance(key, str):
        return None
    if key == "at_least" or key.startswith("min_"):
        return "lowest"
    if key == "at_most" or key.startswith("max_"):
        return "highest"
    return None


def _item_times(row: dict) -> Iterator[Number]:
    """The times in a dict's items at any depth, such as a round reference's seconds or a cast's cast_seconds inside
    it. A round reference further in gives its own round's times, so they are left out."""
    for key, child in row.items():
        yield from _time_values(child) if _is_time_key(key) else _times_outside_rounds(child)


def _times_outside_rounds(value) -> Iterator[Number]:
    """The times anywhere in value except inside round references, such as a median over all the counted rounds."""
    if isinstance(value, list):
        for child in value:
            yield from _times_outside_rounds(child)
    elif isinstance(value, dict) and _round_key(value) is None:
        yield from _item_times(value)


def _game_ids(sample: dict) -> frozenset[str]:
    ids = sample.get("game_ids")
    return frozenset(item for item in ids if isinstance(item, str)) if isinstance(ids, list) else frozenset()


def _round_keys(refs) -> frozenset[tuple[str, int]]:
    if not isinstance(refs, list):
        return frozenset()
    return frozenset(key for ref in refs if isinstance(ref, dict) and (key := _round_key(ref)))


def _row_times(row: dict) -> Iterator[tuple[tuple[str, int], Number | None]]:
    """The times a row's round references give, by round, with None for a reference without a time. A left-out round
    gives none."""
    for key, value in _walk(row):
        if key != "left_out" and isinstance(value, dict) and (round_key := _round_key(value)) is not None:
            for time in set(_item_times(value)) or {None}:
                yield round_key, time


@dataclass(frozen=True)
class _DuelEvidence:
    ids: tuple[str, ...]
    total: int
    wins: tuple[int, ...]
    fights: frozenset[tuple[tuple[str, int], str, str]]

    @classmethod
    def read(cls, row: dict):
        ids, total, wins = row.get("player_ids"), row.get("fight_count"), row.get("wins_by_player")
        if (
            not isinstance(ids, (list, tuple))
            or len(ids) != 2
            or not all(isinstance(player, str) for player in ids)
            or not _is_int(total)
            or not isinstance(wins, dict)
            or not all(_is_int(wins.get(player)) for player in ids)
        ):
            return None
        fights = frozenset(
            (key, fight["killer_id"], fight["victim_id"])
            for fight in row.get("fights") or ()
            if isinstance(fight, dict)
            and (key := _round_key(fight)) is not None
            and fight.get("killer_id") in ids
            and fight.get("victim_id") in ids
        )
        return cls(tuple(ids), total, tuple(wins[player] for player in ids), fights)


@dataclass(frozen=True)
class _CountRow:
    rounds: int
    games: frozenset[str]
    left_out: tuple[tuple[tuple[str, int], str], ...] = ()
    # The words that name the row in prose, such as a team and a buy level, and the row's label. The buy levels among
    # them are the names the row's buy_level gives, so a player called eco is a player.
    names: tuple[str, ...] = ()
    label: str = ""
    levels: tuple[str, ...] = ()
    area: str | None = None
    # The agents a row for one player gives that player. A row for a team gives None: it counts no agent.
    agents: tuple[str, ...] | None = None
    # For a row with names: its count (None when no round could be counted), the rounds it counted, the rounds it was
    # counted over, the times its round references give, and the thresholds among its own fields, by direction.
    count: int | None = None
    counted: frozenset[tuple[str, int]] = frozenset()
    over: frozenset[tuple[str, int]] = frozenset()
    times: frozenset[tuple[tuple[str, int], Number | None]] = frozenset()
    thresholds: frozenset[tuple[str, Number]] = frozenset()
    duel: _DuelEvidence | None = None
    # The IDs of the players an ability, pair, spike or gun count's row names. A row of an agent or a team gives none.
    player_ids: tuple[str, ...] = ()
    action_time: str | None = None
    ability_facing: str | None = None
    ability_alias: str | None = None
    ability_both_teams: bool = False

    @classmethod
    def read(cls, row: dict, sample: dict):
        left_out = row.get("left_out")
        excluded = tuple(
            (key, str(ref.get("reason") or "no reason given")) for ref in left_out or [] if (key := _round_key(ref))
        )
        excluded_keys = dict(excluded)
        row_sample = row.get("sample")
        names = row.get("names")
        names = (
            tuple(name for name in names if isinstance(name, str) and name.strip()) if isinstance(names, list) else ()
        )
        naming = {
            "names": names,
            "label": label if isinstance(label := row.get("label"), str) else "",
            "levels": tuple(name for name in names if name == row.get("buy_level") and name in BUY_LEVEL_WORDS),
            "area": area if isinstance(area := row.get("area"), str) else None,
            "agents": _row_agents(row),
        }
        if names and "ability" in row:
            games = _game_ids(row_sample or sample)
            alias_field = "agent" if row["player_id"] else "player_name"
            aliases = defaultdict(set)
            for player in row["players"]:
                aliases[player["game_id"]].add((player["player_id"], player[alias_field]))
            names_in_games = set().union(*(aliases[game] for game in games))
            if games and all(aliases[game] for game in games) and len(names_in_games) == 1:
                _, alias = names_in_games.pop()
                if alias:
                    naming["ability_alias"] = alias.translate(QUOTES)
            naming["ability_facing"] = row["facing"]
            naming["ability_both_teams"] = row["on_both_teams"]
        if "time_text" in row or "gun" in row:
            naming["player_ids"] = (row["player_id"],) if row["player_id"] else ()
        if "time_text" in row:
            naming["action_time"] = row["time_text"]
        if names and "first" in row and "second" in row:
            pair = row["first"]["player_id"], row["second"]["player_id"]
            naming["player_ids"] = tuple(player_id for player_id in pair if player_id)
        if names:
            if isinstance(row_sample, dict) and "rounds" in row_sample:
                over = _round_keys(row_sample["rounds"])
            else:
                over = _round_keys(sample.get("rounds")) - frozenset(excluded_keys)
            naming |= {
                "count": row["count"] if _is_int(row.get("count")) else None,
                "counted": _round_keys(row.get("rounds")),
                "over": over,
                "times": frozenset(_row_times(row)),
                "duel": _DuelEvidence.read(row),
                "thresholds": frozenset(
                    (direction, value)
                    for key, value in row.items()
                    if _is_number(value) and (direction := _threshold_direction(key)) is not None
                ),
            }
        if isinstance(row_sample, dict) and _is_int(row_sample.get("round_count")):
            return cls(row_sample["round_count"], _game_ids(row_sample), excluded, **naming)
        if isinstance(left_out, list):
            games = {
                key[0] for ref in sample.get("rounds", []) if (key := _round_key(ref)) and key not in excluded_keys
            }
            return cls(row["out_of"], frozenset(games), excluded, **naming)
        return cls(row["out_of"], _game_ids(sample), excluded, **naming)


def _last_name(text: str, names: Iterable[str]) -> int:
    """Where the last of these names starts in the text, as a whole name in any case, or -1."""
    return max(
        (
            found.start()
            for name in names
            if name.strip()
            for found in re.finditer(rf"(?<!\w){re.escape(name)}(?!\w)", text, re.IGNORECASE)
        ),
        default=-1,
    )


def _row_agents(row: dict) -> tuple[str, ...] | None:
    """The agent the row's player played in each of its games, "" where the records don't say."""
    if not isinstance(row.get("player_id"), str):
        return None
    players = row.get("players")
    return tuple(
        agent_name(agent) if isinstance(agent := player.get("agent"), str) and agent.strip() else ""
        for player in (players if isinstance(players, list) else [])
        if isinstance(player, dict)
    )


def _frame(value: dict, sample: dict) -> _CountRow | None:
    """The rounds and games a share in this dict is counted over, when the dict says: a count row, a sample, or a
    round_count with its game_ids."""
    if _is_int(value.get("count")) and _is_int(value.get("out_of")):
        return _CountRow.read(value, sample)
    own = value.get("sample")
    if isinstance(own, dict) and _is_int(own.get("round_count")):
        return _CountRow(own["round_count"], _game_ids(own))
    if _is_int(value.get("round_count")):
        return _CountRow(value["round_count"], _game_ids(value))
    return None


def _shares(value, frame: _CountRow | None, sample: dict, key: str = "") -> Iterator[tuple[Number, _CountRow | None]]:
    """Each share or percentage, as a percentage, with the nearest frame around it."""
    if isinstance(value, dict):
        frame = _frame(value, sample) or frame
        for child_key, child in value.items():
            yield from _shares(child, frame, sample, str(child_key))
    elif isinstance(value, list):
        for child in value:
            yield from _shares(child, frame, sample, key)
    elif _is_number(value) and (number := _finite(value)) is not None:
        if key == "share" or key.endswith("_share"):
            yield 100 * number, frame
        elif key == "percent" or key.endswith("_percent"):
            yield number, frame


@dataclass
class _Evidence:
    sample_games: frozenset[str]
    sample_game_count: int | None
    sample_round_count: int | None
    # Find results (coverage, game and round sets) say what the library holds. Any other result counts something.
    is_find: bool = False
    numbers: set[Number] = field(default_factory=set)
    seconds: set[Number] = field(default_factory=set)
    # The times outside any round reference, which no one round owns, such as a median.
    free_seconds: set[Number] = field(default_factory=set)
    time_thresholds: dict[str, set[Number]] = field(default_factory=lambda: {"lowest": set(), "highest": set()})
    # Each share or percentage, as a percentage, with the rounds and games it was counted over.
    percentages: list[tuple[Number, _CountRow | None]] = field(default_factory=list)
    # Thresholds by direction: "lowest" for at_least and min_ keys, "highest" for at_most and max_ keys.
    thresholds: dict[str, set[Number]] = field(default_factory=lambda: {"lowest": set(), "highest": set()})
    rounds: dict[tuple[str, int], set[Number | None]] = field(default_factory=dict)
    # Both kinds of exclusion apply to the whole result. A row exclusion can also appear in the sample or another row.
    excluded_rounds: dict[tuple[str, int], str] = field(default_factory=dict)
    row_exclusions: dict[tuple[str, int], str] = field(default_factory=dict)
    game_ids: set[str] = field(default_factory=set)
    game_counts: set[int] = field(default_factory=set)
    rows: dict[tuple[int, int], list[_CountRow]] = field(default_factory=lambda: defaultdict(list))
    # The count rows with names, including those with no count, which a claim names to give their count.
    named: list[_CountRow] = field(default_factory=list)
    round_set: RoundSet | None = None
    # The tool a Count result came from, such as "economy".
    tool: str | None = None
    unit: str | None = None
    area_names: tuple[str, ...] = ()
    spike_action: str | None = None
    has_part: bool = False
    part: str | None = None
    # The players the result names, on either team, and the IDs each name has.
    player_names: set[str] = field(default_factory=set)
    ids_by_name: dict[str, set[str]] = field(default_factory=lambda: defaultdict(set))
    # On a Heatmap count, the counted team's names, and every team of the result's games, in lowercase.
    counted_teams: frozenset[str] = frozenset()
    game_teams: set[str] = field(default_factory=set)
    # On a Count result with a split by opponent, the games of each opponent of the counted team, the counted team's
    # names and the rows' players, in lowercase: see _opponent_splits.
    opponents: dict[str, frozenset[str]] | None = None
    own_teams: frozenset[str] = frozenset()
    players: frozenset[str] = frozenset()

    def read(self, key: str, value, sample: dict):
        if _is_number(value):
            self.numbers.add(value)
            if _is_time_key(key):
                self.seconds.add(value)
                # A time a count used as a threshold, such as max_seconds: "at most 30 seconds".
                if key.startswith("min_"):
                    self.time_thresholds["lowest"].add(value)
                elif key.startswith("max_"):
                    self.time_thresholds["highest"].add(value)
            if (direction := _threshold_direction(key)) is not None:
                self.thresholds[direction].add(value)
            if key == "game_count":
                self.game_counts.add(value)
        if key == "game_id" and isinstance(value, str):
            self.game_ids.add(value)
        if key == "game_ids" and isinstance(value, list):
            self.game_ids.update(item for item in value if isinstance(item, str))
        if isinstance(value, dict):
            round_key = _round_key(value)
            if round_key is not None and key in ("excluded_rounds", "left_out"):
                exclusions = self.excluded_rounds if key == "excluded_rounds" else self.row_exclusions
                exclusions.setdefault(round_key, str(value.get("reason") or "no reason given"))
            elif round_key is not None:
                # A time inside a round reference is that round's, so it can't back a claim about another round.
                self.rounds.setdefault(round_key, set()).update(set(_item_times(value)) or {None})
            count, out_of = value.get("count"), value.get("out_of")
            if _is_int(out_of) and (_is_int(count) or (count is None and "count" in value)):
                row = _CountRow.read(value, sample)
                if row.names:
                    self.named.append(row)
                if _is_int(count):
                    self.rows[count, out_of].append(row)
                    self.game_counts.add(len(row.games))


def _name_reader(names: Iterable[str]) -> tuple[re.Pattern[str], dict[str, str]]:
    """Names in prose as the results write them, and each name by the form it is read in. The longest name is read
    first, so "Cloud9" inside "Cloud9 Blue" is not read. A name in lowercase can start a sentence."""
    spelled: dict[str, str] = {}
    for name in names:
        form = name.translate(QUOTES).strip()
        if form:
            spelled.setdefault(form.casefold() if form.islower() else form, name)
    if not spelled:
        return re.compile(r"(?!)"), spelled
    forms = sorted(spelled, key=lambda form: (-len(form), form))
    alternation = "|".join(f"(?i:{re.escape(form)})" if form.islower() else re.escape(form) for form in forms)
    return re.compile(rf"(?<!\w)(?:{alternation})(?!\w)"), spelled


# Words that compare the team a claim is about with another team, which then says something about that team too:
# "Cloud9, unlike Team Liquid, played an eco" says that Team Liquid didn't.
COMPARED = (
    r"(?:(?<!\w)(?:unlike|than|same\s+as|similar(?:ly)?\s+to|compared\s+(?:with|to)|as\s+did|so\s+did|along\s+with|"
    r"as\s+well\s+as)|(?:^|[.!?;:,]|(?<!\w)(?:just|much))\s*like)"
)
# The words between those and the team's name.
TEAM_FOLLOWS = r"\.?\s+(?:(?:the|their|this|that|these|those)\s+)?$"
# A team named right after one of these words is not the team a buy word or a count beside it is about: "Cloud9
# played an eco against Team Liquid", "the opponents of Cloud9", "Cloud9, unlike Team Liquid, played an eco".
ASIDE_WORD = re.compile(
    rf"(?:(?<!\w)(?:against|vs|versus|fac(?:e|es|ed|ing)|(?:opponents?|opposition)\s+of)|{COMPARED}){TEAM_FOLLOWS}",
    re.IGNORECASE,
)
COMPARE_WORD = re.compile(f"{COMPARED}{TEAM_FOLLOWS}", re.IGNORECASE)
# A comma, a closing bracket or a dash ends the words that stand a team beside another, as in "Cloud9, unlike Team
# Liquid, played an eco". Before it, a buy word can say what the team beside bought: "Cloud9 played an eco against Team
# Liquid's eco", "against Team Liquid (on an eco)".
ASIDE_END = re.compile(r"[,:;)]|\s[-–—]\s")
# An opening bracket or dash right after a team starts words about that team.
OPENS_ASIDE = re.compile(r"\s*(?:\(|[-–—](?=\s))")
# A relative word, or words that put another name to a team, right after it go on about that team: "against Team
# Liquid, who were on an eco", "against Team Liquid, the team on an eco".
ABOUT_TEAM = re.compile(
    r"\s*(?:[,(]|[-–—])?\s*(?:who|whom|whose|which)(?!\w)"
    r"|\s*(?:[,(]|[-–—])\s*(?:that|the\s+(?:team|side)|an?\s+(?:team|side))(?!\w)",
    re.IGNORECASE,
)
# A buy word right after one of these says what the other team bought: "Cloud9 faced an eco", "played against a full
# buy", "lost round 2 to an eco", "an anti-eco".
FACED_BUY = re.compile(
    r"(?:(?<!\w)(?:against|vs|versus|fac(?:e|es|ed|ing)|beat(?:s|ing|en\s+by)?|"
    r"(?:lost|lose|loses|losing|fell|fall|falls|falling)(?:\s+(?:the\s+)?rounds?\s+\d+(?:(?:\s*,\s*|\s+and\s+)\d+)*)?"
    r"\s+to|(?:ran|run|runs|running|played|plays|playing)\s+into|(?:took|take|takes|taking)\s+on)\.?\s+"
    r"(?:(?:an?|the|their|this|that|these|those)\s+)?(?:(?:opposing|enemy|back-to-back|consecutive|another|two|both)\s+)?"
    r"|(?<!\w)anti-?\s*)$",
    re.IGNORECASE,
)
# "After the pistol round" can say when, not what a team bought.
WHEN = (
    r"(?:after|before|following|since|until|till|post-?)\s*"
    r"(?:(?:losing|lost|winning|won|the|their|its|each|both|a|an|two|first|second)\s+){0,3}"
)
WHEN_WORD = re.compile(rf"(?<!\w){WHEN}$", re.IGNORECASE)
PISTOL_TIME = _whole(rf"(?:(?:right|just|straight|soon|shortly)\s+)?{WHEN}{BUY_LEVEL_WORDS['pistol'].pattern}")
# Words that point at a team without its name. A buy word or a count about such a team can't be held to a row.
UNNAMED_TEAM = _whole(
    r"(?:opposing|enemy|other)\s+(?:team|squad|side(?!\s+of(?!\w)))|opponents?|opposition|enemies|enemy|rivals?"
)
# "The other side" is also the half after the switch: "Cloud9 switched to the other side".
SWITCHED_TO = re.compile(
    r"(?<!\w)(?:switch|swap|mov|chang|cross|went|go)\w*\s+(?:over\s+)?(?:to\s+)?the\s+$", re.IGNORECASE
)
# "Cloud9's opponents" are not Cloud9.
OF_UNNAMED_TEAM = re.compile(rf"'s\s+{UNNAMED_TEAM.pattern}", re.IGNORECASE)
# "An eco by Team Liquid" is Team Liquid's, whoever is named before it.
BY_TEAM = re.compile(r"\s+(?:rounds?\s+)?(?:by|from)\s+(?:(?:the|their)\s+)?", re.IGNORECASE)
# "Against Team Liquid's eco" or "their opponents' defense eco" is that team's.
POSSESSIVE = re.compile(r"'s?\s+(?:[^\W\d_]+(?:-[^\W\d_]+)*\s+){0,2}")
# Words that say what a team bought, besides the buy levels. A sentence with one is about buys too.
BUY_TALK = _whole(
    r"buy(?:s|ing)?|bought|ecos?|eco(?:ed|ing)|sav(?:e|es|ed|ing)|forc(?:e|es|ed|ing)|rifles?|loadouts?|"
    r"spen(?:d|ds|t|ding)|money|credits?|econom(?:y|ies)"
)
# "Buy phase" says when, not what was bought, and "buy" right after a buy level, as in "eco buy", says no more than
# the level. "Buy level" can say what was bought, as in "Cloud9's buy level was higher", so it is read as a buy word.
BUY_NOUN = re.compile(r"\s+phases?(?!\w)", re.IGNORECASE)
BARE_BUY = re.compile(r"buys?", re.IGNORECASE)
# A team the cited result doesn't count can end a sentence about what was bought, after one of these: "Cloud9 played
# an eco in 1 of 2 rounds against Team Liquid", "against Team Liquid and Sentinels", "against their rivals Team Liquid".
# A team of the list can have the id a Count result adds to its name: "against Team Liquid (id red) as well as
# Sentinels".
TEAM_WORDS = r"(?:(?:the|their)\s+)?(?:(?:opponents?|rivals?|opposition)\s+)?"
LAST_TEAM = re.compile(
    rf"(?<!\w)(?:against|vs|versus|facing)\.?\s+{TEAM_WORDS}"
    rf"(?:(?:\(id [^()]*\)\s*)?(?:,|&|and|or|as\s+well\s+as)\s+{TEAM_WORDS})*$",
    re.IGNORECASE,
)
# What may come after it in the sentence, once round references, "only a few rounds", side words, "after the pistol
# round", games, dates and the names of teams, players and maps are blanked: nothing that says what that team bought
# or did.
CLOSING_WORDS = re.compile(
    r"(?:[\W_]|(?<!\w)(?:in|on|at|during|and|or|of|the|their|this|game|games|match|map)(?!\w))*", re.IGNORECASE
)


def _after_pistol(text: str, level: str, match: re.Match[str]) -> bool:
    """Whether a pistol round word comes after words that say when, as in "after the pistol round"."""
    return level == "pistol" and WHEN_WORD.search(text, max(0, match.start() - 40), match.start()) is not None


def _says_when(text: str, level: str, match: re.Match[str]) -> bool:
    """Whether a pistol round word says when, not what a team bought: "Cloud9 played an eco in round 2 after the pistol
    round". Not in a sentence with a count or a percentage: in "After the pistol round, Cloud9 played an eco in 1 of 2
    rounds" or "in 50% of rounds" it says which rounds the count is over, and rule 14 holds it to the round set."""
    if not _after_pistol(text, level, match):
        return False
    # zero-ok: a text offset, not a count; with no break before the match its sentence starts the text
    start = max((stop.end() for stop in SENTENCE_BREAK.finditer(text, 0, match.start())), default=0)
    end = next((stop.start() for stop in SENTENCE_BREAK.finditer(text, match.end())), len(text))
    return PAIR.search(text, start, end) is None and PERCENTAGE.search(text, start, end) is None


def _closes(rest: str) -> bool:
    """Whether the words after a team, to the end of its sentence, say nothing about it: see CLOSING_WORDS."""
    for pattern in (*SIDE_WORDS.values(), PISTOL_TIME, ROUND, FEW_ROUNDS, THIS_GAME, GAME_COUNT, DATE, UNNAMED_TEAM):
        rest = _blank(pattern, rest)
    rest = _blank(MONTH_SCOPE, rest)
    return CLOSING_WORDS.fullmatch(rest) is not None


# A team in a claim: the words that name it, and its name, or None for words such as "their opponents".
_Mention = tuple[re.Match[str], str | None]
# Words that join the teams of a list, as in "Cloud9 and Team Liquid", "Cloud9 & Team Liquid" or "Cloud9, Team Liquid
# and Sentinels", after the id a Count result may add to a team's name, as in "Cloud9 (id blue) and Team Liquid".
LIST_JOIN = re.compile(
    r"\s*(?:\(id [^()]*\)\s*)?(?:,\s*(?:(?:and|or|nor)\s+|&\s*)?|&\s*|(?:and|or|nor|as\s+well\s+as)\s+)", re.IGNORECASE
)


def _listed(rest: str, teams: Sequence[_Mention], index: int) -> list[_Mention]:
    """The teams of the list the team at the index is in, in the order of the text, or that team alone. What a
    sentence says of a list, it says of each team in it: "Cloud9 and Team Liquid played an eco" says what both bought.
    Teams joined by commas alone are no list, as in "After Cloud9, Team Liquid played an eco"."""

    def join(left: int) -> str:
        return rest[teams[left][0].end() : teams[left + 1][0].start()]

    start = end = index
    while start > 0 and LIST_JOIN.fullmatch(join(start - 1)):
        start -= 1
    while end + 1 < len(teams) and LIST_JOIN.fullmatch(join(end)):
        end += 1
    if all(ID_AFTER.sub("", join(left)).strip() == "," for left in range(start, end)):
        return [teams[index]]
    return list(teams[start : end + 1])


@dataclass(frozen=True)
class _BuyWord:
    match: re.Match[str]
    level: str
    # The team whose buy the word says, or None when the claim names no team near it.
    team: str | None
    # The words, such as "their opponents", when they point at the team without its name.
    unnamed: str | None = None
    # The word says which rounds the claim is about, not what a row counted: see _read_names.
    describes_round_set: bool = False
    # The team the word comes after, with no comma between, when that team only stands beside the one the claim is
    # about, as in "against Team Liquid (on an eco)". The word may say what that team bought, so it names no row.
    beside: _Mention | None = None
    # The words, such as "faced an eco", when the word says what the other team bought. It names no row either.
    faced: str | None = None


@dataclass
class _Naming:
    """How a claim names the rows of a result whose rows have names."""

    # The rows the claim names, by their names.
    rows: dict[tuple[str, ...], list[_CountRow]]
    buys: list[_BuyWord]
    # The names of what the rows count, such as a team or two players, and the buy levels among their names.
    subjects: frozenset[str]
    levels: frozenset[str]
    examples: str
    # The claim with its names blanked, and the teams it names or points at, in the order of the text.
    rest: str
    teams: list[_Mention] = field(default_factory=list)
    # The words that compare the team the claim is about with another, such as "unlike Team Liquid", and the name
    # of the team compared, or None when the words don't name it.
    compared: list[tuple[str, str | None]] = field(default_factory=list)
    # The teams the claim names where it can't: see _read_names.
    outsiders: list[_Mention] = field(default_factory=list)
    # Words such as "bought" that say what the round set's team bought, when the rows don't count its buys, with
    # that team.
    talk: list[tuple[str, str]] = field(default_factory=list)

    def aside(self, team: re.Match[str]) -> bool:
        """Whether a team is named only beside the one the claim is about, as in "against Team Liquid"."""
        return ASIDE_WORD.search(self.rest, max(0, team.start() - 40), team.start()) is not None

    def sentence_start(self, phrase: re.Match[str]) -> int:
        # zero-ok: a text offset, not a count; with no break before the phrase its sentence starts the text
        return max((match.end() for match in SENTENCE_BREAK.finditer(self.rest, 0, phrase.start())), default=0)

    def sentence_end(self, phrase: re.Match[str]) -> int:
        return next((match.start() for match in SENTENCE_BREAK.finditer(self.rest, phrase.end())), len(self.rest))

    def teams_around(self, phrase: re.Match[str]) -> tuple[list[_Mention], list[_Mention]]:
        """The teams named before a phrase in its sentence, and those named after it, each in the order of the text.
        A team that only stands beside the one the phrase is about, as in "against Team Liquid" or "Cloud9's
        opponents", is passed over."""
        start = self.sentence_start(phrase)
        stop = self.sentence_end(phrase)
        teams = [
            (match, name)
            for match, name in self.teams
            if start <= match.start()
            and match.end() <= stop
            and not self.aside(match)
            and not (name is not None and OF_UNNAMED_TEAM.match(self.rest, match.end()))
        ]
        before = [team for team in teams if team[0].end() <= phrase.start()]
        after = [team for team in teams if team[0].start() >= phrase.end()]
        return before, after

    def aside_before(self, phrase: re.Match[str]) -> _Mention | None:
        """The team named last before a phrase in its sentence, when it only stands beside the one the claim is
        about."""
        start = self.sentence_start(phrase)
        mentions = [team for team in self.teams if start <= team[0].start() and team[0].end() <= phrase.start()]
        return mentions[-1] if mentions and self.aside(mentions[-1][0]) else None

    def said_of(self, phrase: re.Match[str]) -> _Mention | None:
        """That team, when the words right after it go on about it and the phrase is among them, as in "against
        Team Liquid, who were on an eco"."""
        team = self.aside_before(phrase)
        if team is None or not (about := ABOUT_TEAM.match(self.rest, team[0].end())) or about.end() > phrase.start():
            return None
        return None if ASIDE_END.search(self.rest, about.end(), phrase.start()) else team

    def beside(self, phrase: re.Match[str]) -> _Mention | None:
        """That team, when no comma, closing bracket or dash comes between it and the phrase, as in "against Team
        Liquid's eco" or "against Team Liquid (on an eco)". The phrase may be about it."""
        team = self.aside_before(phrase)
        if team is None:
            return None
        start = opens.end() if (opens := OPENS_ASIDE.match(self.rest, team[0].end())) else team[0].end()
        return None if ASIDE_END.search(self.rest, start, phrase.start()) else team

    def says_buys_of(self, word: re.Match[str], team: str) -> bool:
        """Whether a word such as "bought" may say what a team bought, read as a buy level is. It says the buys of the
        team right after it and "by", as in "rifles bought by Cloud9", of the team that words about a team it stands
        beside go on about, and of the team right before it and "'s", as in "against Cloud9's rifles". After words
        such as "faced", as in "Team Liquid faced rifles", it says the buys of the other team than the one the
        sentence is about. Else it may say the buys of the team it comes after with no comma between, as in "against
        Cloud9 (rifles)", and of the team named last before it in its sentence, or first after it."""
        before, after = self.teams_around(word)
        if after and BY_TEAM.fullmatch(self.rest, word.end(), after[0][0].start()):
            return any(name == team for _, name in _listed(self.rest, after, 0))
        said_of = self.said_of(word)
        mention = said_of or (before[-1] if before else after[0] if after else None)
        if FACED_BUY.search(self.rest, max(0, word.start() - 50), word.start()):
            # What a team faced, the other team bought: any team but the one the sentence names, if it names one.
            return mention is None or mention[1] != team
        if said_of is None and (beside := self.beside(word)) is not None:
            if POSSESSIVE.fullmatch(self.rest, beside[0].end(), word.start()):
                return beside[1] == team
            if beside[1] == team:
                return True
        return any(name == team for _, name in self.teams_of(word))

    def teams_of(self, phrase: re.Match[str]) -> list[_Mention]:
        """The teams a phrase is about: the team that words about a team it only stands beside go on about, as in
        "against Team Liquid, who were on an eco in 1 of 2 rounds", or else the team named last before it in its
        sentence, or else first after it, with the teams listed with that team, as in "Cloud9 and Team Liquid played
        an eco in 1 of 2 rounds"."""
        if said_of := self.said_of(phrase):
            return [said_of]
        before, after = self.teams_around(phrase)
        if before:
            return _listed(self.rest, before, len(before) - 1)
        return _listed(self.rest, after, 0) if after else []

    def unnamed_message(self, words: str) -> str:
        return (
            f"Write the team's name instead of '{words}'. The cited result counts the buys of "
            f"{' and '.join(sorted(self.subjects))}."
        )

    def outsider_message(self, mention: _Mention) -> str:
        words, team = mention
        if team is None:
            return self.unnamed_message(words[0])
        return (
            f"Leave {team} out of this sentence, or name it only at its end, as in 'against {team}', with nothing "
            f"after it but round references: the cited result counts the buys of {' and '.join(sorted(self.subjects))}"
            " only."
        )

    def buy_problem(self, word: str, unnamed: str | None, team: str | None) -> str | None:
        """Why a buy word can't say what a team bought: the claim doesn't name the team, or the cited result doesn't
        count its buys."""
        if unnamed is not None:
            return self.unnamed_message(unnamed)
        if team is not None and team not in self.subjects:
            return f"Remove '{word}', which says what {team} bought: the cited result doesn't count {team}'s buys."
        return None


def _read_names(
    text: str,
    named: Sequence[_CountRow],
    known: Iterable[str],
    teams: Iterable[str],
    round_set: RoundSet | None = None,
    areas: frozenset[str] = frozenset(),
) -> _Naming:
    """The rows a claim names: those whose names it uses, every one. A buy level among a row's names reads as it does
    in a round set's definition, and says what the team named before it in the sentence bought, so "Cloud9 played an
    eco against Team Liquid" names Cloud9's eco, not Team Liquid's. A team that only stands beside the one the claim
    is about is passed over, so "Cloud9, unlike Team Liquid, played an eco" names Cloud9's eco too. A buy word right
    after such a team's name and "'s", as in "against Team Liquid's eco", says what that team bought. One that comes
    after such a team with no comma between, as in "against Team Liquid (on an eco)", may say what that team bought,
    so it names no row. One in words that go on about such a team, as in "against Team Liquid, who were on an eco",
    says what that team bought. One right after words such as "faced", as in "Cloud9 faced an eco" or "who faced an
    eco", says what the other team bought, so it names no row either. "After the pistol round" names no row.

    On a result that counts buys, a sentence with a buy word, a count or a word such as "bought" can name no team but
    the counted one and the round set's team, so what it says about buys can only be about them. Another team can end
    the sentence, after "against" or "vs", with nothing after it but round references, side words and the like. Any
    other mention of another team, or of a team without its name, is in the naming's outsiders, unless words that
    compare with it name it. When the rows don't count the round set's team, a word such as "bought" about it is in
    the naming's talk: see _Naming.says_buys_of. A name that is a buy level where it is, as a player called eco is in
    "played an eco", names no one: see _blank_names.

    A buy word says which rounds the claim is about, not what a row counted, when it comes before every team in its
    sentence with no count between it and the first team, as in "On defense eco rounds, Cloud9 had a full buy in 0 of 2
    rounds". So does one that says the round set's own buy level for the round set's team while the rows count
    another team, as in "Team Liquid had a full buy in 0 of 1 rounds when Cloud9 was on an eco" or "against Cloud9's
    eco", or what the counted team faced, as in "Team Liquid had a full buy in 0 of 1 rounds against an eco". Such a
    word names no row, and rule 14 holds it to the round set."""
    subjects = frozenset(name for row in named for name in row.names if name not in row.levels and name != row.area)
    levels = frozenset(name for row in named for name in row.levels)
    teams = {*teams, *(name for row in named if levels & set(row.names) for name in row.names if name in subjects)}
    reader, spelled = _name_reader({*known, *subjects})
    rest = _blank_names(reader, text)
    # A name that is a buy level where it is, as in "played an eco", names no one.
    spans = [
        (match, spelled.get(match[0]) or spelled.get(match[0].casefold()))
        for match in reader.finditer(text)
        if rest[match.start()] == " "
    ]
    present = {name for _, name in spans}
    naming = _Naming(
        {},
        [],
        subjects,
        levels,
        " or ".join(
            " and ".join(f"'{name}'" for name in names) for names in list(dict.fromkeys(row.names for row in named))[:2]
        ),
        rest,
    )
    naming.teams = sorted(
        [
            *((match, name) for match, name in spans if name in teams),
            *(
                (match, None)
                for match in UNNAMED_TEAM.finditer(naming.rest)
                if not (
                    match[0].lower().endswith("side")
                    and SWITCHED_TO.search(naming.rest, max(0, match.start() - 30), match.start())
                )
            ),
        ],
        key=lambda mention: mention[0].start(),
    )
    # Where the teams compared are named.
    compared_at: set[int] = set()
    for match, name in naming.teams:
        if word := COMPARE_WORD.search(naming.rest, max(0, match.start() - 40), match.start()):
            end = match.end()
            # "Unlike Cloud9's opponents" compares with the opponents.
            if name is not None and (of := OF_UNNAMED_TEAM.match(naming.rest, end)):
                end, name = of.end(), None
            naming.compared.append((word[0].lstrip(".!?;:, ") + text[match.start() : end], name))
            compared_at.update(range(match.start(), end))
    set_level = None
    set_team = _set_team(round_set)
    if round_set is not None:
        set_level = _set_level(round_set)
    counts = list(PAIR.finditer(naming.rest))
    # Inside a count, as in "1 of 2 eco rounds", a buy word says which rounds the count is out of, not what was bought.
    in_counts = {position for count in counts for position in range(count.start(), count.end())}

    def gives_round_set(level: str, team: str | None) -> bool:
        # The round set's own buy level for its team, while the rows count another team.
        return level == set_level and team is not None and team == set_team and team not in subjects

    for level, pattern in BUY_LEVEL_WORDS.items():
        for match in pattern.finditer(naming.rest):
            if match.start() in in_counts:
                continue
            # "After the pistol round" says when. In a sentence with a count, rule 14 holds it to the round set.
            if _after_pistol(naming.rest, level, match):
                continue
            before, after = naming.teams_around(match)
            by = bool(after) and BY_TEAM.fullmatch(naming.rest, match.end(), after[0][0].start()) is not None
            said_of = None if by else naming.said_of(match)
            mention = after[0] if by else said_of or (before[-1] if before else after[0] if after else None)
            beside = faced = None
            owned = False
            if not by:
                if word := FACED_BUY.search(naming.rest, max(0, match.start() - 50), match.start()):
                    faced = text[word.start() : match.end()]
                elif said_of is None and (beside := naming.beside(match)) is not None:
                    if POSSESSIVE.fullmatch(naming.rest, beside[0].end(), match.start()):
                        mention, beside, owned = beside, None, True
            team = mention[1] if mention else None
            unnamed = mention[0][0] if mention and team is None else None
            opens = (
                not by
                and not before
                and not owned
                and said_of is None
                and beside is None
                and faced is None
                and not any(
                    match.end() <= count.start() and (not after or count.start() < after[0][0].start())
                    for count in counts
                )
            )
            if faced is not None:
                # What the counted team faced is what the round set's team bought.
                describes = team in subjects and gives_round_set(level, set_team)
            else:
                describes = (
                    opens
                    or gives_round_set(level, team)
                    or (beside is not None and unnamed is None and gives_round_set(level, beside[1]))
                )
            naming.buys.append(_BuyWord(match, level, team, unnamed, describes, beside, faced))
            if said_of is None and not owned and beside is None and faced is None:
                # "Cloud9 and Team Liquid played an eco" says what each of them bought.
                group = _listed(naming.rest, before, len(before) - 1) if before and not by else []
                if not group and after and (by or not before):
                    group = _listed(naming.rest, after, 0)
                for other in group:
                    if other is not mention:
                        other_unnamed = other[0][0] if other[1] is None else None
                        other_describes = opens or gives_round_set(level, other[1])
                        naming.buys.append(_BuyWord(match, level, other[1], other_unnamed, other_describes))
    if levels:
        # A sentence that says what was bought, or how often, names no team but those the rows count and the round
        # set's team, so its buy words and counts can only be about them. Another team can end it, after "against" or
        # "vs", with nothing after it but round references and the like.
        allowed = subjects | ({set_team} if set_team else set())
        stated = [
            *(count.start() for count in counts),
            *(word.match.start() for word in naming.buys),
            *(word.start() for word in BUY_TALK.finditer(naming.rest)),
        ]
        for mention in naming.teams:
            match, name = mention
            if name in allowed or match.start() in compared_at:
                continue
            start, end = naming.sentence_start(match), naming.sentence_end(match)
            if not any(start <= position < end for position in stated):
                continue
            if LAST_TEAM.search(naming.rest, max(0, match.start() - 60), match.start()) and _closes(
                naming.rest[match.end() : end]
            ):
                continue
            naming.outsiders.append(mention)
        if set_team is not None and set_team not in subjects:
            # The round set's team can be named, to say which rounds the claim is about, but "while Cloud9 bought
            # rifles" or "against Cloud9's rifles" says what it bought. A buy level about it is read above.
            level_words = [match for pattern in BUY_LEVEL_WORDS.values() for match in pattern.finditer(naming.rest)]
            in_levels = {position for match in level_words for position in range(match.start(), match.end())}
            level_ends = {match.end() for match in level_words}
            for word in BUY_TALK.finditer(naming.rest):
                if word.start() in in_levels:
                    continue
                if BARE_BUY.fullmatch(word[0]) and (
                    BUY_NOUN.match(naming.rest, word.end()) or len(naming.rest[: word.start()].rstrip()) in level_ends
                ):
                    continue
                if naming.says_buys_of(word, set_team):
                    naming.talk.append((word[0], set_team))
    rows = defaultdict(list)
    for row in named:
        own = [name for name in row.names if name not in row.levels and name != row.area]
        if (
            (row.area is None or row.area in areas)
            and all(name in present for name in own)
            and all(
                any(
                    word.level == level
                    and not word.describes_round_set
                    and word.beside is None
                    and word.faced is None
                    and (not own or word.team in own)
                    for word in naming.buys
                )
                for level in row.levels
            )
        ):
            rows[row.names].append(row)
    naming.rows = dict(rows)
    return naming


@dataclass(frozen=True)
class _Named:
    """The count rows a claim names, which share their names: a result's row and its rows by game and by opponent."""

    label: str
    rows: frozenset[_CountRow]

    def round_times(self, chosen: Iterable[_CountRow]) -> dict[tuple[str, int], set[Number | None]]:
        """The rounds the claim can name, with the times the rows give for them: the rounds the rows counted, and the
        rounds that a count of 0 the claim gives was counted over."""
        keys = set().union(*(row.counted for row in self.rows), *(row.over for row in chosen if row.count == 0))
        times: dict[tuple[str, int], set[Number | None]] = {key: set() for key in keys}
        for row in self.rows:
            for key, time in row.times:
                if key in times:
                    times[key].add(time)
        return {key: found or {None} for key, found in times.items()}


def _set_team(round_set: RoundSet | None) -> str | None:
    """The round set's team by its name. The label adds the team's id when another team in the library goes by the
    same name."""
    if round_set is None or not round_set.team_label:
        return None
    return round_set.team_label.removesuffix(f" (id {round_set.team_id})")


# The id a Count result adds to an opponent's name when another team in the library goes by the same name, at the end
# of the name and in a claim right after it.
ID_SUFFIX = re.compile(r"\s+\(id [^()]*\)$")
ID_AFTER = re.compile(r"\s*\(id [^()]*\)")


def _team_key(name: str) -> str:
    return ID_SUFFIX.sub("", name.translate(QUOTES).strip()).casefold()


def _id_key(name: str) -> str:
    """A team's name with the id a Count result may add to it, as in "Team Liquid (id red)"."""
    return " ".join(name.translate(QUOTES).split()).casefold()


def _opponent_splits(splits: list, facts: _Evidence, labels: dict) -> None:
    """Read a Count result's split by opponent into facts. The games of each opponent of the counted team, by its name,
    and by its name and id when the result adds the id. The counted team's names: in each game of a split, the name
    of the other team than that opponent, so its name in every game it played under another name too, and the round
    set's team. The names the rows give that aren't the counted team's, such as two players, are its players."""
    opponents: dict[str, frozenset[str]] = defaultdict(frozenset)
    own = set()
    for split in splits:
        if not (isinstance(split, dict) and isinstance(name := split.get("opponent"), str)):
            continue
        game_ids = frozenset(game_id for game_id in split.get("game_ids") or [] if isinstance(game_id, str))
        key = _team_key(name)
        opponents[key] |= game_ids
        if (full := _id_key(name)) != key:
            opponents[full] |= game_ids
        for game_id in game_ids:
            label = labels.get(game_id) or {}
            for team in (label.get("team_one"), label.get("team_two")):
                if isinstance(team, str) and team.strip() and _team_key(team) != key:
                    own.add(_team_key(team))
    if (team := _set_team(facts.round_set)) is not None:
        own.add(_team_key(team))
    facts.opponents = dict(opponents)
    facts.own_teams = frozenset(own)
    names = {
        _team_key(name) for row in facts.named for name in row.names if name not in row.levels and name != row.area
    }
    facts.players = frozenset(names - own)


def _read_results(results: Sequence[BaseModel]):
    evidence = {}
    labels = {}
    agents = set(AGENT_NAMES.values())
    names = set()
    players: dict[str, list[PlayerAgent]] = defaultdict(list)
    round_sets = {result.name: result for result in results if isinstance(result, RoundSet)}
    splits_of: dict[str, list] = {}
    for result in results:
        if isinstance(result, Comparison):
            continue
        dump = result.model_dump()
        sample = dump.get("sample") or {}
        result_name = getattr(result, "name", None)
        facts = None
        if isinstance(result_name, str):
            facts = _Evidence(
                _game_ids(sample),
                sample.get("game_count"),
                sample.get("round_count"),
                is_find=isinstance(result, (Coverage, GameSet, RoundSet)),
            )
            if isinstance(tool := dump.get("tool"), str):
                facts.tool = tool
                if tool == "spike":
                    facts.spike_action = dump["action"]
            if isinstance(unit := dump.get("unit"), str):
                facts.unit = unit
            if isinstance(areas := dump.get("areas"), list):
                facts.area_names = tuple(area for area in areas if isinstance(area, str) and area.strip())
            facts.has_part = "part" in dump
            if isinstance(part := dump.get("part"), str):
                facts.part = part
            if isinstance(counted := dump.get("team_names"), list):
                labels_given = [team for team in counted if isinstance(team, str) and team.strip()]
                facts.counted_teams = frozenset({*map(_team_key, labels_given), *map(_id_key, labels_given)})
            round_set = getattr(result, "round_set", None)
            if isinstance(result, RoundSet):
                facts.round_set = result
            elif isinstance(round_set, str):
                facts.round_set = round_sets.get(round_set)
            facts.percentages = list(_shares(dump, None, sample))
            facts.free_seconds = set(_times_outside_rounds(dump))
            evidence[result_name] = facts
        for key, value in _walk(dump):
            if facts is not None:
                facts.read(key, value, sample)
            if isinstance(value, dict):
                game_id = value.get("game_id")
                if isinstance(game_id, str) and {"team_one", "team_two", "map", "date"} <= value.keys():
                    labels.setdefault(game_id, value)
                    if facts is not None:
                        facts.game_teams.update(
                            _team_key(team)
                            for team in (value["team_one"], value["team_two"])
                            if isinstance(team, str) and team.strip()
                        )
                if "player_name" in value or "player_id" in value:
                    if isinstance(name := value.get("player_name"), str):
                        names.add(name)
                        if facts is not None and name.strip():
                            facts.player_names.add(name.translate(QUOTES).strip())
                            if isinstance(player_id := value.get("player_id"), str):
                                facts.ids_by_name[name.translate(QUOTES).strip().casefold()].add(player_id)
                    if isinstance(agent := value.get("agent"), str):
                        agents.add(agent)
        # A result with no split by opponent, such as one over a single game, is read as a Find result is.
        if isinstance(result_name, str) and isinstance(splits := dump.get("by_opponent"), list) and splits:
            splits_of[result_name] = splits
        if isinstance(result, GameSet):
            for game in result.games:
                if game.label.game_id is not None and game.players is not None:
                    players[game.label.game_id].extend(game.players)
    names.update(
        name
        for label in labels.values()
        for key in ("team_one", "team_two", "map")
        if isinstance(name := label[key], str)
    )
    for result_name, splits in splits_of.items():
        _opponent_splits(splits, evidence[result_name], labels)
    return evidence, labels, names, agents, players


def _tokenize(text: str, facts: _Evidence | None = None) -> Iterator[tuple[str, re.Match[str]]]:
    """The numbers in a claim, or with no facts, in an option or a suggested question."""
    if facts is not None:
        if facts.has_part:
            # "Once the spike was planted" names the part of the round.
            text = _blank(HEAT_PARTS["after_plant"], text)
        # "Not once" and fractional count words are checked against their pair as a whole.
        segments = []
        end = 0
        for word in _count_words(text):
            if _count_word(word) in FRACTIONS or _count_word(word) in MASKED_NUMBER_PHRASES:
                segments.extend((text[end : word.start()], "\0" * len(word[0])))
                end = word.end()
        if segments:
            text = "".join([*segments, text[end:]])
    text = _blank(NUMBER_EXCEPTIONS if facts is not None else OPTION_NUMBER_EXCEPTIONS, text, "\0")
    patterns = (
        ("date", DATE),
        ("month", MONTH_SCOPE),
        ("time", TIME),
        ("percentage", HEAT_PERCENTAGE if facts is not None and facts.has_part else PERCENTAGE),
        ("round", ROUND),
        ("pair", PAIR),
        *((("fight_count", FIGHT_COUNT),) if facts is not None and facts.tool == "duels" else ()),
        *((("fight_count", HEAT_FIGHT_COUNT),) if facts is not None and facts.tool == "count_kills" else ()),
        *((("fight_sample", FIGHT_SAMPLE),) if facts is not None and facts.tool == "duels" else ()),
        ("games", GAME_COUNT),
        ("threshold", THRESHOLD),
        ("sample", SAMPLE_SIZE),
        ("ordinal", ORDINAL),
        ("bare", BARE_NUMBER),
    )
    for kind, pattern in patterns:
        if kind == "sample" and facts is None:
            continue
        segments = []
        end = 0
        for match in pattern.finditer(text):
            # An option or a suggested question may say "first" for an order of steps. A claim states what happened.
            if kind == "ordinal" and facts is None and match[0].lower() == "first":
                continue
            # The digits after a decimal point or a thousands comma belong to the number before them: ".5 of 12" is not
            # "5 of 12", and "1,500 seconds" is not "500 seconds". A bare number reads the whole number.
            before = text[max(0, match.start() - 2) : match.start()]
            if (
                kind != "bare"
                and match[0][:1].isdigit()
                and (before[-1:] == "." or (re.fullmatch(r"\d,", before) and re.match(r"\d{3}(?!\d)", match[0])))
            ):
                continue
            if kind == "sample" and facts is not None:
                # "12 rounds" can only be the whole sample of a result that has no counts of its own, such as a round
                # set. Next to counts it could be read as one, so a count says "5 of 12 rounds" instead.
                size = facts.sample_round_count if match[2].lower().startswith("round") else facts.sample_game_count
                if facts.rows or _number(match[1]) != size:
                    continue
            yield kind, match
            segments.extend((text[end : match.start()], "\0" * len(match[0])))
            end = match.end()
        # A separator that can't be matched by another numeric token, with each original position unchanged.
        if segments:
            text = "".join([*segments, text[end:]])


def _dates(game_ids: Iterable[str], labels: dict) -> set[date]:
    dates = set()
    for game_id in game_ids:
        value = labels.get(game_id, {}).get("date")
        if isinstance(value, str):
            try:
                value = date.fromisoformat(value)
            except ValueError:
                continue
        if isinstance(value, date):
            dates.add(value)
    return dates


def _shown_date(match: re.Match[str], dates: set[date]) -> bool:
    if match.re is MONTH_SCOPE:
        month = MONTHS[(match["month"] or match["ambiguous"]).lower()]
        year = match["year"] or match["ambiguous_year"]
        return any(d.month == month and (year is None or d.year == int(year)) for d in dates)
    if iso := match["iso"]:
        year, month, day = map(int, iso.split("-"))
    else:
        year = int(match["year"]) if match["year"] else None
        month = MONTHS[(match["month_first"] or match["month_last"]).lower()]
        day = _number(match["day_first"] or match["day_last"])
    return any(d.day == day and d.month == month and (year is None or d.year == year) for d in dates)


def _text_time(match: re.Match[str]) -> tuple[Number | None, int]:
    """The time a match gives, in seconds, and how many decimals it shows."""
    if (value := match["value"] or match["word"]) is not None:
        return _number(value), _decimals(value)
    minutes, seconds = _number(match["minutes"]), int(match["seconds"])
    return (60 * minutes + seconds if minutes is not None and seconds < 60 else None), 0


def _between(start: Number | None, stop: Number | None) -> range:
    """The rounds inside a range such as "rounds 1 to 4", without its ends. It is read lazily, so a range of any size
    stops at the first round the result doesn't have."""
    if not (_is_int(start) and _is_int(stop)):
        return range(0)
    return range(min(start, stop) + 1, max(start, stop))


def _round_numbers(match: re.Match[str]) -> Iterator[Number | None]:
    if not (listed := match["listed"]):
        yield _number(match["short"] or match["ordinal"])
        return
    previous, end = None, 0
    for number in ROUND_VALUES.finditer(listed):
        value = _number(number[0])
        if ROUND_RANGE.fullmatch(listed[end : number.start()]):
            yield from _between(previous, value)
        yield value
        previous, end = value, number.end()


def _round_ends(match: re.Match[str]) -> tuple[Number | None, Number | None]:
    if listed := match["listed"]:
        values = ROUND_VALUES.findall(listed)
        return _number(values[0]), _number(values[-1])
    value = _number(match["short"] or match["ordinal"])
    return value, value


def _count_words(text: str) -> list[re.Match[str]]:
    text = _blank(COUNT_WORD_EXCEPTIONS, text)
    text = HALF_OF_GAME.sub(lambda match: match[0][: -len(match["half"])] + " " * len(match["half"]), text)
    return list(COUNT_WORD_PATTERN.finditer(text))


# Words that say something didn't happen. A count word such as "not every" or "not once", or a threshold such as "no
# more than 4", says how many, and is checked as one.
NEGATION = _whole(r"not|no|nor|neither|without|nothing|nobody|nowhere|cannot|fail(?:s|ed|ing)?\s+to|[^\W\d_]+n't")
NEGATED_THRESHOLD = _whole(r"(?:no|not)\s+(?:more|fewer|less)\s+than")


def _negations(text: str) -> list[re.Match[str]]:
    """The words in a claim that say something didn't happen, outside count words and thresholds."""
    text = _blank(NEGATED_THRESHOLD, text)
    for word in _count_words(text):
        text = f"{text[: word.start()]}{' ' * len(word[0])}{text[word.end() :]}"
    return list(NEGATION.finditer(text))


# Keep round results and unsupported fight wordings visible after supported fight phrases are read.
ROUND_RESULT = (
    r"won|wins?|winning|lost|loses?|losing|beat(?:s|en|ing)?|defeat(?:s|ed|ing)?|clutch(?:es|ed|ing)?|"
    r"convert(?:s|ed|ing)?|clinch(?:es|ed|ing)?|"
    r"(?:t(?:ook|akes?|aking)|secur(?:e|es|ed|ing)|seal(?:s|ed|ing)?|drop(?:s|ped|ping)?|clos(?:e|es|ed|ing)\s+out)"
    r"\s+(?:(?:the|that|this|both|all)\s+)?(?:[\w'-]+\s+)?rounds?"
)
FIGHT_RESULT = (
    r"kill(?:s|ed|ing)?|died|dies|dying|deaths?|trad(?:e|es|ed|ing)|out(?:duel|aim|gun|fight|play)\w*|"
    r"frag(?:s|ged|ging)?|eliminat\w*|got\s+the\s+better\s+of|first\s+blood|one[\s-]?tap\w*|headshot\w*|"
    r"t(?:ook|akes?|aking)\s+(?:down|out|(?:the\s+)?(?:duel|fight)s?)|pick(?:s|ed|ing)?\s+off"
)
DUEL_OUTCOME = _whole(f"{ROUND_RESULT}|{FIGHT_RESULT}")
DUEL_REPAIR = (
    "Say who won and against whom, such as 'Fern won 2 of 3 fights against Kite' or 'Kite died to Fern 2 times'."
)
HEAT_FIGHT_WON = _whole(rf"won\s+(?:(?:a|an|{NUM})\s+{FIGHT_UNITS}|fights|duels)")
# A round, half, game or map named without a number, and the words that tie one to a count instead of to a result.
UNTIED_SCOPE = _whole(
    r"(?:the|that|this|those|these|both|all|every|each|a|an)\s+(?:[^\W\d_]+\s+)?(?:rounds?|halves|half|overtime|"
    r"games?|maps?|match(?:es)?|series)"
)
WHEN_WORDS = r"in|of|during|per|before|after|across|over|from|at|for|on|throughout|within|into|by|to|including|out\s+of"
JOINERS = r"and|&|plus|\+|/|then|with|besides|as\s+well\s+as|too|also"
# A joining word right before a numbered round, the open game or a map: "and round 2", "plus the 2nd round".
JOINED_BEFORE = re.compile(rf"(?<![\w'-])(?:{JOINERS})\s*,?\s*(?:(?:the|that|this)\s+)?$", re.IGNORECASE)
# The same word after it, as in "round 2, this game too", unless a word such as "in" says when: "in round 2 too", "in
# the second round too". "Today" always says when.
JOINED_AFTER = re.compile(r"\s*,?\s*(?:too|also|as\s+well)(?![\w'-])", re.IGNORECASE)
HEAT_FIGHT_LOST = _whole(rf"lost\s+(?:(?:a|{NUM})\s+fights?|fights)")
HEAT_KILLS = _whole(r"kill(?:s|ed|ing)?|frag(?:s|ged|ging)?|eliminat\w*")
HEAT_DEATHS = _whole(
    r"died|dies|dying|deaths?|dead|(?:was|were|is|are|be|been|got)\s+"
    r"(?:(?:both|also|then|later|again|eventually|soon|first|finally|"
    # "Nearly killed" is no death.
    r"(?!(?:near|bare|narrow|hard|scarce|practical|virtual)ly(?![\w-]))[^\W\d_]+ly)\s+)?"
    r"(?:killed|fragged|eliminated)|"
    r"(?:killed|fragged|eliminated)\s+by"
)
OTHER_FIGHTS = (
    r"fights?|fought|duels?|duel(?:led|ling|ed|ing)|trad(?:e|es|ed|ing)|out(?:duel|aim|gun|fight|play)\w*|"
    r"got\s+the\s+better\s+of|first\s+(?:blood|kills?|frags?)|one[\s-]?tap\w*|headshot\w*|"
    r"t(?:ook|akes?|aking)\s+(?:down|out)|pick(?:s|ed|ing)?\s+off"
)
PLANTED = r"(?:the\s+spike|it)\s+(?:was|got|is|had\s+been|has\s+been)\s+planted"
HEAT_PARTS = {
    "before_plant": _whole(
        rf"(?:before|until|up\s+to|ahead\s+of)\s+(?:the\s+)?(?:spike\s+)?(?:plant|planting)|"
        rf"(?:before|until)\s+{PLANTED}|pre[\s-]?plant"
    ),
    "after_plant": _whole(
        rf"(?:after|following)\s+(?:the\s+)?(?:spike\s+)?(?:plant|planting)|(?:after|once)\s+{PLANTED}|"
        rf"post[\s-]?plant"
    ),
}
HEAT_PART_NAMES = {"before_plant": "before the plant", "after_plant": "after the plant"}
TIME_BAND = _whole(
    rf"early|late|opening|(?:start|end)\s+of\s+the\s+round|mid[\s-]?round|minutes?|"
    rf"(?:first|second|last|final|other|latter|closing|later?)\s+(?:half|part|stage|phase|portion)\s+of\s+"
    rf"(?:the|a|each|every|their)\s+rounds?|(?:first|last|final|within)\s+(?:the\s+)?(?:{NUM}\s+)?(?:secs?|seconds?)"
)
# Read gun names as Riot writes them, so a ghost is no gun.
# "Pistol" and "rifle" before "rounds" or "buy" say which rounds.
# A gun is named too in "Operator-equipped", "saved-Vandal" and "Vandal's".
GUNS = rf"(?:{'|'.join(sorted((*MAIN_GUNS, *SIDEARMS), key=len, reverse=True))})s?"
NAMED_GUN = re.compile(rf"(?<!\w)(?<![Cc]o-)(?:{GUNS}|(?i:ops?|operators?))(?!\w)")
HEAT_WEAPONS = re.compile(
    rf"(?<!\w)(?<![Cc]o-)(?:{GUNS}|(?i:ops?|operators?|snipers?|sniping|shotguns?|smgs?|melee|knif(?:e|es|ed|ing)|knives|"
    r"wall[\s-]?bang\w*|(?:rifles?|pistols?|guns?)(?![\s-]+(?:rounds?|buys?)(?!\w))))(?!\w)"
)
HEAT_ACTIONS = _whole(
    rf"plant(?:s|ed|ing|er)?|defus\w*|spikes?|bombs?|{ABILITY_THINGS}|"
    r"smok(?:ed|ing)|flash(?:ed|ing)|moll(?:ied|ying)|dron(?:ed|ing)|dart(?:ed|ing)|ult(?:ed|ing)"
)
HEAT_DOING = _whole(
    r"held|holds?|holding|lurk\w*|anchor\w*|stack\w*|camp\w*|rotat\w*|push(?:es|ed|ing)?|rush(?:es|ed|ing)?|"
    r"peek\w*|entr(?:y|ies|ied|ying)|retak\w*|retook|guard\w*|watch(?:es|ed|ing)?|control(?:s|led|ling)?|"
    r"flank\w*|swung|swing\w*"
)
AGENT_KEYS = frozenset(name_key(name) for name in AGENT_NAMES.values())
# Players a claim points at without naming them: "died to opposing players", "a teammate".
HEAT_UNNAMED_PLAYERS = _whole(
    r"(?:opposing|rival|other)\s+(?:players?|agents?|members?)|teammates?|team-?mates?|allies|someone|somebody"
)
# Words for a whole team, which a share of one player's moments isn't of: "for the team, 50% of its moments".
TEAM_NOUNS = _whole(
    r"(?:the|their|this|that|his|her|whole|entire)\s+(?:team|squad|roster|five|side(?!\s+of(?!\w)))|everyone|"
    r"everybody|all\s+five"
)
ACTION_SENTENCE_TOOLS = {"spike": "spike", "weapon_use": "gun", "responses_to": "response"}
FIXED_SENTENCE_TOOLS = frozenset({"ability_use", "ability_order", *ACTION_SENTENCE_TOOLS})
HEAT_TOOLS = frozenset({"position_heat", "count_kills"})
NOT_COUNTED = {
    "economy": (
        _whole(ROUND_RESULT),
        "The cited result counts each round's buy level, not which team won the round.",
    ),
    "duels": (
        DUEL_OUTCOME,
        "The cited result counts fights between the two players. " + DUEL_REPAIR,
    ),
    "position_heat": (
        _whole(f"{ROUND_RESULT}|{FIGHT_RESULT}|{OTHER_FIGHTS}|dead"),
        "The cited result counts where players were recorded.",
    ),
    "count_kills": (
        _whole(f"{ROUND_RESULT}|{OTHER_FIGHTS}"),
        "The cited result counts kills or deaths in the area.",
    ),
}


@cache
def _place_names() -> frozenset[str]:
    """The named places of every map in the map data."""
    return frozenset(
        place.name for map_name in known_maps() for place in places_for_map(map_name) if place.name.strip()
    )


def _heat_areas(facts: _Evidence) -> frozenset[str]:
    """The places a claim on a Heatmap count can name: those of the result's map, and of every other map, so that
    naming one from another map is seen too."""
    return frozenset({*facts.area_names, *_place_names()})


@cache
def _areas_pattern(areas: frozenset[str]) -> re.Pattern[str]:
    """Place names in any case, but a place on site A only with a capital A, so "a main" is no place."""
    patterns = []
    for name in sorted({area.translate(QUOTES) for area in areas}, key=lambda name: (-len(name), name)):
        site_a = re.match(r"^A(?=\s)", name)
        patterns.append("A" + f"(?i:{re.escape(name[1:])})" if site_a else f"(?i:{re.escape(name)})")
    if not patterns:
        return re.compile(r"(?!)")
    return re.compile(rf"(?<!\w)(?:{'|'.join(patterns)})(?!\w)")


def _named_areas(text: str, areas: Iterable[str]) -> frozenset[str]:
    spellings = {area.translate(QUOTES).casefold(): area for area in areas}
    return frozenset(spellings[match[0].casefold()] for match in _areas_pattern(frozenset(areas)).finditer(text))


def _check_heat_words(
    blanked: str,
    text: str,
    facts: _Evidence,
    areas: frozenset[str],
    named: _Named | None,
    mentions: Sequence[str],
    teams: list[tuple[re.Match[str], set[str]]],
    report: Report,
) -> None:
    """A Heatmap count gives the rounds in which a team or player was recorded in an area, or killed or died there,
    and nothing more: not who else was there or who fought whom, not the other players' agents, the weapon, the spike
    or abilities, and not what the players did there. The blanked text has every name blanked out. The text has the
    names blanked out but one that is a word for what happened. The mentions are the names the claim uses."""
    if facts.tool not in HEAT_TOOLS:
        return
    if not facts.named:
        what = "recorded moments" if facts.unit == "moments" else facts.unit
        report(1, f"The cited result has no area with {what}, so it backs no claim. Ask for one area to get its count.")
        return
    if named is not None:
        other = areas - {row.area for row in named.rows}
        if other:
            report(1, f"Remove the other areas ({', '.join(sorted(other))}). Name only the counted area.")
    rows = named.rows if named is not None else facts.named
    subjects = {name for row in rows for name in row.names if name != row.area}
    subject = " or ".join(sorted(subjects)) or "the counted team or player"
    others = [word for word in dict.fromkeys(mentions) if word in facts.player_names and word not in subjects]
    if others:
        quoted = ", ".join(f"'{word}'" for word in others)
        report(
            1,
            f"Remove {quoted}. The cited result counts {subject} only, so it doesn't say who else was there or who "
            "fought whom.",
        )
    # Another team only as the one faced, at the end of its sentence, the round set's team too when it isn't the
    # counted one: "died to Team Liquid" may have been a teamkill. A name that is also a player's is the player's.
    faced = []
    for match, _ in teams:
        if match[0] in facts.player_names:
            continue
        suffix = ID_AFTER.match(blanked, match.end())
        key = _id_key(f"{match[0]} {suffix[0]}") if suffix else _team_key(match[0])
        if key in facts.counted_teams:
            continue
        end = next((stop.start() for stop in SENTENCE_BREAK.finditer(blanked, match.end())), len(blanked))
        if LAST_TEAM.search(blanked, max(0, match.start() - 200), match.start()) and _heat_closes(
            blanked[match.end() : end], facts
        ):
            continue
        faced.append(match[0])
    # So is a team the claim doesn't name: "died to the other team".
    for match in UNNAMED_TEAM.finditer(blanked):
        end = next((stop.start() for stop in SENTENCE_BREAK.finditer(blanked, match.end())), len(blanked))
        if not (
            LAST_TEAM.search(blanked, max(0, match.start() - 200), match.start())
            and _heat_closes(blanked[match.end() : end], facts)
        ):
            faced.append(match[0])
    for team in dict.fromkeys(faced):
        report(
            1,
            f"Name '{team}' only after 'against' or 'vs', at the end of its sentence. The cited result counts "
            f"{subject} only, so it doesn't say who fought whom.",
        )
    if unnamed := list(dict.fromkeys(match[0] for match in HEAT_UNNAMED_PLAYERS.finditer(blanked))):
        quoted = ", ".join(f"'{word}'" for word in unnamed)
        report(
            1,
            f"Remove {quoted}. The cited result counts {subject} only, so it doesn't say who else was there or who "
            "fought whom.",
        )
    what = "where players were recorded" if facts.unit == "moments" else f"{facts.unit} in an area"
    plain = text
    for pattern in HEAT_PARTS.values():
        plain = _blank(pattern, plain)
    for pattern, reason in (
        (HEAT_WEAPONS, "The cited result doesn't say which weapon was used. Use weapon_use for guns."),
        (HEAT_ACTIONS, f"The cited result counts {what}, not the spike or abilities."),
        (HEAT_DOING, f"The cited result counts {what}, not what the players did there."),
    ):
        if words := list(dict.fromkeys(match[0] for match in pattern.finditer(plain))):
            quoted = ", ".join(f"'{word}'" for word in words)
            report(1, f"Remove {quoted}. {reason}")
        plain = _blank(pattern, plain)
    if facts.tool == "count_kills":
        deaths = HEAT_DEATHS.search(text) or HEAT_FIGHT_LOST.search(text)
        kills = HEAT_KILLS.search(_blank(HEAT_DEATHS, text)) or HEAT_FIGHT_WON.search(text)
        right, wrong = (kills, deaths) if facts.unit == "kills" else (deaths, kills)
        if wrong:
            report(1, f"Remove '{wrong[0]}'. The cited result counts {facts.unit}.")
        elif right is None:
            report(1, f"Name what happened. The cited result counts {facts.unit}.")
    if facts.has_part:
        said = {part for part, pattern in HEAT_PARTS.items() if pattern.search(text)}
        if said != ({facts.part} if facts.part else set()):
            when = HEAT_PART_NAMES.get(facts.part, "the whole round")
            report(1, f"The cited result counts {when}. Match its round part.")
        if band := TIME_BAND.search(text):
            report(1, f"Remove the time band '{band[0]}'. The cited result uses only round parts.")


# Duels counts fights between two players over whole rounds, not by place, part of the round, weapon, ability or what
# the players did, so "fought in 2 of 2 rounds at B Site" or "killed Kite 2 times with an Operator" says more than the
# count does (D-044).
def _check_duel_words(text: str, report: Report) -> None:
    plain, found = text, []
    places = _areas_pattern(_place_names())
    for pattern in (places, *HEAT_PARTS.values(), TIME_BAND, HEAT_WEAPONS, HEAT_ACTIONS, HEAT_DOING):
        found.extend(match[0] for match in pattern.finditer(plain))
        plain = _blank(pattern, plain)
    if words := list(dict.fromkeys(found)):
        quoted = ", ".join(f"'{word}'" for word in words)
        hint = " Fights in an area come from count_kills." if places.search(text) else ""
        report(
            1,
            f"Remove {quoted}. The cited result counts fights between the two players over whole rounds, not by "
            f"place, part of the round, weapon, ability or what the players did.{hint}",
        )


def _heat_closes(rest: str, facts: _Evidence) -> bool:
    """Whether the words after the team a claim on a Heatmap count faces say nothing about it: besides what _closes
    passes, the area, the count and its games, and the part of the round, as in "against Team Liquid in A Site in 3 of
    5 rounds before the plant"."""
    for pattern in (_areas_pattern(_heat_areas(facts)), PAIR, GAME_COUNT, *HEAT_PARTS.values()):
        rest = _blank(pattern, rest)
    return _closes(rest)


def _check_heat_agents(
    facts: _Evidence, rows: Iterable[_CountRow], mentions: Sequence[str], text: str, report: Report
) -> None:
    """On a Heatmap count, an agent the claim names is the one the counted player played in every game of the rows
    the claim gives: the count it gives, or the rows of the games it cites, and it comes right after the player, as in
    "Kite (Sova)", so it isn't another player's: "killed a Sova". A team's row counts no agent."""
    rows = list(rows)
    subjects = {name for row in rows for name in row.names if name != row.area}
    subject = " or ".join(sorted(subjects)) or "the counted team or player"
    player_rows = [row.agents for row in rows if row.agents is not None]
    # A player who played more than one agent in the games of a count, or one the records don't give in one of them,
    # gives that count no agent.
    played_sets = [{name_key(agent) if agent else "" for agent in agents} for agents in player_rows]
    played = (
        set.intersection(*(agents if len(agents) == 1 else set() for agents in played_sets)) if played_sets else set()
    )
    agents = [
        word
        for word in dict.fromkeys(mentions)
        if word not in facts.player_names
        and word not in subjects
        and name_key(word) in AGENT_KEYS
        and name_key(word) not in played
    ]
    if agents:
        quoted = ", ".join(f"'{word}'" for word in agents)
        if player_rows:
            report(1, f"Remove {quoted}. The cited result gives no agent but the one {subject} played.")
        else:
            report(1, f"Remove {quoted}. The cited result counts {subject} as a team, not by agent.")
    owners = "|".join(re.escape(name) for name in sorted(subjects, key=len, reverse=True))
    before = re.compile(
        rf"(?<!\w)(?:{owners})(?:(?P<bracket>\s*\(\s*[\"']?)|'s\s+|,?\s+(?:as|on|playing)\s+(?:the\s+)?[\"']?)$"
    )

    def attached(found: re.Match[str]) -> bool:
        """Kite (Sova), Kite's Sova, Kite playing Sova; not "Kite (Sova's killer)", which is another player's."""
        if (owner := before.search(text, 0, found.start())) is None:
            return False
        after = text[found.end() :]
        if owner["bracket"] is not None:
            return re.match(r"[\"']?\s*[),]", after) is not None
        return re.match(r"[\"']?'s?(?![\w'])", after) is None

    loose = [
        word
        for word in dict.fromkeys(mentions)
        if word not in facts.player_names
        and word not in subjects
        and name_key(word) in played
        and owners
        and not all(attached(found) for found in re.finditer(rf"(?<!\w){re.escape(word)}(?!\w)", text))
    ]
    for word in loose:
        report(
            1,
            f"Name '{word}' right after {subject}, as in '{subject} ({word})', or remove it. The cited result gives "
            f"the agent {subject} played, not another player's.",
        )


def _says_what_happened(name: str) -> bool:
    """Whether a name is also a word that says what happened or didn't, as a player called "won" or "not" would be."""
    word = name.translate(QUOTES).strip()
    return any(pattern.fullmatch(word) for pattern in (NEGATION, *(pattern for pattern, _ in NOT_COUNTED.values())))


def _count_word(match: re.Match[str]) -> str:
    """The count word a match found, as COUNT_WORDS spells it."""
    if match["negated"]:
        return f"not {match['negated'].lower()}"
    word = match[0].lower()
    return word if word == "go-to" else " ".join(word.replace("-", " ").split())


def _negative(text: str, start: int) -> bool:
    return start > 0 and MINUS.match(text, start - 1, start) is not None


def _threshold(match: re.Match[str]) -> tuple[str, Number | None]:
    """Which way a threshold such as "at least 5" points, and the value it gives in whole numbers."""
    name = next(name for name in THRESHOLD_GROUPS if match[name] is not None)
    direction, shift = THRESHOLD_GROUPS[name]
    value = _number(match[name])
    return direction, (value + shift if value is not None else None)


def _cause_words(text: str, fight_beats: Set[int] = frozenset()) -> list[str]:
    matches = chain(CAUSE_OR_PROMISE.finditer(text), SINCE_RESULT.finditer(text))
    return list(dict.fromkeys(match[0] for match in matches if match[0] != "beat" or match.start() not in fight_beats))


def _distance(word: re.Match[str], pair: re.Match[str]) -> int:
    return max(pair.start() - word.end(), word.start() - pair.end(), 0)


# A full stop ends a sentence, but not one inside a number, as in "2.5", or after "vs", as in "round 5 vs. Team Liquid".
SENTENCE_BREAK = re.compile(r"[!?;]|(?<!(?<!\w)[vV][sS])\.(?!\d)")
CLAUSE_BREAK = _whole(r"and|but|while|whereas|versus")


def _sentence(text: str, position: int) -> int:
    """Which sentence of a claim a position is in, counted from 0."""
    return len(SENTENCE_BREAK.findall(text, 0, position))


def _clause_distance(text: str, phrase: re.Match[str], count: re.Match[str]) -> tuple[int, int, int]:
    # "3 of 4 against Team B and 3 of 4 against Team C" keeps the first opponent with the first count.
    left, right = sorted((phrase, count), key=lambda match: match.start())
    between = text[left.end() : right.start()]
    return len(SENTENCE_BREAK.findall(between)), len(CLAUSE_BREAK.findall(between)), _distance(phrase, count)


def _nearest_count(text: str, phrase: re.Match[str], counts: Iterable[re.Match[str]]) -> re.Match[str] | None:
    return min(counts, key=lambda count: _clause_distance(text, phrase, count), default=None)


@dataclass(frozen=True)
class _DuelOutcome:
    verb: re.Match[str]
    winner: str
    loser: str

    def ids(self, row: _CountRow) -> tuple[str, str]:
        return row.duel.ids[row.names.index(self.winner)], row.duel.ids[row.names.index(self.loser)]


# What may follow a fight result in its sentence: its counts ("2 of 3 fights", "2 times", "in 2 of 2 rounds"), its
# rounds ("including round 2", "in the second round", blanked to \x00), times (blanked to \x01), the open game ("in
# this game", blanked to \x02), the games and "only a few rounds". Counts of rounds and times are turned down after,
# with a message that says why.
# Each blanked run and each gap is taken whole (++ and (?>...)), so a long list of rounds can't be split up many ways.
FIGHT_RESULT_TAIL = re.compile(
    rf"(?:(?>\s*,?\s*)(?:"
    rf"(?:in\s+)?{NUM}\s+(?:(?:rounds?\s+)?out\s+of|of)\s+{NUM}\s+(?:[^\W\d_]+\s+){{0,2}}?(?:rounds?|{FIGHT_UNITS})|"
    rf"(?:in\s+)?{NUM}\s+(?:times|kills?|rounds?|{FIGHT_UNITS})|"
    rf"(?:over|across)\s+{NUM}\s+rounds?|"
    r"(?:(?:in|including|during)\s+)?(?:the\s+)?\x00++(?:(?>\s*,?\s*)(?:and|or)\s+(?:the\s+)?\x00++)*|"
    r"\(\s*\x00++\s*\)|"
    r"(?:at\s+)?\x01++|"
    r"(?:(?:in|during|over)\s+)?\x02++|"
    rf"(?:across|in)\s+{NUM}\s+games?|"
    r"only\s+a\s+few\s+rounds"
    r"))*\s*,?\s*",
    re.IGNORECASE,
)


def _duel_outcomes(original: str, text: str, named: _Named | None) -> dict[int, _DuelOutcome]:
    if named is None:
        return {}
    names = {name.translate(QUOTES): name for row in named.rows for name in row.names}
    if len(names) != 2:
        return {}
    player = "|".join(re.escape(name) for name in sorted(names, key=lambda name: (-len(name), name)))
    contest = rf"(?:(?:{NUM}\s+(?:out\s+of|of)\s+)?{NUM}\s+|(?:a|an|the)\s+)?{FIGHT_UNITS}"
    action = re.compile(
        rf"\s*(?P<subject>{player})\s+"
        rf"(?:(?P<contest>won|lost)\s+{contest}\s+(?P<direction>against|to)\s+|"
        r"(?P<active>killed|took\s+down|outdueled|outduelled|beat)\s+|"
        r"(?P<passive>died\s+to|was\s+killed\s+by)\s+)"
        rf"(?P<other>{player})(?![\w'-])"
    )
    # Let count words sit next to the verb or the fights ("never beat", "won every fight against").
    # The numeric check still reads the words from the original positions.
    for word in _count_words(text):
        end = word.end()
        if of_ := re.match(r"\s+of\s+(?:(?:the|their|those|these)\s+)?(?=fights?\b|duels?\b)", text[end:], re.I):
            end += of_.end()
        original = original[: word.start()] + " " * (end - word.start()) + original[end:]
    outcomes = {}
    starts = [0, *(end.end() for end in SENTENCE_BREAK.finditer(text))]
    for sentence, start in enumerate(starts):
        match = action.match(original, start)
        if match is None or match["subject"] == match["other"]:
            continue
        group = next(group for group in ("contest", "active", "passive") if match[group] is not None)
        loser_first = group == "passive" or match["contest"] == "lost"
        if group == "contest" and (match["direction"] == "to") != loser_first:
            continue
        # The rest of the sentence gives only counts, rounds, times and "only a few rounds", which the checks after
        # this read. Anything else may be won or lost too: "and the round", ", Wren", "/Wren", "including the round".
        stop = next((end.start() for end in SENTENCE_BREAK.finditer(text, match.end())), len(text))
        rest = _blank(THIS_GAME, _blank(TIME, _blank(ROUND, original[match.end() : stop], "\x00"), "\x01"), "\x02")
        if not FIGHT_RESULT_TAIL.fullmatch(rest):
            continue
        subject, other = names[match["subject"]], names[match["other"]]
        winner, loser = (other, subject) if loser_first else (subject, other)
        # Read the same verb span in the original word scan, leaving other outcome words visible.
        verb = DUEL_OUTCOME.search(original, match.start(group), match.end(group))
        if verb is not None:
            outcomes[sentence] = _DuelOutcome(verb, winner, loser)
    return outcomes


def _fight_numbers(
    match: re.Match[str], is_pair: bool, rows: Iterable[_CountRow], outcome: _DuelOutcome | None
) -> list[tuple[_CountRow, tuple[int, int]]]:
    count = _number(match[1])
    total = _number(match[2]) if is_pair else None
    supported = []
    for row in rows:
        if (duel := row.duel) is None:
            continue
        wins = duel.total if outcome is None else duel.wins[row.names.index(outcome.winner)]
        if count == wins and (not is_pair or total == duel.total):
            supported.append((row, (wins, duel.total)))
    return supported


@dataclass
class _ClaimNumbers:
    # What kinds of number the claim gives, such as "pair" or "round".
    kinds: set[str] = field(default_factory=set)
    pairs: list[re.Match[str]] = field(default_factory=list)
    fight_counts: dict[re.Match[str], dict[_CountRow, tuple[int, int]]] = field(default_factory=dict)
    # On duels, "over 12 rounds": the rounds a fight count was counted over.
    fight_samples: list[re.Match[str]] = field(default_factory=list)
    duel_outcomes: dict[int, _DuelOutcome] = field(default_factory=dict)
    game_counts: set[Number] = field(default_factory=set)
    game_count_words: list[tuple[Number, re.Match[str]]] = field(default_factory=list)
    # For each count the result gives, such as "5 of 12 rounds", the rows it can come from, and for each percentage,
    # such as "34% of 12 rounds", the rows or samples it can be counted over.
    pair_rows: list[tuple[re.Match[str], list[_CountRow]]] = field(default_factory=list)
    percentage_frames: list[tuple[re.Match[str], list[_CountRow]]] = field(default_factory=list)
    dates: list[re.Match[str]] = field(default_factory=list)
    years: list[re.Match[str]] = field(default_factory=list)
    maps: list[re.Match[str]] = field(default_factory=list)
    round_words: list[re.Match[str]] = field(default_factory=list)
    times: list[re.Match[str]] = field(default_factory=list)
    has_unsampled_percentage: bool = False
    has_bare_number: bool = False

    @classmethod
    def check(
        cls,
        text: str,
        facts: _Evidence,
        dates: set[date],
        report: Report,
        named: _Named | None = None,
        original: str = "",
        duel_outcomes: dict[int, _DuelOutcome] | None = None,
    ):
        """The original is the claim before its names were blanked out, to read whose share a percentage gives."""
        found = cls(duel_outcomes=duel_outcomes or {})
        years = {game_date.year for game_date in dates}
        for kind, match in _tokenize(text, facts):
            if kind != "bare":
                found.kinds.add(kind)
            # A bare number or a percentage reads its own sign.
            if kind not in ("bare", "percentage") and _negative(text, match.start()):
                report(1, f"Remove the minus sign before '{match[0]}'. A count or a time is never below zero.")
            outcome = found.duel_outcomes.get(_sentence(text, match.start())) if found.duel_outcomes else None
            unit = (match.groupdict().get("unit") or "").lower()
            fight_pair = (
                kind == "pair"
                and re.fullmatch(FIGHT_UNITS, unit)
                and re.fullmatch(
                    r"\s+(?:of|out\s+of)\s+(?:(?:the|their|those|these)\s+)?", text[match.end(1) : match.start(2)], re.I
                )
                and re.fullmatch(rf"\s+{FIGHT_UNITS}", text[match.end(2) : match.end()], re.I)
            )
            if facts.tool == "duels" and (kind == "fight_count" or fight_pair):
                if kind == "pair":
                    found.pairs.append(match)
                if outcome is not None and (
                    match.start() < outcome.verb.end() or _clause_distance(text, match, outcome.verb)[1]
                ):
                    report(1, f"Put '{match[0]}' with the words that say who won the fights.")
                    continue
                if outcome is None and kind == "fight_count" and not re.fullmatch(FIGHT_UNITS, unit):
                    if unit != "times" or not any(
                        _clause_distance(text, match, word)[:2] == (0, 0) for word in _whole("fought").finditer(text)
                    ):
                        report(1, f"Say how many fights the pair had instead of '{match[0]}'.")
                        continue
                supported = _fight_numbers(match, kind == "pair", named.rows if named else (), outcome)
                if supported:
                    found.fight_counts[match] = dict(supported)
                    found.pair_rows.append((match, [row for row, _ in supported]))
                else:
                    what = (
                        "the pair's fight total" if outcome is None else f"{outcome.winner}'s wins and the fight total"
                    )
                    report(1, f"Replace '{match[0]}' with {what} from the cited row when available.")
                continue
            if kind == "fight_sample":
                # The rounds a fight count was counted over, which _claim_sample checks against the count's row.
                found.fight_samples.append(match)
                continue
            if outcome is not None and kind in ("pair", "sample", "threshold", "percentage", "ordinal", "time"):
                report(
                    1,
                    f"Give fights instead of '{match[0]}'. Use the winner's fight count or name a round they won in.",
                )
                continue
            if kind == "fight_count":
                report(1, f"Say rounds, not {unit}, in '{match[0]}'. The count is over rounds.")
                continue
            if kind == "sample":
                before = SAMPLE_AS_COUNT.search(text, max(0, match.start() - 40), match.start())
                # "12 rounds across 2 games" is how big the sample is.
                spread_games = before is not None and before["spread"] and match[2].lower().startswith("game")
                if before is not None and not before["size"] and not spread_games:
                    report(
                        3,
                        f"'{text[before.start() : match.end()]}' says how often, which the cited result doesn't count. "
                        "Give a count from a Count result, such as 5 of 12 rounds, or name the round the claim is "
                        "about.",
                    )
                continue
            if kind == "month":
                found.dates.append(match)
                continue
            if kind == "date":
                shown = _shown_date(match, dates)
                if shown:
                    found.dates.append(match)
            elif kind == "time":
                # On duels a fight is a kill, so a time after "for" can't be how long they fought.
                if facts.tool == "duels" and (
                    DURATION_BEFORE.search(text, max(0, match.start() - 30), match.start())
                    or DURATION_AFTER.match(text, match.end())
                ):
                    report(
                        1,
                        f"Remove '{match[0]}'. It says how long, and the cited result gives when fights happened, "
                        "not how long they lasted.",
                    )
                    continue
                found.times.append(match)
                continue
            elif kind == "percentage":
                over = _number(match["over"]) if match["over"] else None
                found.has_unsampled_percentage |= over is None
                value = match["value"]
                if facts.tool in ("position_heat", "count_kills"):
                    unit = (match.groupdict().get("unit") or "").lower()
                    if unit.rstrip("s") != (facts.unit or "").rstrip("s"):
                        report(1, f"Give the share of {facts.unit} in the area and the rounds it was counted over.")
                        continue
                    if match["whose"] and named is not None:
                        owner = original[: match.start("whose")].rstrip()
                        subjects = {name for row in named.rows for name in row.names if name != row.area}
                        if match["whose"] == "'s":
                            others = not any(owner.endswith(subject) for subject in subjects)
                        else:
                            # "His", "its" or "their" is of the team or player named last before it, or of the team
                            # "the other team" names.
                            names = {*facts.player_names, *facts.game_teams, *facts.counted_teams}
                            other = {name.casefold() for name in names} - {name.casefold() for name in subjects}
                            unnamed = max((found.start() for found in UNNAMED_TEAM.finditer(owner)), default=-1)
                            if any(row.agents is not None for row in named.rows):
                                # A player's share isn't the team's: "for the team, 50% of its moments".
                                unnamed = max([unnamed, *(found.start() for found in TEAM_NOUNS.finditer(owner))])
                            others = max(_last_name(owner, other), unnamed) > _last_name(owner, subjects)
                        if others:
                            subject = " or ".join(sorted(subjects))
                            report(
                                1,
                                f"Give the share of {subject}'s own {facts.unit}: the cited result counts only those.",
                            )
                            continue
                # The share has to be counted over the rounds the claim says, not over another row's.
                frames = [
                    frame
                    for share, frame in facts.percentages
                    if _close(_number(value), _decimals(value), (share,))
                    and (over is None or (frame is not None and frame.rounds == over))
                    and (not facts.area_names or named is None or frame in named.rows)
                ]
                shown = bool(frames)
                if shown and over is not None:
                    found.percentage_frames.append(
                        (match, [frame for frame in dict.fromkeys(frames) if frame is not None])
                    )
            elif kind == "round":
                found.round_words.append(match)
                continue
            elif kind == "pair":
                found.pairs.append(match)
                rows = facts.rows.get((_number(match[1]), _number(match[2])), [])
                # A claim that names a row, such as Cloud9's eco rounds, gives that row's count, not another row's.
                own = rows if named is None else [row for row in rows if row in named.rows]
                shown = bool(own)
                if shown:
                    found.pair_rows.append((match, own))
                unit = match["unit"]
                if unit is not None and unit.lower().startswith("round"):
                    unit = None
                if facts.tool in HEAT_TOOLS:
                    # A Heatmap count is over rounds: "1 of 3 snapshots", "1 of 3 round-end snapshots" or "1 of 3 of
                    # the snapshots" isn't, whatever the word.
                    # From the count itself, not from the unit the pair read, which can be the start of a word.
                    after = of.end() if (of := PAIR_OF.match(text, match.end(2))) else match.end(2)
                    if (words := PAIR_WORDS.match(text, after)) and not any(
                        ROUND_WORD.fullmatch(word) for word in words[1].split()
                    ):
                        unit = words[1]
                if rows and unit is not None:
                    report(1, f"Say rounds, not {unit}, in '{match[0]}'. The count is over rounds.")
                if not shown and named is not None:
                    report(
                        1,
                        f"'{match[0]}' isn't the count of {named.label}, which this claim names. Give the count of "
                        "the row the claim is about, and name that row as the cited result does.",
                    )
                    continue
            elif kind == "games":
                number = _number(match[1])
                shown = number in facts.game_counts
                if shown:
                    found.game_counts.add(number)
                    found.game_count_words.append((number, match))
            elif kind == "threshold":
                direction, value = _threshold(match)
                if named is not None:
                    # A claim that names a row, such as Cloud9's eco rounds, gives that row's threshold, not another
                    # row's, such as the full buy's lowest loadout value.
                    if not any((direction, value) in row.thresholds for row in named.rows):
                        report(
                            1,
                            f"'{match[0]}' isn't a threshold of {named.label}, which this claim names. Give that row's "
                            "own threshold, or leave the threshold out.",
                        )
                        continue
                    shown = True
                else:
                    shown = value in facts.thresholds[direction]
                # Pairs are found first, so a threshold knows whether the claim gives a count to go with it.
                if shown and not found.pairs:
                    report(3, f"Say what '{match[0]}' was counted over, such as 5 of 12 rounds.")
            else:
                number = _number(match[0])
                if (
                    len(match[0]) == 4
                    and match[0].isdecimal()
                    and number in years
                    and (
                        YEAR_BEFORE.search(text, max(0, match.start() - 10), match.start())
                        or YEAR_AFTER.match(text, match.end())
                    )
                ):
                    found.years.append(match)
                    continue
                if outcome is not None:
                    report(1, f"Give fights instead of '{match[0]}'. Use the winner's fight count.")
                    continue
                found.kinds.add(kind)
                found.has_bare_number = True
                shown = number in facts.numbers
                if shown:
                    report(3, f"Say what '{match[0]}' was counted over, such as 5 of 12 rounds.")
            if not shown:
                label = {
                    "bare": "number",
                    "ordinal": "number",
                    "games": "game count",
                    "round": "round number",
                    "pair": "count",
                }.get(kind, kind)
                report(1, f"Replace '{match[0]}' with a supported {label} from the cited result.")
        return found


def _few_rounds_problems(rounds: int, text: str, has_habit: bool) -> list[str]:
    problems = []
    if rounds < MIN_ROUNDS:
        if not FEW_ROUNDS.search(text):
            problems.append("Say 'only a few rounds' for this count.")
        if has_habit:
            problems.append("Remove the habit words when there are only a few rounds.")
    return problems


def _claim_sample(
    numbers: _ClaimNumbers,
    facts: _Evidence,
    text: str,
    cited: set[str],
    open_game_id: str,
    labels: dict,
    teams: list[tuple[re.Match[str], set[str]]],
    report: Report,
    notes: dict[str, None],
) -> tuple[set[str], dict[re.Match[str], _CountRow]]:
    """The games a claim is counted over, and the row for each of its counts and percentages."""
    count_words = _count_words(text)
    has_habit = any(_count_word(word) not in PLAIN_COUNTS for word in count_words)
    # Each rule 3 problem is reported once, even when a count and a percentage both need it.
    sample_problems: dict[str, None] = {}
    if numbers.has_unsampled_percentage:
        sample_problems["Say what the percentage was counted over, such as 34% of 12 rounds."] = None
    counted = dict(sorted((*numbers.pair_rows, *numbers.percentage_frames), key=lambda item: item[0].start()))
    if not (numbers.pairs or counted):
        if (numbers.has_unsampled_percentage or numbers.has_bare_number) and len(facts.sample_games) > 1:
            if facts.sample_game_count not in numbers.game_counts:
                games_needed = len(facts.sample_games)
                sample_problems[f"Say how many games the count covers, such as 'across {games_needed} games'."] = None
        games = set(facts.sample_games)
    else:
        games = set()

    totals = defaultdict(list)
    for number, phrase in numbers.game_count_words:
        totals[_nearest_count(text, phrase, counted)].append((number, phrase))
    # A single total before or after all the counts might describe them together: "3 of 4 and 7 of 12, across 3
    # games". Between two counts it goes with the one nearest it. Don't use it to break a tie between rows.
    only_total = numbers.game_count_words[0] if len(numbers.game_count_words) == 1 else None
    starts = [match.start() for match in counted]
    possible_overall = (
        len(counted) > 1
        and only_total is not None
        and only_total[0] == facts.sample_game_count
        and not min(starts) < only_total[1].start() < max(starts)
    )
    scopes = defaultdict(list)
    for phrase in THIS_GAME.finditer(text):
        scopes[_nearest_count(text, phrase, counted)].append(lambda row: row.games == {open_game_id})
    for phrase in OTHER_GAMES.finditer(text):
        scopes[_nearest_count(text, phrase, counted)].append(lambda row: open_game_id not in row.games)
    for phrase in numbers.dates:
        scopes[_nearest_count(text, phrase, counted)].append(partial(_row_has_date, phrase, labels))
    for phrase in numbers.years:
        scopes[_nearest_count(text, phrase, counted)].append(partial(_row_has_year, int(phrase[0]), labels))
    for phrase in numbers.maps:
        scopes[_nearest_count(text, phrase, counted)].append(partial(_row_has_map, phrase[0], labels))
    grouped = set()
    team_counts = _team_counts(text, teams, counted)
    for group in _opponent_groups(text, teams, facts, team_counts):
        played = frozenset().union(*(games for _, games in group))
        for phrase, _ in group:
            grouped.add(phrase)
            scopes[team_counts[phrase]].append(partial(_row_within, played))
    for phrase, team_games in teams:
        if phrase not in grouped:
            scopes[team_counts[phrase]].append(partial(_row_has_team, team_games))

    # Resolve explicitly scoped counts first so an unscoped tie can use the remaining row.
    chosen = {}
    nearby_totals = {} if possible_overall else totals
    for match in sorted(counted, key=lambda match: not (scopes[match] or nearby_totals.get(match))):
        candidates = counted[match]
        sizes = {number for number, _ in nearby_totals.get(match, ())}
        chosen[match] = min(
            candidates,
            key=lambda row: (
                sum(not fits(row) for fits in scopes[match]),
                bool(sizes) and len(row.games) not in sizes,
                row.games != cited,
                not row.games <= cited,
                row in chosen.values(),
                len(row.games) > 1 and len(row.games) not in numbers.game_counts,
            ),
        )
    for word in count_words:
        nearest = _nearest_count(text, word, dict.fromkeys([*numbers.pairs, *numbers.fight_counts]))
        count_word = _count_word(word)
        if nearest in numbers.fight_counts:
            pair = numbers.fight_counts[nearest][chosen[nearest]]
            # Without a winner a fight count is the pair's total, all of their fights, which backs no count word.
            supported = (
                _sentence(text, nearest.start()) in numbers.duel_outcomes
                and _clause_distance(text, word, nearest)[:2] == (0, 0)
                and not re.match(ROUND_COUNT_OF, text[word.end() :])
                and not ROUND_WORD.search(word[0])
                and COUNT_WORDS[count_word](*pair)
            )
        elif numbers.duel_outcomes and _sentence(text, word.start()) in numbers.duel_outcomes:
            supported = False
        else:
            pair = (_number(nearest[1]), _number(nearest[2])) if nearest is not None else None
            supported = pair in facts.rows and COUNT_WORDS[count_word](*pair)
        if not supported:
            report(
                1, f"'{word[0]}' needs a count from the cited result next to it that is {COUNT_WORD_NEEDS[count_word]}."
            )
    covered = frozenset().union(*(row.games for row in chosen.values()))
    # "3 of 4 against Team B and 1 of 5 against Team C, across 4 games" gives the games of the whole result.
    overall = possible_overall and covered == facts.sample_games
    for match in counted:
        row = chosen[match]
        games.update(row.games)
        size = len(row.games)
        problems = _few_rounds_problems(row.rounds, text, has_habit)
        if not overall:
            game_counts = {number for number, _ in totals[match]}
            if size > 1 and size not in game_counts:
                problems.append(f"Say how many games the count covers, such as 'across {size} games'.")
            for number, words in totals[match]:
                if number != size:
                    if size == 1:
                        problems.append(f"Remove '{words[0]}'. The count covers one game.")
                    else:
                        problems.append(
                            f"Replace '{words[0]}' with 'across {size} games', the games this count covers."
                        )
        if match in numbers.fight_counts:
            # A fight count is over fights, so its sentence says the rounds they were counted over.
            sentence = _sentence(text, match.start())
            samples = [sample for sample in numbers.fight_samples if _sentence(text, sample.start()) == sentence]
            if not samples:
                problems.append(
                    f"Say how many rounds '{match[0]}' was counted over, such as 'over {row.rounds} rounds'."
                )
            for sample in samples:
                if _number(sample[1]) != row.rounds:
                    problems.append(f"Replace '{sample[0]}' with 'over {row.rounds} rounds', the rounds counted.")
        sample_problems.update(dict.fromkeys(problems))
        if not problems and MIN_ROUNDS <= row.rounds < SMALL_SAMPLE_ROUNDS:
            suffix = f" in {size} games" if size > 1 else ""
            notes[f"Small sample: {row.rounds} rounds{suffix}."] = None
    counts = {_sentence(text, match.start()) for match in numbers.fight_counts}
    for sample in numbers.fight_samples:
        if _sentence(text, sample.start()) not in counts:
            sample_problems[
                f"'{sample[0]}' says how often, which the cited result doesn't count. Give the fights over "
                "those rounds, or name the round the claim is about."
            ] = None
    for problem in sample_problems:
        report(3, problem)
    return games, chosen


def _row_has_date(phrase: re.Match[str], labels: dict, row: _CountRow) -> bool:
    return _shown_date(phrase, _dates(row.games, labels))


def _row_has_year(year: int, labels: dict, row: _CountRow) -> bool:
    return any(game_date.year == year for game_date in _dates(row.games, labels))


def _has_map(name: str, labels: dict, game_ids: Iterable[str]) -> bool:
    return any(name.casefold() == (labels.get(game_id, {}).get("map") or "").casefold() for game_id in game_ids)


def _row_has_map(name: str, labels: dict, row: _CountRow) -> bool:
    return _has_map(name, labels, row.games)


def _row_has_team(team_games: set[str], row: _CountRow) -> bool:
    return bool(team_games & row.games)


def _row_within(game_ids: Set[str], row: _CountRow) -> bool:
    return row.games <= game_ids


def _team_counts(
    text: str, teams: list[tuple[re.Match[str], set[str]]], counts: Iterable[re.Match[str]]
) -> dict[re.Match[str], re.Match[str] | None]:
    """The count each team a claim names goes with: the count nearest it, or for a team in a list after "against",
    "vs", "versus" or "facing", the count nearest the list's first team, so in "2 of 2 rounds against Team Liquid and
    Sentinels, and 1 of 1 rounds against Sentinels" both teams of the list go with the first count."""
    counts = list(counts)
    firsts: dict[int, re.Match[str]] = {}
    found = {}
    for match, _ in teams:
        opening = LAST_TEAM.search(text, max(0, match.start() - 200), match.start())
        first = firsts.setdefault(opening.start(), match) if opening else match
        found[match] = _nearest_count(text, first, counts)
    return found


def _team_words(team: re.Match[str]) -> str:
    """A team as a claim names it, with the id after its name, as in "Team Liquid (id red)"."""
    suffix = ID_AFTER.match(team.string, team.end())
    return team.string[team.start() : suffix.end()] if suffix else team[0]


def _opponent_groups(
    text: str,
    teams: list[tuple[re.Match[str], set[str]]],
    facts: _Evidence,
    team_counts: dict[re.Match[str], re.Match[str] | None],
) -> list[list[tuple[re.Match[str], frozenset[str]]]]:
    """The opponents a claim names, group by group, each with its games: between them, the teams of a group played
    every game the claim says they did. On a Count result with a split by opponent, every team but the counted one is
    an opponent of it, with the games the split gives it, grouped by the count each goes with, however the claim puts
    it: "2 of 2 rounds across 2 games against just Team Liquid" says both games were against Team Liquid. A name with
    the id the result adds to it, as in "Team Liquid (id red)", is that team alone. A name the rows give a player is
    that player, unless it comes after "against", "vs", "versus" or "facing". On another result, the teams named after
    those words, list by list, with the games they played: "against Team Liquid and Sentinels"."""
    groups = defaultdict(list)
    if facts.opponents is None:
        for match, team_games in teams:
            if opening := LAST_TEAM.search(text, max(0, match.start() - 200), match.start()):
                groups[opening.start()].append((match, frozenset(team_games)))
        return list(groups.values())
    for match, team_games in teams:
        key = _team_key(match[0])
        if key in facts.players and not LAST_TEAM.search(text, max(0, match.start() - 200), match.start()):
            continue
        suffix = ID_AFTER.match(match.string, match.end())
        if suffix and (full := _id_key(f"{match[0]} {suffix[0]}")) in facts.opponents:
            games = facts.opponents[full]
        elif key in facts.opponents:
            games = facts.opponents[key]
        elif key in facts.own_teams:
            continue
        else:
            games = frozenset(team_games)
        groups[team_counts[match]].append((match, games))
    return list(groups.values())


def _round_opponents(
    text: str,
    round_words: Iterable[re.Match[str]],
    teams: list[tuple[re.Match[str], set[str]]],
    facts: _Evidence,
    chosen: dict[re.Match[str], _CountRow],
) -> dict[re.Match[str], tuple[frozenset[str], str]]:
    """For each round the claim names in a sentence that names opponents, as _opponent_groups reads them, the games
    against the opponents it goes with, and those opponents as the claim names them: "round 5 against Team Liquid" is
    round 5 of a game against Team Liquid. The opponents of a list after "against", "vs", "versus" or "facing", as in
    "against Team Liquid and Sentinels", go together. A sentence with one list goes with it. One that names as many
    rounds as lists, as in "in round 2 against Team Liquid and in round 5 against Sentinels", goes in order of the
    text. In any other, each round goes with the list nearest it."""
    games_of = {
        team: games
        for group in _opponent_groups(text, teams, facts, _team_counts(text, teams, chosen))
        for team, games in group
    }
    # The lists of each sentence, by where the word before a list starts, or by its team when no word comes before it.
    lists: dict[int, dict[object, list[re.Match[str]]]] = defaultdict(dict)
    for team in sorted(games_of, key=lambda team: team.start()):
        opening = LAST_TEAM.search(text, max(0, team.start() - 200), team.start())
        lists[_sentence(text, team.start())].setdefault(opening.start() if opening else team, []).append(team)
    rounds: dict[int, list[re.Match[str]]] = defaultdict(list)
    for match in sorted(round_words, key=lambda match: match.start()):
        rounds[_sentence(text, match.start())].append(match)
    found = {}
    for sentence, words in rounds.items():
        if not (named := list(lists[sentence].values())):
            continue
        if len(named) == 1:
            paired = [(match, named[0]) for match in words]
        elif len(named) == len(words):
            paired = list(zip(words, named, strict=True))
        else:
            paired = [
                (match, min(named, key=lambda listed: min(_clause_distance(text, match, team) for team in listed)))
                for match in words
            ]
        for match, listed in paired:
            games = frozenset().union(*(games_of[team] for team in listed))
            found[match] = (games, " and ".join(dict.fromkeys(_team_words(team) for team in listed)))
    return found


def _round_levels(text: str, level: str, counted: Set[int], counts: Sequence[re.Match[str]]) -> Iterator[re.Match[str]]:
    """The words for a buy level that say which rounds a claim is about: see _definition_problems."""
    in_counts = {position for count in counts for position in range(count.start(), count.end())}
    for match in BUY_LEVEL_WORDS[level].finditer(text):
        if (match.start() not in counted or match.start() in in_counts) and not _says_when(text, level, match):
            yield match


def _definition_problems(
    text: str,
    round_set: RoundSet,
    counted: Set[int] = frozenset(),
    counts: Sequence[re.Match[str]] = (),
    *,
    own_buys: bool = False,
) -> list[str]:
    """Side and buy words that say other rounds than the round set has, read from the round set's team. A buy word
    that starts at one of the counted positions says what was counted, as in "Cloud9 played an eco in 1 of 2 rounds",
    unless it is inside a count, as in "1 of 2 eco rounds", where it says which rounds the count is out of. "After the
    pistol round" next to a count says the rounds after it, which a round set of pistol rounds doesn't have. With
    `own_buys` the claim can only give the buys of the round set's team, so "against an eco" says other rounds too."""
    buy = _set_level(round_set)
    wrong = []
    for side, pattern in SIDE_WORDS.items():
        if side != round_set.side:
            wrong.extend(match[0] for match in pattern.finditer(text))
    for level, pattern in BUY_LEVEL_WORDS.items():
        if level != buy:
            wrong.extend(match[0] for match in _round_levels(text, level, counted, counts))
        elif level == "pistol":
            # Next to a count, "after the pistol round" says the count is over the rounds after it.
            wrong.extend(
                text[when.start() : match.end()]
                for match in pattern.finditer(text)
                if (when := WHEN_WORD.search(text, max(0, match.start() - 40), match.start()))
                and not _says_when(text, level, match)
            )
        elif own_buys:
            wrong.extend(
                text[faced.start() : match.end()]
                for match in pattern.finditer(text)
                if (faced := FACED_BUY.search(text, max(0, match.start() - 50), match.start()))
            )
    if round_set.pistol is not False:
        wrong.extend(match[0] for match in NON_PISTOL.finditer(text))
    return [
        f"Say the rounds as the round set does ({round_set.definition}), not '{words}'."
        for words in dict.fromkeys(wrong)
    ]


def _game_description(game_id: str, labels: dict) -> str:
    label = labels.get(game_id)
    if label is None:
        return game_id
    team_one, team_two = label["team_one"] or "unknown team", label["team_two"] or "unknown team"
    return f"{team_one} vs {team_two}, {label['map'] or 'map unknown'}, {label['date'] or 'date unknown'}"


def _describe(game_ids: Iterable[str], labels: dict) -> str:
    return " / ".join(_game_description(game_id, labels) for game_id in sorted(game_ids))


def _scope_problems(
    text: str,
    numbers: _ClaimNumbers,
    chosen: dict[re.Match[str], _CountRow],
    cited: set[str],
    open_game_id: str,
    labels: dict,
    teams: list[tuple[re.Match[str], set[str]]],
    facts: _Evidence,
    report: Report,
):
    """The games a claim says it is about are the games of its counts, or with no counts, of its round references
    (rule 15): "in this game" is the open game alone and "in their other games" leaves it out, each for the count
    nearest it. Each date, month, year, map or team the claim names belongs to one of those games, each team those of
    the count it goes with (see _team_counts), and the opponents it names played all of them, as _opponent_groups reads
    them: "2 of 2 rounds across 2 games against Team Liquid" is turned down when one of the games was against another
    team."""
    scope = {game_id for row in chosen.values() for game_id in row.games} or cited
    if not scope:
        return

    def games_near(phrase: re.Match[str]) -> set[str]:
        if not chosen:
            return cited
        return set(chosen[_nearest_count(text, phrase, chosen)].games)

    for phrase in THIS_GAME.finditer(text):
        if (games := games_near(phrase)) != {open_game_id}:
            report(
                15,
                f"'{phrase[0]}' is the open game alone, but the count it goes with covers {_describe(games, labels)}. "
                "Use a count from the open game, or say which games the count covers.",
            )
    for phrase in OTHER_GAMES.finditer(text):
        if open_game_id in games_near(phrase):
            report(
                15,
                f"'{phrase[0]}' leaves out the open game, but the count it goes with covers it. Use a count from the "
                "other games.",
            )
    for match in numbers.dates:
        games = games_near(match)
        if not _shown_date(match, _dates(games, labels)):
            period = "month" if match.re is MONTH_SCOPE else "date"
            report(15, f"'{match[0]}' isn't the {period} of a game this claim is about ({_describe(games, labels)}).")
    for match in numbers.years:
        games = games_near(match)
        if int(match[0]) not in {game_date.year for game_date in _dates(games, labels)}:
            report(15, f"'{match[0]}' isn't the year of a game this claim is about ({_describe(games, labels)}).")
    for match in numbers.maps:
        games = games_near(match)
        if not _has_map(match[0], labels, games):
            report(15, f"{match[0]} isn't a map in the games this claim is about ({_describe(games, labels)}).")
    team_counts = _team_counts(text, teams, chosen)

    def games_of_count(team: re.Match[str]) -> set[str]:
        return set(chosen[count].games) if (count := team_counts[team]) is not None else cited

    groups = _opponent_groups(text, teams, facts, team_counts)
    games_of = {team: games for group in groups for team, games in group}
    for team, team_games in teams:
        games = games_of_count(team)
        if not games_of.get(team, team_games) & games:
            report(
                15, f"{_team_words(team)} didn't play in the games this claim is about ({_describe(games, labels)})."
            )
    for opponents in groups:
        played = set().union(*(team_games for _, team_games in opponents))
        games = set().union(*(games_of_count(team) for team, _ in opponents))
        # Teams that played none of them are reported above.
        if played & games and (others := games - played):
            named = " and ".join(dict.fromkeys(_team_words(team) for team, _ in opponents))
            report(
                15,
                f"The claim is about games against {named}, but it also covers {_describe(others, labels)}. Keep to "
                f"the games against {named}, or name every opponent.",
            )


def _round_exclusion(
    key: tuple[str, int], facts: _Evidence, rows: Iterable[_CountRow], named: _Named | None = None
) -> str | None:
    if reason := facts.excluded_rounds.get(key):
        return reason
    if named is not None:
        # A claim that names its rows is about their rounds alone.
        return next((why for row in named.rows for ref, why in row.left_out if ref == key), None)
    # A claim about rows without names could be about any row.
    return next((why for row in rows for ref, why in row.left_out if ref == key), facts.row_exclusions.get(key))


def _excluded_reason(key: tuple[str, int], facts: _Evidence, reason: str) -> str:
    # "The spike was not planted in round 2, which is missing" would still make missing data a result, so a left-out
    # round is never named, not even as missing.
    if key in facts.excluded_rounds:
        return f"The cited result left it out: {reason.rstrip('.')}. Use a round the result kept."
    return f"A count in the cited result left it out: {reason.rstrip('.')}. Use a round every count kept."


def _rounds_won(outcome: _DuelOutcome, rows: Iterable[_CountRow]) -> set[tuple[str, int]]:
    """The rounds where the outcome's winner won a fight against the other player."""
    won = set()
    for row in rows:
        if row.duel is not None:
            winner, loser = outcome.ids(row)
            won.update(key for key, killer, victim in row.duel.fights if killer == winner and victim == loser)
    return won


def _check_rounds(
    claim: Claim,
    facts: _Evidence,
    text: str,
    numbers: _ClaimNumbers,
    chosen: dict[re.Match[str], _CountRow],
    cited: set[str],
    labels: dict,
    report: Report,
    report_text: Report,
    named: _Named | None,
    opponents: dict[re.Match[str], tuple[frozenset[str], str]],
):
    if named is None:
        round_times = text_rounds = facts.rounds
    else:
        # A claim that names its rows names only rounds they counted, with the times they give. A count of 0 counted
        # no round, so the text names none, and the claim's round references are rounds it was counted over.
        round_times = named.round_times(chosen.values())
        text_rounds = named.round_times(())
    elsewhere = "" if named is None else f" that the count of {named.label} counted"
    by_number = defaultdict(list)
    if numbers.round_words:
        available = facts.rounds.keys() | facts.excluded_rounds.keys() | facts.row_exclusions.keys()
        for key in sorted(available):
            by_number[key[1]].append(key)
    # The number and end position of the last mention, for "from round 3 to round 5".
    last_round: tuple[int, Number | None] | None = None
    named_keys: dict[re.Match[str], set[tuple[str, int]]] = {}
    included_end: int | None = None
    for match in numbers.round_words:
        # A round named next to opponents is one of the games against them, of those the claim is about: of the games
        # of the count nearest it that has some of theirs, as in "1 of 1 rounds against Team Liquid, including round 2,
        # then 1 of 1 rounds against Sentinels". When no count has, the opponents played none of the games the claim
        # is about, which the game check says.
        outcome = numbers.duel_outcomes.get(_sentence(text, match.start())) if numbers.duel_outcomes else None
        their_games, against = opponents.get(match, (frozenset(), ""))
        theirs = [count for count in chosen if their_games & chosen[count].games]
        nearest = _nearest_count(text, match, theirs or chosen)
        row = chosen[nearest] if nearest is not None else None
        games = row.games if row is not None else cited
        rows = (row,) if nearest is not None and _clause_distance(text, match, nearest)[:2] == (0, 0) else ()
        first, last = _round_ends(match)
        numbers_named = _round_numbers(match)
        if last_round is not None and ROUND_RANGE.fullmatch(text[last_round[0] : match.start()]):
            numbers_named = chain(numbers_named, _between(last_round[1], first))
        last_round = (match.end(), last)
        # "Including round 1 and round 2" includes both.
        included = re.search(r"(?<![\w'-])including\s+(?:the\s+)?$", text[: match.start()], re.IGNORECASE) or (
            included_end is not None
            and re.fullmatch(r"\s*,?\s*(?:(?:and|or|&)\s+)?(?:the\s+)?", text[included_end : match.start()], re.I)
        )
        included_end = match.end() if included else None
        if (
            facts.tool == "duels"
            and any(_sentence(text, count.start()) == _sentence(text, match.start()) for count in numbers.fight_counts)
            and not included
        ):
            report_text(
                1,
                f"Say 'including {match[0]}'. The fight count is over all the rounds counted, not only {match[0]}.",
            )
            break
        named_keys[match] = set()
        their_games &= set(games)
        won_in = None
        if outcome is not None and named is not None:
            won_in = set()
            for candidate in rows or named.rows:
                if candidate.duel is not None:
                    winner, loser = outcome.ids(candidate)
                    won_in.update(
                        key for key, killer, victim in candidate.duel.fights if killer == winner and victim == loser
                    )
        for number in numbers_named:
            keys = [key for key in by_number.get(number, ()) if key[0] in games]
            if their_games:
                if keys and not any(key[0] in their_games for key in keys):
                    report_text(
                        15,
                        f"'{match[0]}' isn't a round of the games against {against} "
                        f"({_describe(their_games, labels)}). Name a round from those games, or the team the round "
                        "was played against.",
                    )
                    break
                keys = [key for key in keys if key[0] in their_games]
            excluded = {key: reason for key in keys if (reason := _round_exclusion(key, facts, rows, named))}
            kept = {key for key in keys if key in text_rounds and key not in excluded}
            if won_in is not None and outcome is not None:
                kept &= won_in
                if not kept and not excluded:
                    report_text(
                        1,
                        f"Replace '{match[0]}' with a round where {outcome.winner} "
                        f"won a fight against {outcome.loser}.",
                    )
                    break
            if kept:
                if numbers.times:
                    named_keys[match].update(kept)
                continue
            message = f"Replace '{match[0]}' with a supported round number from the cited result."
            if excluded:
                key, reason = next(iter(excluded.items()))
                message += f" {_excluded_reason(key, facts, reason)}"
            elif named is not None and any(key in round_times for key in keys):
                message = (
                    f"Remove '{match[0]}' from the text: the count of {named.label} is 0, so no round has it. The "
                    "round references can stay."
                )
            elif elsewhere and any(key in facts.rounds for key in keys):
                message = f"Replace '{match[0]}' with a round{elsewhere}."
            report_text(1, message)
            break

    if not claim.rounds:
        report(2, "Add a round reference from the cited result.")
    # A claim that says who won a fight links to rounds where that player won one against the other. A fight count is
    # over all the pair's rounds, so with one the claim may link to the others too, as long as one is a round won.
    outcomes = list(numbers.duel_outcomes.values()) if named is not None else []
    won_rounds = {key for outcome in outcomes for key in _rounds_won(outcome, chosen.values() or named.rows)}
    winners = " or ".join(
        dict.fromkeys(f"{outcome.winner} won a fight against {outcome.loser}" for outcome in outcomes)
    )
    if outcomes and numbers.fight_counts and won_rounds and claim.rounds:
        if not any((ref.game_id, ref.round_number) in won_rounds for ref in claim.rounds):
            report(2, f"Add a reference to a round where {winners}.")
    for ref in claim.rounds:
        key = (ref.game_id, ref.round_number)
        times = round_times.get(key)
        round_name = f"round {ref.round_number} in {_game_description(ref.game_id, labels)}"
        if outcomes and not numbers.fight_counts and key not in won_rounds:
            report(2, f"Replace the reference to {round_name} with a round where {winners}.")
        elif reason := _round_exclusion(key, facts, chosen.values(), named):
            report(2, f"Replace the reference to {round_name}. {_excluded_reason(key, facts, reason)}")
        elif times is None:
            where = elsewhere if elsewhere and key in facts.rounds else " from the cited result"
            report(2, f"Replace the reference to {round_name} with a round{where}.")
        elif ref.seconds is not None and not _close(ref.seconds, _decimals(ref.seconds), times, clock=True):
            report(2, f"Use a time from the cited result for {round_name}.")
    for match in UNNUMBERED_ROUND.finditer(text):
        report_text(1, f"Give the round number instead of '{match[0]}'.")
    if numbers.times:
        _check_text_times(claim, numbers.times, facts, text, named_keys, report_text, named, round_times)


def _check_text_times(
    claim: Claim,
    times: list[re.Match[str]],
    facts: _Evidence,
    text: str,
    named_keys: dict[re.Match[str], set[tuple[str, int]]],
    report: Report,
    named: _Named | None,
    round_times: dict[tuple[str, int], set[Number | None]],
):
    # A result can report a time outside any round, such as a median. Keep that fallback for prose without a round in
    # the clause. A round's own times are only that round's.
    ref_times = set(facts.seconds)
    if claim.rounds:
        ref_times = set(facts.free_seconds)
        for ref in claim.rounds:
            key = (ref.game_id, ref.round_number)
            if not _round_exclusion(key, facts, (), named):
                ref_times.update(round_times.get(key, ()))
    for match in times:
        value, decimals = _text_time(match)
        clock = match["minutes"] is not None
        before = TIME_THRESHOLD_BEFORE.search(text, max(0, match.start() - 30), match.start())
        if threshold := before or TIME_THRESHOLD_AFTER.match(text, match.end()):
            limits = facts.time_thresholds["lowest" if threshold["lowest"] else "highest"]
            if not _close(value, decimals, limits, clock=clock):
                phrase = text[min(threshold.start(), match.start()) : max(threshold.end(), match.end())]
                report(1, f"Replace '{phrase}' with a supported threshold from the cited result.")
            continue
        nearest = _nearest_count(text, match, named_keys)
        if nearest is not None and _clause_distance(text, match, nearest)[:2] == (0, 0):
            values = chain.from_iterable(round_times[key] for key in named_keys[nearest])
        else:
            values = ref_times
        if not _close(value, decimals, values, clock=clock):
            reason = "a supported time from the cited result"
            if _close(value, decimals, facts.seconds, clock=clock):
                reason = "a time the cited result gives for that round"
            report(1, f"Replace '{match[0]}' with {reason}.")


class _Checked(NamedTuple):
    """A claim's games, and whether it says the buy level of the rounds it is counted over."""

    games: set[str]
    says_level: bool = False


def _check_claim(
    claim: Claim,
    facts: _Evidence,
    text: str,
    gap: str | None,
    open_game_id: str,
    labels: dict,
    teams: list[tuple[re.Match[str], set[str]]],
    maps: list[re.Match[str]],
    report: Report,
    notes: dict[str, None],
    naming: _Naming | None = None,
    word_text: str | None = None,
    areas: frozenset[str] = frozenset(),
    mentions: Sequence[str] = (),
) -> _Checked:
    """Report the claim's problems, and return what the rules over the whole answer need. On a result whose rows have
    names, the naming says which rows the claim names: it names one, and its counts and rounds come from that row. The
    word text is the claim with only the names blanked out that can't be read as a word for what happened."""
    if gap:
        report(4, f"Remove the claim about '{gap}'. The data doesn't have that.")
    # Select the count rows before checking round references. Return reference problems first.
    text_problems = []

    def report_text(rule: int, reason: str):
        text_problems.append((rule, reason))

    named = None
    # Reasons about a team the cited result doesn't count, each said once.
    foreign: dict[str, None] = {}
    # The buy words that don't say which rounds the round set holds: those that say what a named row counted, and
    # those turned down here. While the claim names no row, or several, a buy level is a name the repair can use.
    counted: set[int] = set()
    if naming is not None:
        levels = {level for rows in naming.rows.values() for row in rows for level in row.levels} or naming.levels
        if len(naming.rows) == 1:
            ((names, rows),) = naming.rows.items()
            named = _Named(rows[0].label or " and ".join(names), frozenset(rows))
        elif naming.rows:
            row_labels = " / ".join(
                dict.fromkeys(rows[0].label or " and ".join(names) for names, rows in naming.rows.items())
            )
            report_text(1, f"Give one count per claim. This claim names {row_labels}: split it into a claim for each.")
        else:
            hint = " A buy level names a row when the team it is about comes before it in the sentence."
            report_text(
                1,
                f"Say which count this claim gives, with all of its names from the cited result, such as "
                f"{naming.examples}.{hint if naming.levels else ''}",
            )
        for word in naming.buys:
            if word.describes_round_set:
                continue
            reason = None
            if naming.levels and word.faced is not None:
                reason = (
                    f"'{word.faced}' says what the other team bought. Name that team as the one that bought it, and "
                    "cite a result that counts its buys."
                )
            elif naming.levels:
                reason = naming.buy_problem(word.match[0], word.unnamed, word.team)
                if reason is None and word.beside is not None:
                    beside, team = word.beside
                    reason = naming.buy_problem(word.match[0], beside[0] if team is None else None, team) or (
                        f"Name the team whose '{word.match[0]}' this is right before it. {team} comes before it only "
                        "as a team faced or compared with."
                    )
            if reason is not None:
                counted.add(word.match.start())
                foreign[reason] = None
            elif word.level in levels:
                counted.add(word.match.start())
        if naming.levels:
            subjects = " and ".join(sorted(naming.subjects))
            for words, team in naming.compared:
                if team not in naming.subjects:
                    foreign[
                        f"Remove '{words}': the cited result counts the buys of {subjects} only, so it can't compare "
                        "them with another team's."
                    ] = None
            for mention in naming.outsiders:
                foreign[naming.outsider_message(mention)] = None
            for word, team in naming.talk:
                if reason := naming.buy_problem(word, None, team):
                    foreign[reason] = None
        for reason in foreign:
            report_text(1, reason)

    vague = list(dict.fromkeys(match[0] for match in VAGUE_AMOUNTS.finditer(text)))
    for word in vague:
        report_text(1, f"Replace '{word}' with a count from the cited result, such as 5 of 12 rounds.")
    original = claim.text.translate(QUOTES)
    duel_outcomes = _duel_outcomes(original, text, named) if facts.tool == "duels" else {}
    # A claim with a fight result says nothing else, so no other sentence can name a round, a time or a result the row
    # doesn't back: "Fern beat Kite 2 times. Round 1", "...; and the round".
    if duel_outcomes:
        starts = [0, *(end.end() for end in SENTENCE_BREAK.finditer(text))]
        stops = [*(end.start() for end in SENTENCE_BREAK.finditer(text)), len(text)]
        for sentence, (start, stop) in enumerate(zip(starts, stops, strict=True)):
            if sentence not in duel_outcomes and _blank(FEW_ROUNDS, original[start:stop]).strip(" ,"):
                report_text(
                    1,
                    "Say only the fight result in this claim, one per sentence, as in 'Fern won 2 of 3 fights against "
                    "Kite, including round 2'. Give other facts in a claim of their own.",
                )
                break
    fight_beats = {outcome.verb.start() for outcome in duel_outcomes.values() if outcome.verb[0] == "beat"}
    if causes := _cause_words(text, fight_beats):
        report(5, f"Remove the words of cause or promise found here ({', '.join(causes)}).")
    numbers = _ClaimNumbers.check(
        text, facts, _dates(facts.game_ids, labels), report_text, named, original, duel_outcomes
    )
    # Words for what happened are read with every name blanked out but one that is such a word, as a player called
    # "won" would be, so a name can't hide one.
    scanned = text if word_text is None else word_text
    for sentence, outcome in duel_outcomes.items():
        start, end = outcome.verb.span()
        scanned = scanned[:start] + " " * (end - start) + scanned[end:]
        if not any(
            _sentence(text, match.start()) == sentence for match in chain(numbers.fight_counts, numbers.round_words)
        ):
            report_text(1, f"Give {outcome.winner}'s fight count or a round where they won a fight.")
    for match in numbers.fight_counts:
        if match.re is FIGHT_COUNT and match["unit"].lower().startswith("kill"):
            start, end = match.span("unit")
            scanned = scanned[:start] + " " * (end - start) + scanned[end:]
    # A place name says where, not what happened: "B Wall" is no ability, and "A Drop in round 2" drops no round.
    if facts.tool in HEAT_TOOLS:
        scanned = _blank(_areas_pattern(_heat_areas(facts)), scanned)
    heat_text = scanned
    if facts.tool == "count_kills":
        # A round, game or map that no word such as "in" or "of" ties to the count reads as one they won or lost:
        # "won a fight and the round", "got a kill, the round too", "won a fight and round 2". "In that round", "of
        # those rounds", "including round 2" and "rounds 1 and 2" say when.
        # A numbered round, the open game or a map reads that way only after a joining word, unless a round comes
        # right before it: "round 1 and round 2". "The second round" and "this game" are read with them.
        untied = _blank(THIS_GAME, _blank(ROUND, _blank(FEW_ROUNDS, scanned)))
        joined = [
            match
            for match in UNTIED_SCOPE.finditer(untied)
            if not re.search(rf"(?<![\w'-])(?:{WHEN_WORDS})\s+$", untied[: match.start()], re.IGNORECASE)
        ]
        round_ends = {match.end() for match in ROUND.finditer(scanned)}
        # The claim's own words, the same length as the scanned text, so a name such as Fern stays between "Round 2,"
        # and "also got a kill".
        original = claim.text.translate(QUOTES)
        scopes = chain(ROUND.finditer(scanned), THIS_GAME.finditer(scanned), maps)
        joined += [
            match
            for match in scopes
            if (
                (joiner := JOINED_BEFORE.search(scanned, 0, match.start()))
                and (match.re is not ROUND or len(scanned[: joiner.start()].rstrip(" ,")) not in round_ends)
            )
            or (
                JOINED_AFTER.match(original, match.end())
                and match[0].casefold() != "today"
                and not re.search(
                    rf"(?<![\w'-])(?:{WHEN_WORDS})\s+(?:(?:the|that|this)\s+)?$", original[: match.start()], re.I
                )
            )
        ]
        for match in joined:
            report_text(1, f"Remove '{match[0]}'. The cited result counts {facts.unit}, not who won a round or game.")
        # The Heatmap's deaths include self-kills and teamkills (D-031), which are no fights lost.
        if facts.unit == "deaths" and (fight := HEAT_FIGHT_LOST.search(scanned)):
            report_text(
                1,
                f"Say died or deaths instead of '{fight[0]}'. A death on the Heatmap can be a self-kill or a teamkill, "
                "which is no lost fight.",
            )
        for pattern in (HEAT_FIGHT_WON, HEAT_FIGHT_LOST):
            scanned = _blank(pattern, scanned)
    if (not_counted := NOT_COUNTED.get(facts.tool)) is not None:
        pattern, reason = not_counted
        if found := list(dict.fromkeys(match[0] for match in pattern.finditer(scanned))):
            report_text(1, f"Remove {', '.join(f"'{word}'" for word in found)}. {reason}")
    if facts.tool == "economy" and (gun := NAMED_GUN.search(scanned)):
        report_text(1, f"Remove '{gun[0]}'. The cited result counts each round's buy level. Use weapon_use for guns.")
    if facts.tool == "duels":
        _check_duel_words(scanned, report_text)
    _check_heat_words(text, heat_text, facts, areas, named, mentions, teams, report_text)
    # A Count result counts what happened. "Cloud9 didn't play an eco in round 2" names a round its row counted, and
    # "didn't play an eco in 1 of 2 rounds" turns the count around. "They did not hold B at all, 0 of 12 rounds" is a
    # count of 0, which backs only the sentence it is in, and names no round, not even as "that round".
    if not facts.is_find and (negations := _negations(scanned)):
        zero = (
            bool(numbers.pairs)
            and all(_number(pair[1]) == 0 for pair in numbers.pairs)
            and not numbers.kinds & {"round", "ordinal", "time", "percentage"}
            and ONE_ROUND.search(text) is None
        )
        zero_sentences = {_sentence(text, pair.start()) for pair in numbers.pairs} if zero else set()
        if unbacked := [negation for negation in negations if _sentence(text, negation.start()) not in zero_sentences]:
            said = dict.fromkeys(negation[0] for negation in unbacked)
            report_text(
                1,
                f"Remove {', '.join(f"'{word}'" for word in said)} and say what happened, as the cited result "
                "counts it. To say that something never happened, give a count of 0, such as 0 of 12 rounds, and "
                "name no round.",
            )
    if naming is not None and naming.levels:
        # A count says how often the team named before it did something, "Team Liquid forced in 1 of 2 rounds", or
        # each team of a list did: "Cloud9 and Team Liquid forced in 1 of 2 rounds".
        for pair in numbers.pairs:
            for words, team in naming.teams_of(pair):
                if team is None:
                    if (reason := naming.unnamed_message(words[0])) not in foreign:
                        foreign[reason] = None
                        report_text(1, reason)
                elif team not in naming.subjects:
                    report_text(
                        1,
                        f"'{pair[0]}' is about {team}, and the cited result doesn't count {team}'s buys. Cite one "
                        "that does.",
                    )
    numbers.maps = maps
    cited = {ref.game_id for ref in claim.rounds}
    games, chosen = _claim_sample(numbers, facts, text, cited, open_game_id, labels, teams, report_text, notes)
    if facts.tool in HEAT_TOOLS and facts.named:
        candidates = named.rows if named is not None else facts.named
        rows = list(chosen.values()) or [row for row in candidates if row.games == cited] or candidates
        _check_heat_agents(facts, rows, mentions, claim.text.translate(QUOTES), report_text)
    opponents = _round_opponents(text, numbers.round_words, teams, facts, chosen)
    _check_rounds(claim, facts, text, numbers, chosen, cited, labels, report, report_text, named, opponents)
    for rule, reason in text_problems:
        report(rule, reason)
    if chosen:
        # The round references show the rounds behind the claim's counts.
        for game_id in sorted(cited - games):
            game = _game_description(game_id, labels)
            report(2, f"Use round references from the games the count covers, not from {game}.")
    # A claim on a Count result gives the count, or is about the round it names: "They held B in 2 games" or "they
    # hold B on defense" doesn't say how often. So does a claim on a Find result that says how a team plays ("They
    # stack B"); one that states a fact about its round or game ("In this game, Kite played Jett") needn't. A count
    # word or a vague amount has had its problem already.
    gives_count = numbers.kinds & COUNTED_KINDS or vague or _count_words(text)
    describes_play = not facts.is_find or HABIT_STATEMENT.search(text)
    if (habit := PRESENT_HABIT.search(text)) and not (
        numbers.kinds & {"pair", "percentage"} or vague or _count_words(text)
    ):
        report(
            3,
            f"Give the count from the cited result, such as 5 of 12 rounds, or say what happened in the round, such as "
            f"'they stacked B in round 4': '{habit[0]}' says what they usually do.",
        )
    elif describes_play and not (gives_count or ONE_ROUND.search(text)):
        report(
            3,
            "Give the count from the cited result, such as 5 of 12 rounds, or name the round the claim is about, "
            "such as round 4.",
        )
    _scope_problems(text, numbers, chosen, cited, open_game_id, labels, teams, facts, report)
    says_level = False
    if (round_set := facts.round_set) is not None:
        counts = [*numbers.pairs, *(match for match, _ in numbers.percentage_frames)]
        # A count of buys reads "against an eco" itself: see _read_names.
        own_buys = naming is None or not naming.levels
        if _counts_the_other_team(facts):
            own_buys = False
            # A count of the other team. The round set's buy level is what its own team bought, except for a pistol
            # round, which both teams play.
            level = round_set.buy_level
            if level not in (None, "pistol") and (words := BUY_LEVEL_WORDS[level].search(text)):
                label = round_set.team_label
                report(14, f"Remove '{words[0]}': it says what {label} bought, not the team this counts.")
            if round_set.side is not None:
                # A side word says the counted team's side, the other one.
                side = "defender" if round_set.side == "attacker" else "attacker"
                played = "attack" if side == "attacker" else "defense"
                round_set = round_set.model_copy(
                    update={"side": side, "definition": f"{round_set.definition}, so the counted team was on {played}"}
                )
        for problem in _definition_problems(text, round_set, counted, counts, own_buys=own_buys):
            report(14, problem)
        if (level := _set_level(round_set)) is not None:
            says_level = next(_round_levels(text, level, counted, counts), None) is not None
    if games - {open_game_id}:
        # A game where the count found nothing has no round to cite. A count of 0 cites any round it was counted over.
        found_elsewhere = [
            (row.games, {game_id for game_id, _ in row.counted}) for row in chosen.values() if row.count is not None
        ]
        missing = {
            game_id
            for game_id in games - cited
            if not any(game_id in over and game_id not in found for over, found in found_elsewhere)
        }
        if missing:
            descriptions = [_game_description(game_id, labels) for game_id in sorted(missing)]
            report(15, f"Add a round reference from each missing game ({' / '.join(descriptions)}).")
        if (round_set := facts.round_set) is not None:
            if round_set.side is None:
                report(14, "Use a round set with one side for a claim about other games.")
            # What the economy tool counts is the buy level itself, so its rounds aren't picked by one. Rounds like the
            # open one are picked for that instead.
            if (
                round_set.buy_level is None
                and round_set.pistol is not True
                and round_set.like is None
                and facts.tool != "economy"
            ):
                report(14, "Use a round set with one buy level or only pistol rounds for a claim about other games.")
        elif not facts.is_find:
            report(14, "Count over a round set with one side and one buy level for a claim about other games.")
    return _Checked(games, says_level)


def _counts_the_other_team(facts: _Evidence) -> bool:
    """Whether a count is of the team the round set's own team played against."""
    label = facts.round_set.team_label if facts.round_set is not None else None
    if not label or not facts.counted_teams or facts.tool not in HEAT_TOOLS | FIXED_SENTENCE_TOOLS:
        return False
    # With another team of the same name, the label and the count's team names give the id too.
    own = _id_key(label) if ID_SUFFIX.search(label) else _team_key(label)
    return own is not None and own not in facts.counted_teams


def _set_level(round_set: RoundSet) -> str | None:
    return "pistol" if round_set.pistol or round_set.buy_level == "pistol" else round_set.buy_level


def _definition(facts: _Evidence) -> tuple[tuple | None, str] | None:
    """The side and buy level a claim's rounds were picked by, and how the round set says them. None for a game set
    or a coverage result, which count nothing."""
    if (round_set := facts.round_set) is not None:
        return (round_set.side, _set_level(round_set), round_set.pistol is False), round_set.definition
    return None if facts.is_find else (None, "a count with no round set")


def _team_games(round_set: RoundSet) -> tuple[frozenset[str | None], str | None]:
    """The games a round set looked for its rounds in, and the team they are about. Two game sets can hold the same
    games, and a game without the team adds nothing."""
    searched = {ref.game_id for ref in round_set.rounds}
    searched |= {ref.game_id for ref in round_set.excluded_rounds if ref.reason != TEAM_NOT_IN_GAME}
    searched |= {game.label.game_id for game in round_set.unavailable_games if game.reason != TEAM_NOT_IN_GAME}
    return frozenset(searched), round_set.team_id


def _compared_buy_levels(counted: Sequence[_Evidence], comparisons: Iterable[Comparison], evidence: dict) -> bool:
    """Whether the claims set buy levels against each other only as `compare` did (D-048): one team on one side, in the
    same games. An answer with more than one team or set of games counts each of them at the same levels."""
    compared = defaultdict(set)
    for comparison in comparisons:
        first, second = (evidence[count.name] for count in (comparison.first, comparison.second))
        if None in (first.round_set, second.round_set):
            continue
        if (scope := _team_games(first.round_set)) == _team_games(second.round_set):
            compared[scope].add(frozenset({_definition(first)[0], _definition(second)[0]}))
    levels = defaultdict(set)
    for facts in counted:
        if facts.round_set is None or _counts_the_other_team(facts):
            return False
        levels[_team_games(facts.round_set)].add(_definition(facts)[0])
    return (
        len({facts.round_set.side for facts in counted}) == 1
        and len({frozenset(found) for found in levels.values()}) == 1
        and all(
            frozenset(pair) in compared[scope] for scope, found in levels.items() for pair in combinations(found, 2)
        )
    )


# Agent names that are also everyday verbs. At the start of a sentence and followed by an object or "back", the word
# gives an order: "Fade back after the Cloudburst", "Breach the B Main choke". Followed by anything else it names the
# agent: "Fade drones B Main", "Breach's flash", "Fade on B".
VERB_AGENTS = frozenset({"breach", "deadlock", "fade", "harbor", "hush", "raze", "veto", "waylay"})
ORDER_OBJECT = re.compile(r"\s+(?:the|a|an|their|them|it|this|that|these|those|back|out|away|off|through|past|into)\b")


def _gives_an_order(text: str, match: re.Match[str]) -> bool:
    before = text[: match.start()].rstrip()
    return (
        name_key(match[0]) in VERB_AGENTS
        and (not before or before[-1] in ".!?;:")
        and ORDER_OBJECT.match(text, match.end()) is not None
    )


def _ability_lists(results: Sequence[BaseModel]) -> dict[str, dict[str, AbilityText]]:
    """The abilities `agent_abilities` described for each agent in this question. Names are matched by their key."""
    return {
        name_key(kit.agent): {
            name_key(ability.name): ability for ability in kit.abilities if ability.description is not None
        }
        for result in results
        if isinstance(result, AgentAbilities)
        for kit in result.agents
    }


@cache
def _ability_names() -> re.Pattern[str]:
    """Ability names as the results write them or with only the first letter a capital, such as "Double tap". In "double
    tap the defuse key" it is no name."""
    names = ability_names()
    return _names_pattern(names | {name.capitalize() for name in names}, case=True)


def _numbers(text: str) -> list[str]:
    """The numbers and count words in text that may hold none. "ZERO/point" and "Double tap" are names."""
    text = _blank(_ability_names(), text)
    # "\u00bd" and "\u2461" are numbers that the patterns, which read digits, don't see.
    symbols = [char for char in text if char.isnumeric() and not char.isdecimal()]
    return [*(match[0] for _, match in _tokenize(text)), *(word[0] for word in _count_words(text)), *symbols]


# Who an ability reaches, as Riot's texts say it: "flashing all players looking at it", "damage to every enemy inside".
# That counts no rounds, but what those players do does: "all defenders hold B", "after the flash every enemy peeks",
# "they pull all players off A". So it must come right after what the ability does to them.
REACHED = _whole(
    r"(?<!\bthe\s)(?<!\bthe\sfirst\s)(?<!\bthey\s)"
    r"(to|on|of|(?:flash|blind|nearsight|concuss|stun|daz|deafen|slow|hinder|delay|detain|hold|trap|tether|suppress|disabl|"
    r"pull|push|drag|flush|knock|launch|lift|levitat|forc|damag|burn|hurt|weaken|punish|decay|hit|catch|block|reveal|scan|"
    r"locat|detect|mark|tag|snapshot|chas|heal|boost|buff|protect|speed|mak|leav|giv|grant)"
    r"(?:e?s?|\w?ing)(?:\s+(?:up|down|back|out|off|away))?)"
    r"\s+(?:all|every|each)\s+(?:of\s+)?"
    r"(?:(?:the|their|your|our|nearby|visible|living|hidden|affected|remaining|enemy|opposing)\s+){0,2}"
    r"(?:players?|agents?|targets?|enemy|enemies|opponents?|defenders?|attackers?|teammates?|ally|allies)"
)


# Riot's text of Paint Shells: "creating sub-munitions, each also dealing damage to all players". It counts no rounds.
EACH_DEALS_DAMAGE = _whole(r"each(?=\s+(?:also\s+)?deal(?:s|ing)?\s+(?:\w+\s+)?damage\b)")


# An option with an agent the team didn't play in this game is one more option, never the better pick.
RANKS = _whole(
    r"better|best|stronger|strongest|superior|improv(?:e|es|ed|ing|ement)|upgrades?|prefer(?:s|red|able)?|should|"
    r"must|ideal|perfect|optimal|more\s+\w+\s+than|(?:great|good|right|smart|strong)\s+(?:choice|pick|option|fit|call)"
)


def _check_effects(
    option: Option,
    original: str,
    abilities: dict[str, dict[str, AbilityText]],
    people: tuple[re.Pattern[str], ...],
    agent_names: re.Pattern[str],
    report: Report,
):
    """An option's line says only what Riot's text says the ability does, or that of another ability it names, or of any
    ability of another agent it names. An option without its ability's text is turned down by `_check_option`."""
    own = agent_name(option.agent)
    if (ability := abilities.get(name_key(own), {}).get(name_key(option.ability))) is None:
        return
    named = [match[0] for match in _ability_names().finditer(original)]
    if {"blaze", "hothands"} & set(map(name_key, [ability.name, *named])):
        named.append("Inner Fire")  # Riot says in Phoenix's passive that his own fire heals him.
    others = {agent_name(match[0]) for match in agent_names.finditer(original)} - {own}
    line = _blank(_areas_pattern(_place_names()), original)
    for who in people:
        line = who.sub("them", line)
    if claims := unbacked(line, [ability.description, *riots_texts(named, others)]):
        report(
            5,
            f"agent_abilities doesn't say {', '.join(f"'{claim}'" for claim in claims)} for {ability.name}. "
            f"Say only what it says, without its numbers or 'will': {ability.description}",
        )


def _check_option(
    option: Option,
    text: str,
    mentioned_agents: Iterable[str],
    players: dict[str, list[PlayerAgent]],
    abilities: dict[str, dict[str, AbilityText]],
    open_game_id: str,
    coach_team_id: str,
    report: Report,
):
    # Only the players go: "double flash" is a play, and "double" alone would be a number.
    without = EACH_DEALS_DAMAGE.sub("", REACHED.sub(r"\1", text))
    if amounts := [*_numbers(without), *(match[0] for match in VAGUE_AMOUNTS.finditer(text))]:
        report(5, f"Remove the numbers and count words found here ({', '.join(dict.fromkeys(amounts))}).")
    if causes := _cause_words(text):
        report(5, f"Remove the words of cause or promise found here ({', '.join(causes)}).")
    if option.game_id is not None and (rank := RANKS.search(text)):
        report(5, f"Remove '{rank[0]}'. Say what the ability can do, not that this agent is a better pick.")

    if open_game_id not in players:
        report(5, "The agents in the open game aren't known. Run find_games for the open game.")
    if option.game_id is not None and option.game_id not in players:
        report(5, f"'{option.game_id}' isn't a game from find_games. Name one from find_games, or leave the game out.")
    own_players = [player for player in players.get(open_game_id, []) if player.team_id == coach_team_id]
    own_ids = {player.player_id for player in own_players if player.player_id is not None}
    # The coach's team's agents in the open game, and those one of their players played in the game the option names.
    # When the option names the player too, only that player's count.
    named = players.get(option.game_id, []) if option.game_id is not None else []
    if option.player_id is not None:
        named = [player for player in named if player.player_id == option.player_id in own_ids]
    game_players = [*own_players, *named]
    eligible = {
        name_key(agent_name(player.agent))
        for player in game_players
        if player.agent and (player.team_id == coach_team_id or player.player_id in own_ids)
    }
    agents = {name_key(agent_name(agent)): agent_name(agent) for agent in (option.agent, *mentioned_agents)}
    for key, agent in agents.items():
        if key in eligible:
            continue
        if option.game_id is not None:
            report(5, f"Name a game from find_games where one of the coach's players played {agent}.")
        elif open_game_id in players:
            report(5, f"Use an agent from the open game or name a game where the coach's team played {agent}.")

    own = name_key(agent_name(option.agent))
    if own in eligible:
        agent = agents[own]
        if (described := abilities.get(own)) is None:
            report(5, f"Run agent_abilities for {agent} and take the option from what it says an ability does.")
        elif not described:
            report(5, f"What {agent}'s abilities do isn't known. Use another agent.")
        elif name_key(option.ability) not in described:
            known = ", ".join(ability.name for ability in described.values())
            report(
                5, f"'{option.ability}' isn't an ability agent_abilities describes for {agent}. Use one of: {known}."
            )


# Each piece consumes its own words. Only these pieces can follow the caster and ability.
_ABILITY_SIDE = r"(?:attack(?:ing)?|offen[cs]e|offensive|defen[cs]e|defending|defensive)"
_ABILITY_ROUNDS = rf"(?:{_ABILITY_SIDE}\s+)?(?:{BUY_WORDS}\s+)?rounds?"
_ABILITY_PAIR = _whole(rf"in\s+({NUM})\s+(?:out\s+of|of)\s+({NUM})\s+(?:known\s+)?{_ABILITY_ROUNDS}")
_ABILITY_ROUND_SCOPE = _whole(rf"(?:on|in)\s+(?={_ABILITY_SIDE}\b|{BUY_WORDS}\b){_ABILITY_ROUNDS}")
# The bare words that SIDE_WORDS reads, so the side is checked: it doesn't read "on the offensive".
_ABILITY_SIDE_SCOPE = _whole(r"on\s+(?:the\s+)?(?:attack|offen[cs]e|defen[cs]e)")
# No other word between "other" and "games": OTHER_GAMES lets "in their other lost games" through for the other counts.
_ABILITY_GAME_SCOPE = _whole(
    rf"in\s+(?:{THIS_GAME.pattern}|(?:(?:the|their|its|his|her)\s+)?"
    r"(?:other|previous|past|earlier|prior|older)\s+(?:games?|match|matches))"
)
_ABILITY_DATE = _whole(rf"on\s+(?:the\s+)?{DATE.pattern}")
_ABILITY_GAMES = _whole(rf"across\s+({NUM})\s+games?")
_ABILITY_VERB = re.compile(r"used\s+(?:(?:the|his|her|their|its|a|an)\s+)?", re.I)
_ABILITY_TEAM_JOIN = re.compile(r"\s*,\s*(?:and\s+)?|\s+and\s+", re.I)
_ABILITY_FEW = re.compile(r"(?:[.,]\s*|\s+)only\s+a\s+few\s+rounds\.?\s*$", re.I)
_ABILITY_INCLUDE = _whole(rf"including\s+(?:the\s+)?{ROUND.pattern}")
_ABILITY_ROUND_LINK = re.compile(rf"\s*(?:,\s*(?:and\s+)?|and\s+)(?:the\s+)?{ROUND.pattern}", re.I)


def _count_literal(value: str) -> re.Pattern[str]:
    return re.compile(re.escape(value.translate(QUOTES)) + r"(?![\w'-])", re.I)


@dataclass
class _CountSentence:
    rest: str
    row: _CountRow
    maps: list[re.Match[str]] = field(default_factory=list)
    date: re.Match[str] | None = None
    teams: list[tuple[re.Match[str], set[str]]] = field(default_factory=list)


def _ability_alias(row: _CountRow, facts: _Evidence) -> str | None:
    """The player or agent in brackets that says whose count it is. A name two players share doesn't."""
    alias = row.ability_alias
    return alias if alias and len(facts.ids_by_name.get(alias.strip().casefold(), ())) < 2 else None


def _count_sentence(
    original: str,
    row: _CountRow,
    facts: _Evidence,
    map_names: re.Pattern[str],
    team_names: re.Pattern[str],
    team_spellings: dict[str, set[str]],
) -> tuple[_CountSentence | None, int, str]:
    def fail(reason: str):
        return None, offset, reason

    # Keep offsets for the shared count, round and scope checks.
    text = original.rstrip()
    end = few.start() if (few := _ABILITY_FEW.search(text)) else len(text)
    if end and text[end - 1] == ".":
        end -= 1
    sentence = _CountSentence(original, row)
    alias = _ability_alias(row, facts)
    blanks = []
    seen = set()
    offset = 0

    def take(pattern: re.Pattern[str]):
        return pattern.match(text, offset, end)

    def literal(words: str):
        return take(_count_literal(words))

    def space():
        return take(re.compile(r"\s+"))

    def piece(key: str, match: re.Match[str], blank: bool = False):
        nonlocal offset
        seen.add(key)
        offset = match.end()
        if blank:
            blanks.append(match.span())

    def scope():
        nonlocal offset
        for part, pattern in HEAT_PARTS.items():
            if "part" not in seen and (match := take(pattern)) and part == facts.part:
                piece("part", match, True)
                return True
        for key, pattern in (
            ("round scope", _ABILITY_ROUND_SCOPE),
            ("round scope", _ABILITY_SIDE_SCOPE),
            ("game scope", _ABILITY_GAME_SCOPE),
            ("date", _ABILITY_DATE),
        ):
            if key not in seen and (match := take(pattern)):
                piece(key, match)
                if key == "date":
                    sentence.date = DATE.search(match[0])
                return True
        if "map" not in seen and (on_map := take(re.compile(r"(?:on|in)\s+(?:the\s+map\s+)?", re.I))):
            if match := map_names.match(text, on_map.end(), end):
                sentence.maps.append(match)
                piece("map", match, True)
                return True
        return False

    pair_claim = facts.tool == "ability_order"
    spike_claim = facts.tool == "spike"
    action_claim = facts.tool in ACTION_SENTENCE_TOOLS
    area_word = "at" if spike_claim else "from"
    name_problem = (
        "Name the team and the two abilities as the cited result writes them"
        if pair_claim
        else "Name the caster and one ability from the cited result"
    )
    if action_claim:
        name_problem = f"Name the team or player and say '{row.names[1]}'"
    if leading := space():
        offset = leading.end()
    start = offset
    while not literal(row.names[0]):
        if not scope() or not (join := take(re.compile(r"(?:\s*,\s*|\s+)"))):
            return None, start, name_problem
        offset = join.end()
    subject = literal(row.names[0])
    piece("subject", subject, True)
    if bracket := take(re.compile(r"\s+\(([^()]+)\)")):
        if action_claim:
            return fail("Use the team or player's name as the cited result writes it, without a name in brackets")
        if pair_claim:
            return fail("Name the team without a player or agent in brackets")
        if row.ability_alias is None or bracket[1].casefold() != row.ability_alias.casefold():
            return fail("The name in brackets must match the same player or agent in every game of the count")
        if alias is None:
            return fail("Two players of these games share the name in brackets, so name the opponent instead")
        piece("alias", bracket, True)
    if not (join := space()):
        return fail(name_problem if pair_claim or action_claim else "Say that the caster used the ability")
    offset = join.end()
    if not action_claim:
        if not (verb := take(re.compile(r"used\s+", re.I) if pair_claim else _ABILITY_VERB)):
            return fail(
                "Say that the team 'used' both abilities"
                if pair_claim
                else "Say that the caster 'used' the ability, even for a count of 0"
            )
        offset = verb.end()
        # An ability can itself start with an article. Try the verb without that article too.
        ability = literal(row.names[1])
        if ability is None and (article := re.search(r"\b(?:the|his|her|their|its|a|an)\s+$", verb[0], re.I)):
            offset = verb.start() + article.start()
            ability = literal(row.names[1])
        if ability is None:
            return fail(name_problem if pair_claim else "Give the ability's name as the cited result writes it")
    else:
        ability = literal(row.names[1])
        if ability is None:
            return fail(name_problem)
    piece("action", ability, True)
    pair = None

    while offset < end:
        if not (join := take(re.compile(r"(?:\s*,\s*|\s+)"))):
            action = {"spike": "spike action", "weapon_use": "gun use"}.get(facts.tool, "ability use")
            return fail(f"Keep the {action} and its count in one sentence")
        offset = join.end()
        if offset == end:
            return fail("End the sentence after the last detail")
        if row.action_time and "time" not in seen and (match := literal(row.action_time)):
            piece("time", match, True)
            continue
        if "count" not in seen and (match := take(_ABILITY_PAIR)):
            pair = match
            piece("count", match)
            if facts.spike_action == "defuse":
                planted = take(re.compile(r"\s+with\s+a\s+plant\b", re.I))
                if planted is None:
                    return fail("Say 'with a plant' right after the rounds of a defuse count")
                piece("with a plant", planted, True)
            continue
        if "games" not in seen and (match := take(_ABILITY_GAMES)):
            piece("games", match)
            continue
        if "rounds" not in seen and (match := take(_ABILITY_INCLUDE)):
            piece("rounds", match)
            while match := take(_ABILITY_ROUND_LINK):
                offset = match.end()
            continue
        if scope():
            continue
        if TIME_BAND.match(text, offset, end) or re.match(
            r"(?:between\b|(?:at|from|in|for|within)\s+\d)", text[offset:end], re.I
        ):
            return fail("Use the row's exact time text" if row.action_time else "Remove the time detail")
        places = r"at" if spike_claim else r"(?:from|in|at|facing)"
        if marker := take(re.compile(rf"{places}\s+", re.I)):
            role = "facing" if marker[0].strip().lower() == "facing" else "area"
            place = row.ability_facing if role == "facing" else row.area
            offset = marker.end()
            if place is None:
                return fail(f"Remove the {role} detail that this row does not give")
            if spike_claim and "count" in seen:
                # "In 1 of 1 defense round with a plant at B Site" says where the plant was, not the defuse.
                return fail(f"Say 'at {place}' before the count, right after '{row.names[1]}'")
            if role not in seen and (match := literal(place)):
                blanks.append((marker.start(), match.end()))
                piece(role, match)
                continue
            return fail(f"Say {'facing' if role == 'facing' else area_word} {place} for this row")
        if "opponent" not in seen and (opening := take(re.compile(r"against\s+", re.I))):
            while match := team_names.match(text, opening.end(), end):
                suffix = ID_AFTER.match(text, match.end(), end)
                key = _id_key(f"{match[0]} {suffix[0]}") if suffix else _team_key(match[0])
                if key in facts.counted_teams or (
                    (suffix or facts.opponents is not None) and key not in (facts.opponents or {})
                ):
                    return fail("Name an opponent of the counted team")
                sentence.teams.append((match, team_spellings[match[0]]))
                offset = suffix.end() if suffix else match.end()
                blanks.append((match.start(), offset))
                seen.add("opponent")
                # "Against Team Liquid and Sentinels" names the opponents of a count over several games.
                if (more := take(_ABILITY_TEAM_JOIN)) is None:
                    break
                opening = more
            if "opponent" in seen:
                continue
        if spike_claim:
            return fail("Keep only the spike action, its recorded place and time, and the rounds it was counted over")
        if action_claim:
            return fail("Keep only who had the gun or got a kill with it, and the rounds counted")
        return fail(
            "Keep only the team, the two abilities with their order and seconds, and the rounds counted"
            if pair_claim
            else "Keep only the counted ability use, its recorded places, its time and the rounds it was counted over"
        )

    if row.ability_both_teams and not seen & {"alias", "opponent"}:
        player = f"the player in brackets, as in '{row.names[0]} ({alias})', or " if alias else ""
        return fail(f"Both teams played {row.names[0]}, so name {player}the opponent")
    if row.area and "area" not in seen:
        return fail(f"Add '{area_word} {row.area}' to name the area counted")
    if row.ability_facing and "facing" not in seen:
        return fail(f"Add 'facing {row.ability_facing}' to name the direction counted")
    if facts.part and "part" not in seen:
        return fail(f"Add '{HEAT_PART_NAMES[facts.part]}' to name the part of the round counted")
    if pair is None:
        suffix = " with a plant" if facts.spike_action == "defuse" else ""
        return fail(f"Give the count in the form 'in 5 of 12 rounds{suffix}'")
    if row.count is None:
        return fail("No round could be counted for that row")
    if (_number(pair[1]), _number(pair[2])) != (row.count, row.rounds):
        return fail("Give the round count of the named row")

    for start, stop in sorted(blanks, reverse=True):
        sentence.rest = sentence.rest[:start] + " " * (stop - start) + sentence.rest[stop:]
    return sentence, offset, ""


def _count_example(row: _CountRow | None, facts: _Evidence) -> str:
    if row is None or row.count is None:
        return ""
    alias = _ability_alias(row, facts)
    if row.ability_both_teams and not alias:
        return ""
    subject, ability, *_ = row.names
    if row.ability_both_teams:
        subject += f" ({alias})"
    spike_claim = facts.tool == "spike"
    area_word = "at" if spike_claim else "from"
    area = f" {area_word} {row.area}" if row.area else ""
    facing = f", facing {row.ability_facing}," if row.ability_facing else ""
    part = f" {HEAT_PART_NAMES[facts.part]}" if facts.part else ""
    rounds = "round" if row.rounds == 1 else "rounds"
    games = f" across {len(row.games)} games" if len(row.games) > 1 else ""
    few = " Only a few rounds." if row.rounds < MIN_ROUNDS else ""
    action = ability if facts.tool in ACTION_SENTENCE_TOOLS else f"used {ability}"
    suffix = " with a plant" if facts.spike_action == "defuse" else ""
    sentence = f"{subject} {action}{area}{facing}{part} in {row.count} of {row.rounds} {rounds}{suffix}{games}.{few}"
    return f" For example, '{sentence}'"


def _check_fixed_count_claim(
    claim: Claim,
    facts: _Evidence,
    original: str,
    open_game_id: str,
    labels: dict,
    map_names: re.Pattern[str],
    team_names: re.Pattern[str],
    team_spellings: dict[str, set[str]],
    report: Report,
    notes: dict[str, None],
) -> _Checked:
    matches = defaultdict(list)
    kind = ACTION_SENTENCE_TOOLS.get(facts.tool, "ability")
    best = (-1, f"The cited result has no {kind} count that can back a claim", None)
    rows = list(dict.fromkeys(facts.named))
    if facts.tool == "weapon_use":
        # Show the row of the gun the claim names when the claim's wording fits none.
        words = set(re.findall(r"\w+", original.lower()))
        rows.sort(key=lambda row: -len(words.intersection(re.findall(r"\w+", row.names[1].lower()))))
    for row in rows:
        parsed, offset, reason = _count_sentence(original, row, facts, map_names, team_names, team_spellings)
        if parsed is not None:
            matches[row.names[:2], row.area, row.ability_facing].append(parsed)
        elif offset > best[0]:
            best = (offset, reason, row)
    example = (
        best[2]
        if best[2] is not None and best[2].count is not None
        else next((row for row in rows if row.count is not None), None)
    )
    if len(matches) != 1:
        reason = (
            (
                "Name one pair of abilities in the sentence"
                if facts.tool == "ability_order"
                else f"Name one {kind} count in the sentence"
            )
            if matches
            else best[1]
        )
        report(1, f"{reason}.{_count_example(example, facts)}")
        return _Checked(set())
    (candidates,) = matches.values()

    def names_every_game(sentence: _CountSentence) -> bool:
        return all(
            (sentence.date is None or _shown_date(sentence.date, _dates([game_id], labels)))
            and all(_has_map(match[0], labels, [game_id]) for match in sentence.maps)
            for game_id in sentence.row.games
        )

    # A date or a map says where every game of the count was, not where one of them was.
    if fitting := [candidate for candidate in candidates if names_every_game(candidate)]:
        candidates = fitting
    elif len(candidates[0].row.games) > 1:
        games = _describe(candidates[0].row.games, labels)
        report(15, f"Remove the date or map that isn't the one of every game this count covers ({games}).")
    # Two players can share a name, and then no name says whose count it is.
    named = {player_id for candidate in candidates for player_id in candidate.row.player_ids}
    if any(len(ids) > 1 and ids & named for ids in facts.ids_by_name.values()):
        report(1, "Two players of these games share a name, so a claim can't say whose count it is. Use another count.")
        return _Checked(set())
    parsed = candidates[0]
    row = parsed.row
    naming = _Naming(
        {row.names: [candidate.row for candidate in candidates]}, [], frozenset(), frozenset(), "", parsed.rest
    )

    def explain(rule: int, reason: str):
        if rule == 1:
            reason += _count_example(row, facts)
        report(rule, reason)

    return _check_claim(
        claim, facts, parsed.rest, None, open_game_id, labels, parsed.teams, parsed.maps, explain, notes, naming
    )


def _check_match_count(claim, result, rounds, open_game_id, report, notes):
    """Check the complete sentence and its round references against one authoritative row."""
    from .sentences import claim_rounds, round_win_game_words, sentence

    if rounds is not None:
        splits = [split.rows for split in (*result.by_game, *result.by_opponent)]
        for row in [*result.rows, *(row for rows in splits for row in rows)]:
            words = {""}
            if isinstance(row, RoundWinRow):
                words.update(round_win_game_words(result, row, open_game_id, weaker) for weaker in (False, True))
            if not any(
                expected.translate(QUOTES) == claim.text.translate(QUOTES)
                for where in words
                if (expected := sentence(row, result, rounds, where)) is not None
            ):
                continue
            if claim.rounds == claim_rounds(row):
                if MIN_ROUNDS <= row.out_of < SMALL_SAMPLE_ROUNDS:
                    notes[f"Small sample: {row.out_of} rounds."] = None
                return _Checked(set(row.sample.game_ids), bool(_set_level(rounds)))
    report(1, "Use the count's exact sentence and the rounds it gives.")
    return _Checked(set())


def check_draft(
    draft: Draft,
    results: Sequence[BaseModel],
    *,
    question: str,
    open_game_id: str,
    coach_team_id: str,
) -> Verdict:
    evidence, labels, other_names, agents, players = _read_results(results)
    names = other_names | agents
    # The model writes names as the results do. A coach typing a question may not.
    name_pattern = _names_pattern(names, case=True)
    # A name that is also a word for what happened, such as a player called "won", is read as that word.
    word_name_pattern = _names_pattern({name for name in names if not _says_what_happened(name)}, case=True)
    # Agent names stay in for the data-gap patterns, which read "Sova lineups" or "Fade's Haunt" by them and "Veto"
    # alone as the agent.
    gap_names = _names_pattern(other_names - agents, case=True)
    # As the results write them, so "break a deadlock" and "the chamber door" name no agent.
    agent_names = _names_pattern(agents, case=True)
    map_names = _names_pattern({*known_maps(), *(label["map"] for label in labels.values() if label["map"])})
    team_games: dict[str, set[str]] = defaultdict(set)
    for game_id, label in labels.items():
        for key in ("team_one", "team_two"):
            if isinstance(team := label[key], str) and team.strip():
                team_games[team.strip()].add(game_id)
    # Read longest first, so "Cloud9" inside "Cloud9 Blue" is not read as Cloud9.
    team_spellings: dict[str, set[str]] = defaultdict(set)
    for team, games in team_games.items():
        team_spellings[team.translate(QUOTES)].update(games)
    team_names = _names_pattern(set(team_spellings), case=True)
    problems: list[Problem] = []
    notes: dict[str, None] = {}

    def add(part, rule, reason):
        problems.append(Problem(part=part, rule=rule, reason=reason))

    comparisons = {result.name: result for result in results if isinstance(result, Comparison)}
    match_counts = {
        result.name: result
        for result in results
        if isinstance(result, CountResult) and result.tool in {"rounds_won", "kill_totals"}
    }
    checked_claims: list[tuple[str, _Checked, _Evidence]] = []
    for index, claim in enumerate(draft.claims, 1):
        part = f"claim {index}"
        if comparison := comparisons.get(claim.result):
            add(
                part,
                12,
                f"'{comparison.name}' puts two counts side by side. Cite '{comparison.first.name}' "
                f"or '{comparison.second.name}', the count this claim is about.",
            )
            continue
        facts = evidence.get(claim.result)
        if facts is None:
            add(part, 12, f"'{claim.result}' isn't a result for this question. Cite a result from this question.")
            continue
        if match_count := match_counts.get(claim.result):
            checked = _check_match_count(claim, match_count, facts.round_set, open_game_id, partial(add, part), notes)
            checked_claims.append((part, checked, facts))
            continue
        original = claim.text.translate(QUOTES)
        if facts.tool in FIXED_SENTENCE_TOOLS:
            checked = _check_fixed_count_claim(
                claim,
                facts,
                original,
                open_game_id,
                labels,
                map_names,
                team_names,
                team_spellings,
                partial(add, part),
                notes,
            )
            checked_claims.append((part, checked, facts))
            continue
        if facts.tool is not None and facts.rows and not facts.named:
            add(
                part, 1, "The records don't name the player this count is for, so it backs no claim. Use another count."
            )
            continue
        text = _blank_names(name_pattern, original)
        word_text = _blank_names(word_name_pattern, original)
        gap = next(iter(_gaps(original, map_names, gap_names)), None)
        # A team called eco names no team in "played an eco": see _blank_names.
        teams = [
            (match, team_spellings[match[0]]) for match in team_names.finditer(original) if text[match.start()] == " "
        ]
        map_starts = {context.end() for context in MAP_CONTEXT.finditer(original)}
        maps = [match for match in map_names.finditer(original) if match[0][0].isupper() or match.start() in map_starts]
        areas = _named_areas(original, _heat_areas(facts)) if facts.tool in HEAT_TOOLS else frozenset()
        naming = _read_names(original, facts.named, names, team_games, facts.round_set, areas) if facts.named else None
        checked = _check_claim(
            claim,
            facts,
            text,
            gap,
            open_game_id,
            labels,
            teams,
            maps,
            partial(add, part),
            notes,
            naming,
            word_text,
            areas,
            tuple(match[0] for match in name_pattern.finditer(original)),
        )
        checked_claims.append((part, checked, facts))
    # Like for like (rule 14): an answer that looks beyond the open game counts every claim over one side and one buy
    # level, so "on defense eco rounds in this game" isn't set against attack full buys in other games. Two buy levels
    # of the same games may be put side by side, when `compare` did and each claim says which one it is about.
    if any(checked.games - {open_game_id} for _, checked, _ in checked_claims):
        counted = [item for item in checked_claims if _definition(item[2]) is not None]
        definitions = dict(_definition(facts) for _, _, facts in counted)
        if len(definitions) > 1 and _compared_buy_levels(
            [facts for _, _, facts in counted], comparisons.values(), evidence
        ):
            for part, checked, facts in counted:
                if not checked.says_level and (level := _set_level(facts.round_set)) is not None:
                    add(part, 14, f"Say which buy level this count is over, such as 'in 5 of 12 {level} rounds'.")
        elif len(definitions) > 1:
            add(
                "draft",
                14,
                "Count every claim over the same side and buy level when the answer looks beyond the open game. "
                f"The claims count over: {' / '.join(dict.fromkeys(definitions.values()))}.",
            )

    abilities = _ability_lists(results)
    player_names = {player.player_name for game in players.values() for player in game if player.player_name}
    people = (agent_names, team_names, _names_pattern(player_names, case=True))
    for index, option in enumerate(draft.options, 1):
        part = f"option {index}"
        own_names = {name.strip() for name in (option.agent, agent_name(option.agent), option.ability) if name.strip()}
        original = option.text.translate(QUOTES)
        text = _blank(_names_pattern(names | own_names, case=True), original)
        mentioned_agents = (
            match[0] for match in agent_names.finditer(original) if not _gives_an_order(original, match)
        )
        _check_option(
            option, text, mentioned_agents, players, abilities, open_game_id, coach_team_id, partial(add, part)
        )
        _check_effects(option, original, abilities, people, agent_names, partial(add, part))
        if _reports_an_event(original, people):
            add(part, 5, "Say what the ability can do, not what a team or player did. Only a count can say that.")

    question_gaps = _gaps(question, map_names, _names_pattern(other_names - agents), question=True)
    if question_gaps and draft.not_in_data is None:
        add(
            "draft",
            4,
            f"The question asks about {question_gaps[0].lower()}, which isn't in the data. "
            "Reply that it isn't in the data, with a question it can answer instead.",
        )
    if reply := draft.not_in_data:
        item = reply.item.strip().casefold()
        if item not in {listed.casefold() for listed in DOES_NOT_HAVE}:
            add("draft", 4, "Pick an item from the list of things the data doesn't have.")
        elif not question_gaps:
            add(
                "draft",
                4,
                "The question doesn't ask about something the data doesn't have. Answer it from the results.",
            )
        elif item not in {listed.casefold() for listed in question_gaps}:
            add("draft", 4, f"Pick the item the question asks about: {' / '.join(question_gaps)}.")
        instead = _blank(name_pattern, reply.instead.translate(QUOTES))
        if not reply.instead.rstrip().endswith("?"):
            add("draft", 4, "End the question the data can answer with a question mark.")
        if _numbers(instead):
            add("draft", 4, "Remove numbers and count words from the question the data can answer.")
        if gap := next(iter(_gaps(reply.instead, map_names, gap_names)), None):
            add("draft", 4, f"Ask a different question. The data doesn't have '{gap}'.")
        if draft.claims or draft.options:
            add("draft", 4, "Remove the claims and options when the question can't be answered from the data.")
    if draft.claims and not any(isinstance(result, Coverage) for result in results):
        add("draft", 4, "Run check_coverage first for a draft with claims.")
    if not (draft.claims or draft.options or draft.not_in_data):
        add("draft", 12, "Add a claim, an option or a reply saying what the data doesn't have.")

    return Verdict(problems=problems, notes=list(notes))
