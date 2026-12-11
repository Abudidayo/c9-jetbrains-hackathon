"""Local files owned by the coach. Match data is never opened for a save."""

import json
import os
from collections.abc import Callable, Iterable
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from threading import Lock
from typing import Annotated, Literal, Self

from fastapi import APIRouter, Header, HTTPException, Response
from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    ValidationError,
    field_validator,
    model_validator,
)

from .models import ErrorResponse, HeatLayerKind, Side
from .round_parts import RoundPart

DEFAULT_STORE = Path(__file__).resolve().parents[2] / "data" / "coach-work"
type EvaluationStatus = Literal["Not started", "In progress", "Done"]


class MyTeam(BaseModel):
    team_id: Annotated[str, Field(min_length=1)]


class WorkDocument(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    schema_version: Annotated[int, Field(strict=True, ge=1)]
    updated_at: AwareDatetime
    content: JsonValue


type BlockId = Annotated[str, Field(min_length=1, max_length=64)]
type BlockText = Annotated[str, Field(max_length=20_000)]


class Block(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: BlockId


class HeadingBlock(Block):
    kind: Literal["heading"]
    text: BlockText


class TextBlock(Block):
    """Body text the coach writes."""

    kind: Literal["text"]
    text: BlockText


type ViewId = Annotated[str, Field(min_length=1, max_length=200)]
type RoundNumber = Annotated[int, Field(strict=True, ge=1)]
# A drawing is kept as the web app saved it in the drawings document, which the service keeps opaque too.
type SnapshotDrawings = Annotated[list[JsonValue], Field(max_length=500)]


class ViewModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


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


type Seconds = Annotated[float, Field(ge=0, le=36_000)]


class RoundMoment(ViewModel):
    """The round and moment the round bar was on, so Open in review goes back to them."""

    round_number: RoundNumber
    seconds: Seconds = Field(description="Seconds from the start of the round.")


class ReplayMapView(MapPart):
    kind: Literal["replay_map"]
    round_number: RoundNumber
    seconds: Seconds = Field(description="Seconds from the start of the round.")


# The tabs that show the round bar without drawing a moment of it keep where the bar was.
MOMENT_DESCRIPTION = "The round and moment the round bar was on, or null when the game has no rounds."


class UtilityMapView(MapPart):
    kind: Literal["utility_map"]
    utility: UtilityChoice
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)


class HeatMapView(MapPart):
    kind: Literal["heat_map"]
    heatmap: HeatChoice
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)


class HeatPlayerView(ViewModel):
    """One player's small map on the Heatmap tab."""

    kind: Literal["heat_player"]
    heatmap: HeatChoice
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)

    @model_validator(mode="after")
    def names_a_player(self) -> Self:
        if self.heatmap.player_id is None:
            raise ValueError("A player's heat needs the player.")
        return self


class DuelView(ViewModel):
    """One cell of the Duels grid: a player of the coach's team against one of the opponents."""

    kind: Literal["duel"]
    row_player_id: ViewId
    col_player_id: ViewId
    moment: RoundMoment | None = Field(description=MOMENT_DESCRIPTION)


class EconomyTeamView(ViewModel):
    """What one team bought in one round, on the Economy view."""

    kind: Literal["economy_team"]
    team_id: ViewId
    round_number: RoundNumber


type SnapshotView = Annotated[
    ReplayMapView | UtilityMapView | HeatMapView | HeatPlayerView | DuelView | EconomyTeamView,
    Field(discriminator="kind"),
]


class SnapshotBlock(Block):
    """A part of the review the coach took with the camera, and the coach's note. It keeps where it came from, never
    what was counted there: the picture is drawn again from the match data each time it is shown (DECISIONS D-037)."""

    kind: Literal["snapshot"]
    title: BlockText
    note: BlockText
    note_by_little_homie: bool = Field(description="Little homie wrote the note, at the coach's request.")
    view: SnapshotView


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
    blocks: Annotated[list[EvaluationBlock], Field(max_length=500)]

    @field_validator("blocks")
    @classmethod
    def distinct_ids(cls, blocks: list[Block]) -> list[Block]:
        if len({block.id for block in blocks}) != len(blocks):
            raise ValueError("Each block needs its own ID.")
        return blocks


class EvaluationDocument(WorkDocument):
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
    return EvaluationDocument.model_validate(earlier.model_dump() | {"content": {"title": "", "blocks": blocks}})


def _etag(payload: bytes) -> str:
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
        return model.model_validate_json(payload)
    except ValidationError:
        raise HTTPException(503, "The saved work could not be read.") from None


