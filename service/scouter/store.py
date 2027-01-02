"""Local files owned by the coach. Match data is never opened for a save."""

import json
import os
from collections.abc import Callable, Iterable
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from threading import Lock
from typing import Annotated, ClassVar, Literal, Protocol, Self

from fastapi import APIRouter, Header, HTTPException, Request, Response
from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    JsonValue,
    TypeAdapter,
    ValidationError,
    ValidationInfo,
    ValidatorFunctionWrapHandler,
    field_validator,
    model_validator,
)
from pydantic_core import PydanticCustomError

from .models import ErrorResponse, HeatLayerKind, Side
from .round_parts import RoundPart

DEFAULT_STORE = Path(__file__).resolve().parents[2] / "data" / "coach-work"
type EvaluationStatus = Literal["Not started", "In progress", "Done"]


class MyTeam(BaseModel):
    team_id: Annotated[str, Field(min_length=1)]


TEXT_LIMIT = 20_000
BLOCK_LIMIT = 500
# Read with this context, saved work opens even when it is over today's limits, so the coach can shorten it.
STORED = {"stored": True}
# The most values a document's free-form content holds, counted before it is read any further: every list, object,
# text, number and true, false or null counts one. Far more than a full board of drawings, and it keeps how much room a
# parsed document takes in proportion to its size.
CONTENT_ITEMS = 300_000
# A snapshot's drawings within their character limit never reach this.
SNAPSHOT_ITEMS = 100_000
# Read with this context, a snapshot's drawings over SNAPSHOT_ITEMS are taken in and counted again by
# check_snapshot_drawings, which lets one saved before the limit be saved again as it is (DECISIONS D-037).
COUNTED_LATER = {"counted_later": True}
TOO_MANY_VALUES = "too_many_values"


def _stored(info: ValidationInfo) -> bool:
    return bool(info.context and info.context.get("stored"))


def _counted_later(info: ValidationInfo) -> bool:
    return bool(info.context and info.context.get("counted_later"))


def more_items_than(value: object, most: int) -> bool:
    """Whether the JSON value holds more than `most` values, counting no further than that."""
    waiting, seen = [value], 0
    while waiting:
        item = waiting.pop()
        seen += 1
        if seen > most:
            return True
        if isinstance(item, dict):
            waiting.extend(item.values())
        elif isinstance(item, list):
            waiting.extend(item)
    return False


def _few_items(most: int, *, later: bool = False):
    """Refuses more than `most` values. With `later`, a caller that reads with COUNTED_LATER counts them itself."""

    def check(value: object, info: ValidationInfo) -> object:
        if _stored(info) or (later and _counted_later(info)):
            return value
        if more_items_than(value, most):
            raise PydanticCustomError(TOO_MANY_VALUES, "This holds more than {most} values.", {"most": f"{most:,}"})
        return value

    return check


