"""Write the note on a snapshot, when the coach asks for one in the snapshot pop-up (`write_snapshot_note`).

Plain code counts what the snapshot shows. The model gets those counts through the ask flow and only names rows, so
code writes every sentence and the checker checks it, as in an answer. Nothing here saves the note."""

import json
import math
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from itertools import chain, zip_longest
from time import monotonic

from pydantic import BaseModel, Field

from ..models import Position, Side, UnreadableGame
from ..places import MapPlace, nearest_place, places_for_map
from ..store import (
    DuelsTableView,
    DuelView,
    EconomyChartView,
    EconomyPlayerView,
    EconomyTeamView,
    HeatPlayersView,
    MapRegion,
    ReplayMapView,
    RoundTeamView,
    SnapshotView,
    StatsMapView,
    UtilityChoiceView,
    UtilityMapView,
    UtilityPlacesView,
)
from ..teams import nonblank_text
from .answer import UNREADABLE, Answer, CitedClaim, _Question, answer_question
from .model import Model, ModelReply, ToolCall
from .prompt import Asked
from .results import GameRow
from .runner import QUESTION_SECONDS, LimitReached, ToolRunner
from .show import Sides
from .source import GameReplay, GameSource
from .tables import round_ranges, shown_rows

MAX_SENTENCES = 3
# Places counted for a box on the map: those nearest its middle.
MAX_PLACES = 2
# A map of each player is one count a player, and a team has five players on the field.
MAX_PLAYERS = 5
QUESTION = (
    "Write a short note on this snapshot. What it shows is already counted. Send one to three of those rows, the ones "
    "that say the most about it, and no options."
)
NOTHING_COUNTED = "Little homie found nothing it can count in this snapshot."
NO_PLACE = "This box is not near a named place on the map, so little homie can't say where it is."
OTHER_GAMES = "This heat map has other games added. Little homie can only write about the open game."
NO_ROUNDS_PICKED = "No rounds are picked, so there is nothing to count."
NOT_ON_RECORD = "The match data has no record of the round in this snapshot."
OTHER_TEAM = "The team in this snapshot isn't one of this game's teams."
OUT_OF_TIME = "Little homie ran out of time before it could write a note. Try again."
# The round sets the ask flow gets ready for every question, by whether they are the coach's team's, and its side.
READY = {
    (False, "defender"): "R1",
    (False, "attacker"): "R2",
    (False, None): "R3",
    (True, "defender"): "R4",
    (True, "attacker"): "R5",
    (True, None): "R6",
}


class SnapshotNoteRequest(BaseModel):
    team_id: str = Field(description="The coach's team in this game.")
    view: SnapshotView


class SnapshotNote(BaseModel):
    text: str | None = Field(description="The checked note, or null when none can be written. `reason` then says why.")
    reason: str | None = Field(description="Why there is no note, in plain words. Null when there is one.")


class CannotWrite(ValueError):
    """Nothing in the snapshot can be counted. The message is for the coach."""


@dataclass(frozen=True)
class Count:
    """One count of what a snapshot shows, on one team's rounds of the open game."""

    tool: str
    ours: bool
    side: Side | None = None
    filters: dict[str, str] = field(default_factory=dict)


class _OnlyRounds:
    """The open game with only the rounds the snapshot shows, so nothing outside them is counted."""

    def __init__(self, source: GameSource, game_id: str, numbers: frozenset[int]):
        self._source = source
        self._game_id = game_id
        self._numbers = numbers

    @property
    def entries(self) -> Mapping:
        return self._source.entries

    @property
    def unreadable(self) -> Sequence[UnreadableGame]:
        return self._source.unreadable

    def read_game(self, game_id: str) -> GameReplay:
        detail, rounds = self._source.read_game(game_id)
        if game_id != self._game_id or detail.rounds is None:
            return detail, rounds
        kept = [record for record in detail.rounds if record.number in self._numbers]
        return detail.model_copy(update={"rounds": kept}), {n: rounds[n] for n in rounds.keys() & self._numbers}


class _CountsFirst:
    """The model, after a first turn that plain code takes: it runs the snapshot's counts, so their rows are the
    first thing the model reads."""

    def __init__(self, model: Model, counts: Sequence[Count], names: Mapping[str, str]):
        self._model = model
        self._counts = counts
        self._names = names

    def _arguments(self, count: Count, tools: list[dict]) -> str:
        offered = next(tool["function"]["parameters"] for tool in tools if tool["function"]["name"] == count.tool)
        filters = dict(count.filters)
        for key in filters.keys() & {"player", "against"}:
            # The tools take a player's name when the game's names tell every player apart, and any ID otherwise.
            if "enum" in offered["properties"][key]:
                filters[key] = self._names.get(filters[key], filters[key])
        return json.dumps({"round_set": READY[count.ours, count.side], **filters})

    def reply(self, messages: list[dict], tools: list[dict], *, seconds: float) -> ModelReply:
        counts, self._counts = self._counts, ()
        if not counts:
            return self._model.reply(messages, tools, seconds=seconds)
        return ModelReply(
            None,
            [
                ToolCall(f"snapshot-{index}", count.tool, self._arguments(count, tools))
                for index, count in enumerate(counts, 1)
            ],
        )


