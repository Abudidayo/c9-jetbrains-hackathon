import os
from compression.zstd import ZstdError
from functools import lru_cache
from pathlib import Path

from fastapi import FastAPI, HTTPException
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .catalog import DEFAULT_DATA, SAMPLE, catalog
from .feed import read_game
from .models import ErrorResponse, Game, GameDetail, Timeline
from .store import DEFAULT_STORE, CoachStore, work_router


def create_app(data_dir: Path | None = None, store_dir: Path | None = None) -> FastAPI:
    app = FastAPI(
        title="Team Scouter local match service",
        version="0.1.0",
        docs_url=None,
        redoc_url=None,
        responses={503: {"model": ErrorResponse, "description": "Local data unavailable"}},
    )
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])

    @lru_cache(maxsize=1)
    def entries():
        root = data_dir or Path(os.environ.get("STL_DATA_DIR", DEFAULT_DATA)).expanduser()
        try:
            if not root.exists() or (root.is_dir() and not any(root.iterdir())):
                root = SAMPLE
            return catalog(root.resolve())
        except OSError, KeyError, ValueError:
            raise HTTPException(503, "The match index could not be read.") from None

    @lru_cache(maxsize=1)
    def load(game_id: str):
        entry = entries().get(game_id)
        if entry is None:
            raise HTTPException(404, "Game not found.")
        try:
            return read_game(entry)
        except OSError, EOFError, KeyError, ValueError, ZstdError:
            raise HTTPException(503, "The local match feed could not be read.") from None

    @app.get("/games", operation_id="listGames")
    def list_games() -> list[Game]:
        return [entry.game for entry in entries().values()]

    @app.get("/games/{game_id}", operation_id="getGame", responses={404: {"model": ErrorResponse}})
    def get_game(game_id: str) -> GameDetail:
        return load(game_id)[0]

    @app.get(
        "/games/{game_id}/rounds/{round_number}",
        operation_id="getRoundTimeline",
        responses={404: {"model": ErrorResponse}},
    )
    def round_over_time(game_id: str, round_number: int) -> Timeline:
        _, rounds = load(game_id)
        if round_number not in rounds:
            raise HTTPException(404, "Round not found.")
        return rounds[round_number].timeline(game_id)

    store = CoachStore(store_dir or Path(os.environ.get("SCOUTER_STORE_DIR", DEFAULT_STORE)).expanduser())
    app.include_router(work_router(store, lambda: entries().keys()))
    return app


app = create_app()