class WorkDocument(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    # None for a document whose content has shapes and limits of its own.
    content_items: ClassVar[int | None] = CONTENT_ITEMS
    schema_version: Annotated[int, Field(strict=True, ge=1)]
    updated_at: AwareDatetime
    content: JsonValue

    @model_validator(mode="before")
    @classmethod
    def few_enough_items(cls, data: object, info: ValidationInfo) -> object:
        if cls.content_items is not None and isinstance(data, dict) and "content" in data:
            _few_items(cls.content_items)(data["content"], info)
        return data


def _text_fits(text: str, info: ValidationInfo) -> str:
    if len(text) > TEXT_LIMIT and not _stored(info):
        raise ValueError(f"A text holds up to {TEXT_LIMIT:,} characters.")
    return text


type BlockId = Annotated[str, Field(min_length=1, max_length=64)]
type BlockText = Annotated[str, AfterValidator(_text_fits), Field(json_schema_extra={"maxLength": TEXT_LIMIT})]


class Block(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: BlockId


class HeadingBlock(Block):
    kind: Literal["heading"]
    text: BlockText


type RoundNumber = Annotated[int, Field(strict=True, ge=1)]
type Seconds = Annotated[float, Field(ge=0, le=36_000)]


class ViewModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class RoundMoment(ViewModel):
    """The round and moment the round bar was on, so a snapshot or a note goes back to them."""

    round_number: RoundNumber
    seconds: Seconds = Field(description="Seconds from the start of the round.")


class TextBlock(Block):
    """Body text the coach writes."""

    kind: Literal["text"]
    text: BlockText
    moment: RoundMoment | None = Field(
        default=None,
        exclude_if=lambda moment: moment is None,
        description="The round and moment the coach was watching when they wrote it in the note bar.",
    )


type ViewId = Annotated[str, Field(min_length=1, max_length=200)]
# The most drawing one snapshot keeps, as the length of its drawings written as compact JSON: a long pen line or two
# fits, a whole board of long lines does not. A snapshot saved before the limit still opens and saves as it is.
SNAPSHOT_DRAWINGS_LIMIT = 200_000
TOO_MUCH_DRAWING = (
    f"A snapshot keeps up to {SNAPSHOT_DRAWINGS_LIMIT:,} characters of drawings. "
    "Take a smaller box or clear some drawings."
)


def drawings_size(drawings: list[JsonValue]) -> int:
    return len(json.dumps(drawings, ensure_ascii=False, separators=(",", ":"), allow_nan=False))


# A drawing is kept as the web app saved it in the drawings document, which the service keeps opaque too.
type SnapshotDrawings = Annotated[
    list[JsonValue],
    BeforeValidator(_few_items(SNAPSHOT_ITEMS, later=True)),
    Field(
        max_length=500,
        json_schema_extra={"description": f"Up to {SNAPSHOT_DRAWINGS_LIMIT:,} characters written as compact JSON."},
    ),
]


class MapRegion(ViewModel):
    """The box the coach dragged on the map, in game coordinates, the units the drawings are saved in."""

    x_min: float
    y_min: float
    x_max: float
    y_max: float

    @model_validator(mode="after")
    def has_area(self) -> Self:
        if self.x_max <= self.x_min or self.y_max <= self.y_min:
            raise ValueError("A region needs a width and a height.")
        return self


class MapPart(ViewModel):
    """The map or a box on it. The marks on it are drawn again from the match data each time it is shown."""

    region: MapRegion | None = Field(description="Null when the coach took the whole map.")
    drawings: SnapshotDrawings = Field(description="The coach's drawings when the snapshot was taken.")


class UtilityChoice(ViewModel):
    """The Utility tab's filters and choices, as far as the view needs them."""

    side: Side | None
    part: RoundPart | None
    team_id: ViewId | None
    player_id: ViewId | None
    agent: ViewId | None
    ability_id: ViewId | None
    place: Annotated[str, Field(max_length=200)] | None = Field(description="The place kept in the WHERE list.")


class HeatChoice(ViewModel):
    """The Heatmap tab's filters and choices."""

    team_id: ViewId | None
    player_id: ViewId | None = Field(description="Null for the whole team.")
    side: Side
    part: RoundPart | None = Field(description="Null for the whole round.")
    kind: HeatLayerKind
    rounds: Annotated[list[RoundNumber], Field(max_length=100)] | None = Field(description="Picked rounds, or null.")
    other_games: Annotated[list[ViewId], Field(max_length=50)] = Field(description="Games added to this one.")


class ReplayMapView(MapPart):
    kind: Literal["replay_map"]
    round_number: RoundNumber
    seconds: Seconds = Field(description="Seconds from the start of the round.")


# The tabs that show the round bar without drawing a moment of it keep where the bar was.
MOMENT_DESCRIPTION = "The round and moment the round bar was on, or null when the game has no rounds."


class EarlierWithoutMoment(ViewModel):
    """A view the first camera (82066ac5) saved before it kept the round bar's moment. Read from disk, it keeps its
    picture and opens with no moment; a new save still names it."""

    @model_validator(mode="before")
    @classmethod
    def earlier_without_moment(cls, data: object, info: ValidationInfo) -> object:
        if _stored(info) and isinstance(data, dict) and "moment" not in data:
            return data | {"moment": None}
        return data


class UtilityMapView(MapPart, EarlierWithoutMoment):
    kind: Literal["utility_map"]
    utility: UtilityChoice
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)


class HeatMapView(MapPart, EarlierWithoutMoment):
    kind: Literal["heat_map"]
    heatmap: HeatChoice
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)


