"""Harness and Heatmap agreement on invented games."""

from collections import Counter
from dataclasses import replace

import pytest
from test_harness_count import find_rounds, judge
from test_harness_find import GAME_ID, EditedRound, variant_runner
from test_harness_runner import Clock
from test_heatmap import drill, kill, move, stamp, write_feed
from test_service import starter as starter

from scouter.catalog import Catalog, catalog
from scouter.harness import checker, count
from scouter.harness.checker import check_draft
from scouter.harness.draft import Claim, Draft
from scouter.harness.results import CountResult, CountRow, RoundMention, Sample
from scouter.harness.runner import MAX_TOOL_CALLS, LimitReached, ToolRunner
from scouter.harness.source import CatalogGameSource, sample_source
from scouter.heatmap import RULE, HeatQuery, collect_heat_evidence, count_heat
from scouter.library import read_playable_game
from scouter.models import Kill
from scouter.places import MapPlace, places_for_map

SECOND = "invented.2"
LAYERS = [
    ("positions", "position_heat", {}, "blue"),
    ("kills", "count_kills", {"kind": "kills"}, "red"),
    ("deaths", "count_kills", {"kind": "deaths"}, "blue"),
]


@pytest.fixture
def drill_replay(starter):
    root, _ = starter
    events = drill()
    at = next(i for i, event in enumerate(events) if event["occurredAt"] == stamp(41))
    # The plant-time reading changes Kite's position, within the same cell as the next reading.
    events.insert(at, move(40, "kite", 6000, 2050))
    write_feed(root, events)
    return read_playable_game(catalog(root).entries[GAME_ID])


@pytest.fixture
def runner(drill_replay):
    return variant_runner(*drill_replay)


def count_in(runner, tool, **filters):
    return runner.run(tool, round_set=find_rounds(runner).name, **filters)


def numbers(result):
    return [ref.round_number for ref in result.sample.rounds]


def test_heat_shapes_and_arguments(runner):
    selected = find_rounds(runner)
    for tool in ("position_heat", "count_kills"):
        with pytest.raises(ValueError, match="Unknown round set"):
            runner.run(tool, round_set="R99")
    with pytest.raises(ValueError, match="kind"):
        runner.run("count_kills", round_set=selected.name)
    with pytest.raises(ValueError, match="kills.*deaths"):
        runner.run("count_kills", round_set=selected.name, kind="positions")
    for name, (_, tool, filters, team_id), unit in zip(
        ("C1", "C2", "C3"), LAYERS, ("moments", "kills", "deaths"), strict=True
    ):
        result = runner.run(tool, round_set=selected.name, team=team_id, **filters)
        assert isinstance(result, CountResult)
        assert (result.name, result.tool, result.opens_in, result.round_set) == (name, tool, "Heatmap", selected.name)
        assert (result.unit, result.map, result.part) == (unit, "Ascent", None)
        assert result.rule.startswith(RULE.summary) and "nearest its centre" in result.rule
        assert selected.definition in result.definition
        assert result.areas == list(dict.fromkeys(place.name for place in places_for_map("Ascent")))
        assert result.filters == {"team": team_id, "player": None, "area": None, "part": None, **filters}
        assert result.sample == selected.sample
        assert result.by_game == result.by_opponent == result.games_without_opponent == result.excluded_rounds == []
        for row, dump in zip(result.rows, result.model_dump()["rows"], strict=True):
            assert isinstance(row, CountRow)
            assert row.sample == result.sample and row.out_of == 3 and row.left_out == []
            assert (row.team_id, row.player_id) == (team_id, None)
            assert {"area", "team_id", "player_id", "area_count", "total_count", "area_share", "players"} <= dump.keys()
            assert row.label == ", ".join(row.names) and row.names[-1] == row.area


@pytest.mark.parametrize(("layer", "tool", "filters", "team_id"), LAYERS)
@pytest.mark.parametrize("part", [None, "before_plant", "after_plant"])
def test_area_counts_agree_with_panel_per_round_and_over_sample(
    runner, drill_replay, layer, tool, filters, team_id, part
):
    selected = find_rounds(runner)
    result = runner.run(tool, round_set=selected.name, team=team_id, part=part, **filters)
    game = collect_heat_evidence(*drill_replay)
    assert numbers(result) == ([1, 3] if part == "after_plant" else [1, 2, 3])
    assert [(loss.round_number, loss.reason) for loss in result.excluded_rounds] == (
        [(2, "there was no plant in this round")] if part == "after_plant" else []
    )

    def panel(rounds):
        stats = count_heat([game], HeatQuery(part=part, rounds=tuple(rounds), team_id=team_id, show=(layer,)))
        return getattr(stats.teams[0], layer)

    total = panel(numbers(result)).total
    assert sum(row.area_count for row in result.rows) == total
    assert all(row.total_count == total and row.area_share == row.area_count / total for row in result.rows)
    assert result.rows == sorted(result.rows, key=lambda row: (-row.count, -row.area_count, row.area))
    for number in numbers(result):
        one_round = selected.model_copy(
            update={"sample": Sample(rounds=[r for r in selected.rounds if r.round_number == number], game_ids=[])}
        )
        tools = count.CountTools(runner._find)
        single = getattr(tools, tool)("single", one_round, team=team_id, part=part, **filters)
        assert sum(row.area_count for row in single.rows) == panel([number]).total
        assert {row.area for row in single.rows} == {
            row.area for row in result.rows if any(ref.round_number == number for ref in row.rounds)
        }


def test_cells_use_nearest_centre_with_no_distance_limit_and_first_place_on_ties(runner, monkeypatch):
    monkeypatch.setattr(
        count,
        "places_for_map",
        lambda _: [
            MapPlace(name="B Site", x=4600, y=-3000),
            MapPlace(name="A Site", x=3800, y=-3000),
            MapPlace(name="A Main", x=6200, y=2200),
        ],
    )
    # Kite's (4100, -3000) is closer to A Site, but its cell (10, -8) is centred on a tie at (4200, -3000).
    # Fern's spawn is many cells from every named place and still has an area.
    result = count_in(runner, "position_heat", player="Kite")
    assert {row.area: row.area_count for row in result.rows} == {"A Main": 4, "A Site": 4, "B Site": 2}
    assert count.heat_area((10, -8), count.places_for_map("Ascent")) == "B Site"
    assert count.heat_area((-8, 12), count.places_for_map("Ascent")) == "A Main"


def test_subject_defaults_to_the_round_set_team_and_can_select_the_other_team(runner):
    selected = find_rounds(runner)
    default = runner.run("position_heat", round_set=selected.name)
    other = runner.run("position_heat", round_set=selected.name, team=" TEAM LIQUID ")
    assert all(row.names[0] == "Cloud9" and row.team_id == "blue" for row in default.rows)
    assert all(row.names[0] == "Team Liquid" and row.team_id == "red" for row in other.rows)
    for result, ids in ((default, {"kite", "wren"}), (other, {"fern", "moth"})):
        assert {(p.game_id, p.player_id) for p in result.rows[0].players} == {(GAME_ID, pid) for pid in ids}


def test_player_resolution_uses_team_heat_rosters(runner, drill_replay):
    selected = find_rounds(runner)
    by_name = runner.run("position_heat", round_set=selected.name, player=" kItE ")
    by_id = runner.run("position_heat", round_set=selected.name, player="kite")
    assert by_name.rows == by_id.rows
    for row in by_id.rows:
        assert (row.player_id, row.names[0]) == ("kite", "Kite")
        (player,) = row.players
        assert player.player_id == "kite" and player.agent is None and player.missing["agent"]
    sample_runner = ToolRunner(sample_source(), GAME_ID, "blue")
    sample = count_in(sample_runner, "position_heat", player="kite")
    assert sample.rows[0].players[0].agent == "Jett"
    for selector in ("ghost", "Fern"):
        with pytest.raises(ValueError, match="No player matches"):
            runner.run("position_heat", round_set=selected.name, player=selector)
    unscoped = selected.model_copy(update={"team_id": None, "team_label": None})
    with pytest.raises(ValueError, match="Which team"):
        count.CountTools(runner._find).position_heat("unscoped", unscoped)

    detail, rounds = drill_replay
    changed = dict(rounds)
    changed[1] = edit_replay(rounds[1], lambda p: p.model_copy(update={"name": "Kite"}) if p.player_id == "wren" else p)
    # Use the first round alone so a later roster entry cannot replace its invented name.
    changed = variant_runner(detail.model_copy(update={"rounds": detail.rounds[:1]}), {1: changed[1]})
    with pytest.raises(ValueError, match="More than one player matches"):
        count_in(changed, "position_heat", player="kite")


