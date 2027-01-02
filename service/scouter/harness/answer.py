"""Run one question through the tools and release only checked answer parts."""

import json
import re
from collections import Counter, defaultdict
from collections.abc import Callable, Iterator
from dataclasses import dataclass, replace
from itertools import chain, product
from time import monotonic
from typing import Literal

from pydantic import BaseModel, Field, computed_field

from ..abilities import site_opening_rank
from ..agents import NAMES_BY_KEY, agent_name, name_key
from ..models import Observation, RoundRef, Side
from ..places import MapPlace, places_for_map
from ..store import SnapshotView
from ..teams import nonblank_text, plain_text
from .asked_count import IF_THEY_DO, MatchQuestion, asked_count, buy_words, match_name, match_question, names_sides
from .briefing import Briefing, briefing_card
from .checker import NOT_IN_DATA, Problem, Verdict, check_draft
from .compare import Comparison
from .count import DuelRow
from .draft import Claim, Draft, NotInData, Option
from .find import DOES_NOT_HAVE, NO_PLANT, OTHER_SITE, side_label
from .match_counts import KillTotalRow, RoundWinRow
from .model import Model, ModelReply, ModelTimeout
from .other_agents import ONE_OTHER, OtherAgents, find_other_agents
from .prompt import Asked, first_messages
from .reach import HABIT, Look, Reach, other_games, read_reach
from .reference import AgentAbilities
from .results import (
    CountResult,
    CountRow,
    ExcludedRound,
    GameLabel,
    GameRow,
    GameSet,
    PlayerAgent,
    RoundMention,
    RoundSet,
)
from .runner import MAX_TOOL_CALLS, QUESTION_SECONDS, LimitReached, ToolResult, ToolRunner
from .scope import (
    THIS_ROUND,
    AskedRounds,
    asks_about_first_kills,
    asks_about_the_open_round,
    asks_after_plant,
    asks_only_about_first_kills,
    asks_to_get_past,
    asks_who_played_better,
    asks_why_won_or_lost,
    buy_filter,
    buys_in,
    may_need_options,
    side_of,
    side_to_count,
    sides_in,
)
from .sentences import claim_rounds, counted_words, sentence
from .show import (
    AnswerOption,
    Mark,
    RoundTick,
    Sides,
    fact_marks,
    jump_to_round,
    open_view,
    our_side,
    place_named,
    plan_marks,
)
from .source import GameSource
from .spike_count import SpikeCount
from .tables import not_counted, round_ranges, round_set_for, shown_rows, table
from .tool_list import MAX_CLAIMS, ToolList
from .weapon_count import WeaponAction, WeaponCount, WeaponRow

MAX_DRAFTS = 3
MAX_HIGHLIGHTS = 2
MAX_TURNS = MAX_TOOL_CALLS + MAX_DRAFTS
NO_ANSWER = "I couldn't find an answer in this game."
NO_FIRST_KILLS = "I don't count first kills or opening duels."
RAN_OUT = "I ran out of time or steps before I could finish the answer."
UNNAMED_PLAYER = "a player the records don't name"
ONE_GAME = "This is one game only, so it can't say what a team usually does."
UNREADABLE = "I couldn't read the open game."
NO_FACT = (
    "Add at least one row. An option is shown beside the facts it follows from, so run a count first if none fits."
)
SENT_BACK = "Is there a count that fits? If so, run it and send its rows. If not, send cannot_answer again."
# Questions to suggest, each with the count on the other team's rounds that answers it: one for each thing the data
# never has, in that order.
SUGGESTIONS = {
    "Where were {they} recorded before the plant?": ("position_heat", {"part": "before_plant"}),
    "Where did {they} stand when they used their abilities?": ("ability_use", {"split_by": "area"}),
    "Which abilities did {they} use before the plant?": ("ability_use", {"part": "before_plant"}),
    "In which rounds did {they} save?": ("economy", {}),
    "Where did {they} get their kills?": ("count_kills", {"kind": "kills"}),
}
GAP_QUESTIONS = dict(zip(DOES_NOT_HAVE, SUGGESTIONS, strict=True))
ABOUT_KILLS = "Where did {they} get their kills?"
IN_A_PLACE = "In which rounds were {they} recorded in {place} before the plant?"
# "Our ecos" and "when we save", not "how do we break their eco?".
OUR_BUY = re.compile(
    r"\b(?:our|we(?:['\u2019]re|\s+are)?)\s+(?:(?!(?:their|they|them|the)\b)\S+\s+){0,2}?"
    r"(?:eco|sav|forc|buy|full|half|bonus)\w*",
    re.IGNORECASE,
)
# Not "after round 3", "except round 3" or "from round 3 onwards", which ask about the other rounds.
NAMED_ROUNDS = re.compile(
    r"(\b(?:after|before|since|until|till|up\s+to|than|unlike|without|except(?:\s+for)?|excluding|ignoring)\s+)?"
    r"\b(?:rounds?|rds?|r)\s*#?\s*(\d+(?:(?:\s*(?:,|/|[-–])\s*|\s+(?:and|or|to|through)\s+)#?\d+)*)\b"
    r"(\s+(?:onwards?|(?:on|and\s+after)(?!\s+\w))\b)?",
    re.IGNORECASE,
)


def buy_of(rounds: RoundSet) -> str | None:
    return rounds.buy_level or {True: "pistol", False: "non-pistol", None: None}[rounds.pistol]


def happened_in(row: CountRow) -> dict[int, bool]:
    """The rounds a row counts, and whether what it counts happened in each: for a fight, whether the two fought, as its
    sentence is only about the ones the player it names won."""
    fought = {fight.round_number for fight in row.fights} if isinstance(row, DuelRow) else set()
    return {tick.round_number: tick.found or tick.round_number in fought for tick in jump_to_round(row)}


def fight_in(row: DuelRow, number: int) -> str:
    """Who won the fight between a row's two players in one round. They can fight twice when one is revived."""
    wins = Counter(fight.killer_id for fight in row.fights if fight.round_number == number)
    if not wins:
        return f"{' and '.join(row.names)} didn't fight in round {number}."
    winner = row.player_ids.index(wins.most_common(1)[0][0])
    fights = "the fight" if wins.total() == 1 else f"{max(wins.values())} of {wins.total()} fights"
    return f"{row.names[winner]} won {fights} against {row.names[1 - winner]} in round {number}."


class ClaimScope(BaseModel):
    """Which of the games looked at a claim is about, in an answer that looks beyond the open game."""

    games: list[GameLabel]
    opponent: str | None
    this_game: bool = Field(description="The claim is about the open game alone.")
    with_this_game: bool = Field(description="The claim adds the open game to the other games against this opponent.")
    weaker: bool = Field(description="The games are on another map, and habits are map specific.")


class LookedAt(BaseModel):
    """A game an answer read, with how many of its rounds were the ones asked about."""

    game: GameLabel
    opponent: str | None
    this_game: bool
    weaker: bool
    round_count: int | None = Field(description="No round could be counted. `problem` says why.")
    problem: str | None = None


class NotLookedAt(BaseModel):
    """Games an answer did not read. `look` is what to ask with to include them, when they can be."""

    kind: Literal["same_map", "other_maps", "older", "removed"]
    text: str
    game_ids: list[str]
    look: Look | None = None


class AnswerClaim(Observation):
    text: str
    rounds: list[RoundMention]
    tool: str
    opens_in: Literal["Duels", "Economy", "Utility", "Heatmap", "Replay", "chat"]
    filters: dict[str, object]
    counted_over: str = Field(
        description="Which rounds were counted, such as only those a team won. The text can't always say it, so it is "
        "shown with the text."
    )
    not_counted: list[str] = Field(
        description="The rounds the count had to leave out or can't be sure of, each with the reason. Shown with the "
        "text, which is only about the rounds that could be counted."
    )
    count: int | None = Field(description="No round was available to count.")
    out_of: int
    ticks: list[RoundTick] = Field(description="Every round counted, and whether it happened there.")
    view: SnapshotView | None = Field(description="No panel shows this, so it is only in the chat.")
    marks: list[Mark] = Field(description="What little homie draws for this fact. Empty when there is nothing to draw.")
    scope: ClaimScope | None = Field(None, description="The answer is about the open game alone.")

    @computed_field
    @property
    def missing(self) -> dict[str, str]:
        # No scope means the answer is about one game, not that something wasn't recorded.
        return {key: reason for key, reason in super().missing.items() if key != "scope"}


