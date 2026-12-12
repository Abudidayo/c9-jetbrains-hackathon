"""Each player's kills and deaths over a whole game, for K/D. They are the feed's own totals, never counted here."""

from collections import Counter
from dataclasses import dataclass

from .feed import follow_round_order, ignored_boundary, team_players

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


def reported_totals(players: list) -> dict[str, PlayerTotals]:
    """The totals a full report gives, without any player it lists twice or without both counts."""
    times = Counter(player_id for player_id, _ in players)
    totals = {}
    for player_id, (team_id, player) in players:
        kills, deaths = player.get("kills"), player.get("deaths")
        if times[player_id] == 1 and all(type(count) is int and count >= 0 for count in (kills, deaths)):
            totals[player_id] = PlayerTotals(team_id, kills, deaths)
    return totals


class GameTotals:
    """Follows a series to one game's totals: those in the last full report that lists its players once it has ended."""

    def __init__(self):
        self.ended = False
        self.rounds: list[int] = []
        self.final: dict[str, PlayerTotals] = {}

    def observe(self, event: dict, game: dict, own: bool):
        # An undo that Replay ignores, such as one for an earlier round, changes nothing here either.
        if own and not ignored_boundary(event, self.rounds):
            follow_round_order(self.rounds, event)
            if event["type"] in GAME_GOES_ON:
                self.ended, self.final = False, {}
            elif event["type"] == "series-ended-game":
                self.ended = True
        # A full report during a later map lists this game's players too.
        if self.ended and event.get("includesFullState"):
            try:
                players = list(team_players(game.get("teams") or []))
                if players:
                    self.final = reported_totals(players)
            except KeyError, TypeError, ValueError:
                self.final = {}  # A report that can't be read may hold newer totals.
