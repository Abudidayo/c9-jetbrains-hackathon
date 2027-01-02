"""Write the note on a snapshot, when the coach asks for one in the snapshot pop-up (`write_snapshot_note`).

Plain code counts what the snapshot shows and checks a sentence for each row. The model only picks which of those rows
the note says. Nothing here saves the note."""

from collections import Counter
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from itertools import chain, product, zip_longest
from time import monotonic

from pydantic import BaseModel, Field

from ..agents import name_key
from ..heatmap import CELL_SIZE, HeatQuery, cell_of, count_heat
from ..models import Cast, PlayerSample, Position, Side, UnreadableGame
from ..places import MapPlace, nearest_place, places_for_map
from ..store import (
    DuelsTableView,
    DuelView,
    EconomyChartView,
    EconomyPlayerView,
    EconomyTeamView,
    HeatPlayersView,
    MapPart,
    ReplayMapView,
    RoundTeamView,
    SnapshotView,
    StatsMapView,
    UtilityChoiceView,
    UtilityMapView,
    UtilityPlacesView,
)
from ..teams import nonblank_text
from ..utility import collect_utility_evidence
from .answer import UNREADABLE, Answer, CitedClaim, _Question
from .count import HEAT_ROUND_REASONS, heat_area
from .kept import heat_evidence
from .model import Model, ModelTimeout
from .prompt import Asked
from .results import GameRow
from .runner import QUESTION_SECONDS, LimitReached, ToolRunner
from .show import Sides
from .source import GameReplay, GameSource
from .tables import round_ranges, shown_rows
from .tool_list import ToolList

MAX_SENTENCES = 3
# Places counted for a box on the map: those with the most marks in it.
MAX_PLACES = 2
# A map of each player is one count a player, and a team has five players on the field.
MAX_PLAYERS = 5
QUESTION = "Write a short note on this snapshot. Send the one to three rows that say the most about it, and no options."
RULES = """You help a Valorant coach note what a snapshot of one game shows. "They" are {they} and "we" are {we}.
Send write_answer with one to three of the rows below. The app writes out each row's sentence."""
FEW_ROUNDS = " Only a few rounds."
# How long the Replay shows where an ability was used from (web/src/review/RecentCasts.tsx).
CAST_SECONDS = 3
NOTHING_COUNTED = "Little homie found nothing it can count in this snapshot."
EMPTY_BOX = "There is nothing in this box for little homie to count."
NO_PLACE = "Little homie can only count what is at a named place on the map."
NO_TEAM = "The match data doesn't say which team used the ability in this box, so little homie can't count it."
WHOLE_MAP_ONLY = "Little homie can't count fights in one part of the map. Take the whole map for a note on them."
NO_PLANT = "The spike wasn't planted in these rounds, so there is nothing after the plant to count."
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


@dataclass(frozen=True)
class _Mark:
    # Where the picture may draw it, each with the place the counts name it by, or None when they can't.
    spots: list[tuple[Position, str | None]]
    team_id: str | None
    kind: str | None = None
    times: int = 1
    # A heat map's square and a kill are known to a square of the map, so the mark reaches this far each way.
    reach: float = 0.0  # zero-ok: a size on the map, not a count. A recorded position is a point.


def _drawn_places(samples: Iterable[PlayerSample]) -> Iterator[PlayerSample]:
    """The records a player's way on the map is drawn between (`pathOf` in web/src/map/frame.ts). A sample carries the
    last recorded place, so the same place again is not a new record of it, unless the player is alive again."""
    spots: dict[str, Position] = {}
    before: dict[str, PlayerSample] = {}
    for sample in samples:
        last = before.get(sample.player_id)
        before[sample.player_id] = sample
        resumes = sample.alive is True and last is not None and not (last.alive is True and last.position)
        if sample.position is None or (sample.position == spots.get(sample.player_id) and not resumes):
            continue
        spots[sample.player_id] = sample.position
        yield sample