class RanTool(BaseModel):
    tool: str
    arguments: dict


class Answer(BaseModel):
    status: Literal["answered", "not_in_data", "no_answer", "ran_out"]
    message: str | None = None
    title: str | None = Field(None, description="Only a briefing card has a title.")
    claims: list[AnswerClaim] = Field(default_factory=list)
    options: list[AnswerOption] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)
    ask_instead: str | None = None
    item: str | None = None
    left_out: bool = False
    looked_at: list[LookedAt] = Field(default_factory=list)
    not_looked_at: list[NotLookedAt] = Field(default_factory=list)
    calls: list[RanTool] = Field(default_factory=list)


@dataclass(frozen=True)
class CitedClaim:
    claim: Claim
    result: CountResult
    row: CountRow
    scope: ClaimScope | None = None


@dataclass(frozen=True)
class MatchGap:
    """Rounds a whole-match question asks about that no matching count covers."""

    rounds: RoundSet
    kind: str | None
    ranked: bool
    left: frozenset[RoundRef]


def _assistant_message(reply: ModelReply) -> dict:
    message = {"role": "assistant", "content": reply.text}
    if reply.reasoning:
        message["reasoning_content"] = reply.reasoning
    if reply.calls:
        message["tool_calls"] = [
            {
                "id": call.id,
                "type": "function",
                "function": {"name": call.name, "arguments": _sent_back(call.arguments)},
            }
            for call in reply.calls
        ]
    return message


def _sent_back(arguments: str) -> str:
    """A call's arguments as they go back to the model. Arguments that aren't a JSON object, such as a call cut off at
    the reply's length limit, go back as an empty object: the model server reads earlier calls again, and fails every
    later request if one can't be read. The tool's answer still says what was wrong."""
    try:
        if isinstance(json.loads(arguments), dict):
            return arguments
    except ValueError, RecursionError:
        pass
    return "{}"


