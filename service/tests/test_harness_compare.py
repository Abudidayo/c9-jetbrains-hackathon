from dataclasses import replace

import pytest
from test_harness_abilities import _two_games
from test_harness_count import SECOND, by_buy, two_game_runner
from test_harness_find import GAME_ID, EditedRound, variant_runner
from test_harness_runner import Clock
from test_harness_spike import DEFUSE, drill, edit, spike

from scouter.catalog import Catalog, sample_catalog
from scouter.harness import runner as runner_module
from scouter.harness.checker import check_draft
from scouter.harness.draft import Claim, Draft
from scouter.harness.runner import LimitReached, ToolRunner
from scouter.harness.source import CatalogGameSource, sample_source
from scouter.models import Cast, Position
from scouter.places import places_for_map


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
        ("weapon_use", {"action": "had", "split_by": "player"}),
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


def test_shared_rounds_are_the_ones_both_counts_were_taken_over():
    detail, data = drill()
    data[1] = edit(data[1], spike(data[1]), spike(data[1], DEFUSE, player="fern", seconds=60))
    runner = variant_runner(detail, data)
    # Cloud9 defends in round 2, with no plant: both round sets have it, and neither count of defuses does.
    first, second = round_sets(runner, first={"side": "defense"}, second={"side": "defense", "buy_level": "eco"})
    assert [ref.round_number for ref in first.rounds if ref in second.rounds] == [2]
    result = runner.run("compare", tool="spike", first=first.name, second=second.name, filters={"action": "defuse"})
    assert result.first.sample.rounds == result.second.sample.rounds == result.shared_rounds == []
    assert runner.run("compare", tool="economy", first=first.name, second=second.name).shared_rounds == second.rounds


def test_places_of_the_same_name_go_together_on_two_maps():
    runner = _two_games("kite", "Omen", "Bind")
    source, read = runner._find.source, runner._find.source.read_game

    def read_game(game_id):
        detail, data = read(game_id)
        place = next(place for place in places_for_map(detail.game.map) if place.name == "B Site")
        planted = spike(data[1], position=Position(x=place.x, y=place.y))
        return detail, {**data, 1: edit(data[1], planted)}

    source.read_game = read_game
    sets = []
    for game_id in (GAME_ID, SECOND):
        games = runner.run("find_games", game_id=game_id)
        sets.append(runner.run("find_rounds", game_set=games.name, team="blue", side="attack").name)
    filters = {"action": "plant", "split_by": "area"}
    result = runner.run("compare", tool="spike", first=sets[0], second=sets[1], filters=filters)
    (row,) = result.rows
    assert row.label == "Cloud9 planted the spike at B Site"
    assert (row.first.count, row.second.count) == (1, 1)
    assert (result.first.map, result.second.map) == ("Ascent", "Bind")
    assert result.shared_rounds == []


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


ECO = {"side": "defense", "buy_level": "eco"}
FULL = {"side": "defense", "buy_level": "full buy"}


FULL_MATCH = "showmatch.1.ascent"
REMATCH = "showmatch.2.ascent"


def full_match_runner():
    """The full invented match and a copy of it, with another game open."""
    listing = sample_catalog()
    entry = listing.entries[FULL_MATCH]
    copy = replace(entry, game=entry.game.model_copy(update={"id": REMATCH}))
    source = CatalogGameSource(listing)

    def read(entry):
        detail, data = source.read_game(FULL_MATCH if entry.game.id == REMATCH else entry.game.id)
        return detail.model_copy(update={"game": entry.game}), data

    runner = ToolRunner(CatalogGameSource(Catalog({**listing.entries, REMATCH: copy}, []), read), GAME_ID, "blue")
    runner.run("check_coverage", team="blue")
    return runner


def compared_claims(
    first, second, *, compared=True, crossed=None, find=({"game_id": FULL_MATCH},), team=None, open_game=False
):
    """The answer to a question about the full invented match while another game is open: one claim on each of two
    counts of ability uses, and with `open_game` one on the open game's eco. With `crossed` each count is set beside
    the other buy level given for it, not beside the other count. `find` gives the games of each, if not the same."""
    runner = full_match_runner()
    sets = []
    for filters, chosen in zip((first, second), find * 2 if len(find) == 1 else find, strict=True):
        games = runner.run("find_games", **chosen)
        sets.append(runner.run("find_rounds", game_set=games.name, **{"team": "sentinels", **filters}))
    filters = {} if team is None else {"team": team}
    if crossed:
        counts = []
        for rounds, other in zip(sets, crossed, strict=True):
            sides = {"team": rounds.team_id, "side": "attack" if rounds.side == "attacker" else "defense"}
            twin = runner.run("find_rounds", game_set=games.name, **sides, buy_level=other)
            counts.append(runner.run("compare", tool="ability_use", first=rounds.name, second=twin.name).first)
    elif compared:
        result = runner.run("compare", tool="ability_use", first=sets[0].name, second=sets[1].name, filters=filters)
        counts = [result.first, result.second]
    else:
        counts = [runner.run("ability_use", round_set=rounds.name, **filters) for rounds in sets]
    claims = []
    if open_game:
        games = runner.run("find_games", game_id=GAME_ID)
        rounds = runner.run("find_rounds", game_set=games.name, team="blue", **ECO)
        count = runner.run("economy", round_set=rounds.name)
        text = "Cloud9 played an eco in 1 of 1 defense eco rounds, round 2, only a few rounds."
        claims.append((count.name, text, by_buy(count)["blue", "eco"].rounds, ""))
    for count, rounds in zip(counts, (first, second), strict=True):
        row = next(row for row in count.rows if row.count and row.names)
        who, ability = row.names[:2]
        cited = list({ref.game_id: ref for ref in row.rounds}.values())
        across = f" across {len(cited)} games" if len(cited) > 1 else ""
        text = f"{who} used {ability} in {row.count} of {row.out_of} {{rounds}}{across}. Only a few rounds."
        claims.append((count.name, text, cited, f"{rounds['side']} {rounds['buy_level']} rounds"))

    def judge(words=None):
        return check_draft(
            Draft(
                claims=[
                    Claim(result=name, text=text.format(rounds=words or said), rounds=rounds)
                    for name, text, rounds, said in claims
                ]
            ),
            runner.results,
            question="What utility do Sentinels use on eco and full buy rounds?",
            open_game_id=GAME_ID,
            coach_team_id="blue",
        )

    return judge


