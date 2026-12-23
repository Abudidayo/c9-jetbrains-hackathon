"""Ability counts from the invented drill and full match."""

import json
import math
from dataclasses import replace

import pytest
from test_full_match import hosted as hosted
from test_harness_count import find_rounds
from test_harness_find import GAME_ID, EditedRound, variant_runner

from scouter.abilities import ability_name, catalog_ability
from scouter.agents import name_key
from scouter.catalog import Catalog, sample_catalog
from scouter.harness.ability_count import time_text
from scouter.harness.count import CountTools
from scouter.harness.results import Sample
from scouter.harness.runner import ToolRunner
from scouter.harness.source import CatalogGameSource, sample_source
from scouter.models import Cast, Position, UsualTime
from scouter.places import MAP_DATA, MapPlace, faced_place, places_for_map
from scouter.utility import collect_utility_evidence, count_utility

SECOND = "invented.2.ascent"


@pytest.mark.parametrize(
    "agent,ability,expected",
    [
        ("Killjoy", "turret", "Turret"),
        ("1e58de9c-4950-5125-93e9-a0aee9f98746", "ALARMBOT", "Alarmbot"),
        ("yoru", "dimensional-drift", "Dimensional Drift"),
        ("kayo", "frag-ment", "FRAG/ment"),
        ("KAY/O", "zero_point", "ZERO/point"),
        ("Nobody", "cloud-burst", "Cloud burst"),
        (None, "slow-orb", "Slow orb"),
        ("Sova", "0f2a8b9c-1d2e-4f50-8a6b-7c8d9e0f1a2b", None),
        ("Sova", "_ - ", None),
    ],
)
def test_ability_names_match_the_panel(agent, ability, expected):
    assert ability_name(agent, ability) == expected


@pytest.mark.parametrize("query", ["Recon Bolt", "recon-bolt", "RECON_BOLT"])
def test_model_can_look_up_an_ability_by_name_or_id(query):
    assert catalog_ability(query) == (("Sova", "Recon Bolt"),)
    assert catalog_ability("Unknown Ability") == ()


def test_facing_uses_the_nearest_other_place_inside_the_aim_angle():
    origin = Position(x=0, y=0)
    east = Position(x=7, y=0)
    angle = math.radians(20)
    places = [
        MapPlace(name="Own place", x=1, y=0),
        MapPlace(name="Outside angle", x=2, y=1),
        MapPlace(name="On the edge", x=5 * math.cos(angle), y=5 * math.sin(angle)),
        MapPlace(name="Further away", x=10, y=0),
    ]
    assert faced_place(places, origin, east, "Own place") == ("On the edge", "named")
    assert faced_place(places, origin, Position(x=-5, y=0), None) == (None, "none_that_way")
    for bad in (None, origin, Position.model_construct(x=math.inf, y=0)):
        assert faced_place(places, origin, bad, None) == (None, "no_direction")
    assert faced_place(places, None, east, None) == (None, "no_position")


def _round_subset(selected, numbers):
    refs = [ref for ref in selected.rounds if ref.round_number in numbers]
    return selected.model_copy(update={"rounds": refs, "sample": Sample(rounds=refs, game_ids=[])})


@pytest.mark.parametrize("part", [None, "before_plant", "after_plant"])
@pytest.mark.parametrize("numbers", [{1}, {2}, {1, 2}])
def test_counts_agree_with_the_utility_panel_for_selected_rounds(numbers, part):
    source = sample_source()
    runner = ToolRunner(source, GAME_ID, "blue")
    detail, data = source.read_game(GAME_ID)
    selected = _round_subset(find_rounds(runner), numbers)
    count = CountTools(runner._find).ability_use("C1", selected, player="Kite", ability="Cloudburst", part=part)
    panel = count_utility(
        [collect_utility_evidence(detail, data, round_numbers=numbers)], player_id="kite", team_id="blue", part=part
    )
    (row,) = count.rows
    if panel.abilities:
        (expected,) = panel.abilities
        known = len(expected.overall.rounds_played) - len(expected.overall.rounds_unknown)
        assert row.out_of == known
        assert row.count == (len(expected.overall.rounds_used) if known else None)
        assert [(r.round_number, r.seconds) for r in row.rounds] == [
            (r.round_number, next(u.seconds for u in expected.uses if u.round_number == r.round_number))
            for r in expected.overall.rounds_used
        ]
        assert row.usual_time == expected.overall.usual_time
    else:
        assert row.count is None and row.out_of == 0
    if 2 in numbers and part == "after_plant":
        assert [(ref.round_number, ref.reason) for ref in count.excluded_rounds] == [
            (2, "there was no plant in this round")
        ]


