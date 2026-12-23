"""Spike counts from invented matches and edited rounds."""

from dataclasses import replace
from datetime import timedelta

import pytest
from test_harness_abilities import SECOND, _two_games
from test_harness_count import find_rounds
from test_harness_find import GAME_ID, EditedRound, variant_runner

from scouter.catalog import sample_catalog
from scouter.harness.runner import ToolRunner
from scouter.harness.source import CatalogGameSource, sample_source
from scouter.models import Position, ReplayPlayer, Spike
from scouter.places import places_for_map

PLANT = "player-completed-plantBomb"
DEFUSE = "player-completed-defuseBomb"


def site(name, map_name="Ascent"):
    place = next(place for place in places_for_map(map_name) if place.name == name)
    return Position(x=place.x, y=place.y)


def spike(data, action=PLANT, player="kite", position="B Site", seconds=45):
    return Spike(
        action=action,
        at=data.barriers_dropped_at + timedelta(seconds=seconds),
        time_recorded=True,
        player_id=player,
        actor_position=site(position) if isinstance(position, str) else position,
    )


def edit(data, *spikes):
    def timeline(timeline):
        events = [event for event in timeline.events or [] if not isinstance(event, Spike)]
        return timeline.model_copy(update={"events": sorted([*events, *spikes], key=lambda event: event.at)})

    return EditedRound(data, timeline)


def drill():
    detail, data = sample_source().read_game(GAME_ID)
    return detail.model_copy(deep=True), dict(data)


def count(runner, action="plant", side=None, **filters):
    side = side or ("attack" if action == "plant" else "defense")
    return runner.run("spike", round_set=find_rounds(runner, side=side).name, action=action, **filters)


@pytest.mark.parametrize("team", ["blue", "sentinels"])
@pytest.mark.parametrize("action,side,target", [("plant", "attacker", PLANT), ("defuse", "defender", DEFUSE)])
def test_full_invented_match_matches_timeline(team, action, side, target):
    game_id = "showmatch.1.ascent"
    source = CatalogGameSource(sample_catalog())
    runner = ToolRunner(source, game_id, "blue")
    games = runner.run("find_games", game_id=game_id)
    selected = runner.run("find_rounds", game_set=games.name, team=team, side=side)
    result = runner.run("spike", round_set=selected.name, action=action)
    detail, data = source.read_game(game_id)
    out_of = []
    counted = []
    for number, info in data.items():
        if info.sides.get(team) != side:
            continue
        events = [event for event in info.timeline(detail.game.id).events if isinstance(event, Spike)]
        if action == "plant" or any(event.action == PLANT for event in events):
            out_of.append(number)
            if event := next((event for event in events if event.action == target), None):
                counted.append((number, (event.at - info.started_at).total_seconds()))
    (row,) = result.rows
    assert (result.name, result.tool, result.opens_in) == ("C1", "spike", "Replay")
    assert (row.count, row.out_of) == (len(counted), len(out_of))
    assert [(ref.round_number, ref.seconds) for ref in row.rounds] == counted


def test_requires_the_counted_teams_side_and_counts_a_zero():
    runner = ToolRunner(sample_source(), GAME_ID, "blue")
    with pytest.raises(ValueError, match="attack rounds"):
        runner.run("spike", round_set=find_rounds(runner).name, action="plant")
    with pytest.raises(ValueError, match="attack rounds"):
        count(runner, "plant", "defense")
    with pytest.raises(ValueError, match="defense rounds"):
        count(runner, "plant", "attack", team="Team Liquid")
    row = count(runner, "plant", "defense", team="Team Liquid").rows[0]
    assert (row.subject, row.count, row.out_of) == ("Team Liquid", 0, 1)
    with pytest.raises(ValueError, match="Choose one player"):
        count(ToolRunner(sample_source(), GAME_ID, "blue"), player="Kite", split_by="player")