def _marks(view: MapPart, replay: GameReplay, places: list[MapPlace], coach_team_id: str) -> Iterator[_Mark]:
    """What a map picture draws, read as the picture reads it."""
    detail, rounds = replay
    if isinstance(view, ReplayMapView):
        data = rounds[view.round_number]
        if data.started_at is None:
            return
        moment = data.started_at + timedelta(seconds=view.seconds)
        # The picture shows every player, with their team from the game's list when the round's own records give none.
        timeline = data.timeline(detail.game.id, every_player=True)
        teams = {player.player_id: player.team_id for player in timeline.roster}
        teams |= {sample.player_id: sample.team_id for sample in timeline.players or []}
        now = {sample.player_id: sample for sample in timeline.players or [] if sample.at <= moment}
        still: dict[str, list[datetime]] = {}
        for there in timeline.still:
            if there.there:
                still.setdefault(there.player_id, []).append(there.at)
        drawn = list(_drawn_places(timeline.players or []))
        before = {sample.player_id: sample for sample in drawn if sample.at <= moment}
        after = {sample.player_id: sample for sample in reversed(drawn) if sample.at > moment}
        for player_id, last in before.items():
            if now[player_id].position is None:
                continue
            spots = [last.position]
            to = after.get(player_id)
            stood = [at for at in still.get(player_id, []) if last.at < at and (to is None or at < to.at)]
            if to is not None and not any(at >= moment for at in stood):
                # The Replay moves a player between two recorded places, once they were last seen in the first, unless
                # the coach chose recorded spots.
                left = max([last.at, *stood])
                way = (moment - left) / (to.at - left)
                spots.append(
                    Position(
                        x=last.position.x + (to.position.x - last.position.x) * way,
                        y=last.position.y + (to.position.y - last.position.y) * way,
                    )
                )
            yield _Mark([(spot, heat_area(cell_of(spot), places)) for spot in spots], last.team_id)
        for cast in timeline.events or []:
            if not isinstance(cast, Cast) or cast.cast_position is None or cast.at > moment:
                continue
            stays = cast.screen_deploy or name_key(cast.ability_id) == "turret"
            if stays or moment - cast.at < timedelta(seconds=CAST_SECONDS):
                place = nearest_place(places, cast.cast_position)[0]
                yield _Mark([(cast.cast_position, place)], teams.get(cast.player_id))
        return
    if isinstance(view, UtilityMapView):
        choice = view.utility
        for use in collect_utility_evidence(detail, rounds).uses:
            if (
                use.cast_position is not None
                and (use.team_id == choice.team_id if choice.team_id else use.team_id != coach_team_id)
                and choice.player_id in (None, use.player_id)
                and choice.ability_id in (None, use.ability_id)
                and choice.side in (None, use.side)
                and choice.part in (None, use.part)
                and choice.place in (None, f"named:{use.place}")
            ):
                yield _Mark([(use.cast_position, use.place)], use.team_id)
        return
    query = HeatQuery(show=("kills", "deaths"))
    if not isinstance(view, StatsMapView):
        heat = view.heatmap
        query = HeatQuery(
            side=heat.side,
            part=heat.part,
            team_id=heat.team_id or coach_team_id,
            player_ids=(heat.player_id,) if heat.player_id else (),
            show=(heat.kind,),
        )
    for team in count_heat([heat_evidence(detail, rounds)], query).teams:
        for kind in query.show:
            for cell in getattr(team, kind).cells:
                middle = Position(x=(cell.cell_x + 0.5) * CELL_SIZE, y=(cell.cell_y + 0.5) * CELL_SIZE)
                area = heat_area((cell.cell_x, cell.cell_y), places)
                yield _Mark([(middle, area)], team.team_id, kind, cell.count, CELL_SIZE / 2)


def _in_box(
    view: SnapshotView, game: GameRow, replay: GameReplay, coach_team_id: str
) -> Iterator[tuple[_Mark, str | None]]:
    """The marks in the snapshot's box, each once, with a place it is at there. A player on the way between two places
    can have both in the box: the recorded one comes first, then the estimated one, and a spawn last."""
    region = getattr(view, "region", None)
    if region is None:
        return
    places = [place for place in places_for_map(game.label.map) if place.name.strip()]
    spawns = _spawns(game)
    for mark in _marks(view, replay, places, coach_team_id):
        here = [
            place
            for at, place in mark.spots
            if region.x_min - mark.reach <= at.x <= region.x_max + mark.reach
            and region.y_min - mark.reach <= at.y <= region.y_max + mark.reach
        ]
        if here:
            yield mark, min((place for place in here if place is not None), key=spawns.__contains__, default=None)


def _areas(
    view: SnapshotView,
    game: GameRow,
    replay: GameReplay,
    coach_team_id: str,
    own: bool | None = None,
    kind: str | None = None,
) -> list[str | None]:
    """The places to count: the ones with the most marks in the box, or None for the whole map. A picture that draws
    both teams, or both ends of a kill, is asked for the marks of one. A spawn is counted only when the box shows no
    other place, since every round starts there."""
    if getattr(view, "region", None) is None:
        return [None]
    if not any(place.name.strip() for place in places_for_map(game.label.map)):
        raise CannotWrite(NO_PLACE)
    inside: Counter[str | None] = Counter()
    no_team = False
    for mark, place in _in_box(view, game, replay, coach_team_id):
        if not mark.team_id:
            no_team = True
        elif own in (None, mark.team_id == coach_team_id) and kind in (None, mark.kind):
            inside[place] += mark.times
    if not inside:
        raise CannotWrite(NO_TEAM if no_team else EMPTY_BOX)
    names = [name for name, _ in inside.most_common() if name is not None]
    if not names:
        raise CannotWrite(NO_PLACE)
    return ([name for name in names if name not in _spawns(game)] or names)[:MAX_PLACES]


