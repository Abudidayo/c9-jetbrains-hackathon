"""Pair counts from the invented drill, with casts and roster edits for the missing records."""

from dataclasses import replace
from datetime import timedelta

import pytest
from test_harness_abilities import SECOND, _two_games
from test_harness_count import find_rounds
from test_harness_find import GAME_ID, EditedRound, variant_runner

from scouter.catalog import Catalog
from scouter.harness.count import CountTools
from scouter.harness.runner import ToolRunner
from scouter.harness.source import CatalogGameSource, sample_source
from scouter.models import Cast

PAIR = {"ability": "Cloudburst", "with_ability": "Updraft"}


def drill():
    detail, rounds = sample_source().read_game(GAME_ID)
    return detail, dict(rounds)


def edited_casts(data, specs, players=lambda people: people):
    def edit(timeline):
        casts = [
            Cast(
                player_id=player,
                ability_id=ability,
                at=data.started_at + timedelta(seconds=seconds),
                time_recorded=True,
                charges_left=None,
                cast_position=None,
                position_source=None,
            )
            for player, ability, seconds in specs
        ]
        return timeline.model_copy(
            update={
                "events": [event for event in timeline.events if not isinstance(event, Cast)] + casts,
                "players": players(timeline.players),
            }
        )

    return EditedRound(data, edit)


def count(runner, **filters):
    return runner.run("ability_order", round_set=find_rounds(runner).name, **filters)


def row_key(row):
    return row.order, row.first.ability, row.second.ability


def by_order(result):
    return {row_key(row): row for row in result.rows}


def test_exact_window_counts_each_order_once_and_shows_the_first_pair():
    detail, data = drill()
    data[1] = edited_casts(
        data[1],
        [
            ("kite", "cloudburst", 24),
            ("kite", "updraft", 8),
            ("kite", "cloudburst", 13),
            ("kite", "updraft", 26),
        ],
    )
    data[2] = edited_casts(data[2], [("kite", "cloudburst", 4), ("kite", "updraft", 9.001)])
    result = count(variant_runner(detail, data))
    assert (result.name, result.tool, result.opens_in, result.within_seconds) == ("C1", "ability_order", "chat", 5)
    assert [row.names for row in result.rows] == [
        ["Cloud9", "Jett's Cloudburst and Jett's Updraft within 5 seconds of each other"],
        ["Cloud9", "Jett's Cloudburst, then Jett's Updraft within 5 seconds of each other"],
        ["Cloud9", "Jett's Updraft, then Jett's Cloudburst within 5 seconds of each other"],
    ]
    assert [(row.count, row.out_of, row.rounds[0].seconds) for row in result.rows] == [(1, 2, 8), (1, 2, 24), (1, 2, 8)]
    assert all([r.round_number for r in row.rounds] == [1] for row in result.rows)
    assert all(row.first.player_id is None for row in result.rows)


def test_ties_count_together_and_leave_out_the_orders():
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "cloudburst", 5), ("kite", "updraft", 5)])
    rows = count(variant_runner(detail, data)).rows
    assert [row.count for row in rows] == [1, 0, 0]
    assert [row.out_of for row in rows] == [2, 1, 1]
    for row in rows[1:]:
        assert [(ref.round_number, ref.reason) for ref in row.left_out] == [
            (1, "the two were used at the same recorded moment, so their order is not known")
        ]


def test_no_pair_for_the_same_ability_or_between_teams():
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "cloudburst", 5), ("kite", "cloudburst", 6), ("fern", "slow-orb", 5)])
    assert count(variant_runner(detail, data)).rows == []


def test_requested_zeros_and_ability_not_recorded_are_different():
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "cloudburst", 5), ("kite", "updraft", 20)])
    assert [row.count for row in count(variant_runner(detail, data), **PAIR).rows] == [0, 0, 0]
    rows = count(variant_runner(detail, data), ability="Cloudburst", with_ability="Blade Storm").rows
    assert len(rows) == 3
    for row in rows:
        assert (row.count, row.out_of) == (None, 0)
        assert all(
            ref.reason == "Jett's Blade Storm: this ability was not recorded in these rounds" for ref in row.left_out
        )


@pytest.mark.parametrize("within_seconds", [0, 31, 5.5, "5", True])
def test_window_rejects_out_of_range_or_non_integer_values(within_seconds):
    with pytest.raises(ValueError, match="within_seconds"):
        count(ToolRunner(sample_source(), GAME_ID, "blue"), within_seconds=within_seconds)


