"""Library team results and player counts, derived from the existing card and replay readers."""

import time
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable
from contextlib import AbstractContextManager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Annotated, Literal
from unicodedata import combining, normalize

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field

from .agents import agent_name
from .catalog import Catalog, Entry
from .feed import RoundData
from .library import READ_ERRORS, FileVersion, file_version
from .models import Game, Observation, PlayerSample
from .totals import TotalsByPlayer

type Source = Literal["invented", "local"]
type Outcome = Literal["win", "loss"]
type ResultFilter = Literal["all", "win", "loss"]
type GameOrder = Literal["newest", "oldest"]


def nonblank_text(value: object) -> str | None:
    return value if isinstance(value, str) and value.strip() else None


def plain_text(text: str) -> str:
    """Text to compare by how it reads: in any letter case, without accents or extra spaces."""
    letters = (char for char in normalize("NFKD", text) if not combining(char))
    return " ".join("".join(letters).casefold().split())


class LibraryTeam(Observation):
    id: str
    name: str | None


class TeamDirectory(BaseModel):
    teams: list[LibraryTeam]


class OpponentGames(LibraryTeam):
    games: int


class TeamGameResult(Observation):
    game: Game
    outcome: Outcome | None = Field(description="The final result was not recorded.")


class TeamGames(BaseModel):
    games: list[TeamGameResult]
    matching_games: int
    total_games: int


class TeamRecord(Observation):
    wins: int | None = Field(
        description="None of this team's Library games was decided: each score is level or missing."
    )
    losses: int | None = Field(
        description="None of this team's Library games was decided: each score is level or missing."
    )
    scored_games: int = Field(
        description="Decided games: games with two different final scores. A level or missing score is not counted."
    )


class RecentGame(Observation):
    game_id: str
    started_at: datetime
    opponent: LibraryTeam | None = Field(description="The opposing team was not recorded.")
    outcome: Outcome | None = Field(description="The final result was not recorded.")


class TeamForm(Observation):
    games: list[RecentGame] | None = Field(description="No games with a recorded date are available.")
    shown_games: int
    dated_games: int
    undated_games: int
    total_games: int


class AgentGames(BaseModel):
    agent: str
    games: int


class PlayerRatio(Observation):
    ratio: float | None = Field(description="A ratio needs at least one recorded death in the games counted.")
    kills: int
    deaths: int
    games: int


class TeamPlayer(Observation):
    id: str
    name: str | None
    main_agent: str | None = Field(description="No agent was recorded for this player.")
    agents: list[AgentGames] | None = Field(description="No agent was recorded for this player.")
    games_with_agent: int
    observed_games: int
    kd: PlayerRatio | None = Field(description="No game has complete kill and death totals for this player.")


class TeamOverview(Observation):
    team: LibraryTeam
    record: TeamRecord
    recent: TeamForm
    players: list[TeamPlayer] | None = Field(description="No players were recorded in the games checked for players.")
    games_with_players: int
    games_checked: int = Field(
        description=(
            "The team's newest games whose records were checked for players. Fewer than the team's games while the "
            "rest are still to be read: ask again to read on."
        )
    )
    games_unreadable: int = Field(
        description=(
            "Games checked whose records could not be read, so their players are unknown rather than none. "
            "Counted within games_checked."
        ),
    )
    opponents: list[OpponentGames]
    maps: list[str]
    game_list: TeamGames


@dataclass
class PlayerGame:
    team_id: str
    name: str | None = None
    agents: set[str] = field(default_factory=set)
    kills: int | None = None
    deaths: int | None = None


def read_game_players(
    game_id: str, rounds: Iterable[RoundData], totals: TotalsByPlayer, unnamed: list[PlayerSample] | None = None
) -> tuple[dict[str, PlayerGame], dict[str, set[str]]]:
    """Every player recorded in the game's rounds, and every team the records report each player on. The reports
    without a player ID are added to `unnamed`, when given."""
    players: dict[str, PlayerGame] = {}
    teams_by_player: dict[str, set[str]] = defaultdict(set)
    for round_data in rounds:
        for player_id, team_ids in round_data.reported_teams.items():
            teams_by_player[player_id] |= team_ids
        for sample in round_data.timeline(game_id).players or ():
            if not sample.player_id.strip():
                if unnamed is not None:
                    unnamed.append(sample)
                continue  # A blank ID can't be matched to a player.
            teams_by_player[sample.player_id].add(sample.team_id)
            player = players.setdefault(sample.player_id, PlayerGame(sample.team_id))
            player.name = nonblank_text(sample.name) or player.name
            if sample.agent and (agent := agent_name(sample.agent)):
                player.agents.add(agent)
    for player_id, player in players.items():
        total = totals.get(player_id)
        if total is not None and total.team_id == player.team_id:
            player.kills, player.deaths = total.kills, total.deaths
    return players, teams_by_player


