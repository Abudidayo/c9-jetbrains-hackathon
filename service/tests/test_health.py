"""Each player's health in the Replay: the last value the feed reported, never estimated and never zero when unknown.

Every player, team and number here is invented."""

from datetime import datetime

import pytest

from scouter.feed import RoundData

START = "2030-01-01T12:00:00Z"
UNKNOWN = "The player's health was not recorded. Between two reports it stays at the last reported value."


def observe(round_data, at, *, post=None, delta=None, full=False):
    moment = datetime.fromisoformat(at)
    teams = [{"id": "north", "players": [{"id": "wren"} | post]}] if post is not None else []
    delta_teams = [{"id": "north", "players": [{"id": "wren"} | delta]}] if delta is not None else []
    event = {"type": "player-damaged-player", "includesFullState": full}
    round_data.observe_event(event, moment, teams, delta_teams, {}, recorded_at=moment)


def health_over_time(round_data):
    samples = round_data.timeline("invented-test").model_dump(mode="json")["players"]
    return [(sample["at"][-3:-1], sample["health"], sample["missing"].get("health")) for sample in samples]


def test_health_is_the_last_reported_value_and_a_change_adds_to_it():
    round_data = RoundData(1, started_at=START)
    observe(round_data, "2030-01-01T12:00:00Z", post={"position": {"x": 0, "y": 0}, "currentHealth": 100}, full=True)
    # A list of changes says how much health changed, and the report after the event says what it is now.
    observe(round_data, "2030-01-01T12:00:10Z", post={"currentHealth": 70}, delta={"currentHealth": -30})
    # A move says nothing of health, so it stays at the last reported value.
    observe(round_data, "2030-01-01T12:00:20Z", post={"position": {"x": 5, "y": 0}})
    # With no report after the event, the change adds to the known health.
    observe(round_data, "2030-01-01T12:00:30Z", delta={"currentHealth": -45})
    assert health_over_time(round_data) == [("00", 100, None), ("10", 70, None), ("20", 70, None), ("30", 25, None)]


def test_a_change_without_a_known_health_leaves_it_unknown_not_zero():
    round_data = RoundData(1, started_at=START)
    observe(round_data, "2030-01-01T12:00:00Z", post={"position": {"x": 0, "y": 0}}, full=True)
    observe(round_data, "2030-01-01T12:00:10Z", delta={"currentHealth": -30})
    assert health_over_time(round_data) == [("00", None, UNKNOWN)]


def test_health_that_cannot_be_read_is_unknown():
    round_data = RoundData(1, started_at=START)
    observe(round_data, "2030-01-01T12:00:00Z", post={"currentHealth": 100}, full=True)
    observe(round_data, "2030-01-01T12:00:10Z", post={"currentHealth": "most"})
    # A change from an unknown health is unknown too.
    observe(round_data, "2030-01-01T12:00:20Z", post={"position": {"x": 1, "y": 0}}, delta={"currentHealth": -10})
    assert health_over_time(round_data) == [("00", 100, None), ("10", None, UNKNOWN), ("20", None, UNKNOWN)]


def test_a_full_report_without_health_makes_it_unknown():
    round_data = RoundData(1, started_at=START)
    observe(round_data, "2030-01-01T12:00:00Z", post={"currentHealth": 100}, full=True)
    observe(round_data, "2030-01-01T12:00:10Z", post={"position": {"x": 0, "y": 0}}, full=True)
    assert health_over_time(round_data) == [("00", 100, None), ("10", None, UNKNOWN)]


@pytest.mark.parametrize(
    "kill, full, post, delta, expected",
    [
        ({"currentHealth": 0}, False, {}, {}, 72),
        ({"currentHealth": 0}, False, {"currentHealth": 63}, {}, 63),
        ({"currentHealth": 0}, False, {}, {"currentHealth": 72}, 72),
        ({"alive": False}, True, {}, {}, None),
        ({"alive": False}, False, {}, {"currentHealth": 72}, None),
        ({}, False, {}, {"currentHealth": 72}, None),
        ({}, False, {}, {}, 72),
        ({"alive": False}, True, {"currentHealth": 63}, {}, 63),
    ],
)
def test_undo_kill_restores_health_and_applies_any_new_reading_once(kill, full, post, delta, expected):
    data = RoundData(1, started_at=START)
    observe(data, START, post={"currentHealth": 72, "alive": True}, full=True)
    action = {"actor": {"id": "kite", "type": "player"}, "target": {"id": "wren", "type": "player"}}

    def team(update):
        return [{"id": "north", "players": [{"id": "wren"} | update]}] if update else []

    for second, kind, report, change in [
        (10, "player-killed-player", kill, {}),
        (20, "player-!killed-player", post, delta),
    ]:
        at = datetime.fromisoformat(START).replace(second=second)
        event = {"type": kind, **action, "includesFullState": second == 10 and full}
        data.observe_event(event, at, team(report), team(change), {}, recorded_at=at)
    players = data.timeline("invented-test").players
    assert players[-1].alive is True
    assert players[-1].health == expected
    assert all(sample.health != 0 for sample in players)