class HeatPlayerView(EarlierWithoutMoment):
    """One player's small map on the Heatmap tab."""

    kind: Literal["heat_player"]
    heatmap: HeatChoice
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)

    @model_validator(mode="after")
    def names_a_player(self) -> Self:
        if self.heatmap.player_id is None:
            raise ValueError("A player's heat needs the player.")
        return self


class DuelView(EarlierWithoutMoment):
    """One cell of the Duels grid: a player of the coach's team against one of the opponents."""

    kind: Literal["duel"]
    row_player_id: ViewId
    col_player_id: ViewId
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)


class EconomyTeamView(EarlierWithoutMoment):
    """What one team bought in one round, on the Economy view."""

    kind: Literal["economy_team"]
    team_id: ViewId
    round_number: RoundNumber
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)


class StatsPair(ViewModel):
    """A cell of the Duels grid: a player of the coach's team against one of the opponents."""

    row_player_id: ViewId
    col_player_id: ViewId


class StatsMapView(MapPart):
    """The map beside the Stats tab: the fights of a Duels cell, or every kill in the round bar's round on Economy."""

    kind: Literal["stats_map"]
    stats: Literal["duels", "economy"] = Field(description="The Stats view the map was beside.")
    pair: StatsPair | None = Field(description="The Duels cell whose fights the map showed. Null on Economy.")
    moment: RoundMoment | None = Field(description=f"{MOMENT_DESCRIPTION} On Economy it names the round shown.")

    @model_validator(mode="after")
    def shows_something(self) -> Self:
        if self.stats == "duels" and self.pair is None:
            raise ValueError("The Duels map needs the cell whose fights it showed.")
        if self.stats == "economy" and (self.pair is not None or self.moment is None):
            raise ValueError("The Economy map needs the round it showed, and no Duels cell.")
        return self


class UtilityChoiceView(ViewModel):
    """The Utility panel's choice of team, player and ability."""

    kind: Literal["utility_choice"]
    utility: UtilityChoice
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)


class UtilityPlacesView(ViewModel):
    """The Utility panel's ability with its list of places and uses."""

    kind: Literal["utility_places"]
    utility: UtilityChoice
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)


class DuelsTableView(ViewModel):
    """The whole Duels table: every player of the coach's team against every opponent."""

    kind: Literal["duels_table"]
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)


class EconomyChartView(ViewModel):
    """The whole Economy chart, with the round the round bar was on chosen."""

    kind: Literal["economy_chart"]
    moment: RoundMoment | None = Field(description=f"{MOMENT_DESCRIPTION} It names the round chosen on the chart.")


class EconomyPlayerView(ViewModel):
    """One player's loadout in one round, a row of a team's loadouts on the Economy view."""

    kind: Literal["economy_player"]
    team_id: ViewId
    player_id: ViewId
    round_number: RoundNumber
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)


class HeatPlayersView(ViewModel):
    """The Heatmap panel's Each player list: a small map for every player of the team shown."""

    kind: Literal["heat_players"]
    heatmap: HeatChoice
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)


class HeatNotesView(ViewModel):
    """The Heatmap's legend and notes under the map: what the heat is built from and what it leaves out."""

    kind: Literal["heat_notes"]
    heatmap: HeatChoice
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)


class RoundTeamView(ViewModel):
    """One team's block in the Replay's round roster, at a moment of a round."""

    kind: Literal["round_team"]
    team_id: ViewId
    round_number: RoundNumber
    seconds: Seconds = Field(description="Seconds from the start of the round.")


type SnapshotView = Annotated[
    ReplayMapView
    | UtilityMapView
    | HeatMapView
    | HeatPlayerView
    | DuelView
    | EconomyTeamView
    | StatsMapView
    | UtilityChoiceView
    | UtilityPlacesView
    | DuelsTableView
    | EconomyChartView
    | EconomyPlayerView
    | HeatPlayersView
    | HeatNotesView
    | RoundTeamView,
    Field(discriminator="kind"),
]


_SNAPSHOT_VIEW: TypeAdapter[SnapshotView] = TypeAdapter(SnapshotView)