def game_players(game_id: str, rounds: Iterable[RoundData], totals: TotalsByPlayer) -> dict[str, PlayerGame]:
    players, teams_by_player = read_game_players(game_id, rounds, totals)
    # As in Duels and Utility, a player reported on two teams in the game's rounds counts for neither.
    return {player_id: player for player_id, player in players.items() if len(teams_by_player[player_id]) == 1}


def player_summary(player_id: str, games: list[PlayerGame]) -> TeamPlayer:
    # An agent not on the service's list counts once in any letter case, spelled as in the newest game.
    names = {agent.casefold(): agent for game in reversed(games) for agent in sorted(game.agents)}
    agents = Counter(key for game in games for key in {agent.casefold() for agent in game.agents})
    agent_games = [
        AgentGames(agent=names[key], games=count)
        for key, count in sorted(agents.items(), key=lambda item: (-item[1], item[0]))
    ]
    totals = [(game.kills, game.deaths) for game in games if game.kills is not None and game.deaths is not None]
    kd = None
    if totals:
        kills = sum(kills for kills, _ in totals)
        deaths = sum(deaths for _, deaths in totals)
        kd = PlayerRatio(ratio=kills / deaths if deaths else None, kills=kills, deaths=deaths, games=len(totals))
    return TeamPlayer(
        id=player_id,
        name=next((game.name for game in games if game.name), None),
        main_agent=agent_games[0].agent if agent_games else None,
        agents=agent_games or None,
        games_with_agent=sum(bool(game.agents) for game in games),
        observed_games=len(games),
        kd=kd,
    )


def start_date(game: Game) -> datetime | None:
    date = game.started_at
    return date.replace(tzinfo=UTC) if date is not None and date.tzinfo is None else date


def game_date_key(game: Game) -> tuple[datetime, str]:
    return start_date(game) or datetime.min.replace(tzinfo=UTC), game.id


def named_teams(entries: Iterable[Entry]) -> dict[str, LibraryTeam]:
    teams: dict[str, LibraryTeam] = {}
    for entry in sorted(entries, key=lambda entry: game_date_key(entry.game), reverse=True):
        for team in entry.game.teams:
            team_id = nonblank_text(team.id)
            if team_id is None:
                continue
            name = team.name if (team.name or "").strip() else None
            if team_id not in teams or (teams[team_id].name is None and name is not None):
                teams[team_id] = LibraryTeam(id=team_id, name=name)
    return teams


def team_order(team: LibraryTeam) -> tuple[str, str, str]:
    """Lists teams A-Z by the name the pages show. Teams that read the same come in one order on every page."""
    return plain_text(team.name or "") or "unknown team", team.id, team.name or ""


@dataclass
class TeamGame:
    entry: Entry
    opponent: LibraryTeam | None
    outcome: Outcome | None


def team_games(entries: Iterable[Entry], team_id: str) -> list[TeamGame]:
    if nonblank_text(team_id) is None:
        return []
    entries = list(entries)
    # An opponent with an ID goes by its latest recorded name, as in the team picker, even in a game that recorded none.
    names = named_teams(entries)
    result = []
    for entry in entries:
        game = entry.game
        team = next((team for team in game.teams if team.id == team_id), None)
        if team is None:
            continue
        # The other team's score decides the result even when its ID was not recorded.
        other = next((other for other in game.teams if other is not team and other.id != team_id), None)
        outcome: Outcome | None = None
        if other and team.rounds_won is not None and other.rounds_won is not None:
            # An equal score does not establish a winner. Keep the game, but leave it out of the record.
            if team.rounds_won != other.rounds_won:
                outcome = "win" if team.rounds_won > other.rounds_won else "loss"
        other_id = nonblank_text(other.id) if other else None
        if other_id is not None:
            name = names[other_id].name
        else:
            # An opponent with no usable ID keeps its recorded name and an empty ID.
            name = other.name if other and (other.name or "").strip() else None
        opponent = LibraryTeam(id=other_id or "", name=name) if other_id or name else None
        result.append(TeamGame(entry, opponent, outcome))
    return result


def by_date(games: Iterable[TeamGame], order: GameOrder = "newest") -> list[TeamGame]:
    dated, undated = [], []
    for match in games:
        (dated if match.entry.game.started_at is not None else undated).append(match)
    dated.sort(
        key=lambda match: game_date_key(match.entry.game),
        reverse=order == "newest",
    )
    return dated + undated


def is_opponent(team: LibraryTeam | None, opponent: str | None, opponent_name: str | None) -> bool:
    team_id = nonblank_text(team.id) if team is not None else None
    if opponent is not None and team_id != opponent:
        return False
    # Without an ID the recorded name is all that names the opponent.
    return opponent_name is None or (team is not None and team_id is None and team.name == opponent_name)