def rounds_shown(view: SnapshotView) -> frozenset[int] | None:
    """The only rounds a snapshot is about, or None for the whole game. The Replay shows a moment, which is counted as
    the rounds of its side: one round says nothing about how a team plays."""
    if isinstance(view, EconomyTeamView | EconomyPlayerView):
        return frozenset({view.round_number})
    if isinstance(view, StatsMapView) and view.stats == "economy":
        return frozenset({view.moment.round_number})
    if (heatmap := getattr(view, "heatmap", None)) is not None and heatmap.rounds is not None:
        return frozenset(heatmap.rounds)
    return None


def _places_in(region: MapRegion | None, places: list[MapPlace]) -> list[str | None]:
    """The places a box shows, the nearest to its middle first. None stands for the whole map."""
    if region is None:
        return [None]
    middle = Position(x=(region.x_min + region.x_max) / 2, y=(region.y_min + region.y_max) / 2)
    inside = sorted(
        (math.hypot(place.x - middle.x, place.y - middle.y), place.name)
        for place in places
        if region.x_min <= place.x <= region.x_max and region.y_min <= place.y <= region.y_max
    )
    names = list(dict.fromkeys(name for _, name in inside)) or [nearest_place(places, middle)[0]]
    if names == [None]:
        raise CannotWrite(NO_PLACE)
    return names[:MAX_PLACES]


def snapshot_counts(
    view: SnapshotView, game: GameRow, sides: Sides, teams: Sequence[str], coach_team_id: str
) -> list[Count]:
    """The counts that say what a snapshot shows, with its filters."""

    def ours(team_id: str) -> bool:
        if team_id not in teams:
            raise CannotWrite(OTHER_TEAM)
        return team_id == coach_team_id

    def count(tool: str, own: bool, side: Side | None = None, **filters: str | None) -> Count:
        return Count(tool, own, side, {key: value for key, value in filters.items() if value is not None})

    def areas() -> list[str | None]:
        return _places_in(getattr(view, "region", None), places_for_map(game.label.map))

    if isinstance(view, ReplayMapView | RoundTeamView):
        if view.round_number not in {ref.round_number for ref in game.rounds or []}:
            raise CannotWrite(NOT_ON_RECORD)
        # The map shows both teams. The note is about the opponent, as the answers about a place are.
        own = isinstance(view, RoundTeamView) and ours(view.team_id)
        team_id = coach_team_id if own else next((team for team in teams if team != coach_team_id), None)
        side = sides.get((team_id, view.round_number))
        return [
            item
            for area in areas()
            for item in (
                count("position_heat", own, side, area=area),
                count("ability_use", own, side, area=area, split_by="facing" if area else "area"),
            )
        ]
    if isinstance(view, UtilityMapView | UtilityChoiceView | UtilityPlacesView):
        choice = view.utility
        # The Utility tab opens on the opponent, the Heatmap on the coach's team.
        own = choice.team_id is not None and ours(choice.team_id)
        shown = dict(player=choice.player_id, part=choice.part)
        if isinstance(view, UtilityChoiceView):
            # The panel lists every ability of the player.
            return [count("ability_use", own, choice.side, **shown)]
        kept = choice.place.removeprefix("named:") if choice.place and choice.place.startswith("named:") else None
        return [
            count(
                "ability_use",
                own,
                choice.side,
                ability=choice.ability_id,
                area=area,
                split_by="facing" if area else "area",
                **shown,
            )
            for area in ([kept] if kept else areas())
        ]
    if (heatmap := getattr(view, "heatmap", None)) is not None:
        own = heatmap.team_id is None or ours(heatmap.team_id)
        tool, kind = ("position_heat", None) if heatmap.kind == "positions" else ("count_kills", heatmap.kind)
        players = [heatmap.player_id]
        if isinstance(view, HeatPlayersView):
            team_id = coach_team_id if own else heatmap.team_id
            team = [player.player_id for player in game.players or [] if player.team_id == team_id and player.player_id]
            players = list(dict.fromkeys(team))[:MAX_PLAYERS]
        return [
            count(tool, own, heatmap.side, player=player, part=heatmap.part, kind=kind, area=area)
            for player in players
            for area in areas()
        ]
    if isinstance(view, DuelView):
        return [count("duels", True, player=view.row_player_id, against=view.col_player_id)]
    if isinstance(view, DuelsTableView):
        return [count("duels", True)]
    if isinstance(view, StatsMapView):
        if view.pair is not None:
            return [count("duels", True, player=view.pair.row_player_id, against=view.pair.col_player_id)]
        return [count("count_kills", own, kind="kills", area=area) for area in areas() for own in (True, False)]
    if isinstance(view, EconomyChartView):
        return [count("economy", True), count("economy", False)]
    if isinstance(view, EconomyTeamView):
        own = ours(view.team_id)
        return [count("economy", own), count("weapon_use", own, action="had")]
    if isinstance(view, EconomyPlayerView):
        return [count("weapon_use", ours(view.team_id), action="had", player=view.player_id)]
    raise CannotWrite(NOTHING_COUNTED)


