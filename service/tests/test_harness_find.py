from dataclasses import replace
from datetime import UTC, date, datetime

import pytest

from scouter.catalog import Catalog
from scouter.economy import economy
from scouter.harness.results import Coverage, GameSet, RoundMention, RoundSet, Sample
from scouter.harness.runner import ToolRunner
from scouter.harness.source import CatalogGameSource, sample_source
from scouter.models import RoundRef

GAME_ID = "practice.1.ascent"


@pytest.fixture
def runner():
    return ToolRunner(sample_source(), GAME_ID, "blue")


def test_find_tools_return_named_evidence(runner):
    coverage = runner.run("check_coverage", team="Cloud9")
    games = runner.run("find_games", team="blue", opponent="TEAM LIQUID", map="  ascent ", date_from="2026-01-01")
    rounds = runner.run("find_rounds", game_set=games.name, team="blue", side="defense", buy_level="eco")
    pistol = runner.run("find_rounds", game_set=games.name, team="blue", pistol=True)
    assert isinstance(coverage, Coverage)
    assert isinstance(games, GameSet)
    assert isinstance(rounds, RoundSet)
    assert (coverage.name, games.name, rounds.name, pistol.name) == ("V1", "G1", "R1", "R2")
    (game,) = games.games
    assert game.label.game_id == GAME_ID
    assert (game.label.team_one, game.label.team_two, game.label.map, game.label.date) == (
        "Cloud9",
        "Team Liquid",
        "Ascent",
        date(2026, 1, 1),
    )
    assert [(p.player_id, p.player_name, p.team_id, p.agent) for p in game.players] == [
        ("kite", "Kite", "blue", "Jett"),
        ("fern", "Fern", "red", "Sage"),
    ]
    assert games.sample.game_ids == [GAME_ID]
    assert games.sample.game_count == 1
    assert games.sample.rounds == game.rounds
    assert games.sample.round_count == 2
    assert rounds.definition == "Cloud9 on defense, buy level eco"
    assert rounds.game_set == "G1"
    assert rounds.rounds == rounds.sample.rounds == [RoundRef(game_id=GAME_ID, round_number=2)]
    assert [r.round_number for r in pistol.rounds] == [1]
    mention = RoundMention(game_id=GAME_ID, round_number=2)
    assert mention.seconds is None and "seconds" in mention.missing


def test_game_order_and_sample_round_deduplication():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    entry = source.entries[GAME_ID]
    games = [
        detail.game,
        detail.game.model_copy(update={"id": "later", "started_at": datetime(2026, 2, 1, tzinfo=UTC)}),
        detail.game.model_copy(update={"id": "earlier", "started_at": datetime(2025, 12, 1, tzinfo=UTC)}),
        detail.game.model_copy(update={"id": "undated", "started_at": None}),
    ]
    listing = Catalog({game.id: replace(entry, game=game) for game in reversed(games)}, [])
    runner = ToolRunner(
        CatalogGameSource(listing, lambda e: (detail.model_copy(update={"game": e.game}), data)), GAME_ID, "blue"
    )
    result = runner.run("find_games")
    assert [row.label.game_id for row in result.games] == [GAME_ID, "later", "earlier", "undated"]
    assert result.sample.round_count == 8
    assert result.sample.game_count == 4
    assert (
        Sample(rounds=[*reversed(result.sample.rounds), result.sample.rounds[0]], game_ids=result.sample.game_ids)
        == result.sample
    )
    assert [row.label.game_id for row in runner.run("find_games", date_to="2026-01-01").games] == [GAME_ID, "earlier"]


@pytest.mark.parametrize("team", ["blue", "red"])
def test_buy_levels_agree_with_economy_for_both_teams(runner, team):
    detail, _ = runner.source.read_game(GAME_ID)
    panel = economy(detail, team_id=team)
    games = runner.run("find_games")
    for kind in panel.kinds:
        result = runner.run("find_rounds", game_set=games.name, team=team, buy_level=kind)
        assert [r.round_number for r in result.rounds] == [buy.round_number for buy in panel.buys if buy.kind == kind]
    non_pistol = runner.run("find_rounds", game_set=games.name, team=team, pistol=False)
    assert [r.round_number for r in non_pistol.rounds] == [
        buy.round_number for buy in panel.buys if buy.kind != "pistol"
    ]


def test_missing_loadout_is_excluded_and_does_not_change_pistol_rule():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    variant = detail.model_copy(deep=True)
    for record in variant.rounds:
        next(team for team in record.teams if team.team_id == "blue").loadout_value = None
    runner = ToolRunner(
        CatalogGameSource(Catalog(dict(source.entries), []), lambda _: (variant, data)), GAME_ID, "blue"
    )
    games = runner.run("find_games")
    eco = runner.run("find_rounds", game_set=games.name, team="blue", buy_level="eco")
    assert eco.rounds == []
    assert [(r.round_number, r.reason) for r in eco.excluded_rounds] == [
        (1, "different buy level"),
        (2, "buy level not recorded"),
    ]
    pistol = runner.run("find_rounds", game_set=games.name, team="blue", pistol=True)
    assert [r.round_number for r in pistol.rounds] == [1]
    coverage = runner.run("check_coverage", team="blue")
    assert (coverage.loadout_value.count, coverage.loadout_value.out_of) == (0, 2)