@pytest.mark.parametrize("side", [None, "attacker", "defender"])
@pytest.mark.parametrize("part", [None, "before_plant", "after_plant"])
def test_full_invented_match_agrees_with_stats_utility(hosted, side, part):
    game_id = "showmatch.1.ascent"
    runner = ToolRunner(CatalogGameSource(sample_catalog()), game_id, "blue")
    games = runner.run("find_games", game_id=game_id)
    selected = runner.run("find_rounds", game_set=games.name, team="blue", side=side)
    result = runner.run("ability_use", round_set=selected.name, part=part)
    params = {k: v for k, v in {"game_id": game_id, "team_id": "blue", "side": side, "part": part}.items() if v}
    response = hosted.get("/stats/utility", params=params)
    assert response.status_code == 200
    expected = {
        (row["agent"], ability_name(row["agent"], row["ability_id"])): row
        for row in response.json()["abilities"]
        if row["overall"]["rounds_used"]
    }
    assert (result.tool, result.opens_in, result.name) == ("ability_use", "Utility", "C1")
    assert {(row.agent, row.ability) for row in result.rows} == expected.keys()
    for row in result.rows:
        panel = expected[row.agent, row.ability]
        overall = panel["overall"]
        assert row.count == len(overall["rounds_used"])
        assert row.out_of == len(overall["rounds_played"]) - len(overall["rounds_unknown"])
        assert [use.seconds for use in row.uses] == [use["seconds"] for use in panel["uses"]]
        assert row.use_count == overall["use_count"]


def _edit(data, *, samples=lambda sample: sample, casts=lambda cast: cast):
    def edit(timeline):
        return timeline.model_copy(
            update={
                "players": [samples(sample) for sample in timeline.players or []],
                "events": [casts(event) if isinstance(event, Cast) else event for event in timeline.events or []],
            }
        )

    return EditedRound(data, edit)


@pytest.mark.parametrize(
    "problem,expected",
    [
        ("no_position", "caster position"),
        ("no_direction", "cast direction"),
        ("blank_id", "does not say who"),
        ("ambiguous_team", "more than one team"),
        ("inventory", "inventory was not recorded"),
        ("elsewhere", None),
        ("no_place_faced", None),
    ],
)
def test_spatial_rows_distinguish_unknown_evidence_from_a_zero(problem, expected):
    detail, data = sample_source().read_game(GAME_ID)
    places = {place.name: place for place in places_for_map("Ascent")}
    origin, target = places["B Site"], places["B Main"]
    position = Position(x=origin.x, y=origin.y)
    direction = Position(x=target.x - origin.x, y=target.y - origin.y)

    def change(cast):
        edits = {"cast_position": position, "cast_direction": direction}
        if problem == "no_position":
            edits["cast_position"] = None
        if problem == "no_direction":
            edits["cast_direction"] = None
        if problem == "blank_id":
            edits["player_id"] = " "
        if problem == "inventory":
            edits["ability_id"] = "updraft"
        if problem == "elsewhere":
            edits["cast_position"] = Position(x=1e5, y=1e5)
        if problem == "no_place_faced":
            edits["cast_direction"] = Position(x=-direction.x, y=-direction.y)
        return cast.model_copy(update=edits)

    data = dict(data)
    data[1] = _edit(data[1], casts=change)
    if problem == "inventory":
        data[1] = replace(data[1]._data, reported_inventory=set())
        data[1] = _edit(data[1], casts=change)
    if problem == "ambiguous_team":
        data[2] = replace(data[2], reported_teams={"kite": {"blue", "red"}})
    runner = variant_runner(detail, data)
    selected = find_rounds(runner)
    result = runner.run("ability_use", round_set=selected.name, ability="Cloudburst", area="b site", facing="b main")
    (row,) = result.rows
    assert row.names == ["Jett", "Cloudburst", "B Site", "B Main"]
    if expected:
        assert expected in {ref.round_number: ref.reason for ref in row.left_out}[1]
    else:
        assert 1 not in {ref.round_number for ref in row.left_out}
        assert row.count == 0


