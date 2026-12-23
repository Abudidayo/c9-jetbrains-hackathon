"""How many of each team's players are alive at each moment of a round, as the Replay's roster shows them."""

from collections.abc import Sequence
from datetime import datetime

from .models import Kill, PlayerSample, ReplayPlayer, RoundEvent, Spike, TeamAlive


def alive_over_time(
    roster: Sequence[ReplayPlayer], players: Sequence[PlayerSample], events: Sequence[RoundEvent]
) -> list[TeamAlive]:
    """Each change in a team's count of living players, counted over the players the Replay shows then.

    The Replay shows a player from their first sample, in that sample's team. A kill that names its killer, or a spike
    action its player, before their first sample shows them from that event, in their team from `roster`, with their
    status unknown. A player's state at a moment is their last sample at or before it. A team's count is unknown while
    any player it shows has no recorded status.
    """
    teams = {player.player_id: player.team_id for player in roster if player.team_id}
    first_sample: dict[str, datetime] = {}
    for sample in players:
        first_sample.setdefault(sample.player_id, sample.at)

    # Each player's states in time order, as (time, player, team, alive). Samples come in time order from the timeline.
    changes: list[tuple[datetime, str, str, bool | None]] = []
    shown_early: set[str] = set()
    for event in sorted(events, key=lambda event: event.at):
        player_id = (
            event.killer_id if isinstance(event, Kill) else event.player_id if isinstance(event, Spike) else None
        )
        if player_id is None or player_id not in teams or player_id in shown_early:
            continue
        first = first_sample.get(player_id)
        if first is None or event.at < first:
            shown_early.add(player_id)
            changes.append((event.at, player_id, teams[player_id], None))
    changes += [(sample.at, sample.player_id, sample.team_id, sample.alive) for sample in players]
    changes.sort(key=lambda change: change[0])

    states: dict[str, tuple[str, bool | None]] = {}
    shown: dict[str, tuple[int, int | None]] = {}
    counts: list[TeamAlive] = []
    for index, (at, player_id, team_id, alive) in enumerate(changes):
        states[player_id] = (team_id, alive)
        # The last change at a time decides that time's state, so a time is counted once all its changes are in.
        if index + 1 < len(changes) and changes[index + 1][0] == at:
            continue
        now: dict[str, tuple[int, int | None]] = {}
        for team, status in states.values():
            players_shown, living = now.get(team, (0, 0))
            living = None if living is None or status is None else living + (1 if status else 0)
            now[team] = (players_shown + 1, living)
        for team in sorted(now.keys() | shown.keys()):
            count = now.get(team, (0, 0))
            if shown.get(team) != count:
                counts.append(TeamAlive(at=at, team_id=team, players=count[0], alive=count[1]))
        shown = now
    return counts
