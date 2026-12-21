"""Verify the model's compact count tables against the checker on both invented games."""

import re
from functools import cache

import pytest

from scouter.catalog import sample_catalog
from scouter.harness import tables
from scouter.harness.checker import COUNT_WORDS, check_draft
from scouter.harness.draft import Claim, Draft
from scouter.harness.results import CountResult, RoundMention
from scouter.harness.runner import ToolRunner
from scouter.harness.sentences import claim_rounds, sentence
from scouter.harness.source import CatalogGameSource, read_entry
from scouter.harness.tables import MAX_ROWS, round_ranges, shown_rows, table

GAMES = [
    ("showmatch.1.ascent", "Sentinels"),
    ("practice.1.ascent", "Team Liquid"),
]
SCOPES = [
    {},
    {"side": "attack"},
    {"side": "defense"},
    {"side": "defense", "buy_level": "eco"},
    {"side": "attack", "pistol": True},
]
HABIT = re.compile(r"\b(?:" + "|".join(map(re.escape, COUNT_WORDS)) + r")\b", re.IGNORECASE)


@pytest.fixture(scope="module")
def source():
    return CatalogGameSource(sample_catalog(), reader=cache(read_entry))


@pytest.mark.parametrize("game, opponent", GAMES)
@pytest.mark.parametrize("scope", SCOPES, ids=["all", "attack", "defense", "eco", "pistol"])
def test_count_table_sentences_pass_for_both_teams(source, game, opponent, scope):
    calls = [
        ("economy", {}),
        ("duels", {}),
        ("count_kills", {"kind": "kills", "area": "B Site"}),
        ("weapon_use", {"action": "had"}),
        ("weapon_use", {"action": "kill", "split_by": "player"}),
        ("position_heat", {"area": "B Site", "part": "before_plant"}),
        ("ability_use", {"area": "B Site", "split_by": "facing"}),
    ]
    # Spike needs a side. Check both actions on their own side.
    for team in ("Cloud9", opponent):
        other = opponent if team == "Cloud9" else "Cloud9"
        runner = ToolRunner(source, game, "blue")
        picks = runner.prepare("find_games", game_id=game)
        runner.prepare("check_coverage", game_id=game, team=team)
        rounds = runner.prepare("find_rounds", game_set=picks.name, team=team, **scope)
        context = dict(question="What happened?", open_game_id=game, coach_team_id="blue")
        pair_filters = {}
        if game == GAMES[0][0]:
            pair_filters["ability"] = "Haunt" if team == "Cloud9" else "Recon Bolt"
        selected = [
            *calls,
            ("ability_order", pair_filters),
            ("economy", {"team": other}),
            ("position_heat", {"team": other, "area": "B Site"}),
        ]
        if side := scope.get("side"):
            selected.append(("spike", {"action": "plant" if side == "attack" else "defuse", "split_by": "area"}))
        for tool, args in selected:
            result = runner.run(tool, round_set=rounds.name, **args)
            assert isinstance(result, CountResult)
            # Verify every sentence intended for the capped table before masking any refused sentence.
            ordered = sorted(result.rows, key=lambda row: (row.count is not None, row.count), reverse=True)
            claims = []
            for row in ordered[:MAX_ROWS]:
                text = sentence(row, result, rounds)
                if text is None:
                    assert row.count is None or not row.names
                    continue
                words = text.replace("half buy", "buy").replace("of each other", "")
                assert not HABIT.search(words)
                claims.append(Claim(text=text, result=result.name, rounds=claim_rounds(row)))
            if claims:
                evidence = [item for item in runner.results if not isinstance(item, CountResult) or item is result]
                verdict = check_draft(Draft(claims=claims), evidence, **context)
                assert verdict.passed, (game, team, scope, tool, verdict.problems)


@pytest.mark.parametrize("split", [{}, {"split_by": "area"}, {"split_by": "facing"}])
def test_an_agent_both_teams_played_is_named_with_its_player(source, split):
    # Real teams often pick the same agents, which the invented games don't.
    game = GAMES[0][0]
    runner = ToolRunner(source, game, "blue")
    runner.run("find_games", game_id=game)
    runner.run("check_coverage", game_id=game, team="Sentinels")
    rounds = runner.run("find_rounds", game_set="G1", team="Sentinels", side="defense")
    played = runner.run("ability_use", round_set=rounds.name, **split)
    result = played.model_copy(update={"rows": [row.model_copy(update={"on_both_teams": True}) for row in played.rows]})
    evidence = [*runner.results[:-1], result]
    shown = shown_rows(result, evidence, question="What happened?", open_game_id=game, coach_team_id="blue")
    assert shown and all(item.claim for item in shown), [item.reason for item in shown]
    if not split:
        assert any(item.claim.text.startswith("Killjoy (Juno) used Turret ") for item in shown)


