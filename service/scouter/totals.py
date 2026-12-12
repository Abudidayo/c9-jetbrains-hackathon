"""Each player's kills and deaths over a whole game, for K/D. They are the feed's own totals, never counted here."""

from collections import Counter
from dataclasses import dataclass

from .feed import team_players

# After any of these the game goes on: a start, or the undo of a start or an end.
GAME_GOES_ON = {
    "series-started-game",
    "series-!started-game",
    "series-!ended-game",
    "game-started-round",
    "game-!started-round",
    "game-!ended-round",
}


@dataclass(frozen=True)
class PlayerTotals:
    team_id: str
    kills: int
    deaths: int


def reported_totals(game: dict) -> dict[str, PlayerTotals]:
    """The totals a full report gives, without any player it lists twice or without both counts."""
    listed = list(team_players(game["teams"]))
    times = Counter(player_id for player_id, _ in listed)
    totals = {}
    for player_id, (team_id, player) in listed:
        kills, deaths = player.get("kills"), player.get("deaths")
        if times[player_id] == 1 and all(type(count) is int and count >= 0 for count in (kills, deaths)):
            totals[player_id] = PlayerTotals(team_id, kills, deaths)
    return totals


class GameTotals:
    """Follows one game's events to the totals in its last full report once the game has ended."""

    def __init__(self):
        self.ended = False
        self.final: dict[str, PlayerTotals] = {}

    def observe(self, event: dict, game: dict):
        kind = event["type"]
        if kind in GAME_GOES_ON:
            self.ended, self.final = False, {}
        elif kind == "series-ended-game":
            self.ended = True
        if self.ended and event.get("includesFullState") and game.get("teams"):
            try:
                self.final = reported_totals(game)
            except KeyError, TypeError, ValueError:
                self.final = {}  # A report that can't be read may hold newer totals.
