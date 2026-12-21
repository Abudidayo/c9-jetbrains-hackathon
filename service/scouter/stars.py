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
    unknown from the moment that ability's charges drop by more than the uses recorded since the sample before, as a use
    then went unrecorded, and every count is unknown when the round's events were not recorded.
    """
    casts = [event for event in events or () if isinstance(event, Cast)]
    with_stars = {cast.player_id for cast in casts if name_key(cast.ability_id) == STARS} | {
        sample.player_id
        for sample in players
        if any(name_key(ability.id) == STARS for ability in sample.abilities or ())
    }
    moments: dict[str, list[tuple[datetime, int, PlayerSample | Cast]]] = defaultdict(list)
    for sample in players:
        if sample.player_id in with_stars:
            # A use comes before a sample at the same time, as that sample shows the charges after it.
            moments[sample.player_id].append((sample.at, 1, sample))
    for cast in casts:
        if cast.player_id in with_stars and name_key(cast.ability_id) in COUNTED:
            moments[cast.player_id].append((cast.at, 0, cast))

    entries: list[StarUses] = []
    for player_id in sorted(moments):
        known = events is not None
        counts: dict[str, int | None] = {field: 0 if known else None for field in COUNTED.values()}
        # Each ability's charges at the last sample that gave them, and the uses recorded since that sample.
        charges: dict[str, int] = {}
        since: dict[str, int] = defaultdict(int)
        shown: StarUses | None = None
        timeline = sorted(moments[player_id], key=lambda moment: moment[:2])
        for index, (at, _, item) in enumerate(timeline):
            if isinstance(item, Cast):
                key = name_key(item.ability_id)
                since[key] += 1
                if (count := counts[COUNTED[key]]) is not None:
                    counts[COUNTED[key]] = count + 1
            else:
                listed = {name_key(ability.id): ability.charges for ability in item.abilities or ()}
                for key, field in COUNTED.items():
                    now = listed.get(key)
                    if now is None:
                        # No reading, so a drop can't be measured across this sample.
                        charges.pop(key, None)
                    else:
                        if key in charges and charges[key] - now > since[key]:
                            counts[field] = None
                        charges[key] = now
                    since[key] = 0
            # The last moment at a time decides that time's counts.
            if index + 1 < len(timeline) and timeline[index + 1][0] == at:
                continue
            entry = StarUses(at=at, player_id=player_id, **counts)
            if shown is None or entry.model_dump(exclude={"at"}) != shown.model_dump(exclude={"at"}):
                entries.append(entry)
                shown = entry
    return sorted(entries, key=lambda entry: entry.at)