def test_table_caps_rows_and_keeps_the_original_row_numbers(source, monkeypatch):
    game = GAMES[0][0]
    runner = ToolRunner(source, game, "blue")
    runner.run("find_games", game_id=game)
    runner.run("check_coverage", game_id=game, team="Sentinels")
    rounds = runner.run("find_rounds", game_set="G1", team="Sentinels", side="defense")
    result = runner.run("ability_order", round_set=rounds.name)
    assert isinstance(result, CountResult)
    context = dict(question="What happened?", open_game_id=game, coach_team_id="blue")
    shown = shown_rows(result, runner.results, **context)
    assert len(shown) == MAX_ROWS < len(result.rows)
    assert all(item.claim for item in shown)
    expected = sorted(
        enumerate(result.rows, 1), key=lambda pair: (pair[1].count is not None, pair[1].count), reverse=True
    )
    assert [item.key for item in shown] == [f"C1.{index}" for index, _ in expected[:MAX_ROWS]]
    assert f"{len(result.rows) - MAX_ROWS} more rows." in table(result, runner.results, **context)
    original = tables.sentence

    def bad_sentence(row, result, round_set):
        line = original(row, result, round_set)
        return line.replace("12 of 12", "99 of 12") if row is shown[0].row else line

    monkeypatch.setattr(tables, "sentence", bad_sentence)
    hidden, *rest = shown_rows(result, runner.results, **context)
    assert hidden.claim is None and "can't be used in an answer" in hidden.reason
    assert rest == shown[1:]


def test_round_ranges_merge_runs_and_use_singular_for_one():
    def refs(*numbers):
        return [RoundMention(game_id=GAMES[0][0], round_number=number) for number in numbers]

    assert round_ranges(refs()) == "no rounds"
    assert round_ranges(refs(11, 11)) == "round 11"
    assert round_ranges(refs(7, 3, 4, 2, 1, 9, 8)) == "rounds 1-4, 7-9"


@pytest.mark.parametrize(
    "scope,filters,expected,numbers",
    [
        (
            {"side": "attack"},
            {"action": "had", "gun": "Vandal"},
            "Cloud9 had a Vandal at the end of the buy phase in 7 of 12 attack rounds.",
            [3, 4, 5, 6, 7, 9, 12],
        ),
        (
            {"side": "attack", "pistol": True},
            {"action": "had", "player": "Kite", "gun": "Classic"},
            "Kite had a Classic at the end of the buy phase in 1 of 1 attack pistol round. Only a few rounds.",
            [1],
        ),
        (
            {},
            {"action": "kill", "gun": "Vandal", "split_by": "player"},
            "Quill got a kill with a Vandal in 8 of 22 rounds.",
            [3, 4, 6, 7, 9, 12, 17, 21],
        ),
    ],
)
def test_weapon_sentence_and_its_rounds_pass_the_checker(source, scope, filters, expected, numbers):
    game = GAMES[0][0]
    runner = ToolRunner(source, game, "blue")
    games = runner.run("find_games", game_id=game)
    runner.run("check_coverage", game_id=game, team="blue")
    rounds = runner.run("find_rounds", game_set=games.name, team="blue", **scope)
    result = runner.run("weapon_use", round_set=rounds.name, **filters)
    row = result.rows[0]
    text = sentence(row, result, rounds)
    assert text == expected
    refs = claim_rounds(row)
    assert [(ref.game_id, ref.round_number) for ref in refs] == [(game, number) for number in numbers]
    verdict = check_draft(
        Draft(claims=[Claim(text=text, result=result.name, rounds=refs)]),
        runner.results,
        question="What happened?",
        open_game_id=game,
        coach_team_id="blue",
    )
    assert verdict.passed, verdict.problems


def test_weapon_table_asks_for_a_player_or_gun_when_capped(source):
    game = GAMES[0][0]
    runner = ToolRunner(source, game, "blue")
    games = runner.run("find_games", game_id=game)
    runner.run("check_coverage", game_id=game, team="blue")
    rounds = runner.run("find_rounds", game_set=games.name, team="blue")
    result = runner.run("weapon_use", round_set=rounds.name, action="had", split_by="player")
    assert len(result.rows) > MAX_ROWS
    reply = table(result, runner.results, question="What happened?", open_game_id=game, coach_team_id="blue")
    assert f"{len(result.rows) - MAX_ROWS} more rows. Ask for one player or gun to see them." in reply
