"""What someone invited to a game on the coach's own service may reach (docs/LIVE_SHARING.md).

One gate for every HTTP route, after sign-in: the coach passes as before, and someone invited reaches only what is
listed here, for the games they have joined. A route nobody listed is refused, so a new route is closed to guests
until it is added. Lists that name games are filtered to theirs by the routes themselves, with `visible`.
"""

import re
from dataclasses import replace

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from .auth0 import Identity
from .catalog import Catalog
from .rooms import LocalRooms

NOT_FOR_GUESTS = "You can only open the games shared with you."
ANY = frozenset({"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"})
READ = frozenset({"GET", "HEAD"})
GAME = r"(?P<game>[^/]+)"

# (methods, path, whether the path's game must be one of theirs). Room routes check the person's place themselves.
ALLOWED: list[tuple[frozenset[str], re.Pattern[str], bool]] = [
    (READ, re.compile(r"/auth/session"), False),
    (frozenset({"POST"}), re.compile(r"/auth/sign-out"), False),
    (ANY, re.compile(r"/rooms(?:/restore|/[^/]+(?:/.*)?)?", re.DOTALL), False),
    (frozenset({"POST"}), re.compile(r"/invites/(?:open|accept)"), False),
    (READ, re.compile(r"/games"), False),
    (READ, re.compile(rf"/games/{GAME}(?:/rounds/[^/]+|/stats/(?:duels|heatmap|utility|economy))?"), True),
    (frozenset({"POST"}), re.compile(rf"/games/{GAME}/(?:ask|snapshot-note)"), True),
    (READ, re.compile(r"/stats/(?:duels|heatmap|utility)"), False),
    # The agents of their games on a map, for the Heatmap's games picker. The route leaves the others out.
    (READ, re.compile(r"/teams/lineups"), False),
    (frozenset({"POST"}), re.compile(r"/library/games"), False),
    # The coach's team, so the shared game shows each team in the same colour for everyone (D-027).
    (READ, re.compile(r"/work/my-team"), False),
    (READ, re.compile(r"/work/evaluation-statuses"), False),
    (READ | {"PUT"}, re.compile(rf"/work/games/{GAME}/(?:evaluation|drawings|questions)"), True),
]


def _allowed(request: Request, games: frozenset[str]) -> bool:
    path, method = request.scope["path"], request.method
    for methods, pattern, per_game in ALLOWED:
        if method in methods and (found := pattern.fullmatch(path)):
            if per_game and found["game"] not in games:
                return False
            if path.startswith("/stats/"):
                return all(game in games for game in request.query_params.getlist("game_id"))
            return True
    return False


class GuestGate:
    """Set up before the rooms exist, so it is installed inside the sign-in gate; `rooms` is filled in after."""

    def __init__(self):
        self.rooms: LocalRooms | None = None

    def visible(self, request: Request) -> frozenset[str] | None:
        """The games this person may see, or None for the coach, who sees every game."""
        person = getattr(request.state, "coach", None)
        if person is None or self.rooms is None:
            return None
        return self.rooms.guest_games(person)

    def is_guest(self, person: Identity) -> bool:
        return self.rooms is not None and self.rooms.is_guest(person)

    def install(self, app: FastAPI) -> None:
        @app.middleware("http")
        async def guests_reach_only_their_games(request: Request, call_next):
            games = self.visible(request)
            if games is not None and not _allowed(request, games):
                return JSONResponse({"detail": NOT_FOR_GUESTS}, status_code=403)
            return await call_next(request)


def only(listing: Catalog, games: frozenset[str] | None) -> Catalog:
    """The catalog as this person may see it: for someone invited, only their games. Little homie reads the games it
    looks across from this too, so a wider look stays within them."""
    if games is None:
        return listing
    return replace(
        listing,
        entries={game_id: entry for game_id, entry in listing.entries.items() if game_id in games},
        unreadable=[problem for problem in listing.unreadable if problem.id in games],
        unreadable_folders={},
    )