def test_requested_unrecorded_ability_has_an_unknown_row_and_bad_names_are_refused():
    runner = ToolRunner(sample_source(), GAME_ID, "blue")
    selected = find_rounds(runner)
    (row,) = runner.run("ability_use", round_set=selected.name, ability="Blade Storm").rows
    assert row.count is None and row.out_of == 0
    assert len(row.left_out) == selected.sample.round_count
    for argument, value in (("agent", "Spark"), ("player", "Nobody"), ("ability", "Fireball"), ("facing", "Somewhere")):
        with pytest.raises(ValueError, match="No .* matches"):
            runner.run("ability_use", round_set=selected.name, **{argument: value})


def test_an_ability_no_counted_agent_has_is_refused_but_one_with_no_agent_recorded_is_unknown():
    detail, data = sample_source().read_game(GAME_ID)
    runner = variant_runner(detail, data)
    selected = find_rounds(runner)
    for arguments in ({}, {"agent": "Jett"}, {"player": "kite"}):
        with pytest.raises(ValueError, match="on an agent with 'Recon Bolt'"):
            runner.run("ability_use", round_set=selected.name, ability="Recon Bolt", **arguments)

    def without_agent(sample):
        return sample.model_copy(update={"agent": None, "abilities": None}) if sample.player_id == "kite" else sample

    other = {
        n: _edit(d, samples=without_agent, casts=lambda c: c.model_copy(update={"ability_id": "updraft"}))
        for n, d in data.items()
    }
    runner = variant_runner(detail, other)
    (row,) = runner.run("ability_use", round_set=find_rounds(runner).name, ability="Cloudburst").rows
    assert (row.names, row.count, row.out_of, len(row.left_out)) == (["Kite", "Cloudburst"], None, 0, 2)


def test_unnamed_uses_have_evidence_but_no_names_to_cite():
    detail, data = sample_source().read_game(GAME_ID)
    unnamed = "0f2a8b9c-1d2e-4f50-8a6b-7c8d9e0f1a2b"
    runner = variant_runner(
        detail, {**data, 1: _edit(data[1], casts=lambda cast: cast.model_copy(update={"ability_id": unnamed}))}
    )
    result = runner.run("ability_use", round_set=find_rounds(runner).name)
    (row,) = result.rows
    assert (row.count, row.ability, row.label, row.names) == (1, None, "Jett, an unnamed ability", [])


def _two_games(new_player, new_agent, new_map="Ascent"):
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    entry = source.entries[GAME_ID]
    blue, red = detail.game.teams
    other = red.model_copy(update={"id": "orange", "name": "Invented opponent"})
    game = detail.game.model_copy(update={"id": SECOND, "map": new_map, "teams": [blue, other]})
    copy = detail.model_copy(update={"game": game})

    def sample(player):
        if player.player_id == "kite":
            return player.model_copy(update={"agent": new_agent, "player_id": new_player, "name": new_player.title()})
        return player.model_copy(update={"team_id": other.id}) if player.team_id == red.id else player

    def cast(use):
        return use.model_copy(update={"player_id": new_player, "ability_id": "CLOUD_BURST"})

    rounds = {number: _edit(round_data, samples=sample, casts=cast) for number, round_data in data.items()}
    listing = Catalog({GAME_ID: entry, SECOND: replace(entry, game=game)}, [])
    return ToolRunner(
        CatalogGameSource(listing, lambda entry: (detail, data) if entry.game.id == GAME_ID else (copy, rounds)),
        GAME_ID,
        "blue",
    )