class SnapshotBlock(Block):
    """A part of the review the coach took with the camera, and the coach's note. It keeps where it came from, never
    what was counted there: the picture is drawn again from the match data each time it is shown (DECISIONS D-037)."""

    kind: Literal["snapshot"]
    title: BlockText
    note: BlockText
    note_by_little_homie: bool = Field(description="Little homie wrote the note, at the coach's request.")
    view: SnapshotView | None = Field(
        description="Where the snapshot came from. Null for a snapshot saved before the camera kept it, or one this "
        "version can no longer read: it has no picture, and its note is kept."
    )

    @model_validator(mode="before")
    @classmethod
    def earlier_without_view(cls, data: object, info: ValidationInfo) -> object:
        # The previous API kept a snapshot with no view. Read from disk, it opens with no picture.
        if _stored(info) and isinstance(data, dict) and "view" not in data:
            return data | {"view": None}
        return data

    @field_validator("view", mode="wrap")
    @classmethod
    def unreadable_view(cls, value: object, handler: ValidatorFunctionWrapHandler, info: ValidationInfo) -> object:
        # A saved view this version can't read loses its picture, never the whole evaluation. A save is still checked.
        try:
            return handler(value)
        except ValidationError as error:
            if _stored(info):
                return None
            # Drawings with more values than a snapshot keeps may be one saved before the limit: they are counted
            # again with the saved evaluation at hand (check_snapshot_drawings), which refuses them unless unchanged.
            if any(problem["type"] == TOO_MANY_VALUES for problem in error.errors()):
                try:
                    return _SNAPSHOT_VIEW.validate_python(value, context=COUNTED_LATER)
                except ValidationError:
                    pass
            raise


class LittleHomieBlock(Block):
    """Text little homie wrote and the coach kept. Little homie never puts a number of its own in it."""

    kind: Literal["little_homie"]
    text: BlockText


type EvaluationBlock = Annotated[
    HeadingBlock | TextBlock | SnapshotBlock | LittleHomieBlock, Field(discriminator="kind")
]


class EvaluationContent(BaseModel):
    """The coach's write-up of one game: a title, then its blocks in the order the coach set."""

    model_config = ConfigDict(extra="forbid")
    title: BlockText
    blocks: Annotated[list[EvaluationBlock], Field(json_schema_extra={"maxItems": BLOCK_LIMIT})]

    @field_validator("blocks")
    @classmethod
    def distinct_ids(cls, blocks: list[Block], info: ValidationInfo) -> list[Block]:
        if len(blocks) > BLOCK_LIMIT and not _stored(info):
            raise ValueError(f"An evaluation holds up to {BLOCK_LIMIT} blocks.")
        if len({block.id for block in blocks}) != len(blocks):
            raise ValueError("Each block needs its own ID.")
        return blocks


class EvaluationDocument(WorkDocument):
    content_items: ClassVar[int | None] = None
    content: EvaluationContent
    status: EvaluationStatus


class EarlierEvaluation(WorkDocument):
    """An evaluation saved before D-036, when its content was a list the web app chose, as in the contract's example
    `[{"heading": "Practice review"}]`. It is read as a document of blocks, so nothing the coach saved is lost."""

    content: list[JsonValue] | str
    status: EvaluationStatus


def _earlier_block(index: int, item: JsonValue) -> dict[str, str] | None:
    if item is None or item == "":
        return None
    kind, text = "text", item
    if isinstance(item, dict) and len(item) == 1:
        [(key, value)] = item.items()
        if key in ("heading", "text") and isinstance(value, str):
            kind, text = key, value
    if not isinstance(text, str):
        # Anything else is kept as it was written, as body text the coach can edit or remove.
        text = json.dumps(text, ensure_ascii=False)
    return {"id": f"earlier-{index + 1}", "kind": kind, "text": text}


def _from_earlier(earlier: EarlierEvaluation) -> EvaluationDocument:
    items = earlier.content if isinstance(earlier.content, list) else [earlier.content]
    blocks = [block for index, item in enumerate(items) if (block := _earlier_block(index, item))]
    content = {"title": "", "blocks": blocks}
    return EvaluationDocument.model_validate(earlier.model_dump() | {"content": content}, context=STORED)


