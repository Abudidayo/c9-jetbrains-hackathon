import pytest
from test_harness_count import SECOND, by_buy, two_game_runner
from test_harness_find import GAME_ID, EditedRound, variant_runner
from test_harness_runner import Clock
from test_harness_spike import drill, edit, spike

from scouter.catalog import Catalog
from scouter.harness import runner as runner_module
from scouter.harness.checker import check_draft
from scouter.harness.draft import Claim, Draft
from scouter.harness.runner import LimitReached, ToolRunner
from scouter.harness.source import CatalogGameSource, sample_source
from scouter.models import Cast


def round_sets(runner, *, first=None, second=None):
    games = runner.run("find_games")
    return tuple(
        runner.run("find_rounds", game_set=games.name, **{"team": "blue", **(filters or {})})
        for filters in (first, second)
    )


@pytest.mark.parametrize(
    "tool,filters",
    [
        ("economy", None),
        ("duels", {"player": "kite"}),
        ("count_kills", {"kind": "kills"}),
        ("position_heat", {"part": "before_plant"}),
        ("ability_use", {"split_by": "area"}),
        ("ability_order", {"within_seconds": 7}),
        ("spike", {"action": "plant"}),
    ],
)
def test_compare_counts_are_the_same_as_direct_counts(tool, filters):
    runner = ToolRunner(sample_source(), GAME_ID, "blue")
    first, second = round_sets(runner, first={"side": "attack"}, second={"side": "attack", "pistol": True})
    before = runner.results
    calls = runner._calls
    comparison = runner.run("compare", tool=tool, first=first.name, second=second.name, filters=filters)
    assert runner._calls == calls + 1
    assert runner.results == (*before, comparison.first, comparison.second, comparison)
    assert (comparison.name, comparison.measure, comparison.opens_in) == ("X1", tool, "chat")
    assert comparison.filters == (filters or {})
    assert comparison.shared_rounds == second.rounds
    dumped = comparison.model_dump()
    for side, rounds, name in (("first", first, "C1"), ("second", second, "C2")):
        counted = getattr(comparison, side)
        direct = runner.run(tool, round_set=rounds.name, **(filters or {}))
        assert counted.name == name
        assert dumped[side] == direct.model_copy(update={"name": name}).model_dump()
        assert type(counted) is type(direct)


def test_rows_only_one_side_has_keep_their_order_and_explain_the_missing_count():
    detail, data = drill()
    data[1] = edit(data[1], spike(data[1], position="B Site"))
    data[2] = edit(data[2], spike(data[2], player="fern", position="A Site"))
    runner = variant_runner(detail, data)
    first, second = round_sets(runner, first={"side": "attack"}, second={"team": "Team Liquid", "side": "attack"})
    result = runner.run(
        "compare", tool="spike", first=first.name, second=second.name, filters={"action": "plant", "split_by": "area"}
    )
    assert result.shared_rounds == []
    assert [row.label for row in result.rows] == [
        f"planted the spike at {row.area}" for count in (result.first, result.second) for row in count.rows
    ]
    left, right = result.rows
    assert left.first is not None and right.second is not None
    assert (left.first.count, left.first.out_of, left.first.games) == (1, 1, 1)
    assert (right.second.count, right.second.out_of, right.second.games) == (1, 1, 1)
    assert left.second is None and "filters" in left.missing["second"]
    assert right.first is None and "filters" in right.missing["first"]


def test_two_teams_pair_by_buy_level_and_drop_the_team_from_labels():
    runner = ToolRunner(sample_source(), GAME_ID, "blue")
    first, second = round_sets(runner, second={"team": "Team Liquid"})
    result = runner.run("compare", tool="economy", first=first.name, second=second.name)
    assert result.shared_rounds == first.rounds
    assert [row.label for row in result.rows] == [row.buy_level for row in result.first.rows]
    assert all(row.first is not None and row.second is not None for row in result.rows)
    assert {row.team_id for row in result.first.rows} != {row.team_id for row in result.second.rows}