@pytest.mark.parametrize(
    "case,reason",
    [
        ("timeline", "round timeline not recorded"),
        ("times", "round times could not be used"),
        ("missing plant", "spike plant not recorded"),
        ("opposing planter", "the records put the player who planted on the other team"),
    ],
)
def test_plant_round_exclusions(case, reason):
    detail, data = drill()
    info = data[1]
    if case == "timeline":
        data[1] = EditedRound(info, lambda timeline: timeline.model_copy(update={"events": None}))
    elif case == "times":
        data[1] = replace(info, times_unusable=True)
    elif case == "missing plant":
        data[1] = edit(info)
    else:
        data[1] = edit(info, spike(info, player="fern"))
    result = count(variant_runner(detail, data))
    assert (result.rows[0].count, result.rows[0].out_of) == (None, 0)
    assert [(ref.round_number, ref.reason) for ref in result.excluded_rounds] == [(1, reason)]


@pytest.mark.parametrize(
    "case,reason",
    [
        ("no plant", "there was no plant in this round"),
        ("end reason", "the defuse was not recorded"),
        ("given result", "the defuse was not recorded"),
        ("opposing defuser", "the records put the player who defused on the other team"),
    ],
)
def test_defuse_round_exclusions(case, reason):
    detail, data = drill()
    info = data[2]
    if case == "end reason":
        detail.rounds[1] = detail.rounds[1].model_copy(update={"end_reason": "bombDefused"})
    elif case == "given result":
        data[2] = replace(info, results_given=[("red", "elimination"), ("blue", "spikeDefused")])
    elif case == "opposing defuser":
        data[2] = edit(info, spike(info, DEFUSE, player="fern"))
    result = count(variant_runner(detail, data), "defuse")
    assert (result.rows[0].count, result.rows[0].out_of) == (None, 0)
    assert [(ref.round_number, ref.reason) for ref in result.excluded_rounds] == [(2, reason)]


@pytest.mark.parametrize(
    "changes,reason",
    [
        ({"ended": False}, "round end not recorded"),
        ({"ended_again": True}, "round end recorded more than once"),
    ],
)
def test_a_round_whose_records_may_stop_early_is_not_one_without_a_plant_or_defuse(changes, reason):
    detail, data = drill()
    detail.rounds[:] = [round_.model_copy(update={"end_reason": None}) for round_ in detail.rounds]
    one, two = data[1], data[2]
    data[1], data[2] = edit(replace(one, **changes)), edit(replace(two, **changes), spike(two, player="fern"))
    runner = variant_runner(detail, data)
    plants = count(runner)
    assert [(ref.round_number, ref.reason) for ref in plants.excluded_rounds] == [(1, reason)]
    # The same round the coverage of plants leaves out.
    coverage = runner.run("check_coverage", team="blue", side="attack")
    assert [(ref.round_number, ref.reason) for ref in coverage.spike_plant.left_out] == [(1, reason)]
    assert [(ref.round_number, ref.reason) for ref in count(runner, "defuse").excluded_rounds] == [(2, reason)]
    data[2] = edit(replace(two, **changes))
    result = count(variant_runner(detail, data), "defuse")
    assert [(ref.round_number, ref.reason) for ref in result.excluded_rounds] == [(2, reason)]
    # What the records do have still counts.
    data[1] = edit(replace(one, **changes), spike(one))
    assert count(variant_runner(detail, data)).rows[0].count == 1


@pytest.mark.parametrize("actor", [None, " "])
def test_a_plant_by_nobody_named_counts_for_team_and_place_but_not_player(actor):
    reason = "the records do not say who planted"
    detail, data = drill()
    data[1] = edit(data[1], spike(data[1], player=actor))
    runner = variant_runner(detail, data)
    assert count(runner).rows[0].count == 1
    assert count(runner, area="B Site").rows[0].count == 1
    (row,) = count(runner, player="Kite").rows
    assert (row.count, row.out_of, row.left_out[0].reason) == (None, 0, reason)
    (row,) = count(runner, split_by="player").rows
    assert (row.player_id, row.count, row.left_out[0].reason) == ("kite", None, reason)