class _Question:
    def __init__(self, asked: Asked, runner: ToolRunner, teams: dict[str, str | None]):
        self.runner = runner
        self.asked_rounds = AskedRounds.of(asked.question, teams, runner.coach_team_id)
        their_names = [name for team_id, name in teams.items() if name and team_id != runner.coach_team_id]
        self.about_getting_past = asks_to_get_past(asked.question, their_names)
        # The count the question names, and whether the model may still be asked about rows of another kind.
        self.asked_count = asked_count(asked.question)
        self.match_question = match_question(asked.question, teams, runner.coach_team_id)
        # The game's players with the name the question gives. Two can share one.
        self.match_player_names: list[str] = []
        self.may_doubt = True
        self.only_doubted = False
        # The other team's side in the rounds an open game's question is about, when its words only imply one.
        self.their_side: Side | None = None
        self.context = dict(
            question=asked.question, open_game_id=runner.open_game_id, coach_team_id=runner.coach_team_id
        )
        self.calls: list[RanTool] = []
        self.counted: dict[str, str] = {}
        # The counts the model ran, and those plain code made for the question itself. Not the ones the app prepared.
        self.model_counts: list[CountResult] = []
        # Set once the game could be read.
        self.game_set: str | None = None
        self.other: tuple[str, str] | None = None
        # The records call a team without a name by its id, which means nothing to the coach.
        self.nameless = {
            team_id: "Our team" if team_id == runner.coach_team_id else "The other team"
            for team_id, name in teams.items()
            if not name
        }
        # Each team in the coach's words, never by its id. Two teams with one name are told apart by whose they are.
        spoken = [plain_text(name or "") for name in teams.values()]
        self.whose = {
            team_id: f" ({'our' if team_id == runner.coach_team_id else 'the other'} team)"
            for team_id, name in teams.items()
            if name and spoken.count(plain_text(name)) > 1
        }
        self.team_words = {
            team_id: f"{name}{self.whose.get(team_id, '')}" if name else self.nameless[team_id].lower()
            for team_id, name in teams.items()
        }
        self.places: list[str] = []
        self.map_places: list[MapPlace] = []
        self.sides: Sides = {}
        self.good_claims: list[CitedClaim] = []
        self.good_options: list[Option] = []
        # Looked up at most once, when an option may be asked for.
        self.others: OtherAgents | None = None
        self.not_looked_at: list[NotLookedAt] = []
        self.one_game_only = False

    def run(self, tool: str, args: dict) -> ToolResult:
        if name := self.counted.get(key := json.dumps([tool, args], sort_keys=True)):
            raise ValueError(f"You already ran this as {name}. Send its rows, or run a different count.")
        self.calls.append(RanTool(tool=tool, arguments=args))
        result = self.runner.run(tool, **args)
        if isinstance(result, CountResult | Comparison | RoundSet):
            self.counted[key] = result.name
        if isinstance(result, Comparison):
            self.model_counts += [result.first, result.second]
        elif isinstance(result, CountResult):
            self.model_counts.append(result)
        return result

    def prepare(self, tool: str, args: dict) -> ToolResult:
        self.calls.append(RanTool(tool=tool, arguments=args))
        return self.runner.prepare(tool, **args)

    def check(self, claims=(), options=(), *, gap: NotInData | None = None) -> Verdict:
        draft = Draft(claims=[item.claim for item in claims], options=list(options), not_in_data=gap)
        other_games = self.others.results if self.others and any(option.game_id for option in options) else ()
        return check_draft(draft, (*self.runner.results, *other_games), **self.context)

    def name_wider_look(self, asked: Asked, source: GameSource, wider: Reach | None):
        """Name the other games a wider look would read, unless the question is about the open game or round."""
        self.one_game_only = HABIT.search(asked.question) is not None
        if wider is None or wider.problem or asked.look != "this_game" and asks_about_the_open_round(asked.question):
            return
        open_id = self.runner.open_game_id
        found = other_games(source.entries, open_id, wider.team_id, wider.map, wider.opponent_id, asked.leave_out)
        same_map, other_maps, on_map = found.same_map, [], f" on {wider.map}"
        if not wider.map:
            # Without this game's map, a wider look reads the games on every map together.
            same_map, on_map = [*found.same_map, *found.other_maps] if asked.look else [], ""
        elif asked.look and not found.same_map:
            other_maps = found.other_maps  # The way back to the wider look that read these.
        named = (
            ("same_map", same_map, f"{wider.team} in other games{on_map}", "same_map"),
            ("other_maps", other_maps, f"{wider.team} on other maps", "other_maps"),
            ("removed", found.removed, "Games you removed", None),
        )
        self.not_looked_at = [
            NotLookedAt(kind=kind, text=text, game_ids=[entry.game.id for entry in entries], look=look)
            for kind, entries, text, look in named
            if entries
        ]

    def suggestion(self, first: str | None = None) -> str | None:
        """A question this game can answer, proven by running its count. None when there is none, or no time to look.
        These counts aren't part of the answer, so they aren't among its calls."""
        if self.other is None:
            return None
        team_id, they = self.other
        asked = self.context["question"].casefold()
        options = [(question.format(they=they), *count) for question, count in SUGGESTIONS.items()]
        for place in self.places[:1]:
            in_place = IN_A_PLACE.format(they=they, place=place)
            options.insert(0, (in_place, "position_heat", {"part": "before_plant", "area": place}))
        if first:
            options.sort(key=lambda option: option[0] != first.format(they=they))
        try:
            rounds = self.runner.prepare("find_rounds", game_set=self.game_set, team=team_id)
            for question, tool, args in options:
                if question.casefold() == asked:
                    continue
                try:
                    counted = self.runner.prepare(tool, round_set=rounds.name, team=team_id, **args)
                except ValueError:
                    continue
                placed = args.get("split_by") == "area"
                if any(
                    row.count and sentence(row, counted, rounds) and (not placed or row.area) for row in counted.rows
                ):
                    return question
        except LimitReached, ValueError:
            pass
        return None

    def no_answer(self, *, unreadable: bool = False) -> Answer:
        return Answer(
            status="no_answer",
            message=UNREADABLE if unreadable else NO_ANSWER,
            notes=self._nothing_counted(),
            ask_instead=self.suggestion(),
            not_looked_at=self.not_looked_at,
            calls=self.calls,
        )

    def _nothing_counted(self) -> list[str]:
        """The counts the model ran that had no round to count, with why. Counts with the same reason say it once. A
        count that had rounds and found nothing in them isn't one."""
        whats: dict[tuple[str, str], dict[str, None]] = defaultdict(dict)
        for result in self.model_counts:
            totals = result.tool == "kill_totals"
            problem = self._ranking_problem(result)
            if not problem and (
                any((row.total if isinstance(row, KillTotalRow) else row.count) is not None for row in result.rows)
                or (result.sample.rounds and not result.rows)
            ):
                continue
            rounds = round_set_for(result, self.runner.results)
            # Rounds without a plant at the site asked for aren't left out: they are other rounds.
            unsure = [ref for ref in rounds.excluded_rounds if ref.reason not in (NO_PLANT, OTHER_SITE)]
            # A row can give its own reason for a round the whole count left out.
            said = {(ref.game_id, ref.round_number) for ref in result.excluded_rounds}
            refs = [ref for row in result.rows for ref in row.left_out if (ref.game_id, ref.round_number) not in said]
            # Without a reason, the game has no such rounds, so none was left out.
            if reasons := self._left_out(refs, result, rounds.model_copy(update={"excluded_rounds": unsure})):
                why = " ".join(f"{reason.rstrip('.')}." for reason in reasons)
                wording = "the total could not be checked" if totals else "no round could be counted"
                whats[why, wording][self._what_was_counted(result, rounds)] = None
            elif problem:
                whats[problem, "the total could not be checked"][self._what_was_counted(result, rounds)] = None
        return [f"{'; '.join(counts)}: {wording}. {why}" for (why, wording), counts in whats.items()]

    def _left_out(self, refs: list[ExcludedRound], result: CountResult, rounds: RoundSet) -> list[str]:
        return not_counted(refs, result, rounds)

    def _what_was_counted(self, result: CountResult, rounds: RoundSet) -> str:
        """Such as "Plants at B Site - Cloud9 on attack"."""
        asked_team = result.filters.get("team") or rounds.team_id
        # A duel's players are looked up on both teams, any other count's only on its own.
        of_team = None if result.tool == "duels" else self._team_id(asked_team)
        player, against = (self._player(result.filters.get(key), of_team) for key in ("player", "against"))
        team = self._team(asked_team)
        # The rounds already name their own team.
        other = team if "team" in result.filters and team != self._rounds_team(rounds) else None
        return f"{counted_words(result, player or other, against)} - {self._which_rounds(rounds)}"

    def _which_rounds(self, rounds: RoundSet) -> str:
        """A round set's definition with its team in the coach's words."""
        return self._rounds_team(rounds) + rounds.which

    def _rounds_team(self, rounds: RoundSet) -> str:
        return self._team(rounds.team_id or rounds.definition.removesuffix(rounds.which))

    def _team(self, asked: str | None) -> str:
        """The team a count was asked for, by id or by name."""
        return self.team_words.get(self._team_id(asked), "an unknown team")

    def _team_id(self, asked: str | None) -> str | None:
        if asked in self.team_words:
            return asked
        named = (key for key, words in self.team_words.items() if plain_text(words) == plain_text(asked or ""))
        return next(named, None)

    def _player(self, asked: str | None, team_id: str | None) -> str | None:
        """The player a count was asked for, by name or by id, on this team when the count is of one. One the records
        don't name is called by their agent. With another who would be called the same, their team is said too."""
        if asked is None:
            return None
        people = {
            player.player_id or player.player_name: player
            for games in self.runner.results
            if isinstance(games, GameSet)
            for game in games.games
            for player in game.players or []
        }

        def spoken(player: PlayerAgent) -> str:
            # An agent the app doesn't list can be recorded by an id.
            agent = NAMES_BY_KEY.get(name_key(agent_name(player.agent))) if player.agent else None
            return nonblank_text(player.player_name) or (f"the {agent} player" if agent else UNNAMED_PLAYER)

        key = asked.strip().casefold()
        found = [
            player
            for player in people.values()
            if key in ((player.player_name or "").strip().casefold(), (player.player_id or "").casefold())
        ]
        player = next((player for player in found if player.team_id == team_id), found[0] if found else None)
        if player is None:
            return UNNAMED_PLAYER
        shared = [spoken(other) for other in people.values()].count(spoken(player)) > 1
        known = player.team_id in self.team_words and (len(found) == 1 or player.team_id == team_id)
        return f"{spoken(player)} of {self._team(player.team_id)}" if shared and known else spoken(player)

    def _for_the_coach(self, text: str, team_id: str | None) -> str:
        """The text without a team's id, which the records add to a name two teams share and use when there is none."""
        for known in self.team_words:
            text = text.replace(f" (id {known})", self.whose.get(known, ""))
        if team_id in self.nameless and re.match(rf"{re.escape(team_id)}(?!\w)", text):
            text = self.nameless[team_id] + text.removeprefix(team_id)
        return text

    def fact(self, item: CitedClaim) -> AnswerClaim:
        result, row = item.result, item.row
        rounds = round_set_for(result, self.runner.results)
        by_team = row.names[0] == getattr(row, "team_id", None)
        ticks = jump_to_round(row)
        return AnswerClaim(
            text=self._for_the_coach(item.claim.text, row.team_id if by_team else None),
            rounds=item.claim.rounds,
            tool=result.tool,
            opens_in=result.opens_in,
            filters=result.filters,
            counted_over=self._counted_over(row, rounds),
            not_counted=not_counted(row.left_out, result, rounds),
            count=row.count,
            out_of=row.out_of,
            ticks=ticks,
            view=open_view(
                row,
                result,
                rounds,
                ticks,
                places=self.map_places,
                sides=self.sides,
                open_game_id=self.runner.open_game_id,
                coach_team_id=self.runner.coach_team_id,
            ),
            marks=fact_marks(row, self.map_places, self.runner.open_game_id),
            scope=item.scope,
        )

    def _counted_over(self, row: CountRow, rounds: RoundSet) -> str:
        """The rounds in the coach's words. Rounds won and a player's total name their own team's rounds, even when
        counted over the same rounds of the other team."""
        if isinstance(row, KillTotalRow | RoundWinRow) and row.team_id != rounds.team_id:
            counted = set(rounds.rounds)
            rounds = next(
                (
                    item
                    for item in self.runner.results
                    if isinstance(item, RoundSet)
                    and item.team_id == row.team_id
                    and set(item.rounds) == counted
                    and (item.buy_level, item.pistol) == (rounds.buy_level, rounds.pistol)
                    and not (item.winner or item.plant_site or item.like)
                ),
                rounds,
            )
        return self._for_the_coach(rounds.definition, rounds.team_id)

    def planned(self, option: Option) -> AnswerOption:
        """The option with its plan for the place the answer is about: the first place a fact names, else the first one
        highlighted."""
        placed = next((item for item in self.good_claims if getattr(item.row, "area", None)), None)
        area = placed.row.area if placed else next(iter(self.places), None)
        fact = placed or next(iter(self.good_claims), None)
        side = (
            our_side(round_set_for(fact.result, self.runner.results), self.runner.coach_team_id) if fact else "attacker"
        )
        plan = plan_marks(option, place_named(self.map_places, area), self.map_places, side)
        return AnswerOption(**option.model_dump(), plan=plan)

    def answered(self, verdict: Verdict, *, left_out: bool = False, ran_out: bool = False) -> Answer:
        return Answer(
            status="ran_out" if ran_out else "answered",
            message=RAN_OUT if ran_out else None,
            claims=[self.fact(item) for item in self.good_claims],
            options=[self.planned(option) for option in self.good_options],
            notes=self._answer_notes(verdict, self.good_claims),
            left_out=left_out,
            not_looked_at=self.not_looked_at,
            calls=self.calls,
        )

    def ranges(self, refs: list[ExcludedRound]) -> str:
        return round_ranges(refs)

    def _plant_notes(self, claims: list[CitedClaim]) -> Iterator[str]:
        """A fact about a site after the plant, or a defuse there, also counts the rounds with the spike at the other
        site, so say how many had it at this one."""
        for result, row in ((item.result, item.row) for item in claims):
            defuses = isinstance(result, SpikeCount) and result.action == "defuse"
            if not (area := getattr(row, "area", None)) or not (defuses or result.filters.get("part") == "after_plant"):
                continue
            args = {"game_set": self.game_set, "team": self.runner.coach_team_id, "plant_site": area}
            try:
                planted = self.runner.prepare("find_rounds", **args)
            except LimitReached, ValueError:  # No time left, or not a site.
                continue
            counted = {ref.round_number for ref in row.sample.rounds}
            here = counted & {ref.round_number for ref in planted.rounds}
            elsewhere = counted & {ref.round_number for ref in planted.excluded_rounds if ref.reason == OTHER_SITE}
            if elsewhere and here | elsewhere == counted:
                total = f"those {len(counted)} rounds" if len(counted) > 1 else "the 1 round counted"
                yield f"The spike was planted at {area} in {len(here)} of {total}."

    def _round_note(self, claims: list[CitedClaim]) -> str | None:
        """No count is over one round alone, so say whether the facts happened in the one round the question names."""
        named = {
            int(number)
            for before, numbers, after in NAMED_ROUNDS.findall(self.context["question"])
            for number in re.findall(r"\d+", numbers)
            if not (before or after)
        }
        facts = [(item.row, happened_in(item.row)) for item in claims]
        if len(named) != 1 or not set().union(*(rounds for _, rounds in facts)) - named:
            return None
        (number,) = named
        # A fact can have left out a round that another one counts.
        found = [(row, rounds[number]) for row, rounds in facts if number in rounds]
        if not found:
            return f"Round {number} is not one of the rounds counted."
        if len(found) < len(facts):
            counts = f"Only {len(found)} of the {len(facts)} facts {'count' if len(found) > 1 else 'counts'}"
        else:
            counts = "These facts count more than" if len(facts) > 1 else "This fact counts more than"
        if len(found) == 1:
            ((row, happened),) = found
            if isinstance(row, DuelRow):
                return f"{counts} round {number}. {fight_in(row, number)}"
            return f"{counts} round {number}. It {'happened' if happened else "didn't happen"} in round {number}."
        total = sum(happened for _, happened in found)
        which = {0: "None of them", len(found): "All of them"}.get(total, f"{total} of the {len(found)}")
        # Two facts can be about the same two players.
        fights = dict.fromkeys(fight_in(row, number) for row, yes in found if yes and isinstance(row, DuelRow))
        return " ".join([f"{counts} round {number}. {which} happened in round {number}.", *fights])

    def _answer_notes(self, verdict: Verdict, claims: list[CitedClaim]) -> list[str]:
        notes = list(verdict.notes)
        if (
            self.game_set
            and self.match_question
            and any(item.result.tool == self.match_question.tool for item in claims)
        ):
            known = {result.name: result for result in self.runner.results if isinstance(result, CountResult)}
            tops, gaps = self._match_evidence(known, claims)
            notes += dict.fromkeys(self._gap_note(gap, claims) for gap in gaps)
            shown = {
                f"{item.result.name}.{item.result.rows.index(item.row) + 1}"
                for item in claims
                if item.row in item.result.rows
            }
            cut = [set(group) - shown for group in tops if shown.intersection(group)]
            cut = [group for group in cut if group] if len(claims) == MAX_CLAIMS else []
            if number := sum(map(len, cut)):
                if len(cut) == 1:
                    wording = "player is" if number == 1 else "players are"
                    notes.append(f"{number} other {wording} tied with these.")
                else:
                    notes.append(f"{number} other tied results aren't shown.")

        if self.game_set:  # Only the open game's own answers have it.
            notes += [*self._plant_notes(claims), *filter(None, [self._round_note(claims)])]
        if self.one_game_only:
            notes.append(ONE_GAME)
        counts: dict[str, WeaponCount] = {}
        shown: dict[tuple[WeaponAction, str], set[tuple[str, str | None, str]]] = defaultdict(set)
        for item in claims:
            result, row = item.result, item.row
            if isinstance(result, WeaponCount) and isinstance(row, WeaponRow):
                counts[result.name] = result
                shown[result.action, result.round_set].add((row.team_id, row.player_id, row.gun))
                # A player's gun shown is the team's gun shown too.
                shown[result.action, result.round_set].add((row.team_id, None, row.gun))

        missing: dict[tuple[str, str], list[ExcludedRound]] = defaultdict(list)
        for result in counts.values():
            if result.filters.get("gun"):
                what = "Other players"
            else:
                what = "Other guns" if result.action == "had" else "Kills with other guns"
            for ref in result.unlisted:
                missing[what, ref.reason].append(ref)
        for (what, reason), refs in missing.items():
            notes.append(f"{what} may be missing from the list in {self.ranges(refs)}: {reason}.")

        for result in counts.values():
            shown_guns = shown[result.action, result.round_set]
            omitted = [
                row
                for row in result.rows
                if isinstance(row, WeaponRow)
                and row.count is not None
                and row.count > 0
                and (row.team_id, row.player_id, row.gun) not in shown_guns
            ]
            if not omitted:
                continue
            if gun := result.filters.get("gun"):
                action = "had" if result.action == "had" else "got kills with"
                notes.append(
                    f"Other players also {action} the {gun} in the rounds counted. Ask about a player by name to see "
                    "their rounds."
                )
                continue
            action = (
                "also had other guns at the end of the buy phase"
                if result.action == "had"
                else "also got kills with other guns"
            )
            for row in omitted:
                subject = self._for_the_coach(row.subject, row.team_id) if row.player_id is None else row.subject
                notes.append(f"{subject} {action} in the rounds counted. Ask about a gun by name to see its rounds.")
        return list(dict.fromkeys(notes))

    def open(self, they: str, we: str, game_set: str) -> list[str]:
        """Take the steps every question needs, so the model starts from named rounds and only has to count."""
        question = self.context["question"]
        filters = [
            (f"{who} {verb}", {"team": team, **side})
            for who, team in (("They", they), ("We", we))
            for verb, side in (("defend", {"side": "defense"}), ("attack", {"side": "attack"}), ("play", {}))
        ]
        sides = [side_label(side) for side in sides_in(question)]
        for level in buys_in(question, loosely=True):
            filters += [
                (f"{who} play", {"team": team, "side": side, **buy_filter(level)})
                for who, team in (("They", they), ("We", we))
                for side in sides or ("defense", "attack")
            ]
        if winner := self.asked_rounds.winner:
            filters += [
                (f"{who} play", {"team": team, **side, "winner": "team" if team == winner else "opponent"})
                for who, team in (("They", they), ("We", we))
                for side in ([{"side": side} for side in sides] or [{}])
            ]
        coverage = self.prepare("check_coverage", {"team": they, "game_id": self.runner.open_game_id})
        lines = [
            f"{self.show(self.prepare('find_rounds', {'game_set': game_set, **item}))} {who} these."
            for who, item in filters
        ]
        return [self.show(coverage), "Round sets ready to use:\n" + "\n".join(lines)]

    def count_directly(self) -> tuple[Answer | None, list[str]]:
        """Answer a question whose every word says what to count, without the model: rounds won, or the kills and deaths
        of one player or of the top players. Without an answer, the model gets the question and what was counted."""
        intent = self.match_question
        if intent is None or self.asked_rounds.winner:
            return None, []
        # Two teams, or two players, with one name.
        if self.whose or len(self.match_player_names) > 1:
            return None, []
        question, asked = self.context["question"], self.asked_rounds
        # A side or a buy the matcher took, and the filters missed or read as another one.
        named = [buys_in(words) for words in buy_words(question)]
        if not names_sides(question, asked.sides) or not all(named) or set(chain(*named)) != set(asked.buys):
            return None, []
        # With a place highlighted, "who got the most kills?" can mean there.
        if self.places and intent.tool == "kill_totals":
            return None, []
        made: list[ToolResult] = []
        try:
            claims = self._direct_claims(intent, made)
        except ValueError:  # Such as a total that isn't known.
            claims = []
        if claims and (verdict := self.check(claims)).passed:
            self.sides = self.runner.open_sides()
            self.good_claims = claims
            answer = self.answered(verdict)
            return answer.model_copy(update={"notes": [*answer.notes, *self._unseen_gaps(made, claims)]}), []
        self.model_counts += [result for result in made if isinstance(result, CountResult)]
        return None, ["\n".join(["Already counted for this question:", *map(self.show, made)])] if made else []

    def _unseen_gaps(self, made: list[ToolResult], claims: list[CitedClaim]) -> Iterator[str]:
        """The rounds left out of a count with no row in the answer, such as the other team's in a ranking. A row shown
        says its own."""
        shown = {item.result.name for item in claims}
        for result in made:
            if isinstance(result, CountResult) and result.name not in shown:
                rounds = round_set_for(result, self.runner.results)
                if reasons := self._left_out([], result, rounds):
                    yield f"{self._what_was_counted(result, rounds)}: {' '.join(reasons)}"

    def _direct_claims(self, intent: MatchQuestion, made: list[ToolResult]) -> list[CitedClaim]:
        """The rows that answer the whole question, or none. What it counts is added to `made` either way."""
        teams = [intent.team_id] if intent.team_id else list(self.team_words)
        sets = []
        for team_id, side, buy in product(teams, self.asked_rounds.sides or [None], self.asked_rounds.buys or [None]):
            ready = (
                item for item in self._match_sets() if (item.team_id, item.side, buy_of(item)) == (team_id, side, buy)
            )
            rounds = next(ready, None)
            if rounds is None:
                # The sets ready for a buy level are one for each side.
                filters = ({"side": side_label(side)} if side else {}) | (buy_filter(buy) if buy else {})
                rounds = self.prepare("find_rounds", {"game_set": self.game_set, "team": team_id, **filters})
                made.append(rounds)
            if not rounds.rounds:
                return []
            sets.append(rounds)
        player = {"player": self.match_player_names[0]} if intent.player else {}
        counts: dict[str, CountResult] = {}
        for rounds, (kind, _) in product(sets, intent.measures or [(None, None)]):
            args = {"kind": kind, **player} if kind else {}
            result = self.prepare(intent.tool, {"round_set": rounds.name, **args})
            made.append(result)
            counts[result.name] = result
        tops, gaps = self._match_evidence(counts)
        if gaps:
            return []
        if any(least is not None for _, least in intent.measures):
            # One tie can be cut to what an answer holds: a note says how many more there are.
            keys = tops[0][:MAX_CLAIMS] if len(tops) == 1 else [key for group in tops for key in group]
        else:
            keys = [f"{name}.{i}" for name, result in counts.items() for i in range(1, len(result.rows) + 1)]
        keys = list(dict.fromkeys(keys))  # With everyone level, the most is also the fewest.
        return [claim for key in keys for claim in self._cite(key, counts)] if len(keys) <= MAX_CLAIMS else []

    def highlights(self, places: list[str], *, attack_first: bool, side: Side | None) -> list[str]:
        """Count the side named in the question, or try both sides when it is unclear."""
        counts = []
        sides = set()
        first = "R2" if (side == "attacker" or attack_first) else "R1"
        priority = (first,) if side else (first, "R1" if first == "R2" else "R2")
        parts = ("after_plant", "before_plant") if asks_after_plant(self.context["question"]) else ("before_plant",)
        for part in parts:
            for place in places[:MAX_HIGHLIGHTS]:
                for tool, split in (("position_heat", {}), ("ability_use", {"split_by": "facing"})):
                    for rounds in priority:
                        try:
                            args = {"round_set": rounds, "area": place, "part": part, **split}
                            result = self.prepare(tool, args)
                        except ValueError:
                            continue
                        sides.add(rounds)
                        counts.append(self.show(result))
                        if any(row.count for row in result.rows):
                            break
                        if side and tool == "ability_use":
                            try:
                                facing = self.prepare(
                                    tool, {"round_set": rounds, "facing": place, "part": part, "split_by": "area"}
                                )
                            except ValueError:
                                continue
                            counts.append(self.show(facing))
        ready = (
            "Already counted: what they do in the highlighted places, which is what waits for us there. Send these "
            "rows rather than counting them again."
        )
        if sides == {"R2"}:
            ready = "Already counted: what they do when they attack in the highlighted places. Send these rows."
        elif sides == {"R1", "R2"}:
            ready = (
                "Already counted in the highlighted places: R1 is their defense and R2 is their attack. "
                "Send these rows."
            )
        return ["\n".join([ready, *counts])] if counts else []

    def our_abilities(self, agents: list[str]) -> list[str]:
        """What our agents' abilities do, which options for getting past a highlighted place are written from."""
        if not agents:
            return []
        result = self.prepare("agent_abilities", {"agents": agents})
        return ["Our agents' abilities, for options:\n" + self.show(result)]

    def other_agents(self, tools: ToolList, game: GameRow, teams: dict[str, str | None]) -> list[str]:
        """What the abilities of the agents our players played in another game do, for one option."""
        if self.others is not None:
            return []
        coach, seconds = self.runner.coach_team_id, self.runner.remaining_seconds
        self.others = find_other_agents(self.runner.source, game, coach, seconds=seconds)
        if not self.others.players:
            return []
        self.others.allow_in(tools, game, coach, teams)
        result = self.prepare("agent_abilities", {"agents": list(self.others.players)})
        return [f"{self.others.text}\n{self.show(result)}"]

    def brief(self, card: Briefing, team: str) -> Answer:
        """The briefing card. A fact that doesn't pass the checker is left out."""
        ran_out = False
        try:
            self.prepare("check_coverage", {"team": card.team_id, "game_id": self.runner.open_game_id})
            self.sides = self.runner.open_sides()
            for result, row in card.facts(self.prepare, self.game_set):
                if text := sentence(row, result, round_set_for(result, self.runner.results)):
                    claim = Claim(text=text, result=result.name, rounds=claim_rounds(row))
                    item = CitedClaim(claim, result, row)
                    if self.check([*self.good_claims, item]).passed:
                        self.good_claims.append(item)
        except LimitReached:
            ran_out = True
        if not self.good_claims:
            return self.finish(ran_out=ran_out)
        answer = self.answered(self.check(self.good_claims), ran_out=ran_out)
        return answer.model_copy(update={"title": card.title(team)})

    def show(self, result: ToolResult) -> str:
        if isinstance(result, AgentAbilities) and self.about_getting_past:
            # The model takes its options from the top of this list.
            in_order = sorted(result.agents, key=lambda kit: site_opening_rank(kit.agent))
            result = result.model_copy(update={"agents": in_order})
        return table(result, self.runner.results, **self.context)

    def spread(self, item: CitedClaim) -> list[CitedClaim]:
        """The claims a row gives: one here, or one for each part of a wider look."""
        return [item]

    def _cite(self, key: str, counts: dict[str, CountResult]) -> list[CitedClaim]:
        count_name, _, index = key.partition(".")
        result = counts.get(count_name)
        if result is None:
            names = ", ".join(counts) or "none yet"
            raise ValueError(f"Unknown row. Counts for this question: {names}.")
        # Match a canonical row number without parsing arbitrary text as an integer.
        number = next((i for i in range(1, len(result.rows) + 1) if str(i) == index), None)
        if number is None:
            rows = f"{count_name}.1 to {count_name}.{len(result.rows)}" if result.rows else "no rows"
            raise ValueError(f"Unknown row. {count_name} has {rows}.")
        row = result.rows[number - 1]
        if reason := self._match_row_problem(result, row):
            raise ValueError(reason)
        if not self.asked_rounds.by_the_doer(row):
            raise ValueError(self.asked_rounds.wrong_team)
        rounds = round_set_for(result, self.runner.results)
        text = sentence(row, result, rounds)
        if text is None:
            raise ValueError("This row has no sentence to show. Pick another row.")
        return self.spread(CitedClaim(Claim(text=text, result=result.name, rounds=claim_rounds(row)), result, row))

    def _same_total(self, key: str, counts: dict[str, CountResult]) -> str:
        """The one row to show for a total counted more than once: from a count of every player before one of a single
        player, and over the player's own team's rounds before the other team's. `_match_evidence` ranks the same."""
        rows = {f"{name}.{i}": (result, row) for name, result in counts.items() for i, row in enumerate(result.rows, 1)}
        if key not in rows:
            return key
        asked, total = rows[key]
        same = [
            (result.filters.get("player") is not None, self._over_other_team(result, total.team_id), other)
            for other, (result, row) in rows.items()
            if result.tool == asked.tool == self.match_question.tool
            and row == total
            and not self._match_row_problem(result, row)
        ]
        return min(same, key=lambda item: item[:2])[2] if same else key

    def _over_other_team(self, result: CountResult, team_id: str) -> bool:
        return round_set_for(result, self.runner.results).team_id != team_id

    def _ranking_problem(self, result: CountResult) -> str | None:
        """A missing total can change the order. A missing name cannot promote the next player."""
        if not self.match_question or result.tool != "kill_totals" or not result.rows:
            return None
        ends = [end for kind, end in self.match_question.measures if kind == result.filters["kind"] and end is not None]
        if not ends:
            return None
        rounds = round_set_for(result, self.runner.results)
        if any(row.total is None or row.out_of != len(rounds.rounds) for row in result.rows):
            return "This doesn't compare every player over all these rounds."
        for least in ends:
            best = (min if least else max)(row.total for row in result.rows)
            if not any(row.names for row in result.rows if row.total == best):
                return "The records don't say which player."
        return None

    def _match_row_problem(self, result: CountResult, row: CountRow) -> str | None:
        intent = self.match_question
        if intent and intent.tool == "rounds_won" != result.tool:
            return "The question asks how many rounds were won, and this row counts something else. Use rounds_won."
        if result.tool == "rounds_won" and (not intent or intent.tool != result.tool):
            return "This row counts wins over its whole round set. Choose a count that covers the question."
        if isinstance(row, KillTotalRow):
            if not intent or intent.tool != result.tool or row.kind not in {kind for kind, _ in intent.measures}:
                return (
                    "This row counts whole-round player totals. Use count_kills for a place, part or opponent, "
                    "or weapon_use for a gun."
                )
            if problem := self._ranking_problem(result):
                return problem
            if intent.player and (not row.player_name or match_name(row.player_name) != intent.player):
                return f"Choose the row for {self.match_player_names[0]}."
        if intent and result.tool == intent.tool:
            rounds = round_set_for(result, self.runner.results)
            if not self.asked_rounds.fits(row, rounds):
                return "Choose a row for the team and rounds the question asks about."
        return None

    def _match_sets(self) -> list[RoundSet]:
        """The nonempty ready slices, each with the team whose rounds were requested."""
        sides, buys = self.asked_rounds.sides, self.asked_rounds.buys
        team_id = self.match_question.team_id
        teams = {team_id} if team_id else self.asked_rounds.team_ids or self.team_words.keys()
        ready = {}
        for item in self.runner.results:
            if (
                not isinstance(item, RoundSet)
                or item.team_id not in teams
                or item.winner
                or item.plant_site
                or item.like
                or not item.rounds
            ):
                continue
            buy = buy_of(item)
            if buy not in (buys or [None]) or (sides and item.side not in sides):
                continue
            if not sides and not buys and item.side is not None:
                continue
            ready.setdefault((item.team_id, item.side, buy), item)
        return list(ready.values())

    def _match_evidence(self, counts: dict[str, CountResult], claims: list[CitedClaim] | None = None):
        """The best rows of each ranking, and what the question asks for that wasn't counted. Counts are matched by team
        and rounds, whatever their round set is called."""
        intent = self.match_question
        if not intent or not self.game_set:
            return [], []
        ready = self._match_sets()
        grouped = defaultdict(dict)
        gaps = []
        for rounds in ready:
            expected = set(rounds.rounds)
            whole = {
                ref
                for item in ready
                if item.team_id == rounds.team_id and (item.buy_level, item.pistol) == (rounds.buy_level, rounds.pistol)
                for ref in item.rounds
            }
            for kind, least in intent.measures or ((None, None),):
                pool, counted = {}, set()
                # A count over the team's own rounds first, as its words name them.
                for result in sorted(counts.values(), key=lambda item: self._over_other_team(item, rounds.team_id)):
                    if result.tool != intent.tool or result.filters.get("kind") != kind:
                        continue
                    scope = round_set_for(result, self.runner.results)
                    refs = set(scope.rounds)
                    if least is None:
                        # Attack and defense counted apart are the whole game together. A ranking needs one count.
                        if not refs or not refs <= (expected if self.asked_rounds.sides else whole):
                            continue
                    elif refs != expected and (self.asked_rounds.sides or refs != whole):
                        continue
                    elif result.filters.get("player") is not None:
                        continue
                    for index, row in enumerate(result.rows, 1):
                        if (
                            row.count is not None
                            and getattr(row, "team_id", None) == rounds.team_id
                            and not self._match_row_problem(result, row)
                            and (
                                claims is None
                                or least is not None
                                or any(item.result.name == result.name and item.row == row for item in claims)
                            )
                        ):
                            pool[result.name, index] = row
                            counted |= refs
                    if pool:
                        if least is not None:
                            # A count over both sides is one ranking, also for a team with such rounds on one side only.
                            both = not self.asked_rounds.sides and (refs != expected or scope.side is None)
                            bucket = grouped[
                                kind,
                                least,
                                scope.side if both else rounds.side,
                                rounds.buy_level,
                                rounds.pistol,
                            ]
                            bucket.update(
                                (f"{name}.{index}", row.total)
                                for (name, index), row in pool.items()
                                if isinstance(row, KillTotalRow) and row.total is not None and row.names
                            )
                            break
                if left := expected - counted:
                    gaps.append(MatchGap(rounds, kind, least is not None, frozenset(left)))
        tops = []
        for (_, least, *_), rows in grouped.items():
            if rows:
                best = (min if least else max)(rows.values())
                tops.append([key for key, total in rows.items() if total == best])
        return tops, gaps

    def _gap_note(self, gap: MatchGap, claims: list[CitedClaim]) -> str:
        """What the shown rows leave out, in a coach's words."""
        rounds = gap.rounds
        same_team = [
            item
            for item in claims
            if item.result.tool == self.match_question.tool and getattr(item.row, "team_id", None) == rounds.team_id
        ]
        same_kind = [item for item in same_team if item.result.filters.get("kind") == gap.kind]
        if same_team and not same_kind:
            return f"This leaves out the {gap.kind}."
        left = gap.left
        if gap.ranked:
            for item in same_kind:
                left = left - set(round_set_for(item.result, self.runner.results).rounds)
            if not left:
                return "This doesn't compare every player over all these rounds."
        side = rounds.side or next(
            (
                item.side
                for item in self.runner.results
                if isinstance(item, RoundSet)
                and item.team_id == rounds.team_id
                and item.side
                and left <= set(item.rounds)
            ),
            None,
        )
        buy = buy_of(rounds)
        whose = "our" if rounds.team_id == self.runner.coach_team_id else "their"
        return " ".join(filter(None, ("This leaves out", whose, side_label(side) if side else None, buy, "rounds.")))

    def _match_doubt(self, claims: list[CitedClaim], keys: list[str], missing: list[MatchGap], tops: list[list[str]]):
        intent = self.match_question
        if intent is None or not claims:
            return None
        if missing or all(item.result.tool != intent.tool for item in claims):
            sets = ", ".join(dict.fromkeys(item.name for item in [gap.rounds for gap in missing] or self._match_sets()))
            where = f" on {sets}" if sets else ""
            kinds = " and ".join(dict.fromkeys(kind for kind, _ in intent.measures))
            detail = f" for {kinds}" if kinds else ""
            return f"Run {intent.tool}{detail}{where} and send the rows that answer. {IF_THEY_DO}"
        group_keys = {key for group in tops for key in group}
        if tops and (
            any(not set(keys).intersection(group) for group in tops)
            or any(
                item.result.tool == intent.tool and key not in group_keys
                for key, item in zip(keys, claims, strict=True)
            )
        ):
            named = ", ".join(key for group in tops for key in group)
            return f"Consider the rows for the requested ranking ({named}). {IF_THEY_DO}"
        return None

    def _rounds_not_covered(self, claims: list[CitedClaim]) -> str | None:
        if self.match_question and all(item.result.tool == self.match_question.tool for item in claims):
            return None
        return self.asked_rounds.not_covered(
            [(item.row, round_set_for(item.result, self.runner.results)) for item in claims]
        )

    def _doubt(
        self, claims: list[CitedClaim], keys: list[str], missing: list[MatchGap], tops: list[list[str]]
    ) -> str | None:
        """Whether to ask the model about these rows: once, and only while it can still count again."""
        if not self.may_doubt or not self.runner.remaining_calls:
            return None
        count = self._match_doubt(claims, keys, missing, tops)
        if not count and self.asked_count:
            count = self.asked_count.doubt([item.result for item in claims])
        if side := self._other_side(claims):
            return f"{side} {count or IF_THEY_DO}"
        return count

    def _other_side(self, claims: list[CitedClaim]) -> str | None:
        """What to ask when the question implies a side, as in "their A hold", and no row is only about its rounds."""
        if self.their_side is None or self.other is None:
            return None
        other_id, they = self.other
        for item in claims:
            counted = round_set_for(item.result, self.runner.results)
            # A set of one round, or of the rounds one team won, names no side but can still be all on this one.
            played = {self.sides.get((other_id, ref.round_number)) for ref in counted.rounds}
            if side_of(other_id, counted) == self.their_side or played <= {self.their_side, None}:
                return None
        sets = " or ".join(
            f"{they if team_id == other_id else 'our team'} on {name}" for team_id, name in self._sets_to_count()
        )
        if not sets and self.runner.remaining_calls < 2:
            return None
        count = f"Count {sets}" if sets else "Make a round set of only those, count on it"
        side = side_label(self.their_side)
        won = f", won by {self.asked_rounds.winner_name or 'one team'}" if self.asked_rounds.winner else ""
        return (
            f"The question seems to be about rounds with {they} on {side}{won}, and no row counts only those. {count}, "
            "and send those rows."
        )

    def _sets_to_count(self) -> list[tuple[str | None, str]]:
        """Each team and the first round set that holds only the rounds asked for: the side the question implies, and
        the buy level or winner it names. A buy is one team's: the only one the question names, or ours for "our ecos"
        and "when we save"."""
        other_id, _ = self.other
        question, teams = self.context["question"], self.asked_rounds.team_ids
        buys, winner = buys_in(question, loosely=True), self.asked_rounds.winner
        whose = (
            next(iter(teams))
            if len(teams) == 1
            else self.runner.coach_team_id
            if OUR_BUY.search(question)
            else other_id
        )
        sets: dict[str | None, str] = {}
        for made in self.runner.results:
            if not isinstance(made, RoundSet) or made.plant_site or made.like or not made.rounds:
                continue
            if made.buy_level and made.team_id != whose:
                continue
            buy = buy_of(made)
            won_by = None if made.winner is None else (made.winner == "team") == (made.team_id == winner)
            if (
                side_of(other_id, made) == self.their_side
                and (buy in buys if buys else buy is None)
                and won_by is (True if winner else None)
            ):
                sets.setdefault(made.team_id, made.name)
        return list(sets.items())

    def ask_again(self, times: int) -> str | None:
        """What a model that gives up is told, or None once it may. It is asked once, or twice before any count when the
        question names one."""
        hint = self.asked_count.hint if self.asked_count else None
        if times >= (2 if hint and not self.model_counts else 1):
            return None
        return f"{SENT_BACK} {hint}" if hint else SENT_BACK

    def draft(self, args: dict) -> tuple[Verdict, str]:
        counts = {result.name: result for result in self.runner.results if isinstance(result, CountResult)}
        claims, keys, problems = [], [], []
        requested = list(dict.fromkeys(args.get("rows", [])))
        tops, missing = [], []
        if self.match_question:
            requested = list(dict.fromkeys(self._same_total(key, counts) for key in requested))
            tops, missing = self._match_evidence(counts)
            # A model choosing by name can overlook the leader when only their agent identifies them.
            # Use that checked row for this count, including any ties below.
            for group in tops:
                for key in group:
                    name, index = key.split(".")
                    if counts[name].rows[int(index) - 1].player_name is None:
                        choices = {f"{name}.{i}" for i in range(1, len(counts[name].rows) + 1)}
                        requested = list(dict.fromkeys(key if pick in choices else pick for pick in requested))
            extra = [
                key for group in tops if set(requested).intersection(group) for key in group if key not in requested
            ]
            requested += extra[: MAX_CLAIMS - len(requested)]
        for key in requested:
            try:
                cited = self._cite(key, counts)
                claims += cited
                keys += [key] * len(cited)
            except ValueError as error:
                problems.append(Problem(part=key, rule=1, reason=str(error)))
        if args.get("options") and not args.get("rows"):
            problems.append(Problem(part="options", rule=1, reason=NO_FACT))
        reason = self._rounds_not_covered(claims) if claims else None
        doubt = self._doubt(claims, keys, missing, tops) if reason is None else None
        if doubt:
            self.may_doubt = False
            reason = doubt
        if reason:
            problems.append(Problem(part="rows", rule=1, reason=reason))
        others = self.others or OtherAgents()
        options = [others.option(option) for option in args.get("options", [])]
        verdict = self.check(claims, options)
        failed = {problem.part for problem in [*problems, *verdict.problems]}
        elsewhere = [f"option {i}" for i, option in enumerate(options, 1) if option.game_id]
        extra = [part for part in elsewhere if part not in failed][1:]
        problems += [Problem(part=part, rule=5, reason=ONE_OTHER) for part in extra]
        failed.update(extra)
        good = [item for i, item in enumerate(claims, 1) if f"claim {i}" not in failed]
        if good and not self._rounds_not_covered(good):
            self.good_claims = good
            self.good_options = [option for i, option in enumerate(options, 1) if f"option {i}" not in failed]
            # Nothing of such a draft is left out if it is shown after all.
            self.only_doubted = bool(doubt) and len(problems) + len(verdict.problems) == 1
        parts = {f"claim {i}": key for i, key in enumerate(keys, 1)}
        problems += [
            problem.model_copy(update={"part": parts.get(problem.part, problem.part)}) for problem in verdict.problems
        ]
        feedback = "\n".join(f"{problem.part}: {problem.reason}" for problem in problems)
        return Verdict(problems=problems, notes=verdict.notes), feedback

    def finish(self, *, ran_out: bool = False) -> Answer:
        """Show what passed in the last draft with usable claims. Without one, a question that ran out of time or calls
        shows the first fact of its latest counts."""
        if self.good_claims:
            verdict = self.check(self.good_claims, self.good_options)
            if not verdict.passed:
                # A whole-draft problem can make individually good claims incompatible together.
                # Keep the first compatible claims in draft order, then add back compatible options.
                claims, options = [], []
                for claim in self.good_claims:
                    if (checked := self.check([*claims, claim])).passed:
                        claims.append(claim)
                        verdict = checked
                for option in self.good_options:
                    if claims and (checked := self.check(claims, [*options, option])).passed:
                        options.append(option)
                        verdict = checked
                self.good_claims, self.good_options = claims, options
            if self.good_claims and verdict.passed and not self._rounds_not_covered(self.good_claims):
                return self.answered(verdict, left_out=not self.only_doubted, ran_out=ran_out)
        if not ran_out:
            return self.no_answer()
        found = []
        ranking = self.match_question and any(least is not None for _, least in self.match_question.measures)
        if ranking:
            counts = {result.name: result for result in self.runner.results if isinstance(result, CountResult)}
            best = [key for group in self._match_evidence(counts)[0] for key in group]
            found = [item for key in best[:MAX_CLAIMS] for item in self._cite(key, counts)]
        for result in () if found else reversed(self.runner.results):
            # The first player of a list isn't the answer to a ranking that couldn't be checked.
            if not isinstance(result, CountResult) or (ranking and result.tool == "kill_totals"):
                continue
            rounds = round_set_for(result, self.runner.results)
            for shown in shown_rows(result, self.runner.results, **self.context):
                if (
                    shown.claim is not None
                    and not self._match_row_problem(result, shown.row)
                    and self.asked_rounds.fits(shown.row, rounds)
                ):
                    found += self.spread(CitedClaim(shown.claim, result, shown.row))
                    break
            if len(found) >= 3:
                break
        verdict = self.check(found) if found else None
        return Answer(
            status="ran_out",
            message=RAN_OUT,
            ask_instead=self.suggestion(),
            not_looked_at=self.not_looked_at,
            calls=self.calls,
            claims=[self.fact(item) for item in found] if verdict and verdict.passed else [],
            notes=self._answer_notes(verdict, found) if verdict and verdict.passed else self._nothing_counted(),
        )


