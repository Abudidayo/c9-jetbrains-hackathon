"""The agents our players of the open game played in our other games, for "If we played another agent"."""

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC
from threading import Event, Thread

from ..abilities import ability_texts
from ..agents import name_key
from ..models import Game
from ..teams import game_date_key, nonblank_text, start_date
from .draft import Option
from .find import FindTools
from .results import GameRow, GameSet, PlayerAgent
from .source import GameSource
from .tool_list import ToolList

# Reading a game can take seconds, and this is an extra: at most so many of our other games are read for a question, for
# at most so long. It stops at the first game with another agent.
MAX_OTHER_GAMES = 3
OTHER_GAMES_SECONDS = 10.0
MAX_OTHER_AGENTS = 2
ONE_OTHER = "Only one option may use an agent we didn't play in this game. Use one of our agents here."
# As the app writes a game's date (en-GB).
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sept Oct Nov Dec".split()


class _Stopped(Exception):
    pass


def game_name(game: Game) -> str:
    """The game as the review names it: "North vs South - Ascent, 1 Jan 2030"."""
    names = [nonblank_text(team.name) for team in game.teams[:2]]
    teams = " vs ".join(name or "Unknown team" for name in [*names, None, None][:2])
    started = start_date(game)
    day = started.astimezone(UTC) if started else None
    date = f"{day.day} {MONTHS[day.month - 1]} {day.year}" if day else None
    where = ", ".join(filter(None, (nonblank_text(game.map), date)))
    return f"{teams} - {where}" if where else teams


@dataclass(frozen=True)
class OtherAgents:
    """The players' other agents by name, all in one other game, with the game as the checker reads it."""

    players: dict[str, PlayerAgent] = field(default_factory=dict)
    game: Game | None = None
    results: tuple[GameSet, ...] = ()

    def option(self, written: dict) -> Option:
        """The option the model wrote, with who played its agent and where when it is one of these."""
        player = self.players.get(written["agent"])
        if player is None:
            return Option(**written)
        return Option(
            **written,
            game_id=self.game.id,
            game_name=game_name(self.game),
            player_id=player.player_id,
            player_name=player.player_name,
        )

    def allow_in(self, tools: ToolList, game: GameRow, coach_team_id: str, teams: dict[str, str | None]) -> None:
        """Let an option in the answer use these agents. Every count keeps to the agents of the open game."""
        ours = [player.model_copy(update={"team_id": coach_team_id}) for player in self.players.values()]
        wider = ToolList(game.model_copy(update={"players": [*(game.players or []), *ours]}), coach_team_id, teams)
        tools.models["write_answer"] = wider.models["write_answer"]

    @property
    def text(self) -> str:
        return (
            f"Not played by us in this game, but in another one: {', '.join(self.players)}. If it fits, one option may "
            "use one of these agents. Say only what the ability can do. The app adds who played the agent, and where."
        )


def find_other_agents(source: GameSource, open_game: GameRow, coach_team_id: str, *, seconds: float) -> OtherAgents:
    """Look in our other games, the ones on the same map first, then the newest. A player is known by ID, as two can
    share a name."""
    ours = [player for player in open_game.players or [] if player.team_id == coach_team_id]
    if any(player.agent is None for player in ours):
        # The agent we'd call another one may be the one the records don't give.
        return OtherAgents()
    played = {name_key(player.agent) for player in ours}
    ids = {player.player_id for player in ours if player.player_id is not None}
    open_map = nonblank_text(open_game.label.map)
    games = sorted(
        (
            entry.game
            for entry in source.entries.values()
            if entry.game.id != open_game.label.game_id and any(team.id == coach_team_id for team in entry.game.teams)
        ),
        key=lambda game: (open_map is not None and nonblank_text(game.map) == open_map, game_date_key(game)),
        reverse=True,
    )
    stop = Event()
    found: list[OtherAgents] = []

    def check_time():
        if stop.is_set():
            raise _Stopped

    def look():
        tools = FindTools(source, open_game.label.game_id, check_time)
        try:
            for game in games[:MAX_OTHER_GAMES]:
                result = tools.find_games("other", game_id=game.id)
                rows = result.games[0].players or [] if result.games else []
                if players := _new_agents(rows, ids, played):
                    found.append(OtherAgents(players, game, (result,)))
                    return
        except _Stopped:
            pass

    if ids and games:
        # On its own thread, as the runner's tools are, so a slow read can't hold the question.
        worker = Thread(target=look, name="little-homie-other-games", daemon=True)
        worker.start()
        worker.join(min(seconds, OTHER_GAMES_SECONDS))
        stop.set()
    return found[0] if found else OtherAgents()


def _new_agents(rows: Sequence[PlayerAgent], ids: set[str], played: set[str]) -> dict[str, PlayerAgent]:
    players: dict[str, PlayerAgent] = {}
    for row in rows:
        if row.player_id not in ids or row.agent is None or not nonblank_text(row.player_name):
            continue
        if name_key(row.agent) not in played and ability_texts(row.agent) and len(players) < MAX_OTHER_AGENTS:
            players.setdefault(row.agent, row)
    return players