@pytest.mark.parametrize("new_player,new_agent", [("reserve", "Jett"), ("kite", "Omen")])
def test_substitutes_join_agent_rows_and_agent_changes_stay_separate(new_player, new_agent):
    runner = _two_games(new_player, new_agent)
    selected = find_rounds(runner)
    result = runner.run("ability_use", round_set=selected.name)
    assert {row.agent for row in result.rows} == {"Jett", new_agent}
    if new_agent == "Jett":
        (row,) = result.rows
        assert row.count == 2
        assert {member.player_id for member in row.players} == {"kite", "reserve"}
    else:
        assert all(row.count == 1 and len(row.sample.game_ids) == 1 for row in result.rows)
    assert {split.opponent for split in result.by_opponent} == {"Team Liquid", "Invented opponent"}
    assert len(result.by_game) == 2
    for split in result.by_game:
        assert {ref.game_id for row in split.rows for ref in row.rounds} == {split.game.game_id}


def test_the_games_of_a_result_add_up_to_its_total_when_one_never_shows_the_ability():
    runner = _two_games("kite", "Jett")
    source = runner.source
    detail, data = source.read_game(SECOND)

    def without_cloudburst(timeline):
        players = [
            player.model_copy(
                update={"abilities": [item for item in player.abilities or [] if name_key(item.id) != "cloudburst"]}
            )
            for player in timeline.players
        ]
        events = [event for event in timeline.events if not isinstance(event, Cast)]
        return timeline.model_copy(update={"players": players, "events": events})

    edited = {number: EditedRound(round_data, without_cloudburst) for number, round_data in data.items()}
    listing = Catalog(source.entries, [])
    runner = ToolRunner(
        CatalogGameSource(
            listing, lambda entry: (detail, edited) if entry.game.id == SECOND else source.read_game(entry.game.id)
        ),
        GAME_ID,
        "blue",
    )
    selected = find_rounds(runner)
    # Also when nobody asked for the ability: it has a row in the total.
    for arguments in ({"ability": "Cloudburst"}, {}):
        result = runner.run("ability_use", round_set=selected.name, **arguments)
        (total,) = result.rows
        parts = {split.game.game_id: split.rows[0] for split in result.by_game}
        assert (parts[SECOND].count, parts[SECOND].out_of) == (0, 2)
        assert total.count == sum(row.count for row in parts.values())
        assert total.out_of == sum(row.out_of for row in parts.values())


def test_a_player_with_no_recorded_name_is_never_called_by_their_id():
    detail, data = sample_source().read_game(GAME_ID)
    blank = {number: _edit(d, samples=lambda s: s.model_copy(update={"name": " "})) for number, d in data.items()}
    runner = variant_runner(detail, blank)
    (row,) = runner.run("ability_use", round_set=find_rounds(runner).name, player="kite", ability="Cloudburst").rows
    assert (row.label, row.subject, row.names) == ("Unknown player, Cloudburst", "Unknown player", [])
    assert (row.player_id, row.count, row.out_of) == ("kite", 1, 2)


def test_a_player_named_in_one_game_keeps_that_name_in_the_others():
    runner = _two_games("kite", "Jett")
    first, data = runner.source.read_game(GAME_ID)
    second, other_data = runner.source.read_game(SECOND)
    unnamed = {
        number: _edit(d, samples=lambda s: s.model_copy(update={"name": None})) for number, d in other_data.items()
    }
    runner = ToolRunner(
        CatalogGameSource(
            Catalog(runner.source.entries, []),
            lambda entry: (first, data) if entry.game.id == GAME_ID else (second, unnamed),
        ),
        GAME_ID,
        "blue",
    )
    result = runner.run("ability_use", round_set=find_rounds(runner).name, player="kite", ability="Cloudburst")
    rows = [*result.rows, *(row for split in result.by_game for row in split.rows)]
    assert [row.names for row in rows] == [["Kite", "Cloudburst"]] * 3