def answer_question(
    asked: Asked,
    model: Model,
    source: GameSource,
    open_game_id: str,
    coach_team_id: str,
    *,
    clock: Callable[[], float] = monotonic,
    seconds: float = QUESTION_SECONDS,
) -> Answer:
    answer = _answer(asked, model, source, open_game_id, coach_team_id, clock, seconds)
    if asks_about_first_kills(asked.question) and answer.message != NO_FIRST_KILLS:
        answer = answer.model_copy(update={"notes": [*answer.notes, NO_FIRST_KILLS]})
    return answer


def _answer(
    asked: Asked,
    model: Model,
    source: GameSource,
    open_game_id: str,
    coach_team_id: str,
    clock: Callable[[], float],
    seconds: float,
) -> Answer:
    runner = ToolRunner(source, open_game_id, coach_team_id, clock=clock, seconds=seconds)
    entry = source.entries.get(open_game_id)
    teams = {team.id: nonblank_text(team.name) for team in entry.game.teams} if entry else {}
    question = _Question(asked, runner, teams)
    try:
        games = question.prepare("find_games", {"game_id": open_game_id})
    except LimitReached:
        return question.finish(ran_out=True)
    except ValueError:
        return question.no_answer(unreadable=True)
    if not games.games or games.games[0].rounds is None:
        return question.no_answer(unreadable=True)
    game = games.games[0]
    question.match_question = match_question(
        asked.question,
        teams,
        coach_team_id,
        {player.player_name: player.team_id for player in game.players or [] if player.player_name},
    )
    if intent := question.match_question:
        # Read from the same text the match was, where "full  buys" and "éco" are "full buys" and "eco".
        said = match_name(asked.question)
        question.asked_rounds = replace(
            question.asked_rounds, match_team=intent.team_id, sides=sides_in(said), buys=buys_in(said)
        )
        question.match_player_names = [
            player.player_name
            for player in game.players or []
            if player.player_name and match_name(player.player_name) == intent.player
        ]
    other_id = next((key for key in teams if key != coach_team_id), coach_team_id)
    question.map_places = places_for_map(game.label.map)
    places = {place.name for place in question.map_places}
    highlighted = [place for place in dict.fromkeys(asked.highlighted) if place in places]
    question.game_set, question.places = games.name, highlighted
    question.other = other_id, teams.get(other_id) or "the other team"
    for item, instead in GAP_QUESTIONS.items():
        if question.check(gap=NotInData(item=item, instead=instead.format(they="they"))).passed:
            return Answer(
                status="not_in_data",
                item=item,
                message=NOT_IN_DATA,
                ask_instead=question.suggestion(instead),
                calls=question.calls,
            )
    if asks_only_about_first_kills(asked.question):
        instead = question.suggestion(ABOUT_KILLS)
        return question.no_answer().model_copy(update={"message": NO_FIRST_KILLS, "ask_instead": instead})
    if asks_why_won_or_lost(asked.question) or asks_who_played_better(asked.question):
        return question.no_answer()
    # A coach who asks to look at other games wants more than a card on this one.
    if asked.look in (None, "this_game") and (
        card := briefing_card(asked.question, teams, coach_team_id, highlighted, question.map_places, game.label.map)
    ):
        nameless = "our team" if card.team_id == coach_team_id else "the other team"
        return question.brief(card, teams[card.team_id] or nameless)
    sent_back = 0
    drafts = 0
    limit_announced = False
    try:
        review = runner.review_context(asked.view, highlighted, game, other_id) if asked.view is not None else None
        their_side = review.opponent_side if review is not None else None
        from .setup_answer import SetupQuestion, read_setup  # It and WideQuestion build on this module.

        players = {
            player.player_name: player.team_id for player in game.players or [] if player.player_name and player.team_id
        }

        def reach_for(look: Look | None) -> Reach | None:
            return read_reach(asked.question, look, source.entries, open_game_id, coach_team_id, their_side, players)

        setup, reach = read_setup(asked.question, highlighted, places), None
        if setup is not None:
            question = SetupQuestion(asked, source, setup, game, coach_team_id, runner, clock)
        elif (reach := reach_for(asked.look)) is not None:
            if reach.problem:
                return question.no_answer().model_copy(update={"message": reach.problem})
            from .wide import WideQuestion

            question = WideQuestion(asked, source, reach, game, coach_team_id, runner, clock)
        if setup is not None or reach is not None:
            runner = question.runner
            if (started := question.start(highlighted, review)) is None:
                return question.no_answer()
            tools, messages = started
        else:
            tools = ToolList(game, coach_team_id, teams)
            opening = question.open(other_id, coach_team_id, games.name)
            question.name_wider_look(asked, source, reach_for("same_map"))
            direct, already_counted = question.count_directly()
            if direct is not None:
                return direct
            opening.extend(already_counted)
            # The open round's sides only decide the order for a question about that round, such as "like this".
            names = {team: [name] if name else [] for team, name in teams.items()}
            for name, team in players.items():
                if team in names:
                    names[team].append(name)
            named = names.get(other_id, ()), names.get(coach_team_id, ())
            side = side_to_count(asked.question, *named)
            # "How do we break their hold here?" is about their defense, also while they attack in the open round.
            # "Where did they push this round?" is about the open round, whichever side they were on.
            about_open_round = (
                their_side is not None
                and asks_about_the_open_round(asked.question, place_shown=bool(highlighted))
                and (
                    THIS_ROUND.search(asked.question) is not None
                    or side_to_count(asked.question, *named, firmly=True) in (None, their_side)
                )
            )
            attack_first = about_open_round and their_side == "attacker"
            # A side the question names is held to by `not_covered`. Without another team there is none to hold to.
            if not question.asked_rounds.sides and other_id != coach_team_id:
                question.their_side = their_side if about_open_round else side
            if highlighted:
                opening.extend(
                    question.highlights(highlighted, attack_first=attack_first, side=None if about_open_round else side)
                )
                ours = [
                    player.agent for player in game.players or [] if player.team_id == coach_team_id and player.agent
                ]
                opening.extend(question.our_abilities(list(dict.fromkeys(ours))))
                # Only a question for advice needs an option, and the lookup takes some of its time.
                if may_need_options(asked.question, about_us=coach_team_id in question.asked_rounds.team_ids):
                    opening.extend(question.other_agents(tools, game, teams))
            messages = first_messages(
                asked, game, teams, coach_team_id, opening, review, about_open_round=about_open_round
            )
        question.sides = runner.open_sides()
        for _ in range(MAX_TURNS):
            remaining = runner.remaining_seconds
            if not remaining:
                break
            only_write = runner.remaining_calls == 0
            if only_write and not limit_announced:
                messages.append({"role": "user", "content": "Tool calls have run out. Use write_answer."})
                limit_announced = True
            reply = model.reply(messages, tools.schemas(only_write=only_write), seconds=remaining)
            if not runner.remaining_seconds:
                break
            messages.append(_assistant_message(reply))
            if not reply.calls:
                messages.append({"role": "user", "content": "Use a tool call or write_answer."})
            for call in reply.calls:
                if not runner.remaining_seconds:
                    return question.finish(ran_out=True)
                try:
                    if call.name != "write_answer" and not runner.remaining_calls:
                        raise ValueError("Tool calls have run out. Use write_answer.")
                    args = tools.parse(call.name, call.arguments)
                    if call.name == "write_answer":
                        if args.get("cannot_answer") and not args.get("rows"):
                            if (ask := question.ask_again(sent_back)) is None:
                                return question.finish(ran_out=not runner.remaining_calls)
                            sent_back += 1
                            raise ValueError(ask)
                        drafts += 1
                        question.may_doubt &= drafts < MAX_DRAFTS
                        verdict, content = question.draft(args)
                        if verdict.passed:
                            return question.answered(verdict)
                        if drafts == MAX_DRAFTS:
                            # The model isn't asked again. This is for whoever reads its steps.
                            messages.append({"role": "tool", "tool_call_id": call.id, "content": content})
                            return question.finish(ran_out=not runner.remaining_calls)
                    else:
                        if call.name == "find_rounds":
                            args["game_set"] = games.name
                        content = question.show(question.run(call.name, args))
                        if call.name == "agent_abilities" and reach is None:
                            content = "\n\n".join([content, *question.other_agents(tools, game, teams)])
                except ValueError as error:
                    content = str(error)
                messages.append({"role": "tool", "tool_call_id": call.id, "content": content})
    except LimitReached, ModelTimeout:
        pass
    return question.finish(ran_out=True)
