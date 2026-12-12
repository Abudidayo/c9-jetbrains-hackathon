"""Each player's kills and deaths over a whole game, for K/D. They are the feed's own totals, never counted here."""

from dataclasses import dataclass

from .feed import KILL_EVENTS, team_players

COUNTS = {"kills", "deaths"}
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


def reported_totals(game: dict) -> dict[str, PlayerTotals | None]:
    """The totals a full report gives. They are None for a player it lists twice, or without both counts."""
    totals: dict[str, PlayerTotals | None] = {}
    for player_id, (team_id, player) in team_players(game.get("teams") or []):
        if COUNTS.isdisjoint(player):
            continue  # It says nothing about this player's totals.
        kills, deaths = player.get("kills"), player.get("deaths")
        readable = player_id not in totals and all(type(count) is int and count >= 0 for count in (kills, deaths))
        totals[player_id] = PlayerTotals(team_id, kills, deaths) if readable else None
    return totals


def may_change_totals(kind: str, *reports: dict) -> bool:
    """Whether an event is a kill or the undo of one, or its partial reports mention anyone's kills or deaths."""
    return kind.replace("-!", "-") in KILL_EVENTS or any(
        not COUNTS.isdisjoint(player)
        for report in reports
        for _, (_, player) in team_players(report.get("teams") or [])
    )


class GameTotals:
    """Follows one game's events to its final totals: those in its last full report after the last round.

    A kill, or another change to a total, after that report calls for a newer one. The totals count only when the feed
    also reports the game's end, since a feed that stops before it may be missing play that changed them.
    """

    def __init__(self):
        self.playing = True
        self.ended = False
        self.reported: dict[str, PlayerTotals | None] = {}

    @property
    def final(self) -> dict[str, PlayerTotals]:
        return {player_id: total for player_id, total in self.reported.items() if self.ended and total is not None}

    def observe(self, event: dict, game: dict, delta: dict):
        kind = event["type"]
        if kind in GAME_GOES_ON:
            self.playing, self.ended, self.reported = True, False, {}
        elif kind in {"game-ended-round", "series-ended-game"}:
            self.playing = False
            self.ended = self.ended or kind == "series-ended-game"
        if self.playing:
            return
        try:
            if event.get("includesFullState") is True:
                self.reported |= reported_totals(game)
            elif may_change_totals(kind, game, delta):
                self.reported = {}
        except AttributeError, KeyError, TypeError, ValueError:
            self.reported = {}  # A report that can't be read may hold a newer total.