@pytest.mark.parametrize("ability", ["cloudburst", " "])
def test_a_use_by_a_player_on_neither_team_may_be_anyones(ability):
    detail, data = sample_source().read_game(GAME_ID)
    used = next(event for event in data[1].timeline(GAME_ID).events if isinstance(event, Cast))
    at = data[2].started_at + (used.at - data[1].started_at)
    cast = used.model_copy(update={"player_id": "stranger", "ability_id": ability, "at": at})

    def add_stranger(timeline):
        return timeline.model_copy(update={"events": [*timeline.events, cast]})

    runner = variant_runner(detail, {**data, 2: EditedRound(data[2], add_stranger)})
    (row,) = runner.run("ability_use", round_set=find_rounds(runner).name, ability="Cloudburst").rows
    assert (row.count, row.out_of) == (1, 1)
    assert [(ref.round_number, ref.reason) for ref in row.left_out] == [
        (2, "a use of this ability names a player on neither team")
    ]


def test_a_use_with_no_player_counts_against_its_own_team_only():
    detail, data = sample_source().read_game(GAME_ID)
    other = next(team.id for team in detail.game.teams if team.id != "blue")

    def nameless(team):
        def edit(timeline):
            cast = next(event for event in data[1].timeline(GAME_ID).events if isinstance(event, Cast))
            stranger = timeline.players[0].model_copy(update={"player_id": " ", "team_id": team, "name": None})
            return timeline.model_copy(
                update={
                    "players": [*timeline.players, stranger],
                    "events": [*timeline.events, cast.model_copy(update={"player_id": " "})],
                }
            )

        return edit

    for team, out_of in (("blue", 1), (other, 2)):
        runner = variant_runner(detail, {**data, 2: EditedRound(data[2], nameless(team))})
        (row,) = runner.run("ability_use", round_set=find_rounds(runner).name, ability="Cloudburst").rows
        assert (row.count, row.out_of) == (1, out_of), team


@pytest.mark.parametrize("problem", ["two teams", "no player", "no position"])
def test_a_use_that_may_be_the_players_shows_without_asking_for_the_ability(problem):
    detail, data = sample_source().read_game(GAME_ID)
    arguments, reason = {}, "a use of this ability does not say who used it"
    if problem == "two teams":
        data = {**data, 2: replace(data[2], reported_teams={"kite": {"blue", "red"}})}
        reason = "the records put a player who used this ability on more than one team"
    elif problem == "no player":
        data = {**data, 1: _edit(data[1], casts=lambda cast: cast.model_copy(update={"player_id": " "}))}
    else:
        data = {**data, 1: _edit(data[1], casts=lambda cast: cast.model_copy(update={"cast_position": None}))}
        arguments, reason = {"area": "B Site"}, "a use has no recorded caster position"
    runner = variant_runner(detail, data)
    (row,) = runner.run("ability_use", round_set=find_rounds(runner).name, **arguments).rows
    assert row.names[:2] == ["Jett", "Cloudburst"]
    assert not row.count
    assert {ref.round_number: ref.reason for ref in row.left_out}[1] == reason


def test_a_use_with_no_ability_id_may_be_of_any_ability():
    detail, data = sample_source().read_game(GAME_ID)
    blank = {**data, 1: _edit(data[1], casts=lambda cast: cast.model_copy(update={"ability_id": " "}))}
    runner = variant_runner(detail, blank)
    selected = find_rounds(runner)
    for arguments in ({"ability": "Cloudburst"}, {}):
        rows = runner.run("ability_use", round_set=selected.name, **arguments).rows
        (row,) = [row for row in rows if row.ability == "Cloudburst"]
        assert (row.count, row.out_of) == (0, 1)
        assert [(ref.round_number, ref.reason) for ref in row.left_out] == [
            (1, "a use by this player does not say which ability it was")
        ]


