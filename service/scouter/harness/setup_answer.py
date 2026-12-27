"""Answer a question about how teams play against a setup, such as "How do teams get onto B against this?".

The setup is what one side did in a place in the round open in the review. Plain code finds the other rounds that look
like it and counts what the other side did in them, for each team on its own. The model only picks rows."""

import json
import re
from collections import defaultdict
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, replace

from ..models import RoundRef, Side
from ..places import known_maps, places_for_map
from ..round_parts import RoundPart
from ..teams import map_key, nonblank_text
from .answer import Answer, CitedClaim, LookedAt, NotLookedAt, _Question
from .checker import HEAT_PARTS, Verdict, _areas_pattern
from .find import TEAM_NOT_IN_GAME, side_label
from .game_state import ReviewContext, open_round
from .prompt import Asked
from .reach import OTHER_MAPS, OtherGames, other_games
from .results import GameRow, RoundSet
from .runner import ToolRunner
from .scope import RETAKES, sides_in
from .similar import ResponseCount, ResponseRow
from .source import GameSource
from .tables import FILTERED_OUT, rounds_in
from .tool_list import ToolList
from .whose import SIDE_VERBS, _blank, names_map
from .wide import ChosenGames, WideQuestion

RULES = """You help a Valorant coach. Their question is about how teams play against a setup: what one side did in \
{area} in the round open in the review. The app found the other rounds that look like it and counted what the other \
side did in them, for each team on its own.

How to work:
1. Pick the rows below that answer the question. Take the same kind of row for each team that has one. Up to five.
2. Send write_answer with those rows. The app writes each row out for this game and for each opponent on its own.

The coach is with {we}. "This" is the setup, and "here" is {area}.

The answer:
- rows are the facts to show, such as C1.3. The app writes out each row's sentence.
- An option is one of our agents, one of their abilities and one short sentence on what that ability can do here. \
Take it from agent_abilities. Use no numbers and promise nothing.
- The counts can't say why a round was won or lost, or which way is better.
- Send cannot_answer when no row fits the question.
"""

# "Teams" in general, as the ones the question asks about: "how do pro teams", "what would everyone do". Not "how many
# people do they have", "how did everyone die" nor "compared to other teams". "The teams" are the two in the open game.
TEAMS = re.compile(
    r"\b(?:how|what|where|which|do|does|did|are|have|would|will|can|could|should)\s+"
    r"(?:(?:the\s+(?=other|best|top)|other|best|top|most|many|all|any|some|pro|professional|good|better|different)\s*\b\s*)*"
    r"teams\b|"
    r"\bfor\s+(?:most\s+|other\s+)?teams\s+to\b|"
    r"\b(?:how|what|where)\s+(?:do|does|would|can|could|should)\s+(?:most\s+|other\s+)?"
    r"(?:people|everyone|everybody)\b(?!\s+(?:on|in|from|of)\b)",
    re.IGNORECASE,
)
# "This round", "this site" and "this eco" are the open round, a place and a buy, not something that is played against.
SETUP = re.compile(
    r"\blike\s+this\b|\bthis\b(?!\s+(?:game|match|map|season|event|year|month|week|patch|agent|player|team|gun|weapon|"
    r"round|half|time|moment|point|score|site|area|part|place|spot|corner|side|eco|(?:\w+\s+)?buy|pistol|comp|lineup)\b)",
    re.IGNORECASE,
)
# "Against this fast B rush" and "stop a push like this" say which side the setup is, whatever the verb. The "A" of
# "this A push" is the site, not the article.
SETUP_IS = {
    side: re.compile(
        rf"\b(?:this|an?(?=.*\blike\s+this\b))\s+"
        rf"(?:(?!(?:on|in|at|from|onto|into|when|while|with|by|to|and|or|but|so|if|as|then|for|during|after|before|"
        rf"using|they|we|do|does|did|the|(?-i:an?))\b)\w[\w-]*\s+){{0,4}}?(?:{plays})\b",
        re.IGNORECASE,
    )
    for side, plays in (
        ("attacker", "attack|push|execute|rush|post-?plant"),
        ("defender", "defen[cs]e|hold|stack|retake"),
    )
}
# Where another part of the sentence starts, with its own doer: "when Sentinels hold B like this", "against Sentinels
# holding B like this", "deal with Sentinels holding B like this".
CLAUSE = re.compile(
    r"[,;]|\b(?:when(?:ever)?|while|if|once|who|that|(?<!this )how|the\s+way|"
    r"(?:against|vs|versus|facing)(?!\.?\s+(?:\w+\s+)?this\b))\b|"
    r"\b(?:team|them|us|someone|somebody|people|players|opponents?|attackers|defenders|(?-i:[A-Z])\w+)\s+"
    r"(?=\w+ing\b.*\blike\s+this\b)",
    re.IGNORECASE,
)
AGAINST_IT = re.compile(r"\b(?:against|vs\.?|versus|facing)\s+(?:\w+\s+)?this\b", re.IGNORECASE)
# "When defenders push B Main like this": the doer says the side, whatever the verb.
DOER_IS = {
    "attacker": re.compile(r"^\W*\w*\s*(?:the\s+)?attackers\b", re.IGNORECASE),
    "defender": re.compile(r"^\W*\w*\s*(?:the\s+)?defenders\b", re.IGNORECASE),
}
# What the teams do, next to SIDE_VERBS. These words say a side only here, where the question points at one place.
ATTACKS = re.compile(
    r"\b(?:(?:get|gets|getting|got)\s+(?:on|onto|in|into|past|through|from)|tak(?:e|es|ing)|took|"
    r"push(?:es|ing|ed)?|break(?:s|ing)?|enter(?:s|ing|ed)?|hit(?:s|ting)?)\b",
    re.IGNORECASE,
)
# Teams stop an attack, unless the question says that someone holds: "stop Sentinels holding B like this".
STOPS = re.compile(r"\bstop(?:s|ping|ped)?\b", re.IGNORECASE)
SITE = re.compile(r"(?<=[a-z] )(?:[ABC]|[bc])\b")


