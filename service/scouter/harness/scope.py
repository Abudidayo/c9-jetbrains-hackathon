"""Which rounds a question asks about, and whether a count is about them."""

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Self

from ..models import Side
from ..weapons import SIDEARMS
from .checker import BUY_LEVEL_WORDS, SIDE_WORDS
from .count import DuelRow, EconomyRow
from .find import side_label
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
LEADING_NOW = re.compile(r"^\W*now\b", re.IGNORECASE)
# "Why did we lose?", "how come they won B?", "what made us lose that round?". The counts say what happened, never why
# a round or the game was won or lost, so these get no answer before the model is asked. Left to the model, since the
# counts cover them: fights and duels won or lost ("how come Kite won so many fights?") and a win or loss in a when
# clause after what the question asks about, which only says which rounds ("why do they save after they lose the
# pistol?"). A when clause before the win or loss doesn't count: "how come when they eco we lose?" asks why.
_WORD = re.compile(r"\w+(?:['\u2019]\w+)*")
# "Why'd" and "what's" read as "why" and "what"; "won't" stays itself.
_CONTRACTION = re.compile(r"['\u2019](?:d|s|re|ve|ll|m)$")
_WINS_OR_LOSSES = frozenset("win wins winning won lose loses losing lost beat beats beaten beating".split())
_WHEN = frozenset("after when whenever before if once until while".split())
# A when clause set off by commas, as in "why, if we got more kills, did we lose?", is left out.
_ASIDE = re.compile(rf",\s*(?:{'|'.join(sorted(_WHEN))})\b[^,.?!;]*,", re.IGNORECASE)
_FIGHTS = re.compile(r"(?:gun|fire)?fights?|duels?|trades?|1v1s?|engagements?")


def asks_why_won_or_lost(question: str) -> bool:
    """Whether the question asks why a round or the game was won or lost. A sentence that only remarks on a loss
    beside another question, as in "How do they hold B? I don't see why we keep losing it.", leaves the question to
    the model. A why that is asked itself doesn't, as in "Why did we lose? Was it our economy?"."""
    sentences = re.split(r"(?<=[.?!;])\s+", question.strip())
    why = [
        _asks_why([_CONTRACTION.sub("", word) for word in _WORD.findall(_ASIDE.sub(" ", sentence).casefold())])
        for sentence in sentences
    ]
    pairs = list(zip(sentences, why, strict=True))
    remarks_only = all(sentence.endswith(".") for sentence, asks in pairs if asks)
    asks_more = any(sentence.endswith("?") for sentence, asks in pairs if not asks)
    return any(why) and not (remarks_only and asks_more)


def _asks_why(words: list[str]) -> bool:
    """Whether one sentence's words ask why something was won or lost: a win or loss up to six words after "why",
    "how come", "what made" or "reason"."""
    starts = [at for at, word in enumerate(words) if word in ("why", "reason", "reasons")]
    starts += [at + 1 for at in range(len(words)) if words[at : at + 2] in (["how", "come"], ["what", "made"])]
    return any(
        start < at <= start + 7 and not _names_rounds(words[start + 1 : at]) and not _about_fights(words[at + 1 :])
        for at, word in enumerate(words)
        if word in _WINS_OR_LOSSES
        for start in starts
    )


def _names_rounds(between: list[str]) -> bool:
    """Whether the win or loss is in a when clause that follows what the question asks about: up to three words after
    a when word that has words of its own question before it, as in "why do they save after they lose"."""
    when = [at for at, word in enumerate(between) if word in _WHEN]
    return bool(when) and when[-1] >= 1 and len(between) - when[-1] <= 4


def _about_fights(after: list[str]) -> bool:
    """Whether a fight word follows the win or loss within four words, before any when word: "lose most of our
    duels", but not "lose after the trade"."""
    for word in after[:4]:
        if word in _WHEN:
            return False
        if _FIGHTS.fullmatch(word):
            return True
    return False


def asks_about_the_open_round(question: str) -> bool:
    """Whether the question points at the round open in the review. A question that names a side asks about that side,
    as in "Do they hold B like this on defense too?", so it keeps it."""
    return not sides_in(question) and bool(OPEN_ROUND.search(LEADING_NOW.sub("", question, count=1)))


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

    @classmethod
    def of(cls, question: str, teams: dict[str, str | None], coach_team_id: str) -> Self:
        team_ids = _teams_in(question, teams, coach_team_id)
        names = [name for team_id, name in teams.items() if team_id in team_ids and name]
        winner = winner_in(question, teams, coach_team_id)
        doer = doer_in(question, teams, coach_team_id)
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
        )

    def by_the_doer(self, row: CountRow) -> bool:
        """Whether a row is about the team whose kills, plants or buys the question asks for, if it asks for one's."""
        # A row of fights is about both teams. A row whose team isn't known is about neither.
        return self.doer is None or isinstance(row, DuelRow) or getattr(row, "team_id", None) == self.doer

    @property
    def wrong_team(self) -> str:
        name = self.doer_name or "one team"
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
            side in (None, _side(team, rounds)) and (buy is None or buy in _buys(team, row, rounds)) for team in teams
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


def _side(team_id: str | None, rounds: RoundSet) -> Side | None:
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
