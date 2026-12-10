import os
from contextlib import nullcontext
from dataclasses import replace
from functools import cache, lru_cache
from pathlib import Path

from fastapi import FastAPI, HTTPException
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .auth import SIGN_IN_REQUIRED, install_auth
from .auth0 import Auth0
from .catalog import DEFAULT_DATA, SAMPLE, Entry, catalog
from .feed import read_game
from .library import READ_ERRORS, ROUNDS_UNREADABLE, Library, copy_problem, default_library, library_router
from .models import ErrorResponse, GameDetail, GameList, Timeline
from .store import DEFAULT_STORE, CoachStore, work_router


def create_app(
    data_dir: Path | None = None,
    store_dir: Path | None = None,
    *,
    library_dir: Path | None = None,
    hosted: bool = False,
    auth0: Auth0 | None = None,
) -> FastAPI:
    app = FastAPI(
        title="Team Scouter local match service",
        version="0.1.0",
        docs_url=None,
        redoc_url=None,
        responses={
            **({} if hosted else {401: {"model": ErrorResponse, "description": SIGN_IN_REQUIRED}}),
            503: {"model": ErrorResponse, "description": "Service unavailable"},
        },
    )
    # The hosted sample site reads only the invented sample and keeps no coach work, so it has no sign-in
    # (DECISIONS D-030). Sign-in is installed before TrustedHost so the host check stays outermost.
    store = None
    if not hosted:
        store = CoachStore(store_dir or Path(os.environ.get("SCOUTER_STORE_DIR", DEFAULT_STORE)).expanduser())
        install_auth(app, auth0 or Auth0.from_environment(), store)
    allowed_hosts = ["127.0.0.1", "localhost"]
    if hosted and (render_host := os.environ.get("RENDER_EXTERNAL_HOSTNAME")):
        allowed_hosts.append(render_host)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts)

    library = None
    if not hosted:
        library = Library(
            data_dir or Path(os.environ.get("STL_DATA_DIR", DEFAULT_DATA)).expanduser(),
            library_dir or Path(os.environ.get("SCOUTER_LIBRARY_DIR") or default_library()).expanduser(),
        )
        app.include_router(library_router(library))
    read_lock = library.lock if library is not None else nullcontext()

    @cache
    def sample_catalog():
        return catalog(SAMPLE)

    def get_catalog(*, refresh: bool = False):
        if library is None:
            return sample_catalog()
        return library.catalog(refresh=refresh)

    @lru_cache(maxsize=1)
    def read_entry(entry: Entry):
        try:
            return read_game(entry)
        except READ_ERRORS:
            raise HTTPException(503, ROUNDS_UNREADABLE) from None

    def load(game_id: str, *, check_saved_copy: bool = False):
        with read_lock:
            entry = get_catalog(refresh=check_saved_copy).entries.get(game_id)
            if entry is None:
                raise HTTPException(404, "Game not found.")
            problem = copy_problem(entry, added=True) if check_saved_copy and entry.game.added else None
            try:
                detail, rounds = read_entry(entry)
            except HTTPException:
                if problem is None or entry.supplement is None:
                    raise
                # The feed may still have readable rounds when the ability file is damaged.
                detail, rounds = read_entry(replace(entry, supplement=None))
            return (detail.with_rounds_problem(problem) if problem is not None else detail), rounds

    @app.get("/games", operation_id="listGames")
    def list_games() -> GameList:
        listing = get_catalog(refresh=True)
        return GameList(games=[entry.game for entry in listing.entries.values()], unreadable=listing.unreadable)

    @app.get("/games/{game_id}", operation_id="getGame", responses={404: {"model": ErrorResponse}})
    def get_game(game_id: str) -> GameDetail:
        return load(game_id, check_saved_copy=True)[0]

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

    if store is not None:
        app.include_router(work_router(store, lambda: get_catalog().entries.keys()))
    return app


app = create_app(hosted=os.environ.get("SCOUTER_HOSTED") == "1")
