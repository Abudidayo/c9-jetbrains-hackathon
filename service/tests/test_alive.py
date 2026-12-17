from datetime import UTC, datetime

from auth_helpers import signed_in_client

from scouter.alive import alive_over_time
from scouter.models import Kill, PlayerSample, ReplayPlayer, Spike, TeamAlive, Timeline


def at(second: int) -> datetime:
    return datetime(2026, 1, 1, 12, 0, second, tzinfo=UTC)


# Invented players and teams.
def sample(second: int, player_id: str, alive: bool | None, team_id: str = "blue") -> PlayerSample:
    return PlayerSample(
        at=at(second),
        previous_event_at=None,
        player_id=player_id,
        team_id=team_id,
        name=player_id.title(),
        agent=None,
        position=None,
        alive=alive,
        weapon=None,
        abilities=None,
    )


def kill(second: int, killer_id: str, victim_id: str) -> Kill:
    return Kill(at=at(second), time_recorded=True, killer_id=killer_id, victim_id=victim_id)


def counts(players, events=(), roster=()):
    return [
        (entry.at.second, entry.team_id, entry.players, entry.alive)
        for entry in alive_over_time(roster, players, events)
    ]


def test_a_team_count_follows_deaths_and_revivals():
    players = [
        sample(1, "ana", True),
        sample(1, "bo", True),
        sample(1, "cy", True, "red"),
        sample(5, "ana", False),
        sample(9, "ana", True),
    ]
    assert counts(players) == [(1, "blue", 2, 2), (1, "red", 1, 1), (5, "blue", 2, 1), (9, "blue", 2, 2)]


def test_the_last_sample_at_a_time_decides_and_an_unchanged_count_adds_no_entry():
    players = [sample(1, "ana", True), sample(3, "ana", False), sample(3, "ana", True), sample(4, "ana", True)]
    assert counts(players) == [(1, "blue", 1, 1)]


def test_a_player_whose_status_is_not_recorded_leaves_the_count_unknown_not_zero():
    players = [sample(1, "ana", True), sample(2, "bo", None), sample(6, "bo", False)]
    assert counts(players) == [(1, "blue", 1, 1), (2, "blue", 2, None), (6, "blue", 2, 1)]
    (unknown,) = [entry for entry in alive_over_time([], players, []) if entry.alive is None]
    assert unknown.missing == {"alive": TeamAlive.model_fields["alive"].description}
    assert unknown.counted_over == "the team's players the Replay shows at this moment"


def test_a_player_shown_from_an_event_before_their_first_sample_is_counted_as_unknown():
    roster = [
        ReplayPlayer(player_id="cy", name="Cy", team_id="red"),
        ReplayPlayer(player_id="dee", name=None, team_id=None),
    ]
    players = [
        sample(1, "ana", True),
        sample(1, "bo", True, "red"),
        sample(4, "ana", False),
        sample(7, "cy", True, "red"),
    ]
    spike = Spike(at=at(2), time_recorded=True, action="player-completed-plantBomb", player_id="cy")
    # Cy plants before Cy's first sample, so the Replay shows Cy from then with no status. Dee's team isn't known, so
    # the Replay doesn't show Dee, and a later event naming Cy changes nothing.
    events = [kill(4, "cy", "ana"), kill(5, "dee", "bo"), spike]
    assert counts(players, events, roster) == [
        (1, "blue", 1, 1),
        (1, "red", 1, 1),
        (2, "red", 2, None),
        (4, "blue", 1, 0),
        (7, "red", 2, 2),
    ]
    # An event at or after the player's first sample adds nothing.
    assert counts(players, [kill(7, "cy", "ana")], roster) == [
        (1, "blue", 1, 1),
        (1, "red", 1, 1),
        (4, "blue", 1, 0),
        (7, "red", 2, 2),
    ]


def test_a_team_left_with_no_player_shown_says_so():
    players = [sample(1, "ana", True), sample(3, "ana", True, "red")]
    assert counts(players) == [(1, "blue", 1, 1), (3, "blue", 0, 0), (3, "red", 1, 1)]


def test_a_round_with_no_samples_has_no_counts():
    timeline = Timeline(game_id="invented", round_number=1, players=None, events=None)
    assert timeline.alive == []


def test_the_round_answer_counts_who_is_alive_in_the_invented_game(tmp_path):
    client = signed_in_client(tmp_path / "no-local-data")
    second = client.get("/games/practice.1.ascent/rounds/2").json()
    (death,) = [event for event in second["events"] if event["kind"] == "kill"]
    assert [(entry["at"], entry["team_id"], entry["players"], entry["alive"]) for entry in second["alive"]] == [
        ("2026-01-01T12:01:30Z", "blue", 1, 1),
        ("2026-01-01T12:01:30Z", "red", 1, 1),
        (death["at"], "blue", 1, 0),
    ]
