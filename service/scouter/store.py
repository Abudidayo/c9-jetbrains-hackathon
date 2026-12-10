"""Local files owned by the coach. Match data is never opened for a save."""

import os
from collections.abc import Callable, Iterable
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from threading import Lock
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, JsonValue, ValidationError

from .models import ErrorResponse

DEFAULT_STORE = Path(__file__).resolve().parents[2] / "data" / "coach-work"
type EvaluationStatus = Literal["Not started", "In progress", "Done"]


class MyTeam(BaseModel):
    team_id: Annotated[str, Field(min_length=1)]


class WorkDocument(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    schema_version: Annotated[int, Field(strict=True, ge=1)]
    updated_at: AwareDatetime
    content: JsonValue


class EvaluationDocument(WorkDocument):
    status: EvaluationStatus


class CoachStore:
    def __init__(self, root: Path):
        self.root = root
        self._write_lock = Lock()

    def game_dir(self, game_id: str) -> Path:
        # IDs from the game list are opaque and must never be interpreted as paths.
        return self.root / "games" / sha256(game_id.encode()).hexdigest()

    def read[T: BaseModel](self, path: Path, model: type[T]) -> T | None:
        try:
            return model.model_validate_json(path.read_bytes())
        except FileNotFoundError:
            return None
        except OSError, ValidationError:
            raise HTTPException(503, "The saved work could not be read.") from None

    def load[T: BaseModel](self, path: Path, model: type[T]) -> T:
        document = self.read(path, model)
        if document is None:
            raise HTTPException(404, "No saved work here yet.")
        return document

    def evaluation_status(self, game_id: str) -> EvaluationStatus:
        evaluation = self.read(self.game_dir(game_id) / "evaluation.json", EvaluationDocument)
        return evaluation.status if evaluation else "Not started"

    def save(self, path: Path, document: BaseModel) -> None:
        try:
            with self._write_lock:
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
    def evaluation_statuses() -> dict[str, EvaluationStatus]:
        return {game_id: store.evaluation_status(game_id) for game_id in game_ids()}

    @router.get("/games/{game_id}/evaluation", operation_id="getEvaluation", responses=missing)
    def get_evaluation(game_id: str) -> EvaluationDocument:
        return store.load(store.game_dir(game_id) / "evaluation.json", EvaluationDocument)

    @router.put("/games/{game_id}/evaluation", operation_id="saveEvaluation", status_code=204)
    def save_evaluation(game_id: str, document: EvaluationDocument) -> None:
        store.save(store.game_dir(game_id) / "evaluation.json", document)

    @router.get("/games/{game_id}/drawings", operation_id="getDrawings", responses=missing)
    def get_drawings(game_id: str) -> WorkDocument:
        return store.load(store.game_dir(game_id) / "drawings.json", WorkDocument)

    @router.put("/games/{game_id}/drawings", operation_id="saveDrawings", status_code=204)
    def save_drawings(game_id: str, document: WorkDocument) -> None:
        store.save(store.game_dir(game_id) / "drawings.json", document)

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