@pytest.mark.parametrize("case", ["missing", "ambiguous"])
def test_a_plant_by_a_named_player_of_no_known_team_is_not_another_players(case):
    detail, data = drill()
    info = replace(data[1], reported_teams={**data[1].reported_teams, "ambiguous": {"blue", "red"}})
    data[1] = edit(info, spike(info, player=case))
    runner = variant_runner(detail, data)
    assert count(runner).rows[0].count == 1
    (row,) = count(runner, player="Kite").rows
    assert (row.count, row.out_of, row.left_out) == (0, 1, [])
    assert count(runner, split_by="player").rows == []


def test_a_planter_the_records_put_on_two_teams_is_left_out_of_their_own_count_for_that():
    runner = _two_games("kite", "Omen")
    source, read = runner._find.source, runner._find.source.read_game

    def read_game(game_id):
        detail, data = read(game_id)
        if game_id == GAME_ID:
            teams = {**data[1].reported_teams, "kite": {"blue", "red"}}
            data = {**data, 1: replace(data[1], reported_teams=teams)}
        return detail, data

    source.read_game = read_game
    (row,) = count(runner, player="Kite").rows
    assert (row.count, row.out_of) == (1, 1)
    assert [(ref.game_id, ref.reason) for ref in row.left_out] == [
        (GAME_ID, "the records put the player who planted on more than one team")
    ]


def test_a_player_with_no_recorded_name_is_never_called_by_their_id():
    detail, data = drill()
    info = data[1]

    def unnamed(timeline):
        players = [sample.model_copy(update={"name": " "}) for sample in timeline.players]
        return timeline.model_copy(update={"players": players, "events": [spike(info)]})

    data[1] = EditedRound(info, unnamed)
    for filters, who in (({"split_by": "player"}, "the team"), ({"player": "kite"}, "Unknown player")):
        result = count(variant_runner(detail, data), **filters)
        assert result.definition.startswith(f"Rounds where {who} planted the spike in ")
        (row,) = result.rows
        assert (row.player_id, row.count, row.names) == ("kite", 1, [])
        assert (row.label, row.subject) == ("Unknown player planted the spike", "Unknown player")


def test_a_team_with_no_recorded_players_still_has_its_plants_counted():
    detail, data = drill()

    def without_kite(timeline):
        players = [player for player in timeline.players if player.player_id != "kite"]
        return timeline.model_copy(update={"players": players})

    for number, info in data.items():
        teams = {key: team for key, team in info.reported_teams.items() if key != "kite"}
        unseen = EditedRound(replace(info, reported_teams=teams), without_kite)
        data[number] = edit(unseen, spike(info, player="stranger"))
    # Only the attacking team can plant, so whoever it was, the plant is the team's.
    (row,) = count(variant_runner(detail, data)).rows
    assert (row.names[0], row.count, row.out_of) == ("Cloud9", row.out_of, len(row.sample.rounds))
    assert row.count


def test_a_round_set_that_found_no_game_is_an_empty_count():
    runner = ToolRunner(sample_source(), GAME_ID, "blue")
    selected = runner.run("find_rounds", game_set=find_rounds(runner).game_set, team="Nobody", side="attack")
    result = runner.run("spike", round_set=selected.name, action="plant", team="Nobody")
    assert (result.sample.round_count, [row.count for row in result.rows]) == (0, [None])


def test_a_result_says_whose_rounds_it_counted():
    runner = ToolRunner(sample_source(), GAME_ID, "blue")
    assert count(runner).definition.startswith("Rounds where the team planted the spike in ")
    result = count(runner, player="Kite", area="B Site")
    assert result.definition.startswith("Rounds where Kite planted the spike at B Site in ")