def test_area_is_canonical_and_has_a_zero_row_even_with_no_kills(runner):
    selected = find_rounds(runner)
    result = runner.run("count_kills", kind="kills", round_set=selected.name, area=" a sItE ")
    (row,) = result.rows
    assert result.filters["area"] == "A Site" and row.area == "A Site"
    assert (row.count, row.out_of, row.area_count, row.total_count, row.area_share) == (0, 3, 0, 0, None)
    assert row.rounds == [] and row.missing["area_share"]
    result = runner.run("position_heat", round_set=selected.name, area="A Wine")
    (row,) = result.rows
    assert (row.area_count, row.area_share) == (0, 0)
    with pytest.raises(ValueError, match="on Ascent"):
        runner.run("position_heat", round_set=selected.name, area="a made-up place")


def test_a_moment_at_the_plant_counts_after_it(runner):
    selected = find_rounds(runner)
    pre = runner.run("position_heat", round_set=selected.name, player="Kite", part="before_plant")
    post = runner.run("position_heat", round_set=selected.name, player="Kite", part="after_plant")
    assert pre.rows[0].total_count == 7
    assert post.rows[0].total_count == 3


class HeatEditedRound(EditedRound):
    """Edit the corrected replay frames that Heatmap reads."""

    def replay(self, **options):
        return self._edit(self._data.replay(**options))

    def timeline(self, game_id, **options):
        return self._data.timeline(game_id, **options)


def edit_replay(round_, player=lambda p: p, event=lambda e: e):
    return HeatEditedRound(
        round_,
        lambda frames: (
            ([changed for p in players if (changed := player(p)) is not None], event(e)) for players, e in frames
        ),
    )


@pytest.mark.parametrize(
    ("change", "part", "reason"),
    [
        ("timeline", None, "round timeline not recorded"),
        ("times", None, "round times could not be used"),
        ("plant", "after_plant", "there was no plant in this round"),
        ("players", None, "no player was recorded in this round"),
        ("barrier", None, "the barrier drop was not recorded"),
        ("team", None, "no player of the team was recorded in this round"),
        ("player", None, "the player was not recorded in this round"),
    ],
)
def test_heat_round_exclusions(drill_replay, change, part, reason):
    detail, data = drill_replay
    modified = dict(data)
    original = data[1]
    if change == "timeline":
        modified[1] = replace(original, started_at=None)
    elif change == "times":
        modified[1] = replace(original, times_unusable=True)
    elif change == "plant":
        modified[1] = edit_replay(original, event=lambda e: None if getattr(e, "kind", None) == "spike" else e)
    elif change == "barrier":
        modified[1] = replace(original, barriers_dropped_at=None)
    else:
        modified[1] = edit_replay(
            original,
            player=lambda p: (
                None
                if change == "players"
                or (change == "team" and p.team_id == "blue")
                or (change == "player" and p.player_id == "kite")
                else p
            ),
        )
    result = count_in(
        variant_runner(detail, modified),
        "position_heat",
        area="A Site",
        part=part,
        player="Kite" if change == "player" else None,
    )
    assert 1 not in numbers(result)
    assert next(loss.reason for loss in result.excluded_rounds if loss.round_number == 1) == reason


@pytest.mark.parametrize(("layer", "tool", "filters", "team_id"), LAYERS)
def test_an_unplaced_moment_kill_or_death_leaves_the_round_out_of_areas_without_one(
    drill_replay, layer, tool, filters, team_id
):
    detail, data = drill_replay
    pid = {"positions": "kite", "kills": "moth", "deaths": "wren"}[layer]
    changed = edit_replay(data[1], lambda p: p.model_copy(update={"position": None}) if p.player_id == pid else p)
    result = count_in(variant_runner(detail, data | {1: changed}), tool, team=team_id, area="A Site", **filters)
    assert numbers(result) == [1, 2, 3] and not result.excluded_rounds
    (row,) = result.rows
    assert [(loss.round_number, loss.reason) for loss in row.left_out] == [
        (1, f"some {result.unit} have no recorded place")
    ]
    assert row.out_of == row.sample.round_count == 2 and row.area_share is None


def test_a_round_counts_where_the_heatmap_draws_a_kill_though_another_has_no_place(starter):
    root, _ = starter
    events = drill()
    at = next(i for i, event in enumerate(events) if event["occurredAt"] == stamp(60))
    events.insert(at, kill(55, "fern", "kite"))
    write_feed(root, events)
    detail, data = read_playable_game(catalog(root).entries[GAME_ID])
    changed = data | {
        1: edit_replay(data[1], lambda p: p.model_copy(update={"position": None}) if p.player_id == "moth" else p)
    }
    # The Heatmap draws Fern's kill in round 1 and notes Moth's, which has no place.
    shown = count_heat([collect_heat_evidence(detail, changed)], HeatQuery(rounds=(1,), team_id="red", show=("kills",)))
    assert (shown.teams[0].kills.total, shown.teams[0].kills.unplaced) == (1, 1)
    result = count_in(variant_runner(detail, changed), "count_kills", team="red", kind="kills")
    assert numbers(result) == [1, 2, 3] and not result.excluded_rounds
    drawn = [row for row in result.rows if 1 in {ref.round_number for ref in row.rounds}]
    assert len(drawn) == 1 and drawn[0].left_out == [] and drawn[0].out_of == 3
    others = [row for row in result.rows if row not in drawn]
    assert others and all(
        [(loss.round_number, loss.reason) for loss in row.left_out] == [(1, "some kills have no recorded place")]
        and row.out_of == 2
        for row in others
    )
    assert all(row.area_share is None for row in result.rows)


def test_unassigned_kill_leaves_the_team_round_out_of_areas_but_keeps_the_player_round(drill_replay):
    detail, data = drill_replay
    changed = edit_replay(
        data[1], event=lambda e: e.model_copy(update={"killer_id": "ghost"}) if isinstance(e, Kill) else e
    )
    runner = variant_runner(detail, data | {1: changed})
    selected = find_rounds(runner)
    team = runner.run("count_kills", kind="kills", round_set=selected.name, team="red")
    player = runner.run("count_kills", kind="kills", round_set=selected.name, team="red", player="Moth")
    assert numbers(team) == [1, 2, 3] and numbers(player) == [1, 2, 3] and not team.excluded_rounds
    assert {(loss.round_number, loss.reason) for row in team.rows for loss in row.left_out} == {
        (1, "some kills have no recorded team")
    }


def test_a_kill_with_a_blank_killer_may_be_the_players(drill_replay):
    detail, data = drill_replay
    changed = edit_replay(data[1], event=lambda e: e.model_copy(update={"killer_id": ""}) if isinstance(e, Kill) else e)
    runner = variant_runner(detail, data | {1: changed})
    selected = find_rounds(runner)
    team = runner.run("count_kills", kind="kills", round_set=selected.name, team="red", area="Attacker Side Spawn")
    player = runner.run(
        "count_kills", kind="kills", round_set=selected.name, team="red", player="Moth", area="Attacker Side Spawn"
    )
    for result, reason in ((team, "some kills have no recorded team"), (player, "some kills have no recorded player")):
        (row,) = result.rows
        assert numbers(result) == [1, 2, 3] and not result.excluded_rounds
        assert [(loss.round_number, loss.reason) for loss in row.left_out] == [(1, reason)]
        assert (row.count, row.out_of) == (0, 2)