@pytest.mark.parametrize("renamed_game", [GAME_ID, SECOND])
@pytest.mark.parametrize("name", ["New name", None])
def test_duel_rows_pair_by_player_id_after_a_rename(renamed_game, name):
    source = two_game_runner(new_opponent=False).source

    def rename(timeline):
        def renamed(player):
            return player.model_copy(update={"name": name}) if player.player_id == "kite" else player

        return timeline.model_copy(
            update={"players": [renamed(p) for p in timeline.players], "roster": [renamed(p) for p in timeline.roster]}
        )

    def read(entry):
        detail, data = source.read_game(entry.game.id)
        if entry.game.id == renamed_game:
            data = {number: EditedRound(record, rename) for number, record in data.items()}
        return detail, data

    runner = ToolRunner(CatalogGameSource(Catalog(dict(source.entries), []), read), GAME_ID, "blue")
    sets = []
    for game_id in (GAME_ID, SECOND):
        games = runner.run("find_games", game_id=game_id)
        sets.append(runner.run("find_rounds", game_set=games.name, team="blue"))
    result = runner.run(
        "compare", tool="duels", first=sets[0].name, second=sets[1].name, filters={"player": "kite", "against": "fern"}
    )
    assert result.first.rows[0].label != result.second.rows[0].label
    (row,) = result.rows
    named = result.second if name is None and renamed_game == GAME_ID else result.first
    assert row.label == named.rows[0].label
    assert "Unknown player" not in row.label
    assert row.first is not None and row.second is not None


@pytest.mark.parametrize(
    "changes,reason",
    [
        ({"tool": "find_rounds"}, "economy.*duels.*count_kills.*position_heat.*ability_use.*spike.*ability_order"),
        ({"first": "R99"}, "Unknown round set: 'R99'"),
        ({"second": "G1"}, "Unknown round set: 'G1'"),
        ({"second": "R1"}, "two different round sets"),
        ({"filters": {"round_set": "R2"}}, "Filters can't name"),
        ({"filters": {"name": "C99"}}, "Filters can't name"),
        ({"filters": []}, "named values"),
        ({"tool": "count_kills"}, "In R1:.*validation error"),
        ({"tool": "spike", "filters": {"action": "plant"}}, "In R2: Choose a round set of attack rounds"),
        ({"tool": "spike", "filters": {"action": "defuse"}}, "In R1: Choose a round set of defense rounds"),
    ],
)
def test_refused_comparison_does_not_use_result_names(changes, reason):
    runner = ToolRunner(sample_source(), GAME_ID, "blue")
    first, second = round_sets(runner, first={"side": "attack"}, second={"side": "defense"})
    before = runner.results
    arguments = {"tool": "economy", "first": first.name, "second": second.name}
    with pytest.raises(ValueError, match=reason):
        runner.run("compare", **(arguments | changes))
    assert runner.results == before
    comparison = runner.run("compare", **arguments)
    assert (comparison.name, comparison.first.name, comparison.second.name) == ("X1", "C1", "C2")


def test_a_comparison_the_time_runs_out_on_keeps_no_half_of_it():
    clock = Clock()
    runner = ToolRunner(sample_source(), GAME_ID, "blue", clock=clock, seconds=5)
    first, second = round_sets(runner)
    before = runner.results
    prefix, economy = runner._tools["economy"]

    def slow(*args, **filters):
        result = economy(*args, **filters)
        clock.now += 5
        return result

    runner._tools["economy"] = prefix, slow
    with pytest.raises(LimitReached, match="ran out of time") as stopped:
        runner.run("compare", tool="economy", first=first.name, second=second.name)
    assert stopped.value.results == runner.results == before