@pytest.mark.parametrize("within_seconds", [1, 30])
def test_window_endpoints_and_units(within_seconds):
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "cloudburst", 5), ("kite", "updraft", 5 + within_seconds)])
    result = count(variant_runner(detail, data), within_seconds=within_seconds, **PAIR)
    assert sorted(row.count for row in result.rows) == [0, 1, 1]
    unit = "second" if within_seconds == 1 else "seconds"
    assert all(row.names[1].endswith(f"within {within_seconds} {unit} of each other") for row in result.rows)


@pytest.mark.parametrize(
    "filters,reason",
    [
        ({"with_ability": "Updraft"}, "Name an ability"),
        ({"ability": "Cloudburst", "with_ability": "cloud-burst"}, "two different abilities"),
        ({"ability": "Fireball"}, "No ability matches"),
        ({"ability": "Cloudburst", "with_ability": "Recon Bolt"}, "on an agent with 'Recon Bolt'"),
    ],
)
def test_refusals(filters, reason):
    with pytest.raises(ValueError, match=reason):
        count(ToolRunner(sample_source(), GAME_ID, "blue"), **filters)


@pytest.mark.parametrize("part", ["before_plant", "after_plant"])
def test_both_uses_must_be_in_the_part(part):
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "cloudburst", 16), ("kite", "updraft", 18)])
    rows = count(variant_runner(detail, data), part=part, **PAIR).rows
    assert all((row.count, row.out_of) == (0, 2 if part == "before_plant" else 1) for row in rows)


@pytest.mark.parametrize(
    "player,ability,reason",
    [
        (" ", "updraft", "does not say who used it"),
        ("kite", "", "does not say which ability it was"),
        ("reserve", "updraft", "more than one team"),
    ],
)
@pytest.mark.parametrize("time", [8, 25])
def test_uncertain_casts_only_matter_inside_the_window(player, ability, reason, time):
    detail, data = drill()
    if player == "reserve":
        # A substitute on the same agent has conflicting team records. Kite is recorded in the round.
        data[1] = replace(data[1], reported_teams={**data[1].reported_teams, "reserve": {"blue", "red"}})

    def roster(players):
        if player != "reserve":
            return players
        return [*players, players[0].model_copy(update={"player_id": "reserve", "name": "Reserve"})]

    data[1] = edited_casts(data[1], [("kite", "cloudburst", 5), (player, ability, time)], players=roster)
    data[2] = edited_casts(data[2], [("kite", "updraft", 10)])
    rows = by_order(count(variant_runner(detail, data), **PAIR))
    for key, row in rows.items():
        if time == 8 and key != ("then", "Updraft", "Cloudburst"):
            assert row.out_of == 1
            assert len(row.left_out) == 1
            assert row.left_out[0].reason.startswith("Jett's Updraft: ")
            assert reason in row.left_out[0].reason
        else:
            assert row.out_of == 2 and row.left_out == []


def test_unknown_ability_id_gets_only_an_unnamed_pair_with_the_other_cast():
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "cloudburst", 4), ("kite", "", 5)])
    data[2] = edited_casts(data[2], [("kite", "updraft", 20)])
    rows = count(variant_runner(detail, data)).rows
    assert len(rows) == 2
    assert all(row.names == [] and None in (row.first.ability, row.second.ability) for row in rows)


def test_one_possible_cast_cannot_be_both_halves():
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "", 8)])
    data[2] = edited_casts(data[2], [("kite", "updraft", 5)])
    assert all(row.out_of == 2 for row in count(variant_runner(detail, data), **PAIR).rows)


def test_missing_inventory_needs_another_use_and_known_pair_takes_precedence():
    detail, data = drill()
    data[1] = replace(data[1], reported_inventory={"fern"})
    data[1] = edited_casts(data[1], [("kite", "cloudburst", 5), ("kite", "updraft", 8)])
    data[2] = replace(data[2], reported_inventory={"fern"})
    data[2] = edited_casts(data[2], [("kite", "updraft", 10)])
    rows = by_order(count(variant_runner(detail, data), **PAIR))
    unknown = "Jett's Cloudburst: the player's ability inventory was not recorded"
    assert [(row.count, row.out_of, [(r.round_number, r.reason) for r in row.left_out]) for row in rows.values()] == [
        (1, 1, [(2, unknown)]),
        (1, 1, [(2, unknown)]),
        # Round 1 has the other order only as far as its records go.
        (None, 0, [(1, unknown), (2, unknown)]),
    ]
    data[2] = edited_casts(data[2]._data, [])
    # Both inventories are missing; without casts this round adds no rows on its own.
    assert all(row.out_of == 1 for row in count(variant_runner(detail, data)).rows)