@pytest.mark.parametrize(
    "find",
    [
        ({"game_id": FULL_MATCH},),
        # Found twice, and once with a game Sentinels didn't play: still the same two games.
        ({}, {"team": "sentinels"}),
    ],
)
def test_two_buy_levels_of_another_game_may_be_put_side_by_side(find):
    judge = compared_claims(ECO, FULL, find=find)
    assert judge().passed, judge().problems
    # Without the buy level the two counts read as if they were over the same rounds.
    verdict = judge("rounds")
    assert [(problem.part, problem.rule) for problem in verdict.problems] == [("claim 1", 14), ("claim 2", 14)]
    assert "eco rounds" in verdict.problems[0].reason


@pytest.mark.parametrize(
    "first,second,options,words",
    [
        (ECO, FULL, {"compared": False}, None),
        (ECO, FULL, {"find": ({"game_id": FULL_MATCH}, {"game_id": REMATCH})}, None),
        ({**ECO, "side": "attack"}, FULL, {}, None),
        ({**ECO, "side": "attack"}, ECO, {}, None),
        # Each count is in a comparison of its own side or team, not in one with the other count.
        ({**ECO, "side": "attack"}, FULL, {"crossed": ("full buy", "eco")}, None),
        (
            {**ECO, "side": "attack", "team": "cloud9"},
            {**FULL, "side": "attack"},
            {"crossed": ("full buy", "eco")},
            None,
        ),
        # Each was set beside the half buys, and not beside the other.
        ({**ECO, "side": "attack"}, {**FULL, "side": "attack"}, {"crossed": ("half buy", "half buy")}, None),
        # The open game's eco rounds, with no full buys of its own to set beside the other game's.
        (ECO, FULL, {"open_game": True}, None),
        # Sentinels bought the levels, so they say nothing about how Cloud9 bought.
        (ECO, FULL, {"team": "cloud9"}, "rounds"),
    ],
)
def test_other_mixes_of_rounds_beyond_the_open_game_are_still_refused(first, second, options, words):
    verdict = compared_claims(first, second, **options)(words)
    assert [(problem.part, problem.rule) for problem in verdict.problems] == [("draft", 14)]


def test_the_buy_counted_does_not_say_which_rounds_it_was_counted_over():
    runner = full_match_runner()
    games = runner.run("find_games", game_id=FULL_MATCH)
    sets = [runner.run("find_rounds", game_set=games.name, team="sentinels", **filters) for filters in (ECO, FULL)]
    result = runner.run("compare", tool="economy", first=sets[0].name, second=sets[1].name)
    counts = [
        (count.name, by_buy(count)["sentinels", level], level, played)
        for count, level, played in (
            (result.first, "eco", "played an eco"),
            (result.second, "full buy", "had a full buy"),
        )
    ]

    def judge(text):
        claims = [
            Claim(
                result=name,
                text=text.format(level=level, played=played, count=f"{row.count} of {row.out_of}")
                + " Only a few rounds.",
                rounds=row.rounds[:1],
            )
            for name, row, level, played in counts
        ]
        return check_draft(
            Draft(claims=claims),
            runner.results,
            question="What do Sentinels buy?",
            open_game_id=GAME_ID,
            coach_team_id="blue",
        )

    for text in (
        "On defense {level} rounds, Sentinels {played} in {count} rounds.",
        "Sentinels {played} in {count} {level} rounds.",
    ):
        assert judge(text).passed, judge(text).problems
    verdict = judge("Sentinels {played} in {count} defense rounds.")
    assert [(problem.part, problem.rule) for problem in verdict.problems] == [("claim 1", 14), ("claim 2", 14)]


def test_weapon_rows_pair_by_gun_across_teams():
    runner = ToolRunner(sample_source(), GAME_ID, "blue")
    first, second = round_sets(runner, second={"team": "Team Liquid"})
    result = runner.run(
        "compare",
        tool="weapon_use",
        first=first.name,
        second=second.name,
        filters={"action": "had", "gun": "Operator"},
    )
    (row,) = result.rows
    assert row.label == "had an Operator at the end of the buy phase"
    assert row.first is not None and row.second is not None
    assert (row.first.count, row.second.count) == (0, 0)


def test_weapon_player_rows_stay_separate_across_teams():
    runner = ToolRunner(sample_source(), GAME_ID, "blue")
    first, second = round_sets(runner, second={"team": "Team Liquid"})
    result = runner.run(
        "compare",
        tool="weapon_use",
        first=first.name,
        second=second.name,
        filters={"action": "had", "gun": "Operator", "split_by": "player"},
    )
    left, right = result.rows
    assert left.first is not None and left.second is None
    assert right.first is None and right.second is not None