@pytest.mark.parametrize(("side", "recorded"), [("attack", "attacker"), ("defense", "defender")])
@pytest.mark.parametrize("team", ["blue", "red"])
def test_sides_agree_with_recorded_round_sides(runner, side, recorded, team):
    detail, _ = runner.source.read_game(GAME_ID)
    games = runner.run("find_games")
    filtered = runner.run("find_rounds", game_set=games.name, team=team, side=side)
    expected = [r.number for r in detail.rounds if any(t.team_id == team and t.side == recorded for t in r.teams)]
    assert [r.round_number for r in filtered.rounds] == expected
    coverage = runner.run("check_coverage", team=team, side=side)
    assert coverage.sample.rounds == filtered.rounds


def test_round_winner_end_reason_and_missing_plant_site(runner):
    games = runner.run("find_games")
    opponent_win = runner.run(
        "find_rounds", game_set=games.name, team="blue", winner="opponent", end_reason="Elimination"
    )
    assert [r.round_number for r in opponent_win.rounds] == [2]
    team_win = runner.run("find_rounds", game_set=games.name, team="blue", winner="team", end_reason="explosion")
    assert [r.round_number for r in team_win.rounds] == [1]
    plant = runner.run("find_rounds", game_set=games.name, team="blue", plant_site="B")
    assert plant.rounds == []
    assert [(r.round_number, r.reason) for r in plant.excluded_rounds] == [
        (1, "plant site not recorded"),
        (2, "plant site not recorded"),
    ]


def test_rounds_of_a_team_not_in_the_game_are_left_out(runner):
    games = runner.run("find_games")
    result = runner.run("find_rounds", game_set=games.name, team="Invented Team")
    assert result.rounds == [] and result.sample.game_count == 0
    assert {r.reason for r in result.excluded_rounds} == {"team not found in this game"}
    assert len(result.excluded_rounds) == games.sample.round_count


def test_unusable_round_is_left_out_with_panel_reason():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    variant = {**data, 2: replace(data[2], times_unusable=True)}
    runner = ToolRunner(
        CatalogGameSource(Catalog(dict(source.entries), []), lambda _: (detail, variant)), GAME_ID, "blue"
    )
    games = runner.run("find_games")
    rounds = runner.run("find_rounds", game_set=games.name, team="blue")
    coverage = runner.run("check_coverage", team="blue")
    assert [r.round_number for r in rounds.rounds] == [1]
    assert [(r.round_number, r.reason) for r in rounds.excluded_rounds] == [(2, "round times unusable")]
    assert coverage.excluded_rounds == rounds.excluded_rounds
    assert (coverage.kills.count, coverage.kills.out_of) == (0, 1)


def test_unreadable_round_records_keep_the_game_label_and_reason():
    source = sample_source()

    def unreadable(_entry):
        raise OSError("Invented read failure")

    runner = ToolRunner(CatalogGameSource(Catalog(dict(source.entries), []), unreadable), GAME_ID, "blue")
    games = runner.run("find_games")
    (game,) = games.games
    assert game.label.game_id == GAME_ID
    assert game.players is None and game.rounds is None
    assert game.missing["rounds"] == "The game's round records could not be read."
    rounds = runner.run("find_rounds", game_set=games.name, team="blue")
    coverage = runner.run("check_coverage", team="blue")
    assert rounds.unavailable_games == coverage.unavailable_games
    assert rounds.unavailable_games[0].reason == game.missing["rounds"]
    assert coverage.sample.game_count == 1
    assert coverage.kills.count is None


def test_coverage_counts_and_capabilities(runner):
    result = runner.run(
        "check_coverage", team="Cloud9", map=" ascent ", agents=["add6443a-41bd-e414-f6ad-e58d267f4e95"]
    )
    assert (result.sample.game_count, result.sample.round_count) == (1, 2)
    rows = [result.kills, result.ability_casts, result.positions, result.loadout_value, result.spike_plant]
    assert [(row.count, row.out_of, [r.round_number for r in row.rounds]) for row in rows] == [
        (1, 2, [2]),
        (1, 2, [1]),
        (2, 2, [1, 2]),
        (2, 2, [1, 2]),
        (1, 2, [1]),
    ]
    assert result.does_not_have == [
        "Continuous movement",
        "Where an ability landed",
        "Who could see whom, sound, or comms",
        "Tournament names, map picks and bans",
        "Video",
    ]
    empty = runner.run("check_coverage", team="blue", agents=["Jett", "Sage"])
    assert (empty.sample.game_count, empty.sample.round_count) == (0, 0)
    assert (empty.kills.count, empty.kills.out_of) == (None, 0)
    assert "count" in empty.kills.missing
    assert runner.run("find_games", agents=["Jett", "Sage"]).games == []
    assert runner.run("find_games", team="red", agents=["Jett"]).games == []
    assert runner.run("find_games", team="red", agents=["sage"]).sample.game_count == 1