def test_missing_and_elsewhere_positions_and_unrecorded_player():
    detail, data = drill()
    info = data[1]
    data[1] = edit(info, spike(info, position=None))
    runner = variant_runner(detail, data)
    (row,) = count(runner, area="B Site").rows
    assert (row.count, row.out_of, row.left_out[0].reason) == (
        None,
        0,
        "no position was recorded for the player who planted",
    )
    assert count(runner, player="Kite").rows[0].count == 1
    data[1] = edit(info, spike(info, position=Position(x=1e6, y=1e6)))
    runner = variant_runner(detail, data)
    (row,) = count(runner, area="B Site").rows
    assert (row.count, row.out_of) == (None, 0)
    assert row.left_out[0].reason == "the player who planted was more than 30 m from the nearest site's named point"
    unnamed = spike(info, player=None)
    data[1] = EditedRound(info, lambda timeline: timeline.model_copy(update={"players": None, "events": [unnamed]}))
    (row,) = count(variant_runner(detail, data), player="Kite").rows
    assert row.left_out[0].reason == "the records do not say who planted"


def test_a_player_not_seen_in_a_round_still_did_not_plant_in_it():
    detail, data = drill()
    one = data[1]
    data[1] = edit(one, spike(one))
    # Cloud9 attacks in round 2 too, and nobody plants. Nothing in the round shows Kite.
    detail.rounds[1] = detail.rounds[1].model_copy(
        update={"end_reason": "elimination", "teams": detail.rounds[0].teams}
    )

    def without_kite(timeline):
        players = [player for player in timeline.players if player.player_id != "kite"]
        return timeline.model_copy(update={"players": players, "events": []})

    data[2] = EditedRound(replace(data[2], sides=data[1].sides), without_kite)
    runner = variant_runner(detail, data)
    for filters in ({"player": "Kite"}, {"split_by": "player"}):
        (row,) = count(runner, **filters).rows
        assert (row.subject, row.count, row.out_of, row.left_out) == ("Kite", 1, 2, [])


def second_game_without_kite(teams=None, **planted):
    """Two invented games, Kite in the rounds of the first only. `teams` are the teams the second game's own list of
    players gives them, if it lists them."""
    runner = _two_games("robin", "Omen")
    source, read = runner._find.source, runner._find.source.read_game

    def read_game(game_id):
        detail, data = read(game_id)
        if game_id == SECOND:
            rounds = {}
            for number, info in data.items():
                kept = {
                    name: {key: team for key, team in getattr(info, name).items() if key != "kite"}
                    for name in ("reported_teams", "roster_teams")
                }
                roster = [member for member in info.roster if member.player_id != "kite"]
                if teams is not None:
                    kept["roster_teams"]["kite"] = set(teams)
                    roster.append(ReplayPlayer(player_id="kite", name="Kite", team_id=None))
                unseen = EditedRound(replace(info._data, roster=roster, **kept), info._edit)
                rounds[number] = edit(unseen, spike(info, **{"player": "robin", **planted})) if number == 1 else unseen
            data = rounds
        else:
            # This fixture checks the roster, so give Kite's plant a known site.
            data = {**data, 1: edit(data[1], spike(data[1]))}
        return detail, data

    source.read_game = read_game
    return runner


@pytest.mark.parametrize("teams", [None, [], ["orange"]])
def test_a_player_of_another_game_only_is_left_out_of_this_one(teams):
    runner = second_game_without_kite(teams, player=None, position=None)
    result = count(runner, player="Kite", split_by="area")
    (row,) = result.rows
    assert (row.count, row.out_of) == (1, 1)
    reason = "the player was not recorded on this team in this game"
    assert [(ref.game_id, ref.reason) for ref in row.left_out] == [(SECOND, reason)]
    # A plant in a game they did not play is not one of theirs without a place. The team's count still lists it.
    assert result.unplaced_rounds == []
    assert [ref.game_id for ref in count(runner, split_by="area").unplaced_rounds] == [SECOND]