def test_teamkill_and_self_kill_are_deaths_only(starter):
    root, _ = starter
    events = drill()
    at = next(i for i, e in enumerate(events) if e["occurredAt"] == stamp(50))
    events[at:at] = [
        kill(45, "kite", "wren", "player-teamkilled-player"),
        kill(46, "kite", "kite", "player-selfkilled-player"),
    ]
    write_feed(root, events)
    runner = ToolRunner(CatalogGameSource(catalog(root), read_playable_game), GAME_ID, "blue")
    selected = find_rounds(runner)
    kills = runner.run("count_kills", round_set=selected.name, kind="kills", area="A Site")
    deaths = runner.run("count_kills", round_set=selected.name, kind="deaths")
    assert kills.rows[0].total_count == 0 and deaths.rows[0].total_count == 4


def test_a_missing_sample_reports_missing_instead_of_zero(drill_replay):
    detail, data = drill_replay
    for number in data:
        data[number] = replace(data[number], barriers_dropped_at=None)
    runner = variant_runner(detail, data)
    selected = find_rounds(runner)
    result = runner.run("position_heat", round_set=selected.name, area=" A Site ")
    (row,) = result.rows
    assert result.map is None and result.sample.round_count == 0 and "A Site" in result.areas
    assert row.area == "A Site" and row.out_of == 0
    for key in ("count", "area_count", "total_count", "area_share"):
        assert getattr(row, key) is None and row.missing[key]
    assert not runner.run("position_heat", round_set=selected.name).rows


def two_drills(detail, data, second_map="Ascent", *, no_kite=False, unplaced=None, no_plant=False):
    source = sample_source()
    entry = source.entries[GAME_ID]
    blue, red = detail.game.teams
    orange = red.model_copy(update={"id": "orange", "name": "Invented opponent"})
    game = detail.game.model_copy(update={"id": SECOND, "map": second_map, "teams": [blue, orange]})
    copy = detail.model_copy(update={"game": game})

    def player(p):
        if p.player_id == "kite" and no_kite:
            return None
        if p.player_id == unplaced:
            p = p.model_copy(update={"position": None})
        return p.model_copy(update={"team_id": orange.id}) if p.team_id == red.id else p

    def event(e):
        return None if no_plant and getattr(e, "kind", None) == "spike" else e

    copies = {n: edit_replay(round_, player, event) for n, round_ in data.items()}
    listing = Catalog({GAME_ID: entry, SECOND: replace(entry, game=game)}, [])
    return ToolRunner(
        CatalogGameSource(listing, lambda e: (detail, data) if e.game.id == GAME_ID else (copy, copies)),
        GAME_ID,
        "blue",
    )


def test_same_map_splits_per_game_and_opponent_with_game_refs(drill_replay, monkeypatch):
    runner = two_drills(*drill_replay)
    selected = find_rounds(runner)
    reads = Counter()
    original = runner.source.read_game

    def read(game_id):
        reads[game_id] += 1
        return original(game_id)

    monkeypatch.setattr(runner.source, "read_game", read)
    result = runner.run("position_heat", round_set=selected.name)
    assert reads == {GAME_ID: 1, SECOND: 1}
    assert result.sample.game_count == 2 and result.sample.round_count == 6
    assert not result.games_without_opponent
    assert {split.opponent for split in result.by_opponent} == {"Invented opponent", "Team Liquid"}
    assert all(row.sample.game_ids == [GAME_ID, SECOND] for row in result.rows)
    for split in result.by_game:
        game = split.game.game_id
        assert all({ref.game_id for ref in row.rounds} == {game} for row in split.rows)
        assert all(row.sample.game_ids == [game] for row in split.rows)
        assert next(op.rows for op in result.by_opponent if op.game_ids == [game]) == split.rows


def test_player_missing_from_one_games_roster_leaves_its_rounds_out(drill_replay):
    runner = two_drills(*drill_replay, no_kite=True)
    result = count_in(runner, "position_heat", player="kite", area="A Site")
    assert result.sample.game_ids == [GAME_ID]
    assert {(r.game_id, r.round_number, r.reason) for r in result.excluded_rounds} == {
        (SECOND, number, "the player was not recorded in this round") for number in (1, 2, 3)
    }
    split = next(split for split in result.by_game if split.game.game_id == SECOND)
    assert split.rows[0].players == [] and split.rows[0].count is None


def test_multiple_maps_are_refused_and_unknown_maps_are_excluded(drill_replay):
    with pytest.raises(ValueError, match=r"Ascent, Bind.*one map"):
        count_in(two_drills(*drill_replay, second_map="Bind"), "position_heat")
    result = count_in(two_drills(*drill_replay, second_map="Unknown map"), "position_heat")
    assert result.map == "Ascent" and result.sample.game_ids == [GAME_ID]
    assert {(r.game_id, r.reason) for r in result.excluded_rounds} == {(SECOND, "the game's map is unknown")}


def test_map_without_names_is_excluded(runner, monkeypatch):
    monkeypatch.setattr(count, "places_for_map", lambda _: [])
    result = count_in(runner, "position_heat")
    assert result.sample.round_count == 0 and result.map is None and result.areas == []
    assert {(r.round_number, r.reason) for r in result.excluded_rounds} == {
        (n, "the map has no named places") for n in (1, 2, 3)
    }


@pytest.mark.parametrize(
    ("problem", "reason"),
    [
        ("game", "game no longer available"),
        ("round", "round records not available"),
        ("team", "team not found in this game"),
    ],
)
def test_unavailable_game_round_or_team_is_excluded_before_counting(runner, drill_replay, monkeypatch, problem, reason):
    selected = find_rounds(runner)
    detail, rounds = drill_replay
    team = None
    if problem == "game":
        monkeypatch.delitem(runner.source.entries, GAME_ID)
    elif problem == "round":
        monkeypatch.setattr(runner.source, "read_game", lambda _: (detail, {2: rounds[2], 3: rounds[3]}))
    else:
        team = "Invented absent team"
    result = runner.run("position_heat", round_set=selected.name, team=team)
    assert numbers(result) == ([2, 3] if problem == "round" else [])
    assert [(loss.round_number, loss.reason) for loss in result.excluded_rounds] == [
        (n, reason) for n in ([1] if problem == "round" else [1, 2, 3])
    ]


@pytest.mark.parametrize(("layer", "tool", "filters", "team_id"), LAYERS)
def test_heat_calls_use_the_call_limit_and_check_time_between_rounds(monkeypatch, layer, tool, filters, team_id):
    clock = Clock()
    runner = ToolRunner(sample_source(), GAME_ID, "blue", clock=clock, seconds=5)
    selected = find_rounds(runner)
    for _ in range(MAX_TOOL_CALLS - 2):
        runner.run(tool, round_set=selected.name, team=team_id, **filters)
    with pytest.raises(LimitReached, match="call limit"):
        runner.run(tool, round_set=selected.name, team=team_id, **filters)

    runner = ToolRunner(sample_source(), GAME_ID, "blue", clock=clock, seconds=5)
    selected = find_rounds(runner)
    calls = []
    original = count.count_heat

    def panel(games, query):
        calls.append(query.rounds)
        clock.now += 5
        return original(games, query)

    monkeypatch.setattr(count, "count_heat", panel)
    with pytest.raises(LimitReached, match="ran out of time") as reached:
        runner.run(tool, round_set=selected.name, team=team_id, **filters)
    assert calls == [(1,)] and reached.value.results == runner.results
    assert runner.results[-1] == selected


