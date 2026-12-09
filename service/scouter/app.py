import os
from compression.zstd import ZstdError
from functools import lru_cache
from pathlib import Path

from fastapi import FastAPI, HTTPException
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .auth import SIGN_IN_REQUIRED, install_auth
from .auth0 import Auth0
from .catalog import DEFAULT_DATA, Entry
from .feed import read_game
from .library import Library, default_library, library_router
from .models import ErrorResponse, GameDetail, GameList, Timeline
from .store import DEFAULT_STORE, CoachStore, work_router


def create_app(
    data_dir: Path | None = None,
    store_dir: Path | None = None,
    *,
    library_dir: Path | None = None,
    auth0: Auth0 | None = None,
) -> FastAPI:
    app = FastAPI(
        title="Team Scouter local match service",
        version="0.1.0",
        docs_url=None,
        redoc_url=None,
        responses={
            401: {"model": ErrorResponse, "description": SIGN_IN_REQUIRED},
            503: {"model": ErrorResponse, "description": "Service unavailable"},
        },
    )
    store = CoachStore(store_dir or Path(os.environ.get("SCOUTER_STORE_DIR", DEFAULT_STORE)).expanduser())
    install_auth(app, auth0 or Auth0.from_environment(), store)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])

    library = Library(
        data_dir or Path(os.environ.get("STL_DATA_DIR", DEFAULT_DATA)).expanduser(),
        library_dir or Path(os.environ.get("SCOUTER_LIBRARY_DIR") or default_library()).expanduser(),
    )
    app.include_router(library_router(library))

    @lru_cache(maxsize=1)
    def read_entry(entry: Entry):
        try:
            return read_game(entry)
        except OSError, EOFError, KeyError, ValueError, ZstdError:
            raise HTTPException(503, "The local match feed could not be read.") from None

    def load(game_id: str):
        with library.lock:
            entry = library.catalog().entries.get(game_id)
            if entry is None:
                raise HTTPException(404, "Game not found.")
            return read_entry(entry)

    @app.get("/games", operation_id="listGames")
    def list_games() -> GameList:
        listing = library.catalog(refresh=True)
        return GameList(games=[entry.game for entry in listing.entries.values()], unreadable=listing.unreadable)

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

    app.include_router(work_router(store, lambda: library.catalog().entries.keys()))
    return app


app = create_app()
