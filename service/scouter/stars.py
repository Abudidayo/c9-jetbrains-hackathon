"""What Astra has done with her stars so far in a round, as the Replay's roster shows it (DECISIONS D-056).

The match data counts her stars as an ability of their own, `stars`, whose charges are the stars she has left to place.
Placing one is a use of `stars`. Turning one into a Gravity Well, a Nova Pulse or a Nebula is a use of that ability.
Nebula and Dissipate share one ID, `nebula-dissipate`, so a use of it can be either. A star coming back to her, after
a Dissipate or a recall, has no event of its own: only a later report of more stars left shows it, so it isn't counted.
Where a star sits is never recorded, only where she stood.
"""

from collections import defaultdict
from collections.abc import Sequence
from datetime import datetime
from itertools import pairwise

from .agents import name_key
from .models import Cast, PlayerSample, RoundEvent, StarUses

# The match data's ability IDs, as name keys, and the count each use adds to.
COUNTED = {
    "stars": "placed",
    "gravitywell": "gravity_well",
    "novapulse": "nova_pulse",
    "nebuladissipate": "nebula_or_dissipate",
}
STARS = "stars"


def star_uses_over_time(players: Sequence[PlayerSample], events: Sequence[RoundEvent] | None) -> list[StarUses]:
    """Each change in what a player with stars has done with them this round, in time order.

    A player has stars when a sample lists the `stars` ability or a recorded use is of it. Their first entry is at
    their first sample or use, and the counts are the uses recorded from the round's start up to each entry. A count is
    unknown from the moment that ability's charges drop by more than the uses recorded since the last reading, as a use
    then went unrecorded, and every count is unknown when the round's events were not recorded.
    """
    casts = [event for event in events or () if isinstance(event, Cast)]
    with_stars = {cast.player_id for cast in casts if name_key(cast.ability_id) == STARS} | {
        sample.player_id
        for sample in players
        if any(name_key(ability.id) == STARS for ability in sample.abilities or ())
    }
    # An untimed cast borrows the last feed time. Its use is certain only by the next
    # distinct timestamp, which may come from another player or a different event.
    next_at: dict[datetime, datetime] = {}
    if any(not cast.time_recorded and name_key(cast.ability_id) in COUNTED for cast in casts):
        times = {sample.at for sample in players} | {event.at for event in events or ()}
        next_at = dict(pairwise(sorted(times)))
    moments: dict[str, dict[datetime, list[PlayerSample | Cast]]] = defaultdict(lambda: defaultdict(list))
    for sample in players:
        if sample.player_id in with_stars:
            moments[sample.player_id][sample.at].append(sample)
    for cast in casts:
        if cast.player_id in with_stars and name_key(cast.ability_id) in COUNTED:
            timeline = moments[cast.player_id]
            timeline[cast.at].append(cast)
            if not cast.time_recorded and cast.at in next_at:
                timeline.setdefault(next_at[cast.at], [])

    entries: list[StarUses] = []
    for player_id in sorted(moments):
        known = events is not None
        counts: dict[str, int | None] = {field: 0 if known else None for field in COUNTED.values()}
        # Each ability's charges at the last sample that gave them, and the uses recorded since that sample.
        charges: dict[str, int] = {}
        since: dict[str, int] = defaultdict(int)
        shown: StarUses | None = None
        for at, reports in sorted(moments[player_id].items()):
            untimed: set[str] = set()
            # The feed can give several samples and casts at the same instant. Keep the samples in feed order
            # and compare their combined drops with all uses at this instant, once per ability.
            drops: dict[str, int] = defaultdict(int)
            for item in reports:
                if isinstance(item, Cast):
                    key = name_key(item.ability_id)
                    if not item.time_recorded:
                        untimed.add(COUNTED[key])
                    since[key] += 1
                    if (count := counts[COUNTED[key]]) is not None:
                        counts[COUNTED[key]] = count + 1
                    continue
                for ability in item.abilities or ():
                    key = name_key(ability.id)
                    now = ability.charges
                    if key not in COUNTED or now is None:
                        continue
                    drop = max(0, charges.get(key, now) - now)
                    if key not in drops:
                        # Samples precede casts in each time group. Earlier uses only explain the change
                        # up to this first reading. Only simultaneous casts can explain subsequent drops.
                        drop = max(0, drop - since[key])
                        since[key] = 0
                    drops[key] += drop
                    charges[key] = now
            # A missing charge reading leaves both the prior balance and unaccounted uses intact.
            for key, drop in drops.items():
                if drop > since[key]:
                    counts[COUNTED[key]] = None
                # A report at the cast time may precede the cast. Carry only unused casts
                # at this instant forward to the next reading, never a cast already matched.
                since[key] = max(0, since[key] - drop)
            # Keep the use for charge reconciliation, but hide the affected total while its time is uncertain.
            entry = StarUses(at=at, player_id=player_id, **(counts | dict.fromkeys(untimed)))
            if shown is None or entry.model_dump(exclude={"at"}) != shown.model_dump(exclude={"at"}):
                entries.append(entry)
                shown = entry
    return sorted(entries, key=lambda entry: entry.at)