def etag_of(payload: bytes) -> str:
    return f'"{sha256(payload).hexdigest()}"'


def _read_bytes(path: Path) -> bytes | None:
    try:
        return path.read_bytes()
    except FileNotFoundError:
        return None
    except OSError:
        raise HTTPException(503, "The saved work could not be read.") from None


def _parse_document[T: BaseModel](payload: bytes, model: type[T]) -> T:
    try:
        return model.model_validate_json(payload, context=STORED)
    except ValidationError:
        raise HTTPException(503, "The saved work could not be read.") from None


def parse_evaluation(payload: bytes) -> EvaluationDocument:
    try:
        return EvaluationDocument.model_validate_json(payload, context=STORED)
    except ValidationError:
        pass
    try:
        return _from_earlier(EarlierEvaluation.model_validate_json(payload, context=STORED))
    except ValidationError:
        raise HTTPException(503, "The saved work could not be read.") from None


def _snapshot_drawings(document: EvaluationDocument) -> dict[str, list[JsonValue]]:
    return {
        block.id: block.view.drawings
        for block in document.content.blocks
        if isinstance(block, SnapshotBlock) and isinstance(block.view, MapPart)
    }


def check_snapshot_drawings(document: EvaluationDocument, saved: Callable[[], EvaluationDocument | None]) -> None:
    """Refuses a snapshot with more drawing than one keeps, in characters or in values. One already saved with that
    much, before the limits, is saved again as it is, so the coach can still edit the rest of the evaluation. `saved`
    reads the saved evaluation, and is only called when something is over."""
    over = {
        block_id: drawings
        for block_id, drawings in _snapshot_drawings(document).items()
        if drawings_size(drawings) > SNAPSHOT_DRAWINGS_LIMIT or more_items_than(drawings, SNAPSHOT_ITEMS)
    }
    if not over:
        return
    try:
        kept_document = saved()
    except HTTPException:
        kept_document = None
    kept = _snapshot_drawings(kept_document) if kept_document else {}
    if any(kept.get(block_id) != drawings for block_id, drawings in over.items()):
        raise HTTPException(422, TOO_MUCH_DRAWING)


class CoachStore:
    def __init__(self, root: Path):
        self.root = root
        self._write_lock = Lock()

    def game_dir(self, game_id: str) -> Path:
        # IDs from the game list are opaque and must never be interpreted as paths.
        return self.root / "games" / sha256(game_id.encode()).hexdigest()

    def read[T: BaseModel](self, path: Path, model: type[T]) -> T | None:
        payload = _read_bytes(path)
        return None if payload is None else _parse_document(payload, model)

    def load[T: BaseModel](self, path: Path, model: type[T]) -> T:
        document = self.read(path, model)
        if document is None:
            raise HTTPException(404, "No saved work here yet.")
        return document

    def read_evaluation(self, game_id: str) -> tuple[EvaluationDocument, str] | None:
        payload = _read_bytes(self.game_dir(game_id) / "evaluation.json")
        return None if payload is None else (parse_evaluation(payload), etag_of(payload))

    def saved_evaluation(self, game_id: str) -> EvaluationDocument | None:
        saved = self.read_evaluation(game_id)
        return saved[0] if saved else None

    def evaluation_status(self, game_id: str) -> EvaluationStatus:
        """Raises 503 when the saved evaluation could not be read."""
        saved = self.read_evaluation(game_id)
        return saved[0].status if saved else "Not started"

    def load_drawings(self, game_id: str) -> tuple[WorkDocument, str]:
        payload = _read_bytes(self.game_dir(game_id) / "drawings.json")
        if payload is None:
            raise HTTPException(404, "No saved work here yet.")
        return _parse_document(payload, WorkDocument), etag_of(payload)

    def save(
        self,
        path: Path,
        document: BaseModel,
        *,
        if_match: str | None = None,
        if_none_match: str | None = None,
        changed: str = "The saved drawings changed before this save.",
        allowed: Callable[[], None] | None = None,
    ) -> str:
        """Writes the document and returns its new ETag. With If-Match or If-None-Match, it only replaces the version
        the save was made from. `allowed` raises when the person may no longer save; it is asked again at the moment of
        writing, so someone taken out or made a viewer meanwhile saves nothing."""
        payload = document.model_dump_json().encode()
        try:
            with self._write_lock:
                if allowed is not None:
                    allowed()
                if if_match is not None or if_none_match is not None:
                    current = _read_bytes(path)
                    if (if_match is not None and (current is None or if_match != etag_of(current))) or (
                        if_none_match is not None and (if_none_match != "*" or current is not None)
                    ):
                        raise HTTPException(412, changed)
                path.parent.mkdir(parents=True, exist_ok=True)
                with NamedTemporaryFile(dir=path.parent, delete_on_close=False) as staging:
                    staging.write(payload)
                    staging.flush()
                    os.fsync(staging.fileno())
                    staging.close()
                    os.replace(staging.name, path)
        except OSError:
            raise HTTPException(503, "The saved work could not be written.") from None
        return etag_of(payload)

    def remove(self, game_id: str) -> None:
        path = self.game_dir(game_id)
        try:
            with self._write_lock:
                # Detach all three documents at once, then clean up the old directory.
                with TemporaryDirectory(dir=path.parent) as staging:
                    path.rename(Path(staging) / "removed")
        except FileNotFoundError:
            return
        except OSError:
            raise HTTPException(503, "The saved work could not be removed.") from None


