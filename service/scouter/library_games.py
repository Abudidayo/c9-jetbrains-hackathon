import re
from collections import Counter
from typing import Annotated

from fastapi import HTTPException
from pydantic import BaseModel, Field

from .catalog import Catalog, Entry
from .models import Game, Observation, UnreadableGame
from .store import CoachStore, EvaluationStatus
from .teams import (
    GameOrder,
    OpponentGames,
    Source,
    game_date_key,
    map_key,
    map_names,
    named_teams,
    nonblank_text,
    plain_text,
    team_order,
)

# How the game card shortens a recorded stage: the same rules as stageLabel in GameCard.tsx.
CARD_STAGES = {
    r"\bgrand finals?\b": "grand finals",
    r"\bsemi ?finals?\b": "semifinals",
    r"\bquarter ?finals?\b": "quarterfinals",
    r"\bplay ?offs?\b": "playoffs",
    r"\bgroups?\b": "groups",
}


class SharedGame(BaseModel):
    """On the hosted site, a game someone shared with the coach: its shared copy, and that copy's status."""

    room: Annotated[str, Field(min_length=1, max_length=200)]
    game_id: Annotated[str, Field(min_length=1, max_length=200)]
    status: EvaluationStatus | None = Field(description="The shared copy's evaluation could not be read.")


class LibraryQuery(BaseModel):
    source: Source
    search: str = ""
    team_id: str | None = None
    team_name: str | None = None
    map_name: str | None = None
    evaluation: EvaluationStatus | None = None
    order: GameOrder = "newest"
    statuses: dict[str, EvaluationStatus] | None = None
    # Listed, searched, filtered, sorted and counted with the coach's own games.
    shared: list[SharedGame] | None = Field(None, max_length=500)
    # A page of the matching games, as My team pages its games. Without a limit every match is listed.
    offset: int = Field(0, ge=0)
    limit: int | None = Field(None, ge=1, le=100)


class LibraryGame(Observation):
    game: Game
    status: EvaluationStatus | None = Field(description="The saved evaluation could not be read.")
    room: str | None = Field(None, description="The shared copy, for a game someone shared with the coach.")


class LibraryGames(BaseModel):
    games: list[LibraryGame]
    matching_games: int
    total_games: int
    teams: list[OpponentGames]
    maps: list[str]
    unreadable: list[UnreadableGame]
    unreadable_games: int


def status_for(game_id: str, query: LibraryQuery, store: CoachStore | None) -> EvaluationStatus | None:
    if store is None:
        return (query.statuses or {}).get(game_id, "Not started")
    try:
        return store.evaluation_status(game_id)
    except HTTPException as exc:
        if exc.status_code != 503:
            raise
        return None


def plays(game: Game, team_id: str | None, team_name: str | None) -> bool:
    # A blank ID counts as none, as in My team.
    if team_id is not None and all(nonblank_text(team.id) != team_id for team in game.teams):
        return False
    # Without an ID the recorded name is all that names the team.
    return team_name is None or any(
        nonblank_text(team.id) is None and nonblank_text(team.name) == team_name for team in game.teams
    )


def card_stage(stage: str | None) -> str | None:
    """The word on the card for a recorded stage, such as "playoffs" for "Play-Offs"."""
    label = re.sub(r"[-\s]+", " ", (stage or "").lower())
    # In the browser, \b only knows the letters A to Z.
    return next((word for pattern, word in CARD_STAGES.items() if re.search(pattern, label, re.ASCII)), None)


def searchable(game: Game) -> str:
    """What a search looks through: the names the game recorded, and its stage as the card shows it."""
    names = [*(team.name for team in game.teams), game.map, game.event, game.stage, card_stage(game.stage)]
    return plain_text(" ".join(filter(None, names)))


def team_choices(entries: list[Entry]) -> list[OpponentGames]:
    counts = Counter(team_id for entry in entries for team_id in {team.id for team in entry.game.teams})
    choices = [
        OpponentGames(id=team.id, name=team.name, games=counts[team.id]) for team in named_teams(entries).values()
    ]
    # A team recorded without an ID is a choice of its own under that name, since a name alone doesn't
    # prove it is a team recorded with an ID.
    names = Counter(
        name
        for entry in entries
        for name in {team.name for team in entry.game.teams if nonblank_text(team.id) is None}
        if nonblank_text(name) is not None
    )
    choices += [OpponentGames(id="", name=name, games=count) for name, count in names.items()]
    return sorted(choices, key=team_order)


def query_library(listing: Catalog, query: LibraryQuery, store: CoachStore | None) -> LibraryGames:
    entries = [entry for entry in listing.entries.values() if entry.game.source == query.source]
    # A game someone shared is one more card of a game in this source, with its shared copy's status.
    by_id = {entry.game.id: entry for entry in entries}
    shared = [(by_id[item.game_id], item) for item in query.shared or [] if item.game_id in by_id]
    cards = [(entry, None) for entry in entries] + shared
    chosen_map = map_key(query.map_name)
    words = plain_text(query.search).split()
    # A game's status is read once: for the evaluation filter, or for a card on this page.
    statuses: dict[str, EvaluationStatus | None] = {}

    def status(game_id: str, room: SharedGame | None) -> EvaluationStatus | None:
        if room is not None:
            return room.status
        if game_id not in statuses:
            statuses[game_id] = status_for(game_id, query, store)
        return statuses[game_id]

    matches: list[tuple[Game, SharedGame | None]] = []
    for entry, room in cards:
        game = entry.game
        if not plays(game, query.team_id, query.team_name):
            continue
        if chosen_map is not None and map_key(game.map) != chosen_map:
            continue
        text = searchable(game)
        if not all(word in text for word in words):
            continue
        if query.evaluation is None or status(game.id, room) == query.evaluation:
            matches.append((game, room))

    dated = [match for match in matches if match[0].started_at is not None]
    dated.sort(key=lambda match: game_date_key(match[0]), reverse=query.order == "newest")
    undated = [match for match in matches if match[0].started_at is None]
    end = None if query.limit is None else query.offset + query.limit
    page = (dated + undated)[query.offset : end]
    counted = [entry for entry, _ in cards]
    return LibraryGames(
        games=[
            LibraryGame(game=game, status=status(game.id, room), room=room.room if room else None)
            for game, room in page
        ],
        matching_games=len(matches),
        total_games=len(cards),
        teams=team_choices(counted),
        maps=map_names(entry.game for entry in entries),
        unreadable=listing.unreadable,
        unreadable_games=len(listing.unreadable),
    )