def test_a_player_only_the_games_own_list_gives_played_in_it():
    runner = second_game_without_kite(["blue"])
    for filters in ({"player": "Kite"}, {"split_by": "player"}):
        rows = {row.subject: row for row in count(runner, **filters).rows}
        assert (rows["Kite"].count, rows["Kite"].out_of, rows["Kite"].left_out) == (1, 2, [])
    (row,) = count(second_game_without_kite(["blue"], player="kite"), player="Kite").rows
    assert (row.count, row.out_of) == (2, 2)


def test_a_plant_by_a_player_listed_on_the_other_team_or_on_two_is_not_counted_for_them():
    (row,) = count(second_game_without_kite(["orange", "blue"], player="kite"), player="Kite").rows
    assert (row.count, row.out_of) == (1, 1)
    assert [ref.reason for ref in row.left_out] == ["the records put the player who planted on more than one team"]
    result = count(second_game_without_kite(["orange"], player="kite"))
    assert (result.rows[0].count, result.rows[0].out_of) == (1, 1)
    assert "the records put the player who planted on the other team" in {ref.reason for ref in result.excluded_rounds}


@pytest.mark.parametrize(
    "position,reason",
    [
        (None, "no position was recorded for the player who planted"),
        (Position(x=1e6, y=1e6), "the player who planted was more than 30 m from the nearest site's named point"),
    ],
)
def test_a_split_by_place_says_which_plants_have_no_place(position, reason):
    detail, data = drill()
    info = data[1]
    data[1] = edit(info, spike(info, position=position))
    runner = variant_runner(detail, data)
    result = count(runner, split_by="area")
    (row,) = result.rows
    assert (row.count, row.out_of, row.area) == (1, 1, None)
    assert [(ref.round_number, ref.reason) for ref in result.unplaced_rounds] == [(1, reason)]
    assert count(runner).unplaced_rounds == []
    # A plant by someone else is not one of Kite's without a place.
    data[1] = edit(info, spike(info, player="stranger", position=position))
    assert count(variant_runner(detail, data), player="Kite", split_by="area").unplaced_rounds == []


def test_first_completed_action_splits_location_and_player_and_has_exact_plant_time():
    detail, data = drill()
    info = data[1]
    data[1] = edit(info, spike(info, position="A Site", seconds=55), spike(info, seconds=45.001))
    runner = variant_runner(detail, data)
    (row,) = count(runner, split_by="area").rows
    assert row.names == ["Cloud9", "planted the spike", "B Site"]
    assert row.rounds[0].seconds == (info.barriers_dropped_at - info.started_at).total_seconds() + 45.001
    assert row.time_text == "between 0:45 and 0:50 after the barriers dropped in 1 of 1 timed plant"
    (row,) = count(runner, split_by="player").rows
    assert (row.names, row.count) == (["Kite", "planted the spike"], 1)


@pytest.mark.parametrize("player", [None, "Kite"])
def test_splits_keep_zero_rows_and_add_up_across_games(player):
    runner = _two_games("kite", "Omen")
    source, read = runner._find.source, runner._find.source.read_game

    def read_game(game_id):
        detail, data = read(game_id)
        # A recorded plant at A is a known non-match for B, so these are true zero counts.
        return detail, {**data, 1: edit(data[1], spike(data[1], position="A Site"))}

    source.read_game = read_game
    tool_result = count(runner, area="B Site", player=player)
    (total,) = tool_result.rows
    assert total.sample.game_ids == [GAME_ID, SECOND]
    assert [split.rows[0].out_of for split in tool_result.by_game] == [1, 1]
    assert total.out_of == sum(split.rows[0].out_of for split in tool_result.by_opponent)
    assert total.count == sum(split.rows[0].count for split in tool_result.by_game) == 0


@pytest.mark.parametrize("player", [None, "Kite"])
def test_nonzero_totals_add_up_across_games(player):
    runner = _two_games("kite", "Omen")
    result = count(runner, player=player)
    (total,) = result.rows
    assert (total.count, total.out_of) == (2, 2)
    assert total.count == sum(split.rows[0].count for split in result.by_game)
    assert total.count == sum(split.rows[0].count for split in result.by_opponent)
    assert "timed plants" in total.time_text