@pytest.fixture
def three_areas(runner, monkeypatch):
    runner.run("check_coverage", team="blue")
    monkeypatch.setattr(
        count,
        "places_for_map",
        lambda _: [
            MapPlace(name="A Site", x=1000, y=1000),
            MapPlace(name="B Site", x=4200, y=-3000),
            MapPlace(name="A Main", x=6200, y=2200),
        ],
    )


def test_checker_accepts_true_position_kill_and_death_claims(runner, three_areas):
    selected = find_rounds(runner)
    for tool, filters, words in [
        ("position_heat", {"player": "Kite", "area": "A Site"}, "Kite was recorded in A sItE"),
        (
            "count_kills",
            {"kind": "kills", "team": "red", "player": "Fern", "area": "B Site"},
            "Fern got the kill in B Site",
        ),
        ("count_kills", {"kind": "deaths", "player": "Wren", "area": "B Site"}, "Wren got killed in B Site"),
    ]:
        result = runner.run(tool, round_set=selected.name, **filters)
        (row,) = result.rows
        assert row.count > 0
        text = f"{words} in {row.count} of {row.out_of} rounds, only a few rounds."
        assert judge(runner, result, text, row.rounds) == set(), text


@pytest.mark.parametrize(
    ("kind", "words", "reason"),
    [
        ("kills", "won a fight", None),
        ("kills", "won fights", None),
        ("kills", "won a duel", None),
        # The Heatmap's deaths include self-kills and teamkills, which are no fights lost.
        ("deaths", "lost a fight", "Say died or deaths"),
        ("deaths", "lost fights", "Say died or deaths"),
        ("deaths", "won a fight", "The cited result counts deaths"),
        ("kills", "lost a fight", "The cited result counts kills"),
        ("kills", "won 3 fights", "Say rounds, not fights"),
        ("kills", "won round 2 and got a kill", "Remove 'won'"),
        ("kills", "won a fight and the round", "Remove 'the round'"),
        ("kills", "won a fight and round 2", "Remove 'round 2'"),
        ("kills", "won a fight against Kite", "doesn't say who else was there"),
    ],
)
def test_heatmap_fight_wording_gives_kills_or_deaths_over_rounds(runner, three_areas, kind, words, reason):
    player, team, part = ("Fern", "red", "before") if kind == "kills" else ("Wren", "blue", "after")
    result = count_in(runner, "count_kills", kind=kind, player=player, team=team, area="B Site", part=f"{part}_plant")
    (row,) = result.rows
    assert row.count > 0
    text = f"{player} {words} at B Site {part} the plant in {row.count} of {row.out_of} rounds, only a few rounds."
    verdict = check_draft(
        Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)]),
        runner.results,
        question="What happened?",
        open_game_id=GAME_ID,
        coach_team_id="blue",
    )
    if reason is None:
        assert verdict.passed, verdict.problems
    else:
        assert any(problem.rule == 1 and reason in problem.reason for problem in verdict.problems), verdict.problems


@pytest.mark.parametrize(
    ("template", "reason"),
    [
        ("Fern won a fight at B Site before the plant in {count} of {out_of} rounds and the round.", "'the round'"),
        ("Fern won a fight at B Site and the round before the plant in {count} of {out_of} rounds.", "'the round'"),
        ("Fern won a fight, the round too, at B Site before the plant in {count} of {out_of} rounds.", "'the round'"),
        ("Fern won a fight at B Site before the plant in {count} of {out_of} rounds, then the round.", "'the round'"),
        ("Fern won a fight at B Site before the plant in {count} of {out_of} rounds with the round.", "'the round'"),
        ("Fern won a fight at B Site before the plant in {count} of {out_of} rounds. And the round.", "'the round'"),
        ("Fern got a kill at B Site before the plant in {count} of {out_of} rounds and the round.", "'the round'"),
        ("Fern got a kill at B Site before the plant in {count} of {out_of} rounds and both maps.", "'both maps'"),
        ("Fern got a kill at B Site before the plant in {count} of {out_of} rounds and round 2.", "'round 2'"),
        ("Fern got a kill at B Site before the plant in {count} of {out_of} rounds, plus round 2.", "'round 2'"),
        ("Fern won a fight at B Site before the plant in {count} of {out_of} rounds and the 2nd round.", "'2nd round'"),
        (
            "Fern won a fight at B Site before the plant in {count} of {out_of} rounds, plus the 2nd round.",
            "'2nd round'",
        ),
        ("Fern won a fight at B Site before the plant in {count} of {out_of} rounds and the first half.", "'the first"),
        ("Fern won a fight at B Site before the plant in {count} of {out_of} rounds and Ascent.", "'Ascent'"),
        ("Fern won a fight at B Site before the plant in {count} of {out_of} rounds and this game.", "'this game'"),
        ("Fern won a fight at B Site before the plant, {count} of {out_of}, and round 2.", "'round 2'"),
        ("Fern won a fight at B Site before the plant in {count} of {out_of} rounds and, round 2.", "'round 2'"),
        ("Fern won a fight at B Site before the plant in round 2, then this game.", "'this game'"),
        ("Fern won a fight at B Site before the plant in round 2 and Ascent.", "'Ascent'"),
        ("Fern won a fight at B Site before the plant in round 2, this game too.", "'this game'"),
        ("Fern got a kill at B Site before the plant in {count} of {out_of} rounds, in round 2 too.", None),
        ("Fern got a kill at B Site before the plant in {count} of {out_of} rounds, in the second round too.", None),
        (
            "Fern got a kill at B Site before the plant in {count} of {out_of} rounds, including the 2nd round too.",
            None,
        ),
        ("Round 2, Fern also got a kill at B Site before the plant in {count} of {out_of} rounds.", None),
        ("This game, Fern also got a kill at B Site before the plant in {count} of {out_of} rounds.", None),
        ("Fern got a kill at B Site before the plant today too, in {count} of {out_of} rounds.", None),
        ("Fern got a kill at B Site before the plant in {count} of {out_of} rounds, including round 2.", None),
        ("Fern got a kill at B Site before the plant in {count} of {out_of} rounds, the second round.", None),
        ("Fern got a kill at B Site before the plant in {count} of {out_of} rounds this game.", None),
        ("Fern got a kill at B Site before the plant in {count} of {out_of} rounds, round 2.", None),
        ("Fern got a kill at B Site before the plant in {count} of {out_of} rounds of the game.", None),
        ("Fern got a kill at B Site before the plant in {count} of {out_of} rounds over the game.", None),
    ],
)
def test_heatmap_kill_wording_gives_no_round_or_game_won(runner, three_areas, template, reason):
    result = count_in(
        runner, "count_kills", kind="kills", player="Fern", team="red", area="B Site", part="before_plant"
    )
    (row,) = result.rows
    text = template.format(count=row.count, out_of=row.out_of)
    if "{count} of {out_of} rounds" in template:
        text = text.removesuffix(".") + ", only a few rounds."
    verdict = check_draft(
        Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)]),
        runner.results,
        question="What happened?",
        open_game_id=GAME_ID,
        coach_team_id="blue",
    )
    if reason is None:
        assert verdict.passed, (text, verdict.problems)
    else:
        assert any(problem.rule == 1 and f"Remove {reason}" in problem.reason for problem in verdict.problems), (
            text,
            verdict.problems,
        )