def test_a_use_that_may_be_the_players_counts_only_where_it_was():
    detail, data = sample_source().read_game(GAME_ID)
    place = next(place for place in places_for_map("Ascent") if place.name == "B Site")
    for missing, reason in (
        ({"ability_id": " "}, "a use by this player does not say which ability it was"),
        ({"player_id": " "}, "a use of this ability does not say who used it"),
    ):
        edits = {"cast_position": Position(x=place.x, y=place.y), **missing}
        runner = variant_runner(
            detail, {**data, 1: _edit(data[1], casts=lambda cast, edits=edits: cast.model_copy(update=edits))}
        )
        selected = find_rounds(runner)
        for area, out_of, reasons in (("B Site", 1, [reason]), ("A Site", 2, [])):
            (row,) = runner.run("ability_use", round_set=selected.name, ability="Cloudburst", area=area).rows
            assert (row.count, row.out_of, [ref.reason for ref in row.left_out]) == (0, out_of, reasons)


def test_a_blank_agent_is_a_missing_agent():
    detail, data = sample_source().read_game(GAME_ID)
    blank = {n: _edit(d, samples=lambda sample: sample.model_copy(update={"agent": " "})) for n, d in data.items()}
    runner = variant_runner(detail, blank)
    (row,) = runner.run("ability_use", round_set=find_rounds(runner).name, player="kite", ability="Cloudburst").rows
    assert (row.names, row.agent, row.count, row.out_of) == (["Kite", "Cloudburst"], None, 1, 2)


def test_the_games_of_a_result_have_every_place_of_its_total():
    detail, data = sample_source().read_game(GAME_ID)
    runner = _two_games("kite", "Jett")
    place = next(place for place in places_for_map("Ascent") if place.name == "A Site")
    source = runner.source

    def moved(cast):
        return cast.model_copy(update={"cast_position": Position(x=place.x, y=place.y)})

    second, rounds = source.read_game(SECOND)
    rounds = {number: _edit(round_data, casts=moved) for number, round_data in rounds.items()}
    runner = ToolRunner(
        CatalogGameSource(
            Catalog(source.entries, []),
            lambda entry: (second, rounds) if entry.game.id == SECOND else (detail, data),
        ),
        GAME_ID,
        "blue",
    )
    result = runner.run("ability_use", round_set=find_rounds(runner).name, ability="Cloudburst", split_by="area")
    total = {row.area: (row.count, row.out_of) for row in result.rows}
    assert total == {"Attacker Side Spawn": (1, 4), "A Site": (1, 4)}
    for splits in (result.by_game, result.by_opponent):
        for area, (count, out_of) in total.items():
            rows = [row for split in splits for row in split.rows if row.area == area]
            assert (sum(row.count for row in rows), sum(row.out_of for row in rows)) == (count, out_of)


def test_a_player_with_no_recorded_agent_keeps_only_their_own_places_in_each_game():
    runner = _two_games("reserve", None)
    source, a_site = runner.source, next(place for place in places_for_map("Ascent") if place.name == "A Site")
    first, second = source.read_game(GAME_ID), source.read_game(SECOND)

    def blank(sample):
        return sample.model_copy(update={"agent": None})

    def agentless(rounds, casts=lambda cast: cast):
        return {number: _edit(record, samples=blank, casts=casts) for number, record in rounds.items()}

    def moved(cast):
        return cast.model_copy(update={"cast_position": Position(x=a_site.x, y=a_site.y)})

    games = {GAME_ID: (first[0], agentless(first[1])), SECOND: (second[0], agentless(second[1], moved))}
    reread = CatalogGameSource(Catalog(source.entries, []), lambda entry: games[entry.game.id])
    runner = ToolRunner(reread, GAME_ID, "blue")
    result = runner.run("ability_use", round_set=find_rounds(runner).name, ability="Cloudburst", split_by="area")
    total = {(row.player_id, row.area) for row in result.rows}
    assert total == {("kite", "Attacker Side Spawn"), ("reserve", "A Site")}
    for splits in (result.by_game, result.by_opponent):
        assert {(row.player_id, row.area) for split in splits for row in split.rows} == total


