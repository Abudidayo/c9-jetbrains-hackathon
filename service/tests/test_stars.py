from datetime import UTC, datetime

from auth_helpers import signed_in_client

from scouter.models import STAR_USES_UNKNOWN, Ability, Cast, PlayerSample, StarUses, Timeline
from scouter.stars import star_uses_over_time

# Invented Astra and Jett rounds. Every player, time and count here is made up.


def at(second: int) -> datetime:
    return datetime(2026, 1, 1, 12, 0, second, tzinfo=UTC)


def sample(second: int, player_id: str = "nova", agent: str = "Astra", **charges: int | None) -> PlayerSample:
    return PlayerSample(
        at=at(second),
        previous_event_at=None,
        player_id=player_id,
        team_id="blue",
        name=player_id.title(),
        agent=agent,
        position=None,
        alive=True,
        weapon=None,
        abilities=[Ability(id=ability.replace("_", "-"), charges=count) for ability, count in charges.items()],
    )


def use(second: int, ability_id: str, player_id: str = "nova") -> Cast:
    return Cast(
        at=at(second),
        time_recorded=True,
        player_id=player_id,
        ability_id=ability_id,
        charges_left=None,
        cast_position=None,
        position_source=None,
    )


def counts(players, events=()):
    return [
        (entry.at.second, entry.placed, entry.gravity_well, entry.nova_pulse, entry.nebula_or_dissipate)
        for entry in star_uses_over_time(players, events)
    ]


FULL = {"stars": 4, "gravity_well": 1, "nova_pulse": 1, "nebula_dissipate": 2}


def test_placing_stars_and_turning_them_into_utility_are_counted_as_the_replay_moves_on():
    players = [
        sample(1, **FULL),
        sample(3, **{**FULL, "stars": 3}),
        sample(4, **{**FULL, "stars": 2}),
        sample(20, **{**FULL, "stars": 2, "gravity_well": 0}),
        sample(25, **{**FULL, "stars": 2, "gravity_well": 0, "nebula_dissipate": 1}),
    ]
    events = [use(3, "stars"), use(4, "stars"), use(20, "gravity-well"), use(25, "nebula-dissipate")]
    assert counts(players, events) == [
        (1, 0, 0, 0, 0),
        (3, 1, 0, 0, 0),
        (4, 2, 0, 0, 0),
        (20, 2, 1, 0, 0),
        (25, 2, 1, 0, 1),
    ]


def test_a_star_coming_back_raises_the_stars_left_but_is_not_counted_as_a_use():
    # A Dissipate at 10 sends the star back; the next report at 18 shows it again, with no event of its own.
    players = [
        sample(1, **FULL),
        sample(3, **{**FULL, "stars": 3}),
        sample(10, **{**FULL, "stars": 3, "nebula_dissipate": 1}),
        sample(18, **{**FULL, "stars": 4, "nebula_dissipate": 1}),
        sample(22, **{**FULL, "stars": 3, "nebula_dissipate": 1}),
    ]
    events = [use(3, "stars"), use(10, "nebula-dissipate"), use(22, "stars")]
    assert counts(players, events) == [(1, 0, 0, 0, 0), (3, 1, 0, 0, 0), (10, 1, 0, 0, 1), (22, 2, 0, 0, 1)]


def test_stars_spent_without_a_recorded_placing_leave_that_count_unknown_not_low():
    players = [sample(1, **FULL), sample(3, **{**FULL, "stars": 3}), sample(9, **{**FULL, "stars": 1})]
    events = [use(3, "stars"), use(9, "stars")]
    assert counts(players, events) == [(1, 0, 0, 0, 0), (3, 1, 0, 0, 0), (9, None, 0, 0, 0)]
    # It stays unknown for the rest of the round, while the other counts go on.
    later = [*players, sample(15, **{**FULL, "stars": 1, "nova_pulse": 0})]
    assert counts(later, [*events, use(15, "nova-pulse")])[-1] == (15, None, 0, 1, 0)
    (entry, *_) = [entry for entry in star_uses_over_time(players, events) if entry.placed is None]
    assert entry.missing == {"placed": STAR_USES_UNKNOWN}


def test_an_unreadable_count_does_not_erase_the_last_known_balance_or_intervening_uses():
    players = [
        sample(1, **FULL),
        sample(9, **{**FULL, "stars": 2}),
        sample(12, **{**FULL, "stars": None}),
        sample(30, **{**FULL, "stars": 0}),
    ]
    events = [use(4, "stars"), use(6, "stars")]
    assert [entry[1] for entry in counts(players, events)] == [0, 1, 2, None]
    # Both uses count even though the middle report gives no balance.
    assert counts(players, [*events, use(10, "stars"), use(14, "stars")])[-1] == (14, 4, 0, 0, 0)