def test_defuse_without_a_position_or_named_actor_counts_for_the_team():
    detail, data = drill()
    info = data[2]
    data[2] = edit(info, spike(info, DEFUSE, player=None, position=None))
    runner = variant_runner(detail, data)
    (row,) = count(runner, "defuse").rows
    assert (row.count, row.out_of, row.usual_time, row.time_text) == (1, 1, None, None)
    (row,) = count(runner, "defuse", area="B Site").rows
    assert row.left_out[0].reason == "no position was recorded for the player who defused"
    (row,) = count(runner, "defuse", player="Kite").rows
    assert row.left_out[0].reason == "the records do not say who defused"


def test_sites_and_smaller_callouts_count_the_same_plant_by_different_rules():
    detail, data = drill()
    detail.game.map = "Haven"
    one, two = data[1], data[2]
    detail.rounds[1].teams = detail.rounds[0].teams
    # A Link is still the nearest callout a quarter of the way towards A Site, now clearly the nearest site.
    link, a_site = site("A Link", "Haven"), site("A Site", "Haven")
    near_link = Position(x=link.x + (a_site.x - link.x) / 4, y=link.y + (a_site.y - link.y) / 4)
    data[1] = edit(one, spike(one, position=near_link))
    data[2] = edit(replace(two, sides=one.sides), spike(two, position=site("B Site", "Haven")))
    runner = variant_runner(detail, data)
    for place in ("A Site", "A Link"):
        (row,) = count(runner, area=place).rows
        assert (row.label, row.count, row.out_of) == (f"Cloud9 planted the spike at {place}", 1, 2)
    assert [(row.area, row.count, row.out_of) for row in count(runner, split_by="area").rows] == [
        ("A Site", 1, 2),
        ("B Site", 1, 2),
    ]


def test_plant_between_sites_is_left_out_of_the_site_count_and_split():
    detail, data = drill()
    detail.game.map = "Haven"
    one, two = data[1], data[2]
    detail.rounds[1].teams = detail.rounds[0].teams
    data[1] = edit(one, spike(one, position=site("A Link", "Haven")))
    data[2] = edit(replace(two, sides=one.sides), spike(two, position=site("B Site", "Haven")))
    runner = variant_runner(detail, data)
    reason = "the player who planted was at a similar distance from more than one site"
    split = count(runner, split_by="area")
    assert [(ref.round_number, ref.reason) for ref in split.unplaced_rounds] == [(1, reason)]
    for row in (count(runner, area="B Site").rows[0], *split.rows):
        assert (row.area, row.count, row.out_of) == ("B Site", 1, 1)
        assert [(ref.round_number, ref.reason) for ref in row.left_out] == [(1, reason)]


def test_plants_are_not_counted_again_on_rounds_picked_by_their_plant_site():
    runner = ToolRunner(sample_source(), GAME_ID, "blue")
    games = runner.run("find_games")
    picked = runner.run("find_rounds", game_set=games.name, team="blue", side="attack", plant_site="B Site")
    assert picked.plant_site == "B Site"
    with pytest.raises(ValueError, match=rf"Every round in {picked.name} had a plant at B Site\. Count plants"):
        runner.run("spike", round_set=picked.name, action="plant", area="A Site")
    # Whether the spike was defused after a plant there is still a question about those rounds.
    held = runner.run("find_rounds", game_set=games.name, team="red", side="defense", plant_site="B Site")
    assert runner.run("spike", round_set=held.name, action="defuse").round_set == held.name


def test_defuse_at_a_smaller_callout_counts_on_the_site():
    detail, data = drill()
    info = data[2]
    data[2] = edit(info, spike(info, player="fern"), spike(info, DEFUSE, position="A Tree", seconds=55))
    (row,) = count(variant_runner(detail, data), "defuse", area="A Site").rows
    assert (row.label, row.count, row.out_of) == ("Cloud9 defused the spike at A Site", 1, 1)