def test_a_count_of_the_other_team_leaves_out_a_round_with_both_teams_on_one_side():
    detail, data = sample_source().read_game(GAME_ID)
    same = replace(data[1], sides=dict.fromkeys(data[1].sides, "attacker"))
    runner = variant_runner(detail, {**data, 1: same})
    selected = find_rounds(runner, side="attack")
    for tool in ("ability_use", "position_heat"):
        result = runner.run(tool, round_set=selected.name, team="red")
        assert {(ref.round_number, ref.reason) for ref in result.excluded_rounds} >= {
            (1, "both teams were recorded on the same side")
        }
        # A count over rounds of either side says no side, so the round counts.
        result = runner.run(tool, round_set=find_rounds(runner).name, team="red")
        assert 1 in {ref.round_number for ref in result.sample.rounds}


def test_an_ability_recorded_only_in_other_rounds_of_the_game_is_unused_not_unknown():
    detail, data = sample_source().read_game(GAME_ID)

    def without_abilities(sample):
        return sample.model_copy(update={"abilities": []})

    # Round 2 lists what kite held, without Cloudburst. Round 1 shows it.
    runner = variant_runner(detail, {**data, 2: _edit(data[2], samples=without_abilities)})
    selected = find_rounds(runner)
    second = _round_subset(selected, {2})
    (row,) = CountTools(runner._find).ability_use("C1", second, ability="Cloudburst").rows
    assert (row.count, row.out_of, row.left_out) == (0, 1, [])
    # So is one the catalog doesn't have.
    new = _edit(data[1], casts=lambda cast: cast.model_copy(update={"ability_id": "new-invented-ability"}))
    runner = variant_runner(detail, {**data, 1: new})
    second = _round_subset(find_rounds(runner), {2})
    (row,) = CountTools(runner._find).ability_use("C1", second, player="kite", ability="New invented ability").rows
    assert (row.names, row.count, row.out_of) == (["Kite", "New invented ability"], 0, 1)


def test_a_use_with_no_player_beside_a_known_one_leaves_the_number_of_uses_unknown():
    detail, data = sample_source().read_game(GAME_ID)

    def add_nameless(timeline):
        cast = next(event for event in timeline.events if isinstance(event, Cast))
        return timeline.model_copy(update={"events": [*timeline.events, cast.model_copy(update={"player_id": " "})]})

    runner = variant_runner(detail, {**data, 1: EditedRound(data[1], add_nameless)})
    (row,) = runner.run("ability_use", round_set=find_rounds(runner).name, ability="Cloudburst").rows
    assert (row.count, row.out_of, row.use_count, row.left_out) == (1, 2, None, [])
    assert [(ref.round_number, ref.reason) for ref in row.uncertain_uses] == [
        (1, "a use of this ability does not say who used it")
    ]


def test_an_agent_row_says_when_the_other_team_played_the_agent_too():
    detail, data = sample_source().read_game(GAME_ID)
    other = next(team.id for team in detail.game.teams if team.id != "blue")

    def same_agent(sample):
        return sample.model_copy(update={"agent": "Jett"}) if sample.team_id == other else sample

    for rounds, shared in ((data, False), ({n: _edit(d, samples=same_agent) for n, d in data.items()}, True)):
        runner = variant_runner(detail, rounds)
        selected = find_rounds(runner)
        (row,) = runner.run("ability_use", round_set=selected.name, agent="Jett", ability="Cloudburst").rows
        assert row.on_both_teams == shared
        # The player's own row says whose use it is.
        (row,) = runner.run("ability_use", round_set=selected.name, player="kite", ability="Cloudburst").rows
        assert not row.on_both_teams


def test_two_maps_are_allowed_for_a_total_but_not_a_spatial_split():
    runner = _two_games("reserve", "Jett", "Bind")
    selected = find_rounds(runner)
    assert runner.run("ability_use", round_set=selected.name).rows[0].count == 2
    with pytest.raises(ValueError, match="Choose a round set on one map"):
        runner.run("ability_use", round_set=selected.name, split_by="facing")


def test_unreadable_round_is_excluded():
    detail, data = sample_source().read_game(GAME_ID)
    runner = variant_runner(detail, {**data, 2: replace(data[2], times_unusable=True)})
    result = runner.run("ability_use", round_set=find_rounds(runner).name)
    assert [(ref.round_number, ref.reason) for ref in result.excluded_rounds] == [(2, "round times could not be used")]
    assert result.rows[0].out_of == 1