@pytest.mark.parametrize(
    "kill, report, full, expected",
    [
        ({}, {"alive": False}, True, None),
        ({}, {"currentHealth": None}, False, None),
        ({"currentHealth": 0}, {"currentHealth": 0}, True, 0),
        ({}, {"alive": False}, False, 72),
    ],
)
def test_undo_respects_independent_reports_even_when_health_seemed_unchanged(kill, report, full, expected):
    data = RoundData(1, started_at=START)
    observe(data, START, post={"currentHealth": 72, "alive": True}, full=True)
    action = {"actor": {"id": "kite", "type": "player"}, "target": {"id": "wren", "type": "player"}}
    at = datetime.fromisoformat(START).replace(second=10)
    target = [{"id": "north", "players": [{"id": "wren"} | kill]}] if kill else []
    data.observe_event({"type": "player-killed-player", **action}, at, target, [], {}, recorded_at=at)
    observe(data, "2030-01-01T12:00:15Z", post=report, full=full)
    at = at.replace(second=20)
    data.observe_event({"type": "player-!killed-player", **action}, at, [], [], {}, recorded_at=at)
    assert data.timeline("invented-test").players[-1].health == expected


@pytest.mark.parametrize("change, expected", [(0, 72), (5, 77), (-8, 64), (-73, None), ("unknown", None)])
def test_health_changes_between_a_kill_and_its_undo_apply_to_the_restored_balance(change, expected):
    data = RoundData(1, started_at=START)
    observe(data, START, post={"currentHealth": 72, "alive": True}, full=True)
    action = {"actor": {"id": "kite", "type": "player"}, "target": {"id": "wren", "type": "player"}}
    at = datetime.fromisoformat(START).replace(second=10)
    target = [{"id": "north", "players": [{"id": "wren", "currentHealth": 0}]}]
    data.observe_event({"type": "player-killed-player", **action}, at, target, [], {}, recorded_at=at)
    observe(data, "2030-01-01T12:00:15Z", delta={"currentHealth": change})
    at = at.replace(second=20)
    data.observe_event({"type": "player-!killed-player", **action}, at, [], [], {}, recorded_at=at)
    assert data.timeline("invented-test").players[-1].health == expected


@pytest.mark.parametrize("change", [0, 5, -8])
def test_another_players_undo_does_not_freeze_health_changes(change):
    data = RoundData(1, started_at=START)
    observe(data, START, post={"currentHealth": 72, "alive": True}, full=True)
    for second, target, undo in [(5, "wren", False), (10, "tern", False), (15, "tern", True), (20, "wren", True)]:
        at = datetime.fromisoformat(START).replace(second=second)
        event = {
            "type": "player-!killed-player" if undo else "player-killed-player",
            "actor": {"type": "player", "id": "kite"},
            "target": {"type": "player", "id": target},
        }
        report = [{"id": "north", "players": [{"id": target, "currentHealth": 0}]}] if not undo else []
        delta = [{"id": "north", "players": [{"id": "wren", "currentHealth": change}]}] if second == 15 else []
        data.observe_event(event, at, report, delta, {}, recorded_at=at)
    samples = [player for player in data.timeline("invented-test").players if player.player_id == "wren"]
    assert samples[-1].health == 72 + change


@pytest.mark.parametrize("report, delta", [(70, None), (None, -30), (70, -30)])
@pytest.mark.parametrize("refund", [None, 30])
def test_reversed_damage_restores_the_target_once(report, delta, refund):
    data = RoundData(1, started_at=START)
    observe(data, START, post={"currentHealth": 100}, full=True)
    action = {"actor": {"id": "kite", "type": "player"}, "target": {"id": "wren", "type": "player"}}

    def team(value):
        return [{"id": "north", "players": [{"id": "wren", "currentHealth": value}]}] if value is not None else []

    at = datetime.fromisoformat(START).replace(second=10)
    data.observe_event({"type": "player-damaged-player", **action}, at, team(report), team(delta), {}, recorded_at=at)
    assert data.timeline("invented-test").players[-1].health == 70
    at = at.replace(second=20)
    data.observe_event({"type": "player-!damaged-player", **action}, at, [], team(refund), {}, recorded_at=at)
    assert health_over_time(data) == [("00", 100, None)]


@pytest.mark.parametrize(
    "refund, reading, after_first_undo, after_both",
    [
        (30, None, 80, 100),  # The entire refund is accounted for by removing the second hit.
        (25, None, 75, 95),  # An extra loss in the same frame survives both reversals.
        (None, None, 80, 100),
        (30, 80, 80, 80),  # A fresh reading is authoritative even when it matches the calculated value.
        ("unknown", None, None, None),
    ],
)
def test_undoing_two_hits_keeps_only_the_remaining_change(refund, reading, after_first_undo, after_both):
    data = RoundData(1, started_at=START)
    observe(data, START, post={"currentHealth": 100}, full=True)

    def team(value):
        return [{"id": "north", "players": [{"id": "wren", "currentHealth": value}]}] if value is not None else []

    def hit(second, change, *, undo=False, report=None):
        at = datetime.fromisoformat(START).replace(second=second)
        event = {
            "type": "player-!damaged-player" if undo else "player-damaged-player",
            "actor": {"type": "player", "id": "kite"},
            "target": {"type": "player", "id": "wren"},
        }
        data.observe_event(event, at, team(report), team(change), {}, recorded_at=at)

    hit(5, -20)
    hit(10, -30)
    hit(15, refund, undo=True, report=reading)
    assert data.timeline("invented-test").players[-1].health == after_first_undo
    hit(20, None, undo=True)
    assert data.timeline("invented-test").players[-1].health == after_both
    assert data.states["wren"].get("health") == after_both