@dataclass(frozen=True)
class SetupAsked:
    area: str
    # None when the question doesn't say, and then it is the side of the team the coach is not with.
    setup_side: Side | None
    part: RoundPart
    # Whether more than one place was highlighted, as only one of them is compared.
    more_places: bool


def _named_place(question: str, places: Sequence[str]) -> str | None:
    """The place a question names, a site first, as in "from B Main onto B Site". "B" alone is its site."""
    spelled = {place.casefold(): place for place in places}
    named = [spelled[match[0].casefold()] for match in _areas_pattern(frozenset(places)).finditer(question)]
    if named:
        return next((place for place in named if place.endswith("Site")), named[0])
    sites = (f"{match[0].upper()} Site" for match in SITE.finditer(question))
    return next((site for site in sites if site in places), None)


def _side_played(words: str) -> Side | None:
    """The side of the first play in these words, or the attack on a tie: "hold B after the plant" is a hold too."""
    found = [
        (match.start(), side)
        for side, pattern in (*SIDE_VERBS.items(), ("attacker", ATTACKS))
        if (match := pattern.search(words))
    ]
    return min(found)[1] if found else None


def _side_done(clause: str) -> Side | None:
    named = sides_in(clause)
    return (
        next((side for side, doer in DOER_IS.items() if doer.search(clause)), None)
        or _side_played(clause)
        or (named[0] if len(named) == 1 else None)
    )


def read_setup(question: str, highlighted: Sequence[str], places: Sequence[str]) -> SetupAsked | None:
    """What a question asks to compare, or None when it isn't about how teams in general play against the setup."""
    teams = TEAMS.search(question)
    named = _named_place(question, places)
    if not teams or not SETUP.search(question) or not (highlighted or named):
        return None
    area = named if named in highlighted or not highlighted else highlighted[0]
    # What the teams do in their own part of the sentence, or anyone does "against this", is the other side of the
    # setup. Only without that is it what someone does "like this" in another part.
    starts = (found.start() for found in CLAUSE.finditer(question))
    cuts = [0, *(start for start in starts if not teams.start() < start < teams.end()), len(question)]
    clauses = [question[start:end] for start, end in zip(cuts, cuts[1:], strict=False)]
    at = next(i for i, start in enumerate(cuts[1:]) if teams.start() < start)
    theirs = question[teams.end() : cuts[at + 1]]
    others = [clause for i, clause in enumerate(clauses) if i != at]
    retaken = any(map(RETAKES.search, (theirs, *filter(SETUP.search, others))))
    part = "after_plant" if retaken or HEAT_PARTS["after_plant"].search(question) else "before_plant"
    own = next(filter(None, map(_side_played, (theirs, *filter(AGAINST_IT.search, others)))), None)
    like_this = [clause for clause in others if SETUP.search(clause) and not AGAINST_IT.search(clause)]
    named_side = sides_in(" ".join(clause for clause in clauses if clause not in like_this))
    if own is None and len(named_side) == 1:
        own = named_side[0]
    this_is = next((side for side, words in SETUP_IS.items() if any(map(words.search, clauses))), None)
    if RETAKES.search(_blank(theirs, SETUP_IS["defender"])):
        setup = "attacker"  # Whoever they retake from holds the site, but attacked it.
    elif this_is or own:
        setup = this_is or ("attacker" if own == "defender" else "defender")
    else:
        setup = next(filter(None, map(_side_done, like_this)), "attacker" if STOPS.search(theirs) else None)
    return SetupAsked(area, setup, part, len(highlighted) > 1)