def test_two_known_uses_far_apart_are_not_a_zero_without_an_inventory():
    detail, data = drill()
    data[1] = edited_casts(
        replace(data[1], reported_inventory={"fern"}), [("kite", "cloudburst", 5), ("kite", "updraft", 25)]
    )
    for part in (None, "before_plant", "after_plant"):
        for row in count(variant_runner(detail, data), part=part, **PAIR).rows:
            assert 1 in {ref.round_number for ref in row.left_out}


def add_wren(players):
    return [
        *players,
        players[0].model_copy(update={"player_id": "wren", "name": "Wren", "agent": None, "abilities": []}),
    ]


def test_the_same_ability_of_two_players_is_no_pair():
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "cloudburst", 4), ("wren", "cloudburst", 6)], players=add_wren)
    assert count(variant_runner(detail, data)).rows == []


def test_a_use_at_the_same_moment_with_no_known_caster_keeps_its_own_reason():
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "cloudburst", 5), (" ", "updraft", 5)])
    data[2] = edited_casts(data[2], [("kite", "updraft", 10)])
    rows = count(variant_runner(detail, data), **PAIR).rows
    assert {ref.reason for row in rows for ref in row.left_out} == {
        "Jett's Updraft: a use of this ability does not say who used it"
    }
    assert [(row.count, row.out_of) for row in rows] == [(0, 1)] * 3


def add_fade(players):
    return [
        *players,
        players[0].model_copy(update={"player_id": "shade", "name": "Shade", "agent": "Fade", "abilities": []}),
    ]


@pytest.mark.parametrize("second_game_has_fade", [False, True])
def test_pair_games_and_opponents_add_up_and_exclude_games_without_the_other_agent(second_game_has_fade):
    source = _two_games("kite", "Jett").source
    first, data = drill()
    second, other_data = source.read_game(SECOND)
    data[1] = edited_casts(data[1], [("kite", "cloudburst", 4), ("shade", "haunt", 5)], players=add_fade)
    # The game knows Fade, but no observation in round 2 places them there.
    if second_game_has_fade:
        other_round = other_data[1]
        inventory = replace(other_round._data, reported_inventory={"fern", "kite", "shade"})
        other_data[1] = edited_casts(
            EditedRound(inventory, other_round._edit), [("kite", "cloudburst", 4)], players=add_fade
        )
        other_data[2] = edited_casts(other_data[2], [])
    listing = Catalog(source.entries, [])
    runner = ToolRunner(
        CatalogGameSource(listing, lambda e: (first, data) if e.game.id == GAME_ID else (second, other_data)),
        GAME_ID,
        "blue",
    )
    result = count(runner, ability="Haunt")
    row = by_order(result)["either", "Haunt", "Cloudburst"]
    assert row.count == 1
    assert row.out_of == (2 if second_game_has_fade else 1)
    assert {(r.game_id, r.round_number, r.reason) for r in row.left_out} == {
        (game_id, 2, "Fade: the player was not recorded in this round")
        for game_id in ([GAME_ID, SECOND] if second_game_has_fade else [GAME_ID])
    }
    for splits in (result.by_game, result.by_opponent):
        matching = [r for split in splits for r in split.rows if row_key(r) == row_key(row)]
        assert [r.count for r in matching] == ([1, 0] if second_game_has_fade else [1])
        assert sum(r.out_of for r in matching) == row.out_of
        assert all(r.names == row.names for r in matching)


def test_two_abilities_never_in_the_same_game_are_refused():
    source = _two_games("kite", "Fade").source
    first, data = source.read_game(GAME_ID)
    second, other_data = source.read_game(SECOND)

    def only_fade(players):
        return [p.model_copy(update={"abilities": []}) if p.player_id == "kite" else p for p in players]

    other_data = {
        number: edited_casts(game, [("kite", "haunt", 4)], players=only_fade) for number, game in other_data.items()
    }
    read = CatalogGameSource(
        Catalog(source.entries, []), lambda e: (first, data) if e.game.id == GAME_ID else (second, other_data)
    )
    with pytest.raises(ValueError, match="No game here has both 'Cloudburst' and 'Haunt'"):
        count(ToolRunner(read, GAME_ID, "blue"), ability="Cloudburst", with_ability="Haunt")


def test_the_player_name_is_used_when_the_agent_is_missing():
    detail, data = drill()

    def without_agent(players):
        return [p.model_copy(update={"agent": None}) if p.player_id == "kite" else p for p in players]

    data = {
        number: edited_casts(game, [("kite", "cloudburst", 4), ("kite", "updraft", 5)], players=without_agent)
        for number, game in data.items()
    }
    row = count(variant_runner(detail, data), **PAIR).rows[0]
    assert row.names == ["Cloud9", "Kite's Cloudburst and Kite's Updraft within 5 seconds of each other"]
    assert row.first.agent is None and row.first.player_id == "kite"