def _spawns(game: GameRow) -> set[str]:
    return {place.name for place in places_for_map(game.label.map) if place.region == "Spawn"}


def snapshot_counts(
    view: SnapshotView, game: GameRow, replay: GameReplay, sides: Sides, teams: Sequence[str], coach_team_id: str
) -> list[Count]:
    """The counts that say what a snapshot shows, with its filters."""

    def ours(team_id: str) -> bool:
        if team_id not in teams:
            raise CannotWrite(OTHER_TEAM)
        return team_id == coach_team_id

    def count(tool: str, own: bool, side: Side | None = None, **filters: str | None) -> Count:
        return Count(tool, own, side, {key: value for key, value in filters.items() if value is not None})

    def areas(own: bool | None = None, kind: str | None = None) -> list[str | None]:
        return _areas(view, game, replay, coach_team_id, own, kind)

    if isinstance(view, ReplayMapView | RoundTeamView):
        if view.round_number not in {ref.round_number for ref in game.rounds or []}:
            raise CannotWrite(NOT_ON_RECORD)
        # The map shows both teams. The note is about the opponent, as the answers about a place are, unless the box is
        # round the coach's own players.
        if isinstance(view, RoundTeamView):
            own, shown_areas = ours(view.team_id), areas()
        else:
            try:
                own, shown_areas = False, areas(own=False)
            except CannotWrite:
                own, shown_areas = True, areas(own=True)
        team_id = coach_team_id if own else next((team for team in teams if team != coach_team_id), None)
        side = sides.get((team_id, view.round_number))
        return [
            item
            for area in shown_areas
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
        status, _, kept = (choice.place or "").partition(":")
        if status not in ("", "named"):
            raise CannotWrite(NO_PLACE)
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
            for area in ([kept] if kept and getattr(view, "region", None) is None else areas())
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
            if view.region is not None:
                # No count is of one pair's fights in a place.
                raise CannotWrite(WHOLE_MAP_ONLY)
            return [count("duels", True, player=view.pair.row_player_id, against=view.pair.col_player_id)]
        # The map draws both ends of each kill. Each is counted where the box shows one.
        counts = []
        for kind, own in product(("kills", "deaths"), (True, False)):
            try:
                counts += [count("count_kills", own, kind=kind, area=area) for area in areas(own, kind)]
            except CannotWrite as error:
                reason = error
        if not counts:
            raise reason
        return counts
    if isinstance(view, EconomyChartView):
        return [count("economy", True), count("economy", False)]
    if isinstance(view, EconomyTeamView):
        own = ours(view.team_id)
        return [count("economy", own), count("weapon_use", own, action="had")]
    if isinstance(view, EconomyPlayerView):
        return [count("weapon_use", ours(view.team_id), action="had", player=view.player_id)]
    raise CannotWrite(NOTHING_COUNTED)


def _facts(question: _Question, counts: Sequence[Count], spawns: set[str]) -> dict[str, CitedClaim]:
    """The rows a note can say, one from each count in turn, the most rounds first. A row that found nothing is one only
    when no row found anything, and a spawn only when the count is of it, since every round starts there."""
    results = [
        question.prepare(item.tool, {"round_set": READY[item.ours, item.side], **item.filters}) for item in counts
    ]
    left_out = [ref.reason for result in results for ref in result.excluded_rounds]
    if set(left_out) == {HEAT_ROUND_REASONS["no_plant"]} and not any(result.sample.rounds for result in results):
        raise CannotWrite(NO_PLANT)
    found = [
        [
            (shown.key, CitedClaim(shown.claim, result, shown.row))
            for shown in shown_rows(result, question.runner.results, **question.context)
            if shown.claim is not None
            and (result.filters.get("area") or getattr(shown.row, "area", None) not in spawns)
        ]
        for result in results
    ]
    in_turn = [fact for fact in chain.from_iterable(zip_longest(*found)) if fact is not None]
    return dict([(key, fact) for key, fact in in_turn if fact.row.count] or in_turn[:1])


def _picked(
    question: _Question,
    model: Model,
    facts: Mapping[str, CitedClaim],
    game: GameRow,
    names: Mapping[str, str | None],
    view: SnapshotView,
) -> list[CitedClaim]:
    """The facts the model picks. It can name no other row, and picks none when it runs out of time."""
    runner = question.runner
    they = next((team_id for team_id in names if team_id != runner.coach_team_id), runner.coach_team_id)
    rules = RULES.format(they=names[they] or "the other team", we=names[runner.coach_team_id] or "our team")
    rows = [f"{key} {fact.claim.text} [{round_ranges(fact.claim.rounds)}]" for key, fact in facts.items()]
    tools = ToolList(game, runner.coach_team_id, dict(names))
    try:
        review = runner.review_context(view, [], game, they)
        messages = [
            {"role": "system", "content": "\n\n".join([rules, review.text, "\n".join(rows)])},
            {"role": "user", "content": QUESTION},
        ]
        reply = model.reply(messages, tools.schemas(only_write=True), seconds=runner.remaining_seconds)
        picked = [
            key
            for call in reply.calls
            if call.name == "write_answer"
            for key in tools.parse(call.name, call.arguments).get("rows", [])
        ]
    except LimitReached, ModelTimeout, ValueError:
        return []
    return [facts[key] for key in dict.fromkeys(picked) if key in facts]


def _checked(question: _Question, facts: Iterable[CitedClaim]) -> list[CitedClaim]:
    """The first facts that pass the checker together."""
    good: list[CitedClaim] = []
    for fact in facts:
        if len(good) < MAX_SENTENCES and question.check([*good, fact]).passed:
            good.append(fact)
    return good


def note_text(answer: Answer, numbers: frozenset[int] | None, no_team: int) -> str:
    """The checked sentences, then what they can't say about the rounds counted, and how many abilities in the box have
    no known team. A note has nowhere else to say it."""
    claims = answer.claims
    lines = [claim.text for claim in claims]
    ticks = [tick for claim in claims for tick in claim.ticks]
    one_round = numbers is not None and len({tick.round_number for tick in ticks}) == 1
    if all(line.endswith(FEW_ROUNDS) for line in lines):
        # Said once for all of them, and by the round's own number when there is only one.
        lines = [line.removesuffix(FEW_ROUNDS) for line in lines] + ([] if one_round else [FEW_ROUNDS.strip()])
    if numbers is not None:
        lines.append(f"Counted over {round_ranges(ticks)} only.")
    for claim in claims:
        lines.extend(claim.not_counted)
    if no_team:
        uses, them = ("use", "it") if no_team == 1 else ("uses", "them")
        lines.append(
            f"Left out {no_team} ability {uses} in the box: the match data doesn't say which team used {them}."
        )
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
    if heatmap := getattr(view, "heatmap", None):
        if heatmap.other_games:
            return SnapshotNote(text=None, reason=OTHER_GAMES)
        if heatmap.rounds == []:
            return SnapshotNote(text=None, reason=NO_ROUNDS_PICKED)
    numbers = rounds_shown(view)
    if numbers is not None:
        source = _OnlyRounds(source, open_game_id, numbers)
    names = {team.id: nonblank_text(team.name) for team in source.entries[open_game_id].game.teams}
    runner = ToolRunner(source, open_game_id, coach_team_id, clock=clock, seconds=seconds)
    question = _Question(Asked(question=QUESTION), runner, names)
    try:
        games = question.prepare("find_games", {"game_id": open_game_id})
        if not games.games or games.games[0].rounds is None:
            return SnapshotNote(text=None, reason=UNREADABLE)
        game = games.games[0]
        if numbers is not None and not game.rounds:
            return SnapshotNote(text=None, reason=NOT_ON_RECORD)
        opponent_id = next((team_id for team_id in names if team_id != coach_team_id), coach_team_id)
        question.open(opponent_id, coach_team_id, games.name)
        replay = source.read_game(open_game_id)
        counts = snapshot_counts(view, game, replay, runner.open_sides(), list(names), coach_team_id)
        facts = _facts(question, counts, _spawns(game))
        if isinstance(view, ReplayMapView) and not any(fact.row.count for fact in facts.values()):
            # The box shows a player on the way through a place where their team was never recorded.
            raise CannotWrite(NOTHING_COUNTED)
    except LimitReached:
        return SnapshotNote(text=None, reason=OUT_OF_TIME)
    except CannotWrite as error:
        return SnapshotNote(text=None, reason=str(error))
    except ValueError:
        # A filter the game doesn't know, such as a player who isn't in it.
        return SnapshotNote(text=None, reason=NOTHING_COUNTED)
    if not facts:
        return SnapshotNote(text=None, reason=NOTHING_COUNTED)
    # With no pick from the model, the note is the first of the snapshot's own counts.
    question.good_claims = _checked(question, _picked(question, model, facts, game, names, view)) or _checked(
        question, facts.values()
    )
    answer = question.answered(question.check(question.good_claims))
    no_team = sum(not mark.team_id for mark, _ in _in_box(view, game, replay, coach_team_id))
    return SnapshotNote(text=note_text(answer, numbers, no_team), reason=None)
