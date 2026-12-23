"""Each player's kills and deaths over a whole game, for K/D. They are the feed's own totals, never counted here."""

from collections.abc import Iterable
from dataclasses import dataclass

from .feed import follow_round_order, ignored_boundary, readable_player_reports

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


# By player ID. None is a player whose totals can't be read.
type TotalsByPlayer = dict[str, PlayerTotals | None]


def reported_totals(players: Iterable) -> TotalsByPlayer:
    """Each listed player's totals. They are unknown for a player listed twice or without both counts."""
    totals = {}
    for team_id, player in players:
        kills, deaths = player.get("kills"), player.get("deaths")
        once = player["id"] not in totals
        readable = all(type(count) is int and count >= 0 for count in (kills, deaths))
        totals[player["id"]] = PlayerTotals(team_id, kills, deaths) if once and readable else None
    return totals


class GameTotals:
    """Follows a series to one game's totals: each player's in the last full report of them after the game ended."""

    def __init__(self):
        self.ended = False
        self.rounds: list[int] = []
        self.final: TotalsByPlayer = {}

    def observe(self, event: dict, game: dict, own: bool):
        if own:
            if ignored_boundary(event, self.rounds):
                return  # Replay ignores it, such as an undo of an earlier round, so its report doesn't count either.
            follow_round_order(self.rounds, event)
            if event["type"] in GAME_GOES_ON:
                self.ended, self.final = False, {}
            elif event["type"] == "series-ended-game":
                self.ended = True
        # A full report during a later map lists this game's players too.
        if self.ended and event.get("includesFullState"):
            self.final |= reported_totals(readable_player_reports(game.get("teams")))