@pytest.mark.parametrize(
    "template",
    [
        "Fern got a kill by baiting at B Site before the plant in {count} of {out_of} rounds, only a few rounds.",
        "Fern won a fight by baiting at B Site before the plant in {count} of {out_of} rounds, only a few rounds.",
        # A comma between the result and how it came about.
        "Fern won a fight at B Site before the plant in {count} of {out_of} rounds, by baiting, only a few rounds.",
        "Fern won a fight at B Site before the plant in {count} of {out_of} rounds, including round 2, by baiting, "
        "only a few rounds.",
        # Brackets, dashes, slashes and quotes between them.
        "Fern won a fight at B Site before the plant in {count} of {out_of} rounds \u2014 by baiting, only a few "
        "rounds.",
        "Fern won a fight at B Site before the plant in {count} of {out_of} rounds [by baiting], only a few rounds.",
        "Fern won a fight at B Site before the plant in {count} of {out_of} rounds / by baiting, only a few rounds.",
        'Fern won a fight at B Site before the plant in {count} of {out_of} rounds "by baiting", only a few rounds.',
        "Fern won a fight at B Site before the plant in {count} of {out_of} rounds (round 2) by baiting, only a few "
        "rounds.",
    ],
)
def test_heatmap_kill_wording_gives_no_cause(runner, three_areas, template):
    result = count_in(
        runner, "count_kills", kind="kills", player="Fern", team="red", area="B Site", part="before_plant"
    )
    (row,) = result.rows
    text = template.format(count=row.count, out_of=row.out_of)
    verdict = check_draft(
        Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)]),
        runner.results,
        question="What happened?",
        open_game_id=GAME_ID,
        coach_team_id="blue",
    )
    assert [problem.rule for problem in verdict.problems] == [5], verdict.problems


@pytest.mark.parametrize(
    ("kind", "words", "reason"),
    [
        ("positions", "Kite got a kill", "counts where players were recorded"),
        ("positions", "Kite fought", "counts where players were recorded"),
        ("positions", "Kite won", "counts where players were recorded"),
        ("kills", "Fern died", "counts kills"),
        ("kills", "Fern was killed", "counts kills"),
        ("kills", "Fern were killed", "counts kills"),
        ("kills", "Fern got killed", "counts kills"),
        ("kills", "Fern was also killed", "counts kills"),
        ("kills", "Fern was quickly killed", "counts kills"),
        ("kills", "Fern, killed by Kite, was seen", "counts kills"),
        ("kills", "Fern was recorded", "counts kills"),
        ("kills", "Fern got the first blood kill", "first blood"),
        ("kills", "Fern got the first kill", "first kill"),
        ("kills", "Fern traded a kill", "traded"),
        ("kills", "Fern outduelled Kite", "outduelled"),
        ("kills", "Fern got a headshot kill", "headshot"),
        ("kills", "Fern one-tapped Kite", "one-tapped"),
        ("kills", "Fern won and got a kill", "won"),
        ("deaths", "Wren killed Kite", "counts deaths"),
        ("deaths", "Wren got a kill", "counts deaths"),
        ("deaths", "Wren was recorded", "counts deaths"),
        ("deaths", "Wren was nearly killed", "counts deaths"),
        ("deaths", "Wren was narrowly killed", "counts deaths"),
        ("deaths", "Wren won and died", "won"),
        # A count is about its team or player alone: not who else was there or whom they fought, nor their agents.
        ("kills", "Fern killed Kite", "doesn't say who else was there"),
        ("kills", "Fern got a kill on Wren", "doesn't say who else was there"),
        ("deaths", "Wren was killed by Fern", "doesn't say who else was there"),
        ("positions", "Kite was recorded with Wren", "doesn't say who else was there"),
        ("deaths", "Wren died to opposing players", "doesn't say who else was there"),
        ("deaths", "Wren was killed by someone", "doesn't say who else was there"),
        ("kills", "Fern got a kill with a teammate", "doesn't say who else was there"),
        ("positions", "Kite was recorded with his allies", "doesn't say who else was there"),
        ("kills", "Fern got a kill on Killjoy", "no agent but the one Fern played"),
        ("positions", "Kite was recorded as Sova", "no agent but the one Kite played"),
        ("team deaths", "Cloud9's Killjoy died", "counts Cloud9 as a team, not by agent"),
        # A count of kills doesn't say which weapon was used.
        ("kills", "Fern got an Operator kill", "Use weapon_use for guns"),
        ("kills", "Fern got a kill with the Op", "Use weapon_use for guns"),
        ("kills", "Fern got a kill with a rifle", "Use weapon_use for guns"),
        ("kills", "Fern knifed Kite", "Use weapon_use for guns"),
        ("deaths", "Wren died to a Sheriff", "Use weapon_use for guns"),
        # Not the spike, abilities, or what the players did there.
        ("kills", "Fern planted and got a kill", "not the spike or abilities"),
        ("positions", "Kite planted the spike", "not the spike or abilities"),
        ("positions", "Kite was recorded with the spike", "not the spike or abilities"),
        ("positions", "Kite defused", "not the spike or abilities"),
        ("positions", "Kite smoked", "not the spike or abilities"),
        ("positions", "Kite threw a molly", "not the spike or abilities"),
        ("positions", "Kite held", "not what the players did there"),
        ("positions", "Kite lurked", "not what the players did there"),
        ("team positions", "Cloud9 stacked", "not what the players did there"),
        ("kills", "Fern pushed and got a kill", "not what the players did there"),
    ],
)
def test_checker_rejects_words_outside_the_layer(runner, three_areas, kind, words, reason):
    tool, filters = {
        "positions": ("position_heat", {"player": "Kite", "area": "A Site"}),
        "team positions": ("position_heat", {"area": "A Site"}),
        "kills": ("count_kills", {"kind": "kills", "player": "Fern", "team": "red", "area": "B Site"}),
        "deaths": ("count_kills", {"kind": "deaths", "player": "Wren", "area": "B Site"}),
        "team deaths": ("count_kills", {"kind": "deaths", "area": "B Site"}),
    }[kind]
    result = count_in(runner, tool, **filters)
    (row,) = result.rows
    text = f"{words} in {row.area} in {row.count} of {row.out_of} rounds, only a few rounds."
    verdict = check_draft(
        Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)]),
        runner.results,
        question="What happened?",
        open_game_id=GAME_ID,
        coach_team_id="blue",
    )
    assert any(p.rule == 1 and reason in p.reason for p in verdict.problems)


def test_checker_accepts_the_agent_the_counted_player_played(runner, three_areas, monkeypatch):
    def with_agents(detail, data):
        heat = collect_heat_evidence(detail, data)
        for key, (name, _) in heat.roster.items():
            heat.roster[key] = (name, "Sova" if name == "Kite" else "Killjoy")
        return heat

    monkeypatch.setattr(count, "collect_heat_evidence", with_agents)
    result = count_in(runner, "position_heat", player="Kite", area="A Site")
    (row,) = result.rows
    assert {player.agent for player in result.game_players} == {"Sova", "Killjoy"}

    def claim(words):
        return f"Kite {words} was recorded in A Site in {row.count} of {row.out_of} rounds, only a few rounds."

    assert judge(runner, result, claim("(Sova)"), row.rounds) == set()
    assert judge(runner, result, claim("(Killjoy)"), row.rounds) == {1}


@pytest.mark.parametrize("agents", [("Sova", "Sova"), ("Sova", "Jett"), ("Sova", None)])
def test_an_agent_only_when_the_player_played_it_in_every_game(drill_replay, monkeypatch, agents):
    runner = two_drills(*drill_replay)
    runner.run("check_coverage", team="blue")
    monkeypatch.setattr(count, "places_for_map", lambda _: [MapPlace(name="A Site", x=1000, y=1000)])

    def with_agents(detail, data):
        heat = collect_heat_evidence(detail, data)
        agent = agents[0] if heat.game_id == GAME_ID else agents[1]
        for key, (name, _) in heat.roster.items():
            heat.roster[key] = (name, agent if name == "Kite" else None)
        return heat

    monkeypatch.setattr(count, "collect_heat_evidence", with_agents)
    result = count_in(runner, "position_heat", player="Kite", area="A Site")
    (row,) = result.rows
    assert row.sample.game_count == 2
    # With no agent recorded for Kite in the second game, the count gives no agent across both.
    named = [agent for agent in dict.fromkeys(agents) if agent]
    for agent in named:
        claim = f"Kite ({agent}) was recorded in A Site in {row.count} of {row.out_of} rounds across 2 games."
        # Rule 14 asks for a round set with one side and buy level for any claim across games; it isn't tested here.
        assert (1 in judge(runner, result, claim, row.rounds)) == (agents[0] != agents[1]), claim
    # A count of the open game alone gives the agent Kite played there.
    (game_row,) = next(split.rows for split in result.by_game if split.game.game_id == GAME_ID)
    for agent in named:
        claim = f"Kite ({agent}) was recorded in A Site in {game_row.count} of {game_row.out_of} rounds."
        assert (1 in judge(runner, result, claim, game_row.rounds)) == (agent != agents[0]), claim