def _kind(row: ResponseRow) -> str:
    phrase = row.names[1]
    if phrase.startswith("used "):
        return "ability"
    if " recorded in " in phrase:
        return "players"
    if phrase in ("planted the spike", "had the spike planted against them"):
        return "plant"
    return "win" if phrase == "won the round" else "ending"


def with_every_team(sent: Sequence[str], counts: Iterable[ResponseCount]) -> list[str]:
    """The rows of a draft, with rows added for each counted team that has none: those that say the same as the model's
    rows about another team, or else the most common of the same kind. No team gets more than a few."""
    # A team with no name, or a fact the records can't tell, has nothing to show.
    teams = [
        {f"{count.name}.{i}": row for i, row in enumerate(count.rows, 1) if row.names and row.count is not None}
        for count in counts
    ]
    teams = [team for team in teams if team]
    rows = {key: row for team in teams for key, row in team.items()}
    sent = list(dict.fromkeys(sent))
    picked = {rows[key].names[1]: _kind(rows[key]) for key in sent if key in rows}
    if len(teams) == 1:
        return sent
    kept = []
    for team in teams:
        keys = [key for key in sent if key in team]
        if not keys:
            same = {row.names[1]: key for key, row in team.items()}
            keys = [same[phrase] for phrase in picked if phrase in same]
            for kind in (kind for phrase, kind in picked.items() if phrase not in same):
                if rest := [key for key in team if key not in keys and _kind(team[key]) == kind]:
                    keys.append(max(rest, key=lambda key: team[key].count))
        # "No player" is often the most common, so it isn't the one to drop.
        players = iter(sorted((key for key in keys if _kind(team[key]) == "players"), key=lambda key: -team[key].count))
        keys = [next(players) if _kind(team[key]) == "players" else key for key in keys]
        kept += keys[: 3 if len(teams) == 2 else 2]
    return [*(key for key in sent if key in kept or key not in rows), *(key for key in kept if key not in sent)]