def without_agent_or_name(players):
    return [p.model_copy(update={"agent": None, "name": " "}) if p.player_id == "kite" else p for p in players]


def test_a_player_with_no_recorded_name_or_agent_is_never_called_by_their_id():
    detail, data = drill()
    data = {
        number: edited_casts(
            replace(game, reported_inventory={"fern"}) if number == 2 else game,
            [("kite", "cloudburst", 4), ("kite", "updraft", 5 if number == 1 else 25)],
            players=without_agent_or_name,
        )
        for number, game in data.items()
    }
    result = count(variant_runner(detail, data), **PAIR)
    assert [row.count for row in result.rows] == [1, 1, 0]
    for row in result.rows:
        assert row.names == [] and row.label.startswith("Cloud9, Unknown player's ")
        assert [ref.reason for ref in row.left_out] == [
            "Unknown player's Cloudburst: the player's ability inventory was not recorded"
        ]


@pytest.mark.parametrize(("ability", "counted"), [("updraft", "Jett's Updraft"), (" ", "")])
def test_a_use_by_a_player_on_neither_team_may_make_the_pair(ability, counted):
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "cloudburst", 5), ("stranger", ability, 8)])
    data[2] = edited_casts(data[2], [("kite", "updraft", 10)])
    either = by_order(count(variant_runner(detail, data), **PAIR))["either", "Cloudburst", "Updraft"]
    assert (either.count, either.out_of) == (0, 1)
    assert [(ref.round_number, ref.reason) for ref in either.left_out] == [
        (1, "Jett's Updraft: a use of this ability names a player on neither team")
    ]
    if not counted:
        # With no ability either, the use is an unnamed half of a pair, as one with no caster is.
        (row, *_) = count(variant_runner(detail, data)).rows
        assert row.names == [] and "Unknown player's unnamed ability" in row.label


def test_a_use_by_an_unknown_player_is_the_reason_also_when_no_other_record_shows_the_ability():
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "cloudburst", 5), ("stranger", "updraft", 8)])
    either = by_order(count(variant_runner(detail, data), **PAIR))["either", "Cloudburst", "Updraft"]
    assert [(ref.round_number, ref.reason) for ref in either.left_out] == [
        (1, "Jett's Updraft: a use of this ability names a player on neither team"),
        (2, "Jett's Updraft: this ability was not recorded in these rounds"),
    ]


def test_a_game_with_none_of_the_teams_players_recorded_is_left_out():
    detail, data = drill()
    for number, info in data.items():
        data[number] = edited_casts(
            replace(info, reported_teams={key: found for key, found in info.reported_teams.items() if key != "kite"}),
            [("stranger", "cloudburst", 5), ("other-stranger", "updraft", 8)],
            players=lambda players: [player for player in players if player.player_id != "kite"],
        )
    runner = variant_runner(detail, data)
    selected = find_rounds(runner)
    for tool, filters in (("ability_order", {}), ("ability_order", PAIR), ("ability_use", {"ability": "Updraft"})):
        result = runner.run(tool, round_set=selected.name, **filters)
        assert (result.rows, result.sample.round_count) == ([], 0)
        assert [(ref.round_number, ref.reason) for ref in result.excluded_rounds] == [
            (number, "no player of this team was recorded in this game") for number in (1, 2)
        ]


def test_a_nameless_player_is_counted_by_their_recorded_agent():
    detail, data = drill()

    def nameless(players):
        return [player.model_copy(update={"name": None}) for player in players]

    data[1] = edited_casts(data[1], [("kite", "cloudburst", 4), ("kite", "updraft", 5)], players=nameless)
    data[2] = edited_casts(data[2], [], players=nameless)
    result = count(variant_runner(detail, data), **PAIR)
    # The count is the agent's, which the records do name.
    assert result.rows[0].names == ["Cloud9", "Jett's Cloudburst and Jett's Updraft within 5 seconds of each other"]