def map_key(name: str | None) -> str | None:
    """Matches maps as their pictures do: by name, without the spaces around it, in any letter case."""
    return (name or "").strip().casefold() or None


def map_names(games: Iterable[Game]) -> list[str]:
    """Each map once, spelled as in its newest game."""
    names = {key: name.strip() for game in sorted(games, key=game_date_key) if (key := map_key(name := game.map))}
    return [names[key] for key in sorted(names)]


def filter_games(
    games: list[TeamGame],
    opponent: str | None,
    map_name: str | None,
    result: ResultFilter,
    order: GameOrder,
    opponent_name: str | None = None,
    *,
    offset: int = 0,
    limit: int | None = None,
) -> TeamGames:
    chosen_map = map_key(map_name)
    matches = [
        match
        for match in games
        if is_opponent(match.opponent, opponent, opponent_name)
        and (chosen_map is None or map_key(match.entry.game.map) == chosen_map)
        and (result == "all" or match.outcome == result)
    ]
    page = by_date(matches, order)[offset : None if limit is None else offset + limit]
    return TeamGames(
        games=[TeamGameResult(game=match.entry.game, outcome=match.outcome) for match in page],
        matching_games=len(matches),
        total_games=len(games),
    )


def summarize_team(
    team: LibraryTeam,
    games: list[TeamGame],
    read_players: Callable[[Entry], dict[str, PlayerGame] | None] | None,
    limit: int | None = None,
    out_of_time: Callable[[], bool] = lambda: False,
) -> TeamOverview:
    ordered = by_date(games)
    roster = defaultdict(list)
    games_with_players = 0
    games_checked = 0
    games_unreadable = 0
    for match in ordered:
        # Players come from the newest games first. Each answer checks at least one more game, so asking again
        # always reads on.
        if read_players is None or (games_checked and out_of_time()):
            break
        games_checked += 1
        try:
            players = read_players(match.entry)
        except READ_ERRORS:
            players = None
        if players is None:
            # Rounds that can't be read leave out this game's players, which are unknown rather than none. Its score
            # and card still count.
            games_unreadable += 1
            continue
        observed = False
        for player_id, player in players.items():
            if player.team_id == team.id:
                roster[player_id].append(player)
                observed = True
        games_with_players += observed

    players = [player_summary(player_id, reports) for player_id, reports in roster.items()]
    players.sort(key=lambda player: ((player.name or "").casefold(), player.id))
    opponents: dict[tuple[str, str | None], OpponentGames] = {}
    for match in ordered:
        if (opponent := match.opponent) is None:
            continue
        # Games against a name with no ID stay apart from that ID's games: a name alone doesn't prove it's that team.
        key = (opponent.id, None) if opponent.id else ("", opponent.name)
        count = opponents.setdefault(key, OpponentGames(id=opponent.id, name=opponent.name, games=0))
        count.games += 1
        count.name = count.name or opponent.name

    outcomes = Counter(match.outcome for match in games if match.outcome is not None)
    scored = outcomes.total()
    dated = [match for match in ordered if match.entry.game.started_at is not None]
    recent = [
        RecentGame(game_id=match.entry.game.id, started_at=at, opponent=match.opponent, outcome=match.outcome)
        for match in reversed(dated[:10])
        if (at := start_date(match.entry.game)) is not None
    ]
    return TeamOverview(
        team=team,
        record=TeamRecord(
            wins=outcomes["win"] if scored else None,
            losses=outcomes["loss"] if scored else None,
            scored_games=scored,
        ),
        recent=TeamForm(
            games=recent or None,
            shown_games=len(recent),
            dated_games=len(dated),
            undated_games=len(ordered) - len(dated),
            total_games=len(ordered),
        ),
        players=players or None,
        games_with_players=games_with_players,
        games_checked=games_checked,
        games_unreadable=games_unreadable,
        opponents=sorted(opponents.values(), key=team_order),
        maps=map_names(match.entry.game for match in games),
        game_list=filter_games(games, None, None, "all", "newest", limit=limit),
    )


@dataclass(frozen=True)
class EntryVersion:
    """A game's summary and the feed it is read from, so a refreshed Library reuses the players already read."""

    summary: str
    grid_id: str
    session: int
    feed: FileVersion


def entry_version(entry: Entry) -> EntryVersion:
    # My team reads players and K/D from the match feed alone, so the ability file plays no part.
    return EntryVersion(entry.game.model_dump_json(), entry.grid_id, entry.session, file_version(entry.feed))