class SetupQuestion(WideQuestion):
    """The wider look of `wide.py` over every team's games, with one count for each responding team."""

    def __init__(
        self,
        asked: Asked,
        source: GameSource,
        setup: SetupAsked,
        game: GameRow,
        coach_team_id: str,
        runner: ToolRunner,
        clock: Callable[[], float],
    ):
        self.open_id = open_id = runner.open_game_id
        open_game = source.entries[open_id].game
        self.found: OtherGames = other_games(source.entries, open_id, None, open_game.map, leave_out=asked.leave_out)
        self.this_game_only = asked.look == "this_game"
        others = [] if self.this_game_only else self.found.same_map
        chosen = ChosenGames(source, [open_id, *(entry.game.id for entry in others)])
        teams = {team.id: nonblank_text(team.name) for team in open_game.teams}
        # Not WideQuestion's own start, which is about one team.
        _Question.__init__(
            self,
            asked,
            ToolRunner(chosen, open_id, coach_team_id, clock=clock, seconds=runner.remaining_seconds),
            teams,
        )
        self.asked = asked
        self.setup = setup
        self.game = game
        self.map = open_game.map
        # An option's plan goes to the place that was compared.
        self.map_places = places_for_map(self.map)
        self.places = [setup.area]
        self.teams = teams
        self.we = teams.get(coach_team_id) or "our team"
        self.entries = chosen.entries
        self.unread = len(source.unreadable)
        self.alike: list[RoundSet] = []
        self.finishing = False
        self.counted_team: str | None = None
        self.message: str | None = None
        self.side_note: str | None = None
        self.rows_say = ""

    def start(self, highlighted: list[str], review: ReviewContext | None) -> tuple[ToolList, list[dict]] | None:
        """Find each team's rounds and count them. None, with `message` set, when there is nothing to compare."""
        self._name_what_was_left()
        number = open_round(self.asked.view)
        if number is None:
            self.message = "No round is open, so I can't tell which setup you mean. Open the round and ask again."
            return None
        side = self.setup.setup_side
        if side is None:
            side = review.opponent_side if review is not None else None
            if side is None:
                self.message = f"The records don't say which side each team was on in round {number}."
                return None
            their_team = next((name for key, name in self.teams.items() if key != self.runner.coach_team_id), None)
            self.side_note = (
                f"The question doesn't say which side it means, so this is {their_team or 'the other team'} on "
                f"{side_label(side)} in round {number}."
            )
        responders: Side = "attacker" if side == "defender" else "defender"
        # The question's words pick the setup, not rounds of one buy level or team.
        self.asked_rounds = replace(
            self.asked_rounds,
            **dict(sides=[responders], buys=[], team_ids=set(), team_names=[], winner=None, doer=None),
        )
        self.asked_count = None  # `responses_to` counts what each team did, whatever the question calls it.
        # The setup is read from the open game, so that is the game whose records are checked.
        coverage = self.prepare("check_coverage", {"team": self.runner.coach_team_id, "game_id": self.open_id})
        games = self.prepare("find_games", {"map": self.map})
        place = {"area": self.setup.area, "part": self.setup.part}
        team_ids = dict.fromkeys(
            team.id for row in games.games for team in self.entries[row.label.game_id].game.teams if team.id
        )
        counts = []
        for team_id in team_ids:
            args = {"team": team_id, "side": side_label(responders), "round_number": number, **place}
            try:
                rounds = self.prepare("find_similar_rounds", {"game_set": games.name, **args})
            except ValueError as error:
                self.message = str(error)
                return None
            self.alike.append(rounds)
            if rounds.rounds:
                counts.append(self.prepare("responses_to", {"round_set": rounds.name, **place}))
        if not counts:
            self.message = f"I found no other round like round {number} in the games I looked at."
            return None
        named = [f"{count.name} ({count.team_names[0]})" for count in counts]
        groups = " and ".join(filter(None, (", ".join(named[:-1]), named[-1])))
        self.rows_say = f"The rows of {groups} say what each team did against this setup."
        tools = ToolList(self.game, self.runner.coach_team_id, self.teams)
        tools.models = {name: tools.models[name] for name in ("agent_abilities", "write_answer")}
        facts = [
            RULES.format(area=self.setup.area, we=self.we),
            self.like,
            "Games: " + json.dumps([self._words(item) for item in self.looked_at()], ensure_ascii=False),
            *([review.text] if review is not None else []),
            self.show(coverage),
            *(self.show(count) for count in counts),
        ]
        return tools, [
            {"role": "system", "content": "\n\n".join(facts)},
            {"role": "user", "content": self.asked.for_the_model()},
        ]

    def ask_again(self, times: int) -> str | None:
        """The model can't count here, so it is asked once, about the rows it has."""
        return None if times else f"{self.rows_say} If any fit, send them. If not, send cannot_answer again."

    def draft(self, args: dict) -> tuple[Verdict, str]:
        counts = [result for result in self.runner.results if isinstance(result, ResponseCount)]
        return super().draft({**args, "rows": with_every_team(args.get("rows", []), counts)})

    @property
    def like(self) -> str:
        return self.alike[0].like or ""

    # What the answer says about its games.

    def _opponent(self, game_id: str) -> str | None:
        """The team the counted one played in this game. The games looked at are no one team's."""
        if self.counted_team is None:
            return None
        teams = self.entries[game_id].game.teams
        return next((nonblank_text(team.name) for team in teams if team.id != self.counted_team), None)

    def _name(self, game_id: str) -> str:
        if game_id == self.open_id:
            return "This game"
        label = self._label(game_id)
        teams = f"{label.team_one or 'unnamed team'} vs {label.team_two or 'unnamed team'}"
        return f"{teams}{f', {label.date.day} {label.date:%b}' if label.date else ''}"

    def _words(self, looked: LookedAt) -> str:
        found = looked.problem if looked.round_count is None else f"{looked.round_count} rounds like it"
        return f"{self._name(looked.game.game_id)}, {found}"

    def looked_at(self) -> list[LookedAt]:
        if not self.alike:
            return []
        counted = {game_id: rounds_in(game_id, self.alike) for game_id in self.entries}
        return [
            LookedAt(
                game=self._label(game_id),
                opponent=None,
                this_game=game_id == self.open_id,
                weaker=False,
                round_count=count,
                problem=problem,
            )
            for game_id, (count, problem) in counted.items()
        ]

    def _name_what_was_left(self):
        same_map = self.found.same_map if self.this_game_only else []
        named = (
            ("same_map", same_map, f"Other games on {self.map}", "same_map"),
            ("older", self.found.older, f"Older games on {self.map}", None),
            # Their places are other places, so asking again with other maps would not read them.
            ("other_maps", self.found.other_maps, "Games on other maps", None),
            ("removed", self.found.removed, "Games you removed", None),
        )
        self.not_looked_at = [
            NotLookedAt(kind=kind, text=text, game_ids=[entry.game.id for entry in entries], look=look)
            for kind, entries, text, look in named
            if entries
        ]

    def _not_compared(self) -> list[str]:
        """The rounds that may look like the open one, but miss something needed to tell."""
        missing: dict[str, set[RoundRef]] = defaultdict(set)
        for rounds in self.alike:
            for ref in rounds.excluded_rounds:
                if ref.reason not in {*FILTERED_OUT, TEAM_NOT_IN_GAME}:
                    missing[ref.reason].add(RoundRef(game_id=ref.game_id, round_number=ref.round_number))
        unread = {item.label.game_id for rounds in self.alike for item in rounds.unavailable_games}
        return [
            # Rounds that could not be checked are named one by one below.
            *(self._gap(item) for item in self.looked_at() if item.problem and item.game.game_id in unread),
            *(f"Not compared, {reason}: {self.ranges(refs)}." for reason, refs in missing.items()),
        ]

    def _about_the_look(self) -> list[str]:
        notes = [self.like] if self.alike else []
        if self.alike:
            notes.append("The open round itself is not counted. Rounds at every buy level are.")
        if self.side_note:
            notes.append(self.side_note)
        if self.setup.more_places:
            notes.append(f"Only {self.setup.area} was compared. Ask about another place on its own.")
        named_map = names_map(self.asked.question, known_maps())
        elsewhere = OTHER_MAPS.search(self.asked.question) or named_map not in (None, map_key(self.map))
        if self.asked.look == "other_maps" or elsewhere:
            notes.append(f"Other maps have other places, so {self.setup.area} can only be compared on {self.map}.")
        if self.unread:
            notes.append("Some games in the library could not be read, so they are missing here.")
        return [*notes, *self._not_compared()]

    def no_answer(self, *, unreadable: bool = False) -> Answer:
        answer = _Question.no_answer(self, unreadable=unreadable)
        message = self.message or "I couldn't find an answer in these rounds."
        return answer.model_copy(
            update={"message": message, "notes": self._about_the_look(), **self._about_the_games()}
        )

    def _spread(self, item: CitedClaim) -> list[CitedClaim]:
        self.counted_team = item.row.team_id
        try:
            return self._parts(item.result, item.row, False)
        finally:
            self.counted_team = None

    def _answer_notes(self, verdict: Verdict, claims: list[CitedClaim]) -> list[str]:
        # Each team's rounds are its own sample, so several small ones never add up to a large one.
        by_team: dict[str, list[CitedClaim]] = defaultdict(list)
        for item in claims:
            by_team[item.row.names[0]].append(item)
        notes = [
            note if len(by_team) == 1 else f"{team} - {note[0].lower()}{note[1:]}"
            for team, cited in by_team.items()
            for note in self._size_notes(cited)
        ]
        notes += self._about_the_look()
        if any("the round" in item.row.names[1] for item in claims):
            notes.append("How a round ended is counted on its own. It doesn't show what decided the round.")
        return notes
