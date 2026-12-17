import re
from collections import Counter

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


class LibraryQuery(BaseModel):
    source: Source
    search: str = ""
    team_id: str | None = None
    team_name: str | None = None
    map_name: str | None = None
    evaluation: EvaluationStatus | None = None
    order: GameOrder = "newest"
    statuses: dict[str, EvaluationStatus] | None = None
    # A page of the matching games, as My team pages its games. Without a limit every match is listed.
    offset: int = Field(0, ge=0)
    limit: int | None = Field(None, ge=1, le=100)


class LibraryGame(Observation):
    game: Game
    status: EvaluationStatus | None = Field(description="The saved evaluation could not be read.")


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
    chosen_map = map_key(query.map_name)
    words = plain_text(query.search).split()
    # A game's status is read once: for the evaluation filter, or for a card on this page.
    statuses: dict[str, EvaluationStatus | None] = {}

    def status(game_id: str) -> EvaluationStatus | None:
        if game_id not in statuses:
            statuses[game_id] = status_for(game_id, query, store)
        return statuses[game_id]

    matches = []
    for entry in entries:
        game = entry.game
        if not plays(game, query.team_id, query.team_name):
            continue
        if chosen_map is not None and map_key(game.map) != chosen_map:
            continue
        text = searchable(game)
        if not all(word in text for word in words):
            continue
        if query.evaluation is None or status(game.id) == query.evaluation:
            matches.append(game)

    dated = [game for game in matches if game.started_at is not None]
    dated.sort(key=game_date_key, reverse=query.order == "newest")
    undated = [game for game in matches if game.started_at is None]
    end = None if query.limit is None else query.offset + query.limit
    page = (dated + undated)[query.offset : end]
    return LibraryGames(
        games=[LibraryGame(game=game, status=status(game.id)) for game in page],
        matching_games=len(matches),
        total_games=len(entries),
        teams=team_choices(entries),
        maps=map_names(entry.game for entry in entries),
        unreadable=listing.unreadable,
        unreadable_games=len(listing.unreadable),
    )
