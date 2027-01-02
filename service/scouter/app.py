import logging
import os
from contextlib import asynccontextmanager, contextmanager, nullcontext
from dataclasses import replace
from functools import cache, lru_cache
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from pydantic import AfterValidator, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .ability_timers import ability_states
from .ask_turns import STILL_BUSY, AskTurns, JudgeTurns, KeptAnswers, ask_emails
from .auth import SIGN_IN_REQUIRED, install_auth
from .auth0 import Auth0
from .catalog import DEFAULT_DATA, Entry, sample_catalog
from .duels import collect_duel_evidence, count_duels, names_a_player
from .economy import economy, ultimate_points_needed
from .feed import read_game
from .guests import GuestGate, only
from .harness.answer import Answer, answer_question
from .harness.local_model import LocalModel
from .harness.model import HeldModel, ModelUnavailable, QuestionModel
from .harness.note import SnapshotNote, SnapshotNoteRequest, write_note
from .harness.openai_model import OpenAIModel
from .harness.prompt import Asked
from .harness.runner import QUESTION_SECONDS
from .harness.source import CatalogGameSource
from .heatmap import LAYERS, HeatQuery, MapMismatch, collect_heat_evidence, count_heat, shared_map, unknown_filter
from .library import (
    READ_ERRORS,
    CopyVersion,
    Library,
    PickError,
    ReplayReadFallback,
    copy_version,
    default_library,
    library_router,
    read_version,
    validate_timelines,
)
from .library_games import LibraryGames, LibraryQuery, query_library
from .limits import BodyLimit
from .live import install_live
from .mail import Mailer
from .models import (
    BuyKind,
    DuelStats,
    Economy,
    ErrorResponse,
    GameDetail,
    GameList,
    HeatLayerKind,
    HeatStats,
    RefusedRequest,
    Side,
    Timeline,
    UtilityStats,
)
from .rooms import HostedRooms, LocalRooms, SharedWork
from .round_parts import RoundPart
from .sharing import describe_live_messages, sharing_router
from .signing import hosted_signer, local_signer
from .store import DEFAULT_STORE, CoachStore, work_router
from .teams import teams_router
from .together import Together, public_url
from .totals import GameTotals
from .utility import collect_utility_evidence, count_utility

logger = logging.getLogger("uvicorn.error")


class AskRequest(Asked):
    team_id: str = Field(description="The coach's team in this game.")


def duel_player_ids(player_ids: list[str] | None) -> list[str] | None:
    """The players to filter Duels pairs by: distinct, and none blank, as a blank ID names no player."""
    if player_ids is not None and len(player_ids) != len(set(player_ids)):
        raise ValueError("Player IDs must be distinct.")
    if player_ids is not None and not all(names_a_player(player_id) for player_id in player_ids):
        raise ValueError("A blank player ID names no player.")
    return player_ids


@contextmanager
def match_feed_errors():
    try:
        yield
    except READ_ERRORS:  # The same failures Find games reports as records that could not be read.
        raise HTTPException(503, "The local match feed could not be read.") from None


@contextmanager
def match_read_errors():
    try:
        yield
    except PickError as exc:
        raise HTTPException(503, str(exc)) from None
    except READ_ERRORS:
        raise HTTPException(503, "The local match feed could not be read.") from None


def heat_query(
    side: Annotated[Side | None, Query(description="Only this side. A team's side is read for each round.")] = None,
    part: Annotated[RoundPart | None, Query(description="Only before or only after the spike is planted.")] = None,
    round: Annotated[
        list[Annotated[int, Field(ge=1)]] | None,
        Query(description="Only these round numbers. They apply to every game asked for."),
    ] = None,
    team_id: Annotated[str | None, Query(description="Only this team.")] = None,
    player_id: Annotated[list[str] | None, Query(description="Only these players.")] = None,
    show: Annotated[
        list[HeatLayerKind] | None, Query(description="Which layers to return. All three when empty.")
    ] = None,
) -> HeatQuery:
    return HeatQuery(
        side=side,
        part=part,
        rounds=tuple(dict.fromkeys(round or ())),
        team_id=team_id,
        player_ids=tuple(dict.fromkeys(player_id or ())),
        show=tuple(kind for kind in LAYERS if not show or kind in show),
    )


