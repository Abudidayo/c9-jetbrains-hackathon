from collections import Counter

from fastapi import HTTPException
from pydantic import BaseModel, Field

from .catalog import Catalog
from .models import Game, Observation, UnreadableGame
from .store import CoachStore, EvaluationStatus
from .teams import GameOrder, OpponentGames, Source, game_date_key, named_teams


class LibraryQuery(BaseModel):
    source: Source
    search: str = ""
    team_id: str | None = None
    map_name: str | None = None
    evaluation: EvaluationStatus | None = None
    order: GameOrder = "newest"
    statuses: dict[str, EvaluationStatus] | None = None


class LibraryGame(Observation):
    game: Game
    status: EvaluationStatus | None = Field(description="The saved evaluation could not be read.")


class LibraryGames(BaseModel):
    games: list[LibraryGame]
    matching_games: int
    total_games: int
    active_filters: int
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


def query_library(listing: Catalog, query: LibraryQuery, store: CoachStore | None) -> LibraryGames:
    entries = [entry for entry in listing.entries.values() if entry.game.source == query.source]
    teams = named_teams(entries)
    team_counts = Counter(team_id for entry in entries for team_id in {team.id for team in entry.game.teams})
    maps = {entry.game.map for entry in entries if entry.game.map}
    words = query.search.casefold().split()
    matches = []
    for entry in entries:
        game = entry.game
        if query.team_id is not None and all(team.id != query.team_id for team in game.teams):
            continue
        if query.map_name is not None and game.map != query.map_name:
            continue
        fields = [*(team.name for team in game.teams), game.map, game.event, game.stage]
        searchable = " ".join(filter(None, fields)).casefold()
        if not all(word in searchable for word in words):
            continue
        status = status_for(game.id, query, store)
        if query.evaluation is None or status == query.evaluation:
            matches.append(LibraryGame(game=game, status=status))

    dated = [match for match in matches if match.game.started_at is not None]
    dated.sort(key=lambda match: game_date_key(match.game), reverse=query.order == "newest")
    undated = [match for match in matches if match.game.started_at is None]
    return LibraryGames(
        games=dated + undated,
        matching_games=len(matches),
        total_games=len(entries),
        active_filters=sum(
            (
                query.team_id is not None,
                query.map_name is not None,
                query.evaluation is not None,
                query.order != "newest",
            )
        ),
        teams=[
            OpponentGames(id=team.id, name=team.name, games=team_counts[team.id])
            for team in sorted(teams.values(), key=lambda team: ((team.name or "Unknown team").casefold(), team.id))
        ],
        maps=sorted(maps, key=lambda name: (name.casefold(), name)),
        unreadable=listing.unreadable,
        unreadable_games=len(listing.unreadable),
    )