def test_a_game_with_no_counted_round_gives_the_count_no_agent(drill_replay, monkeypatch):
    # The second game has no plant, so after the plant only the open game is counted.
    runner = two_drills(*drill_replay, no_plant=True)
    runner.run("check_coverage", team="blue")
    monkeypatch.setattr(count, "places_for_map", lambda _: [MapPlace(name="A Site", x=1000, y=1000)])

    def with_agents(detail, data):
        heat = collect_heat_evidence(detail, data)
        agent = "Sova" if heat.game_id == GAME_ID else "Jett"
        for key, (name, _) in heat.roster.items():
            heat.roster[key] = (name, agent if name == "Kite" else None)
        return heat

    monkeypatch.setattr(count, "collect_heat_evidence", with_agents)
    result = count_in(runner, "position_heat", player="Kite", area="A Site", part="after_plant")
    (row,) = result.rows
    assert row.sample.game_ids == [GAME_ID] and {player.agent for player in row.players} == {"Sova"}
    claim = f"Kite (Sova) was recorded in A Site in {row.count} of {row.out_of} rounds after the plant."
    assert 1 not in judge(runner, result, claim, row.rounds), claim
    claim = claim.replace("Sova", "Jett")
    assert 1 in judge(runner, result, claim, row.rounds), claim


def test_a_game_with_every_round_left_out_of_an_area_is_no_game_of_its_count(drill_replay, monkeypatch):
    runner = two_drills(*drill_replay, unplaced="kite")
    runner.run("check_coverage", team="blue")
    monkeypatch.setattr(count, "places_for_map", lambda _: [MapPlace(name="A Site", x=1000, y=1000)])
    result = count_in(runner, "position_heat", player="Kite", area="A Site")
    (row,) = result.rows
    assert row.sample.game_ids == [GAME_ID] and (row.count, row.out_of) == (3, 3)
    assert {(loss.game_id, loss.reason) for loss in row.left_out} == {(SECOND, "some moments have no recorded place")}
    (second,) = next(split.rows for split in result.by_game if split.game.game_id == SECOND)
    # Nothing could be counted in that game: its counts are missing, not 0.
    assert (second.count, second.out_of, second.area_count, second.total_count, second.area_share) == (
        None,
        0,
        None,
        None,
        None,
    )
    assert row.area_count is None and row.total_count is None and row.area_share is None
    claim = f"Kite was recorded in A Site in {row.count} of {row.out_of} rounds, only a few rounds."
    assert judge(runner, result, claim, row.rounds) == set()


@pytest.mark.parametrize(
    ("unit", "passes"),
    [
        ("recorded moments", False),
        ("moments", False),
        ("positions", False),
        ("places", False),
        ("snapshots", False),
        ("recorded snapshots", False),
        ("round-end snapshots", False),
        ("of the snapshots", False),
        ("snapshots per round", False),
        ("recorded moments every round", False),
        ("rounds per game", True),
        ("rounds", True),
        ("counted rounds", True),
        ("of the rounds", True),
        ("overall", True),
        ("", True),
    ],
)
def test_a_count_is_over_rounds_not_moments(runner, three_areas, unit, passes):
    result = count_in(runner, "position_heat", player="Kite", area="A Site")
    (row,) = result.rows
    claim = f"Kite was recorded in A Site in {row.count} of {row.out_of} {unit}".rstrip() + ", only a few rounds."
    assert (1 not in judge(runner, result, claim, row.rounds)) == passes, claim


def reasons(runner, result, text, rounds):
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=rounds)])
    verdict = check_draft(draft, runner.results, question="What happened?", open_game_id=GAME_ID, coach_team_id="blue")
    return [problem.reason for problem in verdict.problems]


@pytest.mark.parametrize("two_games", [False, True])
def test_another_team_only_as_the_one_faced_the_round_sets_team_too(drill_replay, two_games):
    # The round set is Cloud9's. Team Liquid plays only the open game, so the count is over that game either way.
    runner = two_drills(*drill_replay) if two_games else variant_runner(*drill_replay)
    result = count_in(runner, "count_kills", team="red", kind="kills")
    assert bool(result.by_opponent) == two_games
    row = result.rows[0]
    count = f"in {row.area} in {row.count} of {row.out_of} rounds"
    faced = "Name 'Cloud9' only after 'against' or 'vs'"
    for text in (f"Team Liquid killed Cloud9 {count}.", f"Team Liquid got a kill on Cloud9's side {count}."):
        assert any(faced in reason for reason in reasons(runner, result, text, row.rounds)), text
    for text in (f"Team Liquid got a kill {count} against Cloud9.", f"Team Liquid got a kill against Cloud9 {count}."):
        assert not any(faced in reason for reason in reasons(runner, result, text, row.rounds)), text
    # A team after "against" is the one faced only at the end of its sentence.
    text = f"Team Liquid got a kill {count} against Cloud9, and Cloud9 was recorded there too."
    assert any(faced in reason for reason in reasons(runner, result, text, row.rounds)), text
    # A team the claim doesn't name, too.
    for text in (f"Team Liquid got a kill on the other team {count}.", f"Team Liquid killed an opponent {count}."):
        assert any("only after 'against'" in reason for reason in reasons(runner, result, text, row.rounds)), text
    text = f"Team Liquid got a kill {count} against their opponents."
    assert not any("only after 'against'" in reason for reason in reasons(runner, result, text, row.rounds)), text
    # On Cloud9's own count, Team Liquid too.
    deaths = count_in(runner, "count_kills", kind="deaths")
    row = deaths.rows[0]
    count = f"in {row.area} in {row.count} of {row.out_of} rounds"
    text = f"Cloud9 died to Team Liquid {count}."
    assert any("Name 'Team Liquid' only after" in reason for reason in reasons(runner, deaths, text, row.rounds))
    text = f"Cloud9 died to the other team {count}."
    assert any("only after 'against'" in reason for reason in reasons(runner, deaths, text, row.rounds)), text


def renamed_runner(detail, data, name):
    """The invented game with Team Liquid called by another name."""
    entry = sample_source().entries[GAME_ID]
    blue, red = detail.game.teams
    game = detail.game.model_copy(update={"teams": [blue, red.model_copy(update={"name": name})]})
    listing = Catalog({GAME_ID: replace(entry, game=game)}, [])
    renamed = detail.model_copy(update={"game": game})
    return ToolRunner(CatalogGameSource(listing, lambda _: (renamed, data)), GAME_ID, "blue")


def test_a_team_named_like_a_player_or_like_the_counted_team(drill_replay):
    # The other team is called Kite: "Kite" in a claim on Kite's count is the player.
    runner = renamed_runner(*drill_replay, "Kite")
    result = count_in(runner, "position_heat", player="Kite")
    row = result.rows[0]
    text = f"Kite was recorded in {row.area} in {row.count} of {row.out_of} rounds."
    assert not any("only after 'against'" in reason for reason in reasons(runner, result, text, row.rounds)), text
    # Both teams are called Cloud9: the result names each with its id, and so does the claim.
    runner = renamed_runner(*drill_replay, "Cloud9")
    result = count_in(runner, "count_kills", team="red", kind="kills")
    assert result.team_names == ["Cloud9 (id red)"]
    row = result.rows[0]
    count = f"in {row.area} in {row.count} of {row.out_of} rounds"
    text = f"Cloud9 (id red) killed Cloud9 (id blue) {count}."
    assert any("Name 'Cloud9' only after" in reason for reason in reasons(runner, result, text, row.rounds)), text
    text = f"Cloud9 (id red) got a kill {count}."
    assert not any("only after 'against'" in reason for reason in reasons(runner, result, text, row.rounds)), text