def test_a_comparison_finished_after_the_deadline_is_kept_as_any_result_is(monkeypatch):
    clock = Clock()
    runner = ToolRunner(sample_source(), GAME_ID, "blue", clock=clock, seconds=5)
    first, second = round_sets(runner)
    compare_counts = runner_module.compare_counts

    def expire(*args):
        comparison = compare_counts(*args)
        clock.now += 5
        return comparison

    monkeypatch.setattr(runner_module, "compare_counts", expire)
    with pytest.raises(LimitReached, match="ran out of time") as stopped:
        runner.run("compare", tool="economy", first=first.name, second=second.name)
    assert [result.name for result in stopped.value.results[-3:]] == ["C1", "C2", "X1"]


def test_two_rows_that_count_the_same_thing_cannot_be_matched():
    runner = ToolRunner(sample_source(), GAME_ID, "blue")
    first, second = round_sets(runner, second={"side": "attack"})
    counts = [runner.run("economy", round_set=rounds.name) for rounds in (first, second)]
    # As when a team's name belongs to two IDs in two games.
    counts[0].rows.append(counts[0].rows[0].model_copy(update={"team_id": "other"}))
    with pytest.raises(ValueError, match="In R1: two rows count .* so they can't be matched"):
        runner_module.compare_counts("X1", *counts, first, second, {})


def test_an_ability_with_no_readable_name_is_not_matched():
    detail, data = drill()

    def nameless(timeline):
        events = [
            event.model_copy(update={"ability_id": " "}) if isinstance(event, Cast) else event
            for event in timeline.events
        ]
        return timeline.model_copy(update={"events": events})

    data = {number: EditedRound(record, nameless) for number, record in data.items()}
    runner = variant_runner(detail, data)
    first, second = round_sets(runner, second={"side": "attack"})
    result = runner.run("compare", tool="ability_use", first=first.name, second=second.name)
    assert any(row.ability is None for row in result.first.rows)
    assert all("unnamed" not in row.label for row in result.rows)


def test_a_player_with_no_recorded_name_is_matched_by_id():
    detail, data = drill()

    def nameless(timeline):
        players = [player.model_copy(update={"name": None}) for player in timeline.players]
        return timeline.model_copy(update={"players": players})

    runner = variant_runner(detail, {number: EditedRound(record, nameless) for number, record in data.items()})
    first, second = round_sets(runner, second={"side": "attack"})
    result = runner.run("compare", tool="duels", first=first.name, second=second.name)
    (row,) = result.rows
    assert row.label == "Unknown player against Unknown player"
    assert (row.first.out_of, row.second.out_of) == tuple(
        count.rows[0].out_of for count in (result.first, result.second)
    )


def test_checker_accepts_and_refuses_the_two_counts_as_it_does_direct_counts():
    runners = [ToolRunner(sample_source(), GAME_ID, "blue") for _ in range(2)]
    sets = []
    for runner in runners:
        runner.run("check_coverage", team="blue")
        sets.append(round_sets(runner, first={"buy_level": "eco"}, second={"side": "defense", "buy_level": "eco"}))
    direct, compared = runners
    counts = [direct.run("economy", round_set=rounds.name) for rounds in sets[0]]
    result = compared.run("compare", tool="economy", first=sets[1][0].name, second=sets[1][1].name)

    def judge(runner, name, text, rounds):
        return check_draft(
            Draft(claims=[Claim(result=name, text=text, rounds=rounds)]),
            runner.results,
            question="How many eco rounds did Cloud9 play?",
            open_game_id=GAME_ID,
            coach_team_id="blue",
        )

    for count in counts:
        row = by_buy(count)["blue", "eco"]
        for claimed in (1, 91):
            text = f"Cloud9 played an eco in {claimed} of 1 eco rounds, round 2, only a few rounds."
            actual = judge(compared, count.name, text, row.rounds)
            assert actual == judge(direct, count.name, text, row.rounds)
            assert actual.passed == (claimed == 1)
    verdict = judge(compared, result.name, text, row.rounds)
    (problem,) = verdict.problems
    assert problem.rule == 12
    assert all(name in problem.reason for name in ("X1", "C1", "C2"))