def create_app(
    data_dir: Path | None = None,
    store_dir: Path | None = None,
    *,
    library_dir: Path | None = None,
    hosted: bool = False,
    auth0: Auth0 | None = None,
    model: QuestionModel | None = None,
) -> FastAPI:
    # The coach's own service only ever uses the model on this machine, whatever the settings hold. OpenAI's model is
    # for the hosted sample site, which reads nothing but the invented sample (DECISIONS D-060).
    ask_turns = JudgeTurns.from_environment() if hosted else AskTurns()
    local_model = LocalModel() if model is None and not hosted else None
    question_model = model or (OpenAIModel() if hosted else local_model)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        try:
            yield
        finally:
            if local_model is not None:
                local_model.stop()

    app = FastAPI(
        title="Team Scouter local match service",
        version="0.1.0",
        docs_url=None,
        redoc_url=None,
        lifespan=lifespan,
        responses={
            **({} if hosted else {401: {"model": ErrorResponse, "description": SIGN_IN_REQUIRED}}),
            503: {"model": ErrorResponse, "description": "Service unavailable"},
        },
    )
    # The hosted sample site reads only the invented sample and keeps no coach work, so it opens without sign-in
    # (DECISIONS D-030). Only asking little homie and working on a game together need one there (D-060, D-068).
    # Sign-in is installed before TrustedHost so the host check stays outermost.
    render_host = os.environ.get("RENDER_EXTERNAL_HOSTNAME") if hosted else None
    # Only on Render is the address of the person's computer in a header nobody else can set (limits.client_ip).
    app.state.behind_render = bool(render_host)
    store = None
    guests = None
    if hosted:
        # Bodies are read whole before they are checked, so the sample site refuses big ones first: a shared game's
        # routes take up to its two documents, every other route far less. Installed before sign-in, so it runs inside
        # that gate and nothing is read from someone who isn't signed in on a route that needs it.
        app.add_middleware(BodyLimit, most=4_500_000, prefix="/rooms", elsewhere=256 * 1024)
        provider = auth0 or Auth0.from_environment()
        signer, lasting = hosted_signer()
        # On someone's own computer, signing in without the Auth0 settings says what to add, as the coach's app does.
        # On the sample site itself a judge would be told to edit a .env file, so there it has no sign-in.
        if provider.configured or not render_host:
            install_auth(
                app,
                provider,
                None,
                secure=bool(render_host),
                signer=signer if lasting else None,
                reserved=ask_emails(),
            )
        if not provider.configured:
            # Without sign-in the site doesn't take questions, and shared games answer that sign-in is needed.
            logger.error("Sign-in, little homie's ask route and sharing are off: the Auth0 settings are missing.")
            ask_turns = None
    else:
        store = CoachStore(store_dir or Path(os.environ.get("SCOUTER_STORE_DIR", DEFAULT_STORE)).expanduser())
        # Installed first, so it runs inside the sign-in gate and knows who is signed in.
        guests = GuestGate()
        guests.install(app)
        install_auth(app, auth0 or Auth0.from_environment(), store, is_guest=guests.is_guest)
        signer = local_signer(store.root)
    allowed_hosts = ["127.0.0.1", "localhost"]
    if render_host:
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

    hosted_catalog = cache(sample_catalog)

    def get_catalog(*, refresh: bool = False):
        if library is None:
            return hosted_catalog()
        return library.catalog(refresh=refresh)

    def visible(request: Request) -> frozenset[str] | None:
        """The games this person may see: for someone invited to a game on the coach's service, only theirs."""
        return guests.visible(request) if guests is not None else None

    if ask_turns is not None:
        # A coach's games can be replaced between two questions, so only the sample site keeps answers.
        kept_answers = KeptAnswers() if hosted else None
        judge_errors = {
            401: {"model": ErrorResponse, "description": SIGN_IN_REQUIRED},
            403: {"model": ErrorResponse},
            429: {"model": ErrorResponse},
        }

        @app.post(
            "/games/{game_id}/ask",
            operation_id="askLittleHomie",
            responses={
                **(judge_errors if hosted else {}),
                404: {"model": ErrorResponse},
                409: {"model": ErrorResponse},
            },
        )
        def ask_little_homie(game_id: str, request: AskRequest, http_request: Request) -> Answer:
            email = http_request.state.coach.email
            with ask_turns.turn(email):
                with read_lock:
                    # Someone invited looks only across the games shared with them.
                    listing = only(get_catalog(refresh=True), visible(http_request))
                    entry = listing.entries.get(game_id)
                    if entry is None:
                        raise HTTPException(404, "Game not found.")
                    if request.team_id not in {team.id for team in entry.game.teams}:
                        raise HTTPException(404, "Team not found.")
                # The harness reads the game itself and tells the coach when it can't, even mid-question.
                source = CatalogGameSource(listing)
                asked = Asked(**dict(request))
                question = game_id, request.team_id, asked.for_keeping()
                if kept_answers is not None and (kept := kept_answers.find(question)) is not None:
                    return kept
                ask_turns.count(email)
                try:
                    with HeldModel(question_model) as model:
                        started = model.clock()
                        answer = answer_question(asked, model, source, game_id, request.team_id, clock=model.clock)
                        in_time = model.clock() - started < QUESTION_SECONDS
                except ModelUnavailable as error:
                    logger.exception("Little homie's model could not answer.")
                    raise HTTPException(503, str(error)) from None
                # An answer finished as the time ran out can be without a note it would otherwise have.
                if kept_answers is not None and in_time:
                    kept_answers.keep(question, answer)
                return answer

    if not hosted:

        @app.post(
            "/games/{game_id}/snapshot-note",
            operation_id="writeSnapshotNote",
            responses={404: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
        )
        def write_snapshot_note(game_id: str, request: SnapshotNoteRequest, http_request: Request) -> SnapshotNote:
            # Little homie does one thing at a time, so a note waits for no question and no question waits for a note.
            with ask_turns.turn(http_request.state.coach.email, busy=STILL_BUSY):
                with read_lock:
                    listing = only(get_catalog(refresh=True), visible(http_request))
                    entry = listing.entries.get(game_id)
                    if entry is None:
                        raise HTTPException(404, "Game not found.")
                    if request.team_id not in {team.id for team in entry.game.teams}:
                        raise HTTPException(404, "Team not found.")
                source = CatalogGameSource(listing)
                try:
                    with HeldModel(question_model) as model:
                        return write_note(request.view, model, source, game_id, request.team_id, clock=model.clock)
                except ModelUnavailable as error:
                    logger.exception("Little homie's model could not write the note.")
                    raise HTTPException(503, str(error)) from None

    def read_entry(entry: Entry):
        # The replay cache is keyed by each copy's file versions, so a replaced added game is read again.
        with match_read_errors():
            try:
                return read_version(copy_version(entry))
            except ReplayReadFallback as fallback:
                return fallback.replay

    def cache_evidence(collect):
        # Each game's evidence is kept per file version, like the replay: changing a filter never reads the
        # feed again, and a replaced game file is read and counted again.
        @lru_cache(maxsize=32)
        def collect_version(version: CopyVersion):
            with match_read_errors():
                detail, rounds = read_version(version)
            with match_feed_errors():
                # Added copies already passed the timeline checks in read_version.
                if not version.entry.game.added:
                    validate_timelines(version.entry, rounds)
                return collect(detail, rounds)

        def evidence_for(entry: Entry):
            with match_read_errors():
                version = copy_version(entry)
            try:
                return collect_version(version)
            except ReplayReadFallback as fallback:
                with match_feed_errors():
                    return collect(*fallback.replay)

        return evidence_for

    duel_evidence = cache_evidence(collect_duel_evidence)
    heat_evidence = cache_evidence(collect_heat_evidence)
    utility_evidence = cache_evidence(collect_utility_evidence)

    def load_entry(game_id: str):
        """The game's catalog entry, with its detail and rounds."""
        with read_lock:
            entry = get_catalog(refresh=True).entries.get(game_id)
            if entry is None:
                raise HTTPException(404, "Game not found.")
            return entry, read_entry(entry)

    def load(game_id: str):
        return load_entry(game_id)[1]

    @app.get("/games", operation_id="listGames")
    def list_games(request: Request) -> GameList:
        listing = only(get_catalog(refresh=True), visible(request))
        return GameList(games=[entry.game for entry in listing.entries.values()], unreadable=listing.unreadable)

    @app.post("/library/games", operation_id="listLibraryGames")
    def list_library_games(query: LibraryQuery, request: Request) -> LibraryGames:
        return query_library(only(get_catalog(refresh=True), visible(request)), query, store)

    @app.get("/games/{game_id}", operation_id="getGame", responses={404: {"model": ErrorResponse}})
    def get_game(game_id: str) -> GameDetail:
        return load(game_id)[0]

    @app.get(
        "/games/{game_id}/rounds/{round_number}",
        operation_id="getRoundTimeline",
        responses={404: {"model": ErrorResponse}},
    )
    def round_over_time(game_id: str, round_number: int) -> Timeline:
        entry, (_, rounds) = load_entry(game_id)
        if round_number not in rounds:
            raise HTTPException(404, "Round not found.")
        with match_feed_errors():
            timeline = rounds[round_number].timeline(game_id, every_player=True)
            # Replay alone shows each ability's state, so the counts never work it out.
            timeline.abilities = ability_states(timeline, entry.patch, seen_needed=ultimate_points_needed(rounds))
            return timeline

    def duels_for_games(game_ids: list[str], player_ids: list[str] | None = None) -> DuelStats:
        with read_lock:
            entries = get_catalog(refresh=True).entries
            requested = []
            for game_id in dict.fromkeys(game_ids):
                entry = entries.get(game_id)
                if entry is None:
                    raise HTTPException(404, "Game not found.")
                requested.append(entry)
            games = [duel_evidence(entry) for entry in requested]
        return count_duels(games, frozenset(player_ids or []))

    duel_errors = {404: {"model": ErrorResponse}}

    @app.get("/games/{game_id}/stats/duels", operation_id="getGameDuels", responses=duel_errors)
    def get_game_duels(game_id: str) -> DuelStats:
        return duels_for_games([game_id])

    @app.get("/stats/duels", operation_id="getDuels", responses=duel_errors)
    def get_duels(
        game_id: Annotated[list[str], Query(min_length=1)],
        player_id: Annotated[
            list[str] | None,
            Query(max_length=2, description="Filter pairs by up to two distinct player IDs."),
            AfterValidator(duel_player_ids),
        ] = None,
    ) -> DuelStats:
        return duels_for_games(game_id, player_id)

    def heat_for_games(game_ids: list[str], query: HeatQuery) -> HeatStats:
        with read_lock:
            entries = get_catalog(refresh=True).entries
            requested = []
            for game_id in dict.fromkeys(game_ids):
                entry = entries.get(game_id)
                if entry is None:
                    raise HTTPException(404, "Game not found.")
                requested.append(entry)
            games = [heat_evidence(entry) for entry in requested]
        try:
            shared_map(games)  # One grid is never built from two maps.
        except MapMismatch as error:
            raise HTTPException(422, str(error)) from None
        if (problem := unknown_filter(games, query)) is not None:
            raise HTTPException(404, problem)
        return count_heat(games, query)

    heat_errors = {
        404: {"model": ErrorResponse},
        422: {"model": RefusedRequest, "description": "Games on different maps, or a filter that could not be read"},
    }

    @app.get("/games/{game_id}/stats/heatmap", operation_id="getGameHeatmap", responses=heat_errors)
    def get_game_heatmap(game_id: str, query: Annotated[HeatQuery, Depends(heat_query)]) -> HeatStats:
        return heat_for_games([game_id], query)

    @app.get("/stats/heatmap", operation_id="getHeatmap", responses=heat_errors)
    def get_heatmap(
        game_id: Annotated[list[str], Query(min_length=1)], query: Annotated[HeatQuery, Depends(heat_query)]
    ) -> HeatStats:
        return heat_for_games(game_id, query)

    def utility_for_games(game_ids: list[str], **filters) -> UtilityStats:
        with read_lock:
            entries = get_catalog(refresh=True).entries
            requested = []
            for game_id in dict.fromkeys(game_ids):
                entry = entries.get(game_id)
                if entry is None:
                    raise HTTPException(404, "Game not found.")
                requested.append(entry)
            games = [utility_evidence(entry) for entry in requested]
        return count_utility(games, **filters)

    utility_errors = {404: {"model": ErrorResponse}}

    @app.get("/games/{game_id}/stats/utility", operation_id="getGameUtility", responses=utility_errors)
    def get_game_utility(
        game_id: str,
        side: Annotated[Side | None, Query(description="Only uses by a team on this side.")] = None,
        part: Annotated[RoundPart | None, Query(description="Only uses in this part of the round.")] = None,
        team_id: Annotated[str | None, Query(description="Only this team.")] = None,
        player_id: Annotated[str | None, Query(description="Only this player.")] = None,
        ability: Annotated[str | None, Query(description="Only this ability.")] = None,
    ) -> UtilityStats:
        return utility_for_games([game_id], side=side, part=part, team_id=team_id, player_id=player_id, ability=ability)

    @app.get("/stats/utility", operation_id="getUtility", responses=utility_errors)
    def get_utility(
        game_id: Annotated[list[str], Query(min_length=1)],
        side: Annotated[Side | None, Query(description="Only uses by a team on this side.")] = None,
        part: Annotated[RoundPart | None, Query(description="Only uses in this part of the round.")] = None,
        team_id: Annotated[str | None, Query(description="Only this team.")] = None,
        player_id: Annotated[str | None, Query(description="Only this player.")] = None,
        ability: Annotated[str | None, Query(description="Only this ability.")] = None,
    ) -> UtilityStats:
        return utility_for_games(game_id, side=side, part=part, team_id=team_id, player_id=player_id, ability=ability)

    @app.get("/games/{game_id}/stats/economy", operation_id="getEconomy", responses={404: {"model": ErrorResponse}})
    def game_economy(
        game_id: str,
        kind: Annotated[list[BuyKind] | None, Query(description="Only these kinds of round.")] = None,
        team_id: Annotated[str | None, Query(description="Only this team.")] = None,
    ) -> Economy:
        entry, (detail, rounds) = load_entry(game_id)
        if team_id is not None and team_id not in {team.id for team in detail.game.teams}:
            raise HTTPException(404, "Team not found.")
        return economy(detail, set(kind or ()), team_id, rounds=rounds, patch=entry.patch)

    def read_team_game(entry: Entry):
        # My team reads players and K/D from the match feed alone, so a missing or unreadable ability file
        # can't hide them. Rounds that Replay can't build make the game unreadable here too.
        game = replace(entry, supplement=None)
        totals = GameTotals()
        _, rounds = read_game(game, observe=totals.observe)
        validate_timelines(game, rounds)
        return rounds, totals.final

    # My team has its own versioned cache and needs to distinguish I/O errors from unreadable feeds.
    app.include_router(teams_router(get_catalog, read_team_game, read_lock, visible=visible))

    def game_exists(game_id: str) -> bool:
        with read_lock:
            return game_id in get_catalog(refresh=True).entries

    # Working on a game together (D-068). One process and one worker: rooms, tickets and live connections are in its
    # memory, and on the coach's service the rooms are also kept in the store folder.
    rooms = HostedRooms(game_exists) if store is None else LocalRooms(store, game_exists)
    site = public_url()
    together = Together(
        rooms,
        signer,
        mailer=Mailer.from_environment(),
        site=site,
        live_url=f"wss://{render_host}/live" if render_host else None,
    )
    app.include_router(sharing_router(together))
    describe_live_messages(app)
    # The hosted site's live connection takes pages from its own web app only. Off Render, as in development and the
    # browser checks, that web app runs on this computer, as the coach's does.
    own = frozenset({site} if site else ())
    install_live(app, rooms, together.hub, together.tickets, own, local_pages=not render_host and not (hosted and site))
    if guests is not None:
        guests.rooms = rooms
    if store is not None:
        app.include_router(work_router(store, lambda: get_catalog().entries.keys(), SharedWork(rooms)))
    return app


app = create_app(hosted=os.environ.get("SCOUTER_HOSTED") == "1")