def test_a_report_that_omits_stars_does_not_hide_a_missing_placement():
    players = [sample(1, stars=4), sample(2, gravity_well=1), sample(3, stars=3)]
    assert counts(players) == [(1, 0, 0, 0, 0), (3, None, 0, 0, 0)]


def test_a_pre_cast_reading_can_precede_the_drop_even_at_the_same_instant_as_the_cast():
    players = [sample(1, stars=4), sample(3, stars=4), sample(4, stars=3)]
    assert counts(players, [use(3, "stars")])[-1] == (3, 1, 0, 0, 0)
    # A placement that already explained a drop cannot explain the next one as well.
    players = [sample(1, stars=4), sample(3, stars=3), sample(4, stars=2)]
    assert counts(players, [use(3, "stars")])[-1] == (4, None, 0, 0, 0)
    # Of two simultaneous casts, only one is still to be accounted for at the next reading.
    assert counts(players, [use(3, "stars"), use(3, "stars")])[-1] == (3, 2, 0, 0, 0)


def test_an_earlier_use_can_only_explain_the_first_reading_at_an_instant():
    players = [sample(1, stars=4), sample(3, stars=4), sample(3, stars=3)]
    assert counts(players, [use(2, "stars")])[-1] == (3, None, 0, 0, 0)
    # The earlier use can explain a drop to the first reading, and a simultaneous use the next one.
    players = [sample(1, stars=4), sample(3, stars=3), sample(3, stars=2)]
    assert counts(players, [use(2, "stars"), use(3, "stars")])[-1] == (3, 2, 0, 0, 0)


def test_uses_explain_all_drops_at_the_same_timestamp_even_after_an_unchanged_report():
    players = [sample(1, stars=4), sample(3, stars=4), sample(3, stars=3)]
    assert counts(players, [use(3, "stars")])[-1] == (3, 1, 0, 0, 0)
    players.append(sample(3, stars=2))
    assert counts(players, [use(3, "stars"), use(3, "stars")])[-1] == (3, 2, 0, 0, 0)
    # One event cannot explain both drops.
    assert counts(players, [use(3, "stars")])[-1] == (3, None, 0, 0, 0)


def test_a_round_whose_events_were_not_recorded_has_every_count_unknown():
    assert counts([sample(1, **FULL)], None) == [(1, None, None, None, None)]


def test_a_player_without_stars_has_no_entry():
    players = [sample(1, "kite", "Jett", cloudburst=2, updraft=1), sample(1, **FULL)]
    assert {entry.player_id for entry in star_uses_over_time(players, [use(5, "cloudburst", "kite")])} == {"nova"}


def test_the_round_timeline_carries_the_counts():
    timeline = Timeline(game_id="g", round_number=1, players=[sample(1, **FULL)], events=[use(3, "stars")])
    (first, second) = timeline.model_dump(mode="json")["star_uses"]
    assert (first["placed"], second["placed"]) == (0, 1)
    assert second["counted_over"] == StarUses.model_fields["counted_over"].default


def test_the_invented_game_has_no_star_counts_as_no_one_plays_astra(tmp_path):
    client = signed_in_client(tmp_path / "no-local-data")
    assert client.get("/games/practice.1.ascent/rounds/1").json()["star_uses"] == []


def test_untimed_placement_is_not_backdated_to_the_previous_report():
    placement = use(1, "stars").model_copy(update={"time_recorded": False})
    players = [sample(1, **FULL)]
    assert counts(players, [placement]) == [(1, None, 0, 0, 0)]
    # The next timestamp bounds the use, even if it belongs to another player.
    players += [sample(3, "kite", "Jett"), sample(4, stars=3)]
    assert counts(players, [placement]) == [(1, None, 0, 0, 0), (3, 1, 0, 0, 0)]


def test_untimed_uses_only_hide_their_own_counts_until_bounded():
    players = [sample(1, **FULL), sample(3, stars=2)]
    untimed = use(4, "nova-pulse").model_copy(update={"time_recorded": False})
    events = [use(3, "stars"), use(4, "gravity-well"), untimed, use(5, "cloudburst", "kite")]
    assert counts(players, events) == [
        (1, 0, 0, 0, 0),
        (3, None, 0, 0, 0),
        (4, None, 1, None, 0),
        (5, None, 1, 1, 0),
    ]