def teams_router(
    get_catalog: Callable[..., Catalog],
    read_entry: Callable[[Entry], tuple[dict[int, RoundData], TotalsByPlayer]],
    read_lock: AbstractContextManager,
    *,
    read_seconds: float = 4.0,
    clock: Callable[[], float] = time.monotonic,
    visible: Callable[[Request], frozenset[str] | None] = lambda request: None,
) -> APIRouter:
    """`read_seconds` bounds how long one overview reads players, so a team with many unread games answers with the
    players of its newest games and the page asks again for the rest. `visible` names the games someone invited may
    see, or None for the coach (guests.py); only the lineups route is open to them."""
    router = APIRouter(prefix="/teams")
    # None for a feed whose content can't be read: it stays unreadable until the file changes.
    players_by_game: dict[str, tuple[EntryVersion, dict[str, PlayerGame] | None]] = {}

    def source_entries(source: Source) -> list[Entry]:
        return [entry for entry in get_catalog(refresh=True).entries.values() if entry.game.source == source]

    def read_players(entry: Entry) -> dict[str, PlayerGame] | None:
        game_id = entry.game.id
        version = entry_version(entry)
        cached = players_by_game.get(game_id)
        if cached is not None:
            cached_version, players = cached
            if cached_version == version:
                return players
            players_by_game.pop(game_id, None)

        try:
            rounds, totals = read_entry(entry)
            players = game_players(game_id, rounds.values(), totals)
        except OSError:
            # A temporary I/O failure must be retried on the next visit.
            raise
        except READ_ERRORS:
            players = None
        players_by_game[game_id] = (version, players)
        return players

    @router.get("", operation_id="listLibraryTeams")
    def list_teams(source: Source) -> TeamDirectory:
        teams = named_teams(source_entries(source))
        return TeamDirectory(teams=sorted(teams.values(), key=team_order))

    # A team ID can hold any text, such as a slash or "..", so both routes take it as a query parameter. In the
    # path, an encoded slash would be read as a slash and a dot segment would be dropped.
    def read_one(entry: Entry) -> dict[str, PlayerGame] | None:
        # Release the Library between games so opening a replay or paging never waits for a full roster.
        with read_lock:
            return read_players(entry)

    def team_listing(team_id: str, source: Source, *, prune: bool = False, only: frozenset[str] | None = None):
        listing = get_catalog(refresh=True).entries
        if prune:
            for game_id in players_by_game.keys() - listing.keys():
                players_by_game.pop(game_id, None)
        # Left out before anything is read or named, so nothing of a game someone may not see reaches the answer.
        entries = [entry for entry in listing.values() if only is None or entry.game.id in only]
        games = team_games([entry for entry in entries if entry.game.source == source], team_id)
        team = named_teams(match.entry for match in games).get(team_id)
        return team or LibraryTeam(id=team_id, name=None), games

    @router.get("/overview", operation_id="getTeamOverview")
    def overview(
        team_id: str,
        source: Source,
        limit: Annotated[int | None, Query(ge=0, le=100)] = None,
        include_players: bool = True,
    ) -> TeamOverview:
        if not include_players:
            team, games = team_listing(team_id, source)
            return summarize_team(team, games, None, limit)
        deadline = clock() + read_seconds
        with read_lock:
            team, games = team_listing(team_id, source, prune=True)
        return summarize_team(team, games, read_one, limit, out_of_time=lambda: clock() >= deadline)

    @router.get("/lineups", operation_id="getTeamLineups")
    def lineups(team_id: str, source: Source, map_name: str, request: Request) -> dict[str, list[str]]:
        with read_lock:
            _, games = team_listing(team_id, source, prune=True, only=visible(request))
        result = {}
        for match in games:
            if match.entry.game.map != map_name:
                continue
            try:
                read = read_one(match.entry)
            except READ_ERRORS:
                continue
            if read is None:
                continue
            players = [p for p in read.values() if p.team_id == team_id]
            # Never infer a full lineup from partial or conflicting agent records.
            if len(players) == 5 and all(len(p.agents) == 1 for p in players):
                agents = {next(iter(p.agents)) for p in players}
                if len(agents) == 5:
                    result[match.entry.game.id] = sorted(agents)
        return result

    @router.get("/games", operation_id="listTeamGames")
    def list_games(
        team_id: str,
        source: Source,
        opponent: str | None = None,
        opponent_name: str | None = None,
        map_name: str | None = None,
        result: ResultFilter = "all",
        order: GameOrder = "newest",
        offset: Annotated[int, Query(ge=0)] = 0,
        limit: Annotated[int | None, Query(ge=1, le=100)] = None,
    ) -> TeamGames:
        matches = team_games(source_entries(source), team_id)
        return filter_games(matches, opponent, map_name, result, order, opponent_name, offset=offset, limit=limit)

    return router