type SavedKind = Literal["evaluation", "drawings"]


class WorkAccess(Protocol):
    """Who may read and change a game's work on the coach's service, once it is shared (docs/LIVE_SHARING.md)."""

    def may_read(self, request: Request, game_id: str) -> None:
        """Raises 403 when this person may not read the game's evaluation and drawings."""

    def may_change(self, request: Request, game_id: str) -> None:
        """Raises 403 when this person may not save them."""

    def may_manage(self, request: Request) -> None:
        """Raises 403 when this person may not change what belongs to the coach alone: the team, or removing work."""

    def questions(self, request: Request, game_id: str) -> Path:
        """Where this person's questions to little homie about the game are kept."""

    def saved(self, request: Request, game_id: str, kind: SavedKind, etag: str) -> None:
        """Tells the people working on the game together that it was saved."""

    def games(self, request: Request) -> frozenset[str] | None:
        """The games this person may see in lists, or None for every game."""


class CoachAlone:
    """The coach's service before anything is shared: whoever is signed in is the coach."""

    def __init__(self, store: CoachStore):
        self.store = store

    def may_read(self, request: Request, game_id: str) -> None:
        pass

    def may_change(self, request: Request, game_id: str) -> None:
        pass

    def may_manage(self, request: Request) -> None:
        pass

    def questions(self, request: Request, game_id: str) -> Path:
        return self.store.game_dir(game_id) / "questions.json"

    def saved(self, request: Request, game_id: str, kind: SavedKind, etag: str) -> None:
        pass

    def games(self, request: Request) -> frozenset[str] | None:
        return None


