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
)


class LibraryQuery(BaseModel):
    source: Source
    search: str = ""
    team_id: str | None = None
    team_name: str | None = None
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


def plays(game: Game, team_id: str | None, team_name: str | None) -> bool:
    # A blank ID counts as none, as in My team.
    if team_id is not None and all(nonblank_text(team.id) != team_id for team in game.teams):
        return False
    # Without an ID the recorded name is all that names the team.
    return team_name is None or any(nonblank_text(team.id) is None and team.name == team_name for team in game.teams)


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
    return sorted(choices, key=lambda team: ((team.name or "Unknown team").casefold(), team.id))


def query_library(listing: Catalog, query: LibraryQuery, store: CoachStore | None) -> LibraryGames:
    entries = [entry for entry in listing.entries.values() if entry.game.source == query.source]
    chosen_map = map_key(query.map_name)
    words = query.search.casefold().split()
    matches = []
    for entry in entries:
        game = entry.game
        if not plays(game, query.team_id, query.team_name):
            continue
        if chosen_map is not None and map_key(game.map) != chosen_map:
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
                query.team_id is not None or query.team_name is not None,
                chosen_map is not None,
                query.evaluation is not None,
                query.order != "newest",
            )
        ),
        teams=team_choices(entries),
        maps=map_names(entry.game for entry in entries),
        unreadable=listing.unreadable,
        unreadable_games=len(listing.unreadable),
    )