def _parse_evaluation(payload: bytes) -> EvaluationDocument:
    try:
        return EvaluationDocument.model_validate_json(payload)
    except ValidationError:
        pass
    try:
        return _from_earlier(EarlierEvaluation.model_validate_json(payload))
    except ValidationError:
        raise HTTPException(503, "The saved work could not be read.") from None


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

    def read_evaluation(self, game_id: str) -> EvaluationDocument | None:
        payload = _read_bytes(self.game_dir(game_id) / "evaluation.json")
        return None if payload is None else _parse_evaluation(payload)

    def load_drawings(self, game_id: str) -> tuple[WorkDocument, str]:
        payload = _read_bytes(self.game_dir(game_id) / "drawings.json")
        if payload is None:
            raise HTTPException(404, "No saved work here yet.")
        return _parse_document(payload, WorkDocument), _etag(payload)

    def save(
        self, path: Path, document: BaseModel, *, if_match: str | None = None, if_none_match: str | None = None
    ) -> None:
        try:
            with self._write_lock:
                if if_match is not None or if_none_match is not None:
                    current = _read_bytes(path)
                    if (if_match is not None and (current is None or if_match != _etag(current))) or (
                        if_none_match is not None and (if_none_match != "*" or current is not None)
                    ):
                        raise HTTPException(412, "The saved drawings changed before this save.")
                path.parent.mkdir(parents=True, exist_ok=True)
                with NamedTemporaryFile(dir=path.parent, delete_on_close=False) as staging:
                    staging.write(document.model_dump_json().encode())
                    staging.flush()
                    os.fsync(staging.fileno())
                    staging.close()
                    os.replace(staging.name, path)
        except OSError:
            raise HTTPException(503, "The saved work could not be written.") from None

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


def work_router(store: CoachStore, game_ids: Callable[[], Iterable[str]]) -> APIRouter:
    router = APIRouter(prefix="/work", tags=["Coach work"])
    missing = {404: {"model": ErrorResponse, "description": "No saved work here yet"}}
    team = store.root / "my-team.json"

    @router.get("/my-team", operation_id="getMyTeam", responses=missing)
    def get_my_team() -> MyTeam:
        return store.load(team, MyTeam)

    @router.put("/my-team", operation_id="saveMyTeam", status_code=204)
    def save_my_team(document: MyTeam) -> None:
        store.save(team, document)

    @router.get("/evaluation-statuses", operation_id="listEvaluationStatuses")
    def evaluation_statuses() -> dict[str, EvaluationStatus | None]:
        """Each game's evaluation status. Null for a game whose saved evaluation could not be read, so one bad file
        never hides the status of the others."""
        statuses: dict[str, EvaluationStatus | None] = {}
        for game_id in game_ids():
            try:
                evaluation = store.read_evaluation(game_id)
            except HTTPException:
                statuses[game_id] = None
                continue
            statuses[game_id] = evaluation.status if evaluation else "Not started"
        return statuses

    @router.get("/games/{game_id}/evaluation", operation_id="getEvaluation", responses=missing)
    def get_evaluation(game_id: str) -> EvaluationDocument:
        evaluation = store.read_evaluation(game_id)
        if evaluation is None:
            raise HTTPException(404, "No saved work here yet.")
        return evaluation

    @router.put("/games/{game_id}/evaluation", operation_id="saveEvaluation", status_code=204)
    def save_evaluation(game_id: str, document: EvaluationDocument) -> None:
        store.save(store.game_dir(game_id) / "evaluation.json", document)

    @router.get(
        "/games/{game_id}/drawings",
        operation_id="getDrawings",
        responses={**missing, 200: {"headers": {"ETag": {"required": True, "schema": {"type": "string"}}}}},
    )
    def get_drawings(game_id: str, response: Response) -> WorkDocument:
        document, tag = store.load_drawings(game_id)
        response.headers["ETag"] = tag
        return document

    @router.put(
        "/games/{game_id}/drawings",
        operation_id="saveDrawings",
        status_code=204,
        responses={412: {"model": ErrorResponse, "description": "The saved drawings changed before this save"}},
    )
    def save_drawings(
        game_id: str,
        document: WorkDocument,
        if_match: Annotated[str | None, Header()] = None,
        if_none_match: Annotated[str | None, Header()] = None,
    ) -> None:
        store.save(store.game_dir(game_id) / "drawings.json", document, if_match=if_match, if_none_match=if_none_match)

    @router.get("/games/{game_id}/questions", operation_id="getQuestions", responses=missing)
    def get_questions(game_id: str) -> WorkDocument:
        return store.load(store.game_dir(game_id) / "questions.json", WorkDocument)

    @router.put("/games/{game_id}/questions", operation_id="saveQuestions", status_code=204)
    def save_questions(game_id: str, document: WorkDocument) -> None:
        store.save(store.game_dir(game_id) / "questions.json", document)

    @router.delete("/games/{game_id}", operation_id="removeGameWork", status_code=204)
    def remove_game_work(game_id: str) -> None:
        store.remove(game_id)

    return router
