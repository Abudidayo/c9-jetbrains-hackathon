"""The in-game clock through a round: what it shows at each moment, from the recorded barrier drop, plant, defuse,
detonation and round end, and the game's fixed timers."""

from collections.abc import Iterable
from datetime import datetime

from .models import ClockStretch, RoundClock, RoundEvent, Spike

# Rules of the game, not match data. After the barriers drop a round has 1:40 on the clock; once the spike is planted
# the clock shows the spike's 45 seconds to its detonation instead. Source for both: the in-game timer, and
# https://dotesports.com/valorant/news/the-spike-bomb-in-valorant-takes-45-seconds-to-detonate-and-7-5-seconds-to-defuse
ROUND_SECONDS = 100
SPIKE_SECONDS = 45

PLANT = "player-completed-plantbomb"
SPIKE_ENDINGS = {"player-completed-defusebomb": "spike_defused", "player-completed-explodebomb": "spike_detonated"}

NO_BARRIER_DROP = "The barrier drop was not recorded for this round, so the time left can't be told."
NO_PLANT_TIME = "The time of the plant was not recorded, so the spike's time left can't be told."
TIMES_OUT_OF_ORDER = (
    "Some of this round's times are missing or out of order in the record, so the time left can't be told."
)


def seconds_from(started: datetime, at: datetime) -> float:
    """Seconds from the start of the round, as on the Replay's round clock, to the millisecond."""
    return round((at - started).total_seconds(), 3)


def round_clock(
    started: datetime | None,
    barriers_dropped: datetime | None,
    ended: datetime | None,
    events: Iterable[RoundEvent],
    *,
    times_unusable: bool = False,
) -> RoundClock | None:
    """The clock through a round, or None when the round's start was not recorded.

    `events` are the round's actions as Replay keeps them, undone ones left out. When any of the round's times was
    borrowed or moved, no time left is told, as a moved time would put the clock off.
    """
    if started is None:
        return None
    clock = RoundClock(round_seconds=ROUND_SECONDS, spike_seconds=SPIKE_SECONDS, stretches=[])
    if times_unusable:
        clock.stretches.append(ClockStretch(shows="round", starts=0, zero_at=None, unknown=TIMES_OUT_OF_ORDER))
        return clock
    stretches = clock.stretches
    if barriers_dropped is None:
        stretches.append(ClockStretch(shows="round", starts=0, zero_at=None, unknown=NO_BARRIER_DROP))
    else:
        drop = max(0.0, seconds_from(started, barriers_dropped))
        clock.barriers_drop = drop
        if drop > 0:
            stretches.append(ClockStretch(shows="buy_phase", starts=0, zero_at=drop, unknown=None))
        stretches.append(ClockStretch(shows="round", starts=drop, zero_at=drop + ROUND_SECONDS, unknown=None))
    spikes = [event for event in events if isinstance(event, Spike)]
    plant = next((event for event in spikes if event.action.lower() == PLANT), None)
    spike_ended = False
    if plant is not None:
        planted = max(0.0, seconds_from(started, plant.at))
        stretches.append(
            ClockStretch(shows="spike", starts=planted, zero_at=planted + SPIKE_SECONDS, unknown=None)
            if plant.time_recorded
            else ClockStretch(shows="spike", starts=planted, zero_at=None, unknown=NO_PLANT_TIME)
        )
        after = spikes[spikes.index(plant) + 1 :]
        ending = next((event for event in after if event.action.lower() in SPIKE_ENDINGS), None)
        if ending is not None:
            spike_ended = True
            stretches.append(
                ClockStretch(
                    shows=SPIKE_ENDINGS[ending.action.lower()],
                    starts=max(planted, seconds_from(started, ending.at)),
                    zero_at=None,
                    unknown=None,
                )
            )
    # After a defuse or a detonation the game says so until the round is over, so the end adds nothing then.
    if ended is not None and not spike_ended:
        stretches.append(
            ClockStretch(shows="round_over", starts=max(0.0, seconds_from(started, ended)), zero_at=None, unknown=None)
        )
    stretches.sort(key=lambda stretch: stretch.starts)
    return clock