def test_missing_inventory_by_itself_never_adds_a_row_but_lists_the_round():
    detail, data = drill()
    missing = replace(data[1], reported_inventory={"fern"})
    data[1] = edited_casts(missing, [("kite", "cloudburst", 4)])
    data[2] = edited_casts(data[2], [("kite", "updraft", 5)])
    unknown = [(1, "Jett: the player's ability inventory was not recorded")]
    for filters in ({}, {"ability": "Cloudburst"}, {"ability": "Updraft"}):
        result = count(variant_runner(detail, data), **filters)
        assert result.rows == []
        assert [(ref.round_number, ref.reason) for ref in result.unlisted] == unknown
    # A row for each order of the two abilities says it, so there is nothing else to list.
    result = count(variant_runner(detail, data), **PAIR)
    assert result.unlisted == [] and all([ref.round_number for ref in row.left_out] == [1] for row in result.rows)
    # With every inventory recorded, no pair means no pair.
    data[1] = edited_casts(drill()[1][1], [("kite", "cloudburst", 4)])
    result = count(variant_runner(detail, data))
    assert (result.rows, result.unlisted) == ([], [])


def test_missing_records_of_abilities_no_round_shows_are_listed():
    detail, data = drill()

    def add_silent_wren(players):
        return [p.model_copy(update={"abilities": []}) if p.player_id == "wren" else p for p in add_wren(players)]

    for number, inventory in ((1, {"fern", "kite"}), (2, {"fern", "kite", "wren"})):
        data[number] = edited_casts(
            replace(data[number], reported_inventory=inventory), [("kite", "cloudburst", 4)], players=add_silent_wren
        )
    # Cloudburst was used, so one of Wren's abilities may have made a pair with it.
    for filters in ({}, {"ability": "Cloudburst"}):
        result = count(variant_runner(detail, data), **filters)
        assert result.rows == []
        assert [(ref.round_number, ref.reason) for ref in result.unlisted] == [
            (1, "Wren: the player's ability inventory was not recorded")
        ]


def test_a_round_without_the_ability_asked_about_is_not_listed():
    detail, data = drill()
    for number, ability in ((1, "cloudburst"), (2, "updraft")):
        data[number] = edited_casts(
            replace(data[number], reported_inventory={"fern", "kite"}), [("kite", ability, 4)], players=add_fade
        )
    runner = variant_runner(detail, data)
    # Only Fade's inventory is missing, so a round can hide a pair only of an ability Jett used in it.
    for ability, listed in (("Cloudburst", [1]), ("Updraft", [2]), (None, [1, 2])):
        assert [ref.round_number for ref in count(runner, ability=ability).unlisted] == listed


def test_two_possible_uses_can_leave_out_a_pair():
    detail, data = drill()
    data[1] = edited_casts(data[1], [(" ", "cloudburst", 4), (" ", "updraft", 5)])
    data[2] = edited_casts(data[2], [("kite", "updraft", 5)])
    rows = count(variant_runner(detail, data)).rows
    assert len(rows) == 2
    assert all(row.count == 0 and row.out_of == 1 and len(row.left_out) == 1 for row in rows)
    assert all(
        "Jett's Cloudburst" in row.left_out[0].reason and "Jett's Updraft" in row.left_out[0].reason for row in rows
    )


def test_unread_game_keeps_ability_availability_unknown():
    runner = ToolRunner(sample_source(), GAME_ID, "blue")
    selected = find_rounds(runner)
    refs = [*selected.rounds, selected.rounds[0].model_copy(update={"game_id": SECOND})]
    sample = selected.sample.model_copy(update={"rounds": refs, "game_ids": [GAME_ID, SECOND]})
    selection = selected.model_copy(update={"sample": sample, "rounds": refs})
    result = CountTools(runner._find).ability_order("C1", selection, ability="Cloudburst", with_ability="Recon Bolt")
    assert result.rows == []
    assert [(round_.game_id, round_.reason) for round_ in result.excluded_rounds] == [
        (SECOND, "game no longer available")
    ]


def test_cast_with_an_unreadable_name_counts_but_cannot_back_a_claim():
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "cloudburst", 4), ("kite", "0f2a8b9c-1d2e-4f50-8a6b-7c8d9e0f1a2b", 5)])
    rows = count(variant_runner(detail, data)).rows
    assert len(rows) == 2
    assert all(row.names == [] and row.count == 1 for row in rows)
    unnamed = next(side for side in (rows[0].first, rows[0].second) if side.ability is None)
    assert unnamed.missing["ability"] == "The records do not give this ability a readable name."


def test_equal_counts_sort_by_pair_and_put_either_order_first():
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "tailwind", 3), ("kite", "updraft", 4), ("kite", "cloudburst", 5)])
    rows = count(variant_runner(detail, data)).rows
    assert [row_key(row) for row in rows] == [
        ("either", "Cloudburst", "Tailwind"),
        ("then", "Tailwind", "Cloudburst"),
        ("either", "Cloudburst", "Updraft"),
        ("then", "Updraft", "Cloudburst"),
        ("either", "Tailwind", "Updraft"),
        ("then", "Tailwind", "Updraft"),
    ]