def _counted_answer(
    question: _Question, view: SnapshotView, game: GameRow, teams: Sequence[str], coach_team_id: str
) -> tuple[list[Count], Answer | None]:
    """The snapshot's counts, and the checked answer plain code picks from them: the most rounds first, one from each
    count in turn. A spawn is skipped unless the box is on it, since every round starts there."""
    counts = snapshot_counts(view, game, question.runner.open_sides(), teams, coach_team_id)
    spawns = {place.name for place in places_for_map(game.label.map) if place.region == "Spawn"}
    found: list[list[CitedClaim]] = []
    for item in counts:
        result = question.prepare(item.tool, {"round_set": READY[item.ours, item.side], **item.filters})
        found.append(
            [
                CitedClaim(shown.claim, result, shown.row)
                for shown in shown_rows(result, question.runner.results, **question.context)
                if shown.claim is not None
                and ("area" in item.filters or getattr(shown.row, "area", None) not in spawns)
            ]
        )
    in_turn = [fact for fact in chain.from_iterable(zip_longest(*found)) if fact is not None]
    # What did happen says more than what didn't, so a count of zero is used only when there is nothing else.
    for fact in [fact for fact in in_turn if fact.row.count] or in_turn[:1]:
        if len(question.good_claims) < MAX_SENTENCES and question.check([*question.good_claims, fact]).passed:
            question.good_claims.append(fact)
    if not question.good_claims:
        return counts, None
    return counts, question.answered(question.check(question.good_claims))


def note_text(answer: Answer, numbers: frozenset[int] | None) -> str:
    """The checked sentences, then what they can't say about the rounds counted. A note has nowhere else to say it."""
    claims = answer.claims[:MAX_SENTENCES]
    lines = [claim.text for claim in claims]
    if numbers is not None:
        ticks = [tick for claim in claims for tick in claim.ticks]
        lines.append(f"Counted over {round_ranges(ticks)} only.")
    for claim in claims:
        # A sentence says the side and the buy level, but not who won, and a sentence about fights says neither.
        if ", " in claim.counted_over or (claim.tool == "duels" and " on " in claim.counted_over):
            lines.append(f"Counted over {claim.counted_over}.")
        lines.extend(claim.not_counted)
    # The answer's other notes suggest a next question, which a note has no use for.
    lines.extend(note for note in answer.notes if note.startswith("Small sample"))
    return " ".join(dict.fromkeys(lines))


def write_note(
    view: SnapshotView,
    model: Model,
    source: GameSource,
    open_game_id: str,
    coach_team_id: str,
    *,
    clock: Callable[[], float] = monotonic,
    seconds: float = QUESTION_SECONDS,
) -> SnapshotNote:
    deadline = clock() + seconds
    if heatmap := getattr(view, "heatmap", None):
        if heatmap.other_games:
            return SnapshotNote(text=None, reason=OTHER_GAMES)
        if heatmap.rounds == []:
            return SnapshotNote(text=None, reason=NO_ROUNDS_PICKED)
    numbers = rounds_shown(view)
    if numbers is not None:
        source = _OnlyRounds(source, open_game_id, numbers)
    asked = Asked(question=QUESTION, view=view)
    names = {team.id: nonblank_text(team.name) for team in source.entries[open_game_id].game.teams}
    question = _Question(asked, ToolRunner(source, open_game_id, coach_team_id, clock=clock, seconds=seconds), names)
    try:
        games = question.prepare("find_games", {"game_id": open_game_id})
        if not games.games or games.games[0].rounds is None:
            return SnapshotNote(text=None, reason=UNREADABLE)
        game = games.games[0]
        if numbers is not None and not game.rounds:
            return SnapshotNote(text=None, reason=NOT_ON_RECORD)
        opponent_id = next((team_id for team_id in names if team_id != coach_team_id), coach_team_id)
        question.open(opponent_id, coach_team_id, games.name)
        counts, counted = _counted_answer(question, view, game, list(names), coach_team_id)
    except LimitReached:
        return SnapshotNote(text=None, reason=OUT_OF_TIME)
    except CannotWrite as error:
        return SnapshotNote(text=None, reason=str(error))
    except ValueError:
        # A filter the game doesn't know, such as a player who isn't in it.
        return SnapshotNote(text=None, reason=NOTHING_COUNTED)
    if counted is None:
        return SnapshotNote(text=None, reason=NOTHING_COUNTED)
    players = {
        player.player_id: player.player_name
        for player in game.players or []
        if player.player_id is not None and player.player_name is not None
    }
    answer = answer_question(
        asked,
        _CountsFirst(model, counts, players),
        source,
        open_game_id,
        coach_team_id,
        clock=clock,
        seconds=max(0.0, deadline - clock()),
    )
    # An answer that ran out can show counts the model ran for something else. `left_out` marks a checked draft.
    written = answer.claims and (answer.status == "answered" or answer.left_out)
    return SnapshotNote(text=note_text(answer if written else counted, numbers), reason=None)
