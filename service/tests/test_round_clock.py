from datetime import UTC, datetime, timedelta

import pytest
from auth_helpers import signed_in_client

from scouter.models import Kill, Spike
from scouter.round_clock import (
    NO_BARRIER_DROP,
    NO_PLANT_TIME,
    ROUND_SECONDS,
    SPIKE_SECONDS,
    TIMES_OUT_OF_ORDER,
    round_clock,
)

# An invented round: it starts at noon and its barriers drop 30 seconds later.
START = datetime(2026, 1, 1, 12, tzinfo=UTC)
DROP = START + timedelta(seconds=30)


def at(seconds: float) -> datetime:
    return START + timedelta(seconds=seconds)


def spike(action: str, seconds: float, *, time_recorded: bool = True) -> Spike:
    return Spike(at=at(seconds), time_recorded=time_recorded, action=action, player_id="ana")


def stretches(clock):
    return [(s.shows, s.starts, s.zero_at, s.unknown) for s in clock.stretches]


def test_the_game_rules_are_the_round_time_and_the_spike_time():
    assert (ROUND_SECONDS, SPIKE_SECONDS) == (100, 45)


def test_a_round_without_a_plant_counts_down_from_the_barrier_drop_to_its_end():
    kill = Kill(at=at(50), time_recorded=True, killer_id="ana", victim_id="cy")
    clock = round_clock(START, DROP, at(90), [kill])
    assert (clock.round_seconds, clock.spike_seconds) == (100, 45)
    assert stretches(clock) == [
        ("buy_phase", 0, 30, None),
        ("round", 30, 130, None),
        ("round_over", 90, None, None),
    ]


@pytest.mark.parametrize(
    ("action", "shows"),
    [("player-completed-defuseBomb", "spike_defused"), ("player-completed-explodeBomb", "spike_detonated")],
)
def test_the_plant_starts_the_spike_time_and_its_end_says_what_happened(action, shows):
    # A begun defuse changes nothing; only a finished one ends the spike. The round's end adds nothing after it.
    events = [
        spike("player-completed-plantBomb", 70),
        spike("player-completed-beginDefuseBomb", 90),
        spike(action, 112),
    ]
    assert stretches(round_clock(START, DROP, at(114), events)) == [
        ("buy_phase", 0, 30, None),
        ("round", 30, 130, None),
        ("spike", 70, 115, None),
        (shows, 112, None, None),
    ]


def test_an_ending_before_the_plant_is_not_the_spikes():
    events = [spike("player-completed-defuseBomb", 50), spike("player-completed-plantBomb", 70)]
    assert stretches(round_clock(START, DROP, at(100), events))[-2:] == [
        ("spike", 70, 115, None),
        ("round_over", 100, None, None),
    ]


def test_a_missing_barrier_drop_leaves_the_round_time_unknown_but_not_the_spike_time():
    clock = round_clock(START, None, None, [spike("player-completed-plantBomb", 70)])
    assert stretches(clock) == [("round", 0, None, NO_BARRIER_DROP), ("spike", 70, 115, None)]


def test_a_plant_without_its_own_time_leaves_the_spike_time_unknown():
    clock = round_clock(START, DROP, None, [spike("player-completed-plantBomb", 70, time_recorded=False)])
    assert stretches(clock)[-1] == ("spike", 70, None, NO_PLANT_TIME)


def test_a_round_with_moved_times_tells_no_time_left():
    clock = round_clock(START, DROP, at(90), [spike("player-completed-plantBomb", 70)], times_unusable=True)
    assert stretches(clock) == [("round", 0, None, TIMES_OUT_OF_ORDER)]


def test_a_round_without_a_start_has_no_clock():
    assert round_clock(None, DROP, at(90), []) is None


def test_the_sample_rounds_carry_their_clock(tmp_path):
    client = signed_in_client(tmp_path / "no-local-data")
    first, second = client.get("/games/practice.1.ascent").json()["rounds"]
    # Round 1 of the invented sample: barriers drop 5 seconds in, the spike is planted at 17 and detonates at 55.
    assert first["clock"] == {
        "round_seconds": 100,
        "spike_seconds": 45,
        "barriers_drop": 5,
        "stretches": [
            {"shows": "buy_phase", "starts": 0, "zero_at": 5, "unknown": None},
            {"shows": "round", "starts": 5, "zero_at": 105, "unknown": None},
            {"shows": "spike", "starts": 17, "zero_at": 62, "unknown": None},
            {"shows": "spike_detonated", "starts": 55, "zero_at": None, "unknown": None},
        ],
    }
    assert [s["shows"] for s in second["clock"]["stretches"]] == ["buy_phase", "round", "round_over"]
    assert second["clock"]["stretches"][-1]["starts"] == 16
    assert "clock" not in first["missing"]


def test_the_clock_says_when_the_barriers_dropped():
    assert round_clock(START, DROP, at(90), []).barriers_drop == 30
    # A drop recorded with the round's start is at 0:00, with no buy phase before it.
    assert round_clock(START, START, at(90), []).barriers_drop == 0


@pytest.mark.parametrize("times_unusable", [False, True])
def test_a_barrier_drop_that_was_not_recorded_or_cannot_be_placed_is_unknown(times_unusable):
    dropped = None if not times_unusable else DROP
    clock = round_clock(START, dropped, at(90), [], times_unusable=times_unusable)
    assert clock.barriers_drop is None
    assert clock.stretches[0].unknown in {NO_BARRIER_DROP, TIMES_OUT_OF_ORDER}