def test_a_count_with_no_area_backs_no_claim(runner, three_areas):
    selected = find_rounds(runner)
    result = runner.run("count_kills", round_set=selected.name, kind="kills")
    assert result.rows == [] and result.sample.round_count == 3
    rounds = [ref for ref in selected.sample.rounds if ref.round_number == 1]
    mention = [RoundMention(game_id=ref.game_id, round_number=ref.round_number) for ref in rounds]
    verdict = check_draft(
        Draft(claims=[Claim(text="Cloud9 got a kill in A Site in round 1.", result=result.name, rounds=mention)]),
        runner.results,
        question="What happened?",
        open_game_id=GAME_ID,
        coach_team_id="blue",
    )
    assert any(p.rule == 1 and "backs no claim" in p.reason for p in verdict.problems)


@pytest.mark.parametrize("area", ["B Wall", "A Drop"])
def test_a_place_name_is_no_word_for_what_happened(runner, monkeypatch, area):
    runner.run("check_coverage", team="blue")
    monkeypatch.setattr(count, "places_for_map", lambda _: [MapPlace(name=area, x=0, y=0)])
    result = count_in(runner, "count_kills", kind="deaths", area=area)
    (row,) = result.rows
    rounds = [ref for ref in row.rounds if ref.round_number == 2]
    assert rounds
    assert judge(runner, result, f"Cloud9 died in {area} in round 2.", rounds) == set()


def test_a_player_or_area_with_no_game_read_leaves_every_round_out(runner, monkeypatch):
    selected = find_rounds(runner)
    monkeypatch.delitem(runner.source.entries, GAME_ID)
    result = runner.run("count_kills", round_set=selected.name, kind="deaths", player="Kite", area="b site")
    assert {(ref.round_number, ref.reason) for ref in result.excluded_rounds} == {
        (number, "game no longer available") for number in (1, 2, 3)
    }
    (row,) = result.rows
    assert (row.names, row.count) == (["Kite", "B Site"], None)
    with pytest.raises(ValueError, match="No area matches"):
        runner.run("count_kills", round_set=selected.name, kind="deaths", area="a made-up place")


def test_weapon_words_leave_round_types_and_lowercase_words_alone():
    for words in (
        "in pistol rounds",
        "on a rifle buy",
        "the ghost of a chance",
        "a classic setup",
        "gun rounds",
        "pistol-round play",
        "a co-op play",
    ):
        assert checker.HEAT_WEAPONS.search(words) is None, words
    for words in (
        "with a pistol",
        "with the Ghost",
        "an Op kill",
        "with the Vandal",
        "a shotgun",
        "a saved-Vandal kill",
        "rifles",
    ):
        assert checker.HEAT_WEAPONS.search(words) is not None, words


@pytest.mark.parametrize(
    ("words", "passes"),
    [
        ("in A sItE", True),
        ("in a site", False),
        ("in A Sites", False),
        ("in A Site beside B SITE", False),
        ("in A Site, a site", True),
        ("in A Site beside b site", False),
        # B Wall is a place on Breeze.
        ("in A Site beside B Wall", False),
    ],
)
def test_checker_uses_one_whole_area_with_a_capital_site_letter(runner, three_areas, words, passes):
    result = count_in(runner, "position_heat", player="Kite", area="A Site")
    (row,) = result.rows
    claim = f"Kite was recorded {words} in {row.count} of {row.out_of} rounds, only a few rounds."
    assert judge(runner, result, claim, row.rounds) == (set() if passes else {1})


@pytest.mark.parametrize(
    ("part", "words", "passes"),
    [
        ("before_plant", "before the plant", True),
        ("before_plant", "before the spike was planted", True),
        ("before_plant", "pre-plant", True),
        ("after_plant", "after the plant", True),
        ("after_plant", "after the spike was planted", True),
        ("after_plant", "once the spike was planted", True),
        ("after_plant", "post-plant", True),
        ("before_plant", "before planting", True),
        ("before_plant", "until the plant", True),
        ("before_plant", "before it was planted", True),
        ("after_plant", "after planting", True),
        ("after_plant", "after the spike plant", True),
        ("after_plant", "following the plant", True),
        (None, "after planting", False),
        ("after_plant", "before the plant", False),
        ("after_plant", "before the plant and after the plant", False),
        ("after_plant", "", False),
        (None, "before the plant", False),
        (None, "early", False),
        (None, "late", False),
        (None, "opening", False),
        (None, "at the start of the round", False),
        (None, "at the end of the round", False),
        (None, "mid-round", False),
        (None, "in the first 30 seconds", False),
        (None, "in the last ten seconds", False),
        (None, "within 30 seconds", False),
        (None, "in the first half of the round", False),
        (None, "in the later part of each round", False),
        (None, "in the first minute", False),
        (None, "in the last seconds", False),
    ],
)
def test_checker_requires_the_matching_round_part_and_rejects_time_bands(runner, three_areas, part, words, passes):
    area = "A Main"
    result = count_in(runner, "position_heat", player="Kite", area=area, part=part)
    (row,) = result.rows
    claim = f"Kite was recorded in {area} in {row.count} of {row.out_of} rounds, {words}, only a few rounds."
    rules = judge(runner, result, claim, row.rounds)
    if passes:
        assert not rules
    else:
        assert 1 in rules


@pytest.mark.parametrize(
    ("tool", "filters", "subject", "unit"),
    [
        ("position_heat", {"player": "Kite"}, "Kite", "recorded moments"),
        ("count_kills", {"team": "red", "kind": "kills"}, "Team Liquid", "kills"),
        ("count_kills", {"kind": "deaths"}, "Cloud9", "deaths"),
    ],
)
def test_checker_accepts_only_the_named_areas_share(runner, three_areas, tool, filters, subject, unit):
    result = count_in(runner, tool, **filters)
    row = next(r for r in result.rows if r.area == "B Site")

    def claim(percent):
        return f"{percent}% of {subject}'s {unit} in {row.out_of} rounds were in B Site, only a few rounds."

    correct = claim(round(row.area_share * 100))
    assert judge(runner, result, correct, row.rounds) == set()
    # The share is of the counted team's or player's own: not of the area's, nor of another team's.
    share = round(row.area_share * 100)
    other_team = "Team Liquid" if subject == "Cloud9" else "Cloud9"
    for words in (
        f"{share}% of the B Site {unit} in {row.out_of} rounds were {subject}'s",
        f"{subject} had {share}% of the team's {unit} in {row.out_of} rounds in B Site",
        f"{share}% of Sentinels' {unit} in {row.out_of} rounds were in B Site",
        f"{share}% of {other_team}'s {unit} in {row.out_of} rounds were in B Site",
        f"For Cloud9, {share}% of its {unit} in {row.out_of} rounds were in B Site, where {subject} was too",
        f"Kite and Cloud9 were in B Site, and {share}% of their {unit} in {row.out_of} rounds were there"
        if subject != "Cloud9"
        else f"Cloud9's Kite had {share}% of his {unit} in {row.out_of} rounds in B Site",
    ):
        if words.startswith("For Cloud9") and subject == "Cloud9":
            continue
        assert 1 in judge(runner, result, f"{words}, only a few rounds.", row.rounds), words
    pronoun = "his" if subject == "Kite" else "their"
    own = f"{subject} had {share}% of {pronoun} {unit} in {row.out_of} rounds in B Site, only a few rounds."
    assert judge(runner, result, own, row.rounds) == set(), own
    # "Their" after the team faced, named or not, is that team's.
    if subject == "Kite":
        text = (
            f"Kite was recorded in B Site in {row.count} of {row.out_of} rounds. On this side of the map, {share}% of "
            f"his {unit} in {row.out_of} rounds were in B Site, only a few rounds."
        )
        assert not any("share of Kite's own" in reason for reason in reasons(runner, result, text, row.rounds)), text
        # Nor is a player's share the whole team's.
        for team in ("For the team", "For the whole team", "Across everyone"):
            text = (
                f"Kite was recorded in B Site in {row.count} of {row.out_of} rounds. {team}, {share}% of its {unit} "
                f"in {row.out_of} rounds were in B Site, only a few rounds."
            )
            assert any("share of Kite's own" in reason for reason in reasons(runner, result, text, row.rounds)), text
        for faced in ("Team Liquid", "the other team"):
            text = (
                f"Kite was recorded in B Site in {row.count} of {row.out_of} rounds against {faced}. {share}% of "
                f"their {unit} in {row.out_of} rounds were in B Site, only a few rounds."
            )
            assert 1 in judge(runner, result, text, row.rounds), text

    assert 1 in judge(runner, result, correct.replace(f"{subject}'s {unit} in ", ""), row.rounds)
    assert 1 in judge(runner, result, claim(99), row.rounds)
    other = next((r for r in result.rows if r.area != row.area and r.area_share != row.area_share), None)
    if other is not None:
        assert 1 in judge(runner, result, claim(round(other.area_share * 100)), row.rounds)