def test_the_tracked_catalog_has_a_readable_name_for_every_ability():
    for agent in json.loads(MAP_DATA.read_text())["agents"]:
        for ability in agent["abilities"]:
            assert name_key(ability_name(agent["id"], ability["name"])) == name_key(ability["name"])


def test_an_ability_keeps_its_whole_count_when_no_named_place_can_split_it():
    detail, data = sample_source().read_game(GAME_ID)
    far = Position(x=1e5, y=1e5)
    runner = variant_runner(
        detail, {**data, 1: _edit(data[1], casts=lambda cast: cast.model_copy(update={"cast_position": far}))}
    )
    selected = find_rounds(runner)
    (whole,) = runner.run("ability_use", round_set=selected.name, ability="Cloudburst").rows
    for split_by in ("area", "facing"):
        (row,) = runner.run("ability_use", round_set=selected.name, ability="Cloudburst", split_by=split_by).rows
        assert (row.names, row.area, row.facing) == (["Jett", "Cloudburst"], None, None)
        assert (row.count, row.out_of, row.use_count) == (whole.count, whole.out_of, whole.use_count) == (1, 2, 1)
        # Not asked for, it keeps the same row: it was used, if from no named place.
        assert runner.run("ability_use", round_set=selected.name, split_by=split_by).rows == [row]


def test_a_known_use_keeps_the_round_even_with_another_unplaced_use():
    detail, data = sample_source().read_game(GAME_ID)
    place = next(place for place in places_for_map("Ascent") if place.name == "B Site")

    def add_unplaced(timeline):
        cast = next(event for event in timeline.events if isinstance(event, Cast))
        placed = cast.model_copy(update={"cast_position": Position(x=place.x, y=place.y)})
        unplaced = cast.model_copy(update={"cast_position": None})
        return timeline.model_copy(update={"events": [*timeline.events, placed, unplaced]})

    runner = variant_runner(detail, {**data, 1: EditedRound(data[1], add_unplaced)})
    selected = find_rounds(runner)
    result = runner.run("ability_use", round_set=selected.name, ability="Cloudburst", area="B Site", split_by="area")
    (row,) = result.rows
    assert (row.area, row.count, row.out_of, row.use_count) == ("B Site", 1, 2, None)
    assert row.left_out == []
    assert row.rounds[0].seconds == row.uses[0].seconds


def test_a_player_missing_from_one_round_is_unknown_for_that_row():
    detail, data = sample_source().read_game(GAME_ID)

    def without_kite(timeline):
        return timeline.model_copy(
            update={
                "players": [player for player in timeline.players if player.player_id != "kite"],
                "events": [
                    event
                    for event in timeline.events
                    if "kite"
                    not in (
                        getattr(event, "killer_id", None),
                        getattr(event, "victim_id", None),
                        getattr(event, "player_id", None),
                    )
                ],
            }
        )

    runner = variant_runner(detail, {**data, 2: EditedRound(data[2], without_kite)})
    selected = find_rounds(runner)
    (row,) = runner.run("ability_use", round_set=selected.name, player="kite", ability="Cloudburst").rows
    assert (row.count, row.out_of) == (1, 1)
    assert [(ref.round_number, ref.reason) for ref in row.left_out] == [
        (2, "the player was not recorded in this round")
    ]


@pytest.mark.parametrize(
    "start,stop,words",
    [
        (5, 20, "between 0:05 and 0:20 after the barriers dropped"),
        (20, 20, "at 0:20 after the barriers dropped"),
        (-10, -5, "between 10 and 5 seconds before the barriers dropped"),
        (-5, -5, "5 seconds before the barriers dropped"),
        (-5, 20, "from 5 seconds before the barriers dropped to 0:20 after"),
    ],
)
def test_usual_time_names_the_barrier_drop_and_its_sample(start, stop, words):
    time = UsualTime(from_seconds=start, to_seconds=stop, uses_in_range=3, uses_timed=4, covers="middle_half")
    assert time_text(time) == f"{words} in 3 of 4 timed uses"