def work_router(
    store: CoachStore, game_ids: Callable[[], Iterable[str]], access: WorkAccess | None = None
) -> APIRouter:
    router = APIRouter(prefix="/work", tags=["Coach work"])
    access = access or CoachAlone(store)
    refused = {403: {"model": ErrorResponse, "description": "Someone who can only view this game"}}
    missing = {404: {"model": ErrorResponse, "description": "No saved work here yet"}}
    team = store.root / "my-team.json"

    @router.get("/my-team", operation_id="getMyTeam", responses=missing)
    def get_my_team() -> MyTeam:
        return store.load(team, MyTeam)

    @router.put("/my-team", operation_id="saveMyTeam", status_code=204, responses=refused)
    def save_my_team(document: MyTeam, request: Request) -> None:
        access.may_manage(request)
        store.save(team, document)

    @router.get("/evaluation-statuses", operation_id="listEvaluationStatuses")
    def evaluation_statuses(request: Request) -> dict[str, EvaluationStatus | None]:
        """Each game's evaluation status. Null for a game whose saved evaluation could not be read, so one bad file
        never hides the status of the others."""
        statuses: dict[str, EvaluationStatus | None] = {}
        visible = access.games(request)
        for game_id in game_ids():
            if visible is not None and game_id not in visible:
                continue
            try:
                statuses[game_id] = store.evaluation_status(game_id)
            except HTTPException:
                statuses[game_id] = None
        return statuses

    tagged = {"headers": {"ETag": {"required": True, "schema": {"type": "string"}}}}

    @router.get(
        "/games/{game_id}/evaluation",
        operation_id="getEvaluation",
        responses={**missing, 200: tagged},
        response_model=EvaluationDocument,
    )
    def get_evaluation(game_id: str, request: Request) -> Response:
        access.may_read(request, game_id)
        saved = store.read_evaluation(game_id)
        if saved is None:
            raise HTTPException(404, "No saved work here yet.")
        evaluation, tag = saved
        # Sent as read: an evaluation saved before today's limits opens even when it is over them.
        return Response(evaluation.model_dump_json(), media_type="application/json", headers={"ETag": tag})

    @router.put(
        "/games/{game_id}/evaluation",
        operation_id="saveEvaluation",
        status_code=204,
        responses={
            204: tagged,
            **refused,
            412: {"model": ErrorResponse, "description": "The saved evaluation changed before this save"},
        },
    )
    def save_evaluation(
        game_id: str,
        document: EvaluationDocument,
        request: Request,
        response: Response,
        if_match: Annotated[str | None, Header()] = None,
        if_none_match: Annotated[str | None, Header()] = None,
    ) -> None:
        """Saves the whole evaluation. With If-Match (or If-None-Match: * for a first save) it only replaces the version
        the coach's changes were made from, so a save from another tab is never overwritten unseen."""
        access.may_change(request, game_id)
        check_snapshot_drawings(document, lambda: store.saved_evaluation(game_id))
        response.headers["ETag"] = tag = store.save(
            store.game_dir(game_id) / "evaluation.json",
            document,
            if_match=if_match,
            if_none_match=if_none_match,
            changed="The saved evaluation changed before this save.",
            allowed=lambda: access.may_change(request, game_id),
        )
        access.saved(request, game_id, "evaluation", tag)

    @router.get(
        "/games/{game_id}/drawings",
        operation_id="getDrawings",
        responses={**missing, 200: {"headers": {"ETag": {"required": True, "schema": {"type": "string"}}}}},
    )
    def get_drawings(game_id: str, request: Request, response: Response) -> WorkDocument:
        access.may_read(request, game_id)
        document, tag = store.load_drawings(game_id)
        response.headers["ETag"] = tag
        return document

    @router.put(
        "/games/{game_id}/drawings",
        operation_id="saveDrawings",
        status_code=204,
        responses={
            204: tagged,
            **refused,
            412: {"model": ErrorResponse, "description": "The saved drawings changed before this save"},
        },
    )
    def save_drawings(
        game_id: str,
        document: WorkDocument,
        request: Request,
        response: Response,
        if_match: Annotated[str | None, Header()] = None,
        if_none_match: Annotated[str | None, Header()] = None,
    ) -> None:
        access.may_change(request, game_id)
        response.headers["ETag"] = tag = store.save(
            store.game_dir(game_id) / "drawings.json",
            document,
            if_match=if_match,
            if_none_match=if_none_match,
            allowed=lambda: access.may_change(request, game_id),
        )
        access.saved(request, game_id, "drawings", tag)

    # Questions to little homie are private: each person invited to a game keeps their own (docs/LIVE_SHARING.md).
    @router.get("/games/{game_id}/questions", operation_id="getQuestions", responses=missing)
    def get_questions(game_id: str, request: Request) -> WorkDocument:
        return store.load(access.questions(request, game_id), WorkDocument)

    @router.put("/games/{game_id}/questions", operation_id="saveQuestions", status_code=204)
    def save_questions(game_id: str, document: WorkDocument, request: Request) -> None:
        store.save(access.questions(request, game_id), document)

    @router.delete("/games/{game_id}", operation_id="removeGameWork", status_code=204, responses=refused)
    def remove_game_work(game_id: str, request: Request) -> None:
        access.may_manage(request)
        store.remove(game_id)

    return router