def test_a_player_name_inside_a_word_is_no_owner_of_a_share(drill_replay, three_areas):
    detail, data = drill_replay

    def rename(player):
        return player.model_copy(update={"name": "Red"}) if player.player_id == "fern" else player

    runner = variant_runner(detail, {number: edit_replay(round_, rename) for number, round_ in data.items()})
    runner.run("check_coverage", team="blue")
    result = count_in(runner, "position_heat", player="Kite", area="B Site")
    (row,) = result.rows
    assert "Red" in {player.player_name for player in result.game_players}
    share = round(row.area_share * 100)
    text = (
        f"Kite appeared in B Site in {row.count} of {row.out_of} rounds. {share}% of his recorded moments in "
        f"{row.out_of} rounds were in B Site, only a few rounds."
    )
    assert judge(runner, result, text, row.rounds) == set(), text


def test_an_agent_comes_right_after_the_counted_player(runner, three_areas, monkeypatch):
    def with_agents(detail, data):
        heat = collect_heat_evidence(detail, data)
        for key, (name, _) in heat.roster.items():
            heat.roster[key] = (name, "Sova" if name == "Fern" else "Killjoy")
        return heat

    monkeypatch.setattr(count, "collect_heat_evidence", with_agents)
    result = count_in(runner, "count_kills", kind="kills", team="red", player="Fern", area="B Site")
    (row,) = result.rows
    counted = f"in B Site in {row.count} of {row.out_of} rounds, only a few rounds."
    for words in (
        "Fern (Sova) got a kill",
        "Fern's Sova got a kill",
        "Fern, playing Sova, got a kill",
        "Fern ('Sova') got a kill",
        "Fern (\u201cSova\u201d) got a kill",
    ):
        assert judge(runner, result, f"{words} {counted}", row.rounds) == set(), words
    # Fern played Sova, but a Sova named elsewhere may be another player: the one Fern killed.
    for words in (
        "Fern killed a Sova",
        "Fern (Sova) got a kill on a Sova",
        "A Sova was there when Fern got a kill",
        "Fern (Sova's killer) got a kill",
        "Fern's Sova's killer got a kill",
    ):
        found = reasons(runner, result, f"{words} {counted}", row.rounds)
        assert any("Name 'Sova' right after Fern" in reason for reason in found), words


def test_a_count_of_the_other_team_reads_side_words_as_its_side(runner, three_areas):
    for side, counted_side, other_side in (("attacker", "defense", "attack"), ("defender", "attack", "defense")):
        selected = find_rounds(runner, side=side)
        result = runner.run("count_kills", round_set=selected.name, team="red", kind="kills")
        row = result.rows[0]
        claim = f"Team Liquid got a kill in {row.area} in {row.count} of {row.out_of} rounds on {{}}, only a few."
        # Cloud9's round set, so Team Liquid was on the other side.
        assert 14 not in judge(runner, result, claim.format(counted_side), row.rounds), side
        found = reasons(runner, result, claim.format(other_side), row.rounds)
        assert any(f"so the counted team was on {counted_side}), not 'on {other_side}'" in r for r in found), side
        # Cloud9's own count keeps the round set's side.
        own = runner.run("count_kills", round_set=selected.name, kind="deaths")
        row = own.rows[0]
        claim = f"Cloud9 died in {row.area} in {row.count} of {row.out_of} rounds on {{}}, only a few rounds."
        assert 14 not in judge(runner, own, claim.format(other_side), row.rounds), side
        assert 14 in judge(runner, own, claim.format(counted_side), row.rounds), side


def test_a_player_only_in_a_game_that_couldnt_be_read_is_counted_nowhere(drill_replay, monkeypatch):
    runner = two_drills(*drill_replay, no_kite=True)
    selected = find_rounds(runner)
    # Kite played only in the open game, which can't be read now.
    monkeypatch.delitem(runner.source.entries, GAME_ID)
    result = runner.run("position_heat", round_set=selected.name, player="Kite", area="A Site")
    assert {(ref.game_id, ref.reason) for ref in result.excluded_rounds} == {
        (GAME_ID, "game no longer available"),
        (SECOND, "no player of that name was recorded in this game"),
    }
    (row,) = result.rows
    assert result.sample.round_count == 0 and row.count is None and row.missing["count"]
    # With every game read, a name no game has is an error.
    with pytest.raises(ValueError, match="No player matches"):
        count_in(two_drills(*drill_replay, no_kite=True), "position_heat", player="Nobody")


def test_two_teams_of_one_name_keep_their_own_sides(drill_replay, monkeypatch):
    # Both teams are called Cloud9: the round set is Cloud9 (id blue)'s, so Cloud9 (id red) was on the other side.
    runner = renamed_runner(*drill_replay, "Cloud9")
    runner.run("check_coverage", team="blue")
    monkeypatch.setattr(count, "places_for_map", lambda _: [MapPlace(name="A Site", x=1000, y=1000)])
    selected = find_rounds(runner, side="attacker")
    assert selected.team_label == "Cloud9 (id blue)"
    result = runner.run("position_heat", round_set=selected.name, team="red", player="Fern", area="A Site")
    (row,) = result.rows
    claim = f"Fern was recorded in A Site in {row.count} of {row.out_of} rounds on {{}}, only a few rounds."
    assert 14 not in judge(runner, result, claim.format("defense"), row.rounds)
    assert 14 in judge(runner, result, claim.format("attack"), row.rounds)


def test_a_player_only_in_a_game_with_no_team_read_is_counted_nowhere(drill_replay, monkeypatch):
    runner = two_drills(*drill_replay, no_kite=True)
    selected = find_rounds(runner)
    # Kite's only game can't be read now, and its listing has no teams.
    entry = runner.source.entries[GAME_ID]
    no_teams = replace(entry, game=entry.game.model_copy(update={"teams": []}))
    monkeypatch.setitem(runner.source.entries, GAME_ID, no_teams)
    original = runner.source.read_game

    def read(game_id):
        if game_id == GAME_ID:
            raise OSError("invented read error")
        return original(game_id)

    monkeypatch.setattr(runner.source, "read_game", read)
    result = runner.run("position_heat", round_set=selected.name, player="Kite", area="A Site")
    assert {(ref.game_id, ref.reason) for ref in result.excluded_rounds} == {
        (GAME_ID, "team not recorded"),
        (SECOND, "no player of that name was recorded in this game"),
    }
    assert result.sample.round_count == 0 and result.rows[0].count is None
