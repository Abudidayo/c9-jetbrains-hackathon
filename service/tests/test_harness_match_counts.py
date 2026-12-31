"""Whole-round counts and checked answers, with invented games only."""

from collections import Counter
from dataclasses import replace

import pytest
from scripted_model import ScriptedModel, call
from test_harness_answer import GAME, ask
from test_harness_count import find_rounds
from test_harness_find import GAME_ID, variant_runner
from test_harness_spike import drill
from test_harness_weapon import kill

from scouter.catalog import sample_catalog
from scouter.harness.checker import check_draft
from scouter.harness.draft import Claim, Draft
from scouter.harness.runner import ToolRunner
from scouter.harness.sentences import claim_rounds, sentence
from scouter.harness.source import CatalogGameSource
from scouter.heatmap import HeatQuery, collect_heat_evidence, count_heat
from scouter.models import Kill


@pytest.fixture
def full_match():
    source = CatalogGameSource(sample_catalog())
    return ToolRunner(source, GAME, "blue"), source.read_game(GAME)


@pytest.mark.parametrize("team,score", [("blue", 13), ("sentinels", 9)])
def test_round_wins_by_side_match_invented_replay_and_score(full_match, team, score):
    runner, (_, data) = full_match
    games = runner.run("find_games", game_id=GAME)
    totals = []
    for side in ("attacker", "defender"):
        rounds = runner.run("find_rounds", game_set=games.name, team=team, side=side)
        result = runner.run("rounds_won", round_set=rounds.name)
        (row,) = result.rows
        expected = [number for number, info in data.items() if info.sides[team] == side and info.winner == team]
        assert [ref.round_number for ref in row.rounds] == expected
        assert row.count == len(expected)
        assert row.out_of == sum(info.sides[team] == side for info in data.values())
        totals.append(row.count)
    assert sum(totals) == score


@pytest.mark.parametrize("kind", ["kills", "deaths"])
@pytest.mark.parametrize("team", ["blue", "sentinels"])
def test_player_totals_match_replay_events_and_heatmap(full_match, kind, team):
    runner, (detail, data) = full_match
    games = runner.run("find_games", game_id=GAME)
    rounds = runner.run("find_rounds", game_set=games.name, team=team)
    result = runner.run("kill_totals", round_set=rounds.name, kind=kind)
    replay = {}
    for number, info in data.items():
        strikes = Counter()
        for _, event in info.replay():
            if isinstance(event, Kill):
                if kind == "deaths":
                    strikes[event.victim_id] += 1
                elif event.label == "kill":
                    strikes[event.killer_id] += 1
        replay[number] = strikes
    (panel,) = count_heat([collect_heat_evidence(detail, data)], HeatQuery(team_id=team, show=(kind,))).teams
    by_player = {row.player_id: row for row in result.rows}
    assert set(by_player) == {player.player_id for player in panel.players}
    assert [row.total for row in result.rows] == sorted((row.total for row in result.rows), reverse=True)
    for player in panel.players:
        row = by_player[player.player_id]
        layer = getattr(player, kind)
        numbers = [number for number, strikes in replay.items() if strikes[player.player_id]]
        assert [ref.round_number for ref in row.rounds] == numbers
        assert (row.count, row.out_of) == (len(numbers), 22)
        assert row.total == sum(strikes[player.player_id] for strikes in replay.values())
        assert row.total == layer.total + layer.unplaced


def with_kills(info, *kills):
    frame = info.frames[0]
    frames = [replace(frame, action=None) if isinstance(frame.action, Kill) else frame for frame in info.frames]
    frames += [replace(frame, at=event.at, players=[], action=event, reversed_action=False) for event in kills]
    return replace(info, frames=sorted(frames, key=lambda frame: frame.at))


def test_teamkills_and_self_kills_are_deaths_only():
    detail, data = drill()
    info = data[1]
    teamkill = kill(info, label="teamkill").model_copy(update={"killer_id": "fern", "victim_id": "kite"})
    self_kill = kill(info, label="selfkill").model_copy(update={"victim_id": "kite"})
    data[1] = with_kills(info, teamkill, self_kill)
    runner = variant_runner(detail, data)
    rounds = find_rounds(runner, side="attack")
    (kills,) = runner.run("kill_totals", round_set=rounds.name, kind="kills", player="Kite").rows
    (deaths,) = runner.run("kill_totals", round_set=rounds.name, kind="deaths", player="Kite").rows
    assert (kills.total, kills.count, kills.out_of) == (0, 0, 1)
    assert (deaths.total, deaths.count, deaths.out_of) == (2, 1, 1)

    result = runner.run("kill_totals", round_set=rounds.name, kind="kills", player="Kite")
    assert sentence(result.rows[0], result, rounds) == "Kite got 0 kills over 1 attack round. Only a few rounds."


def test_named_player_and_side_cannot_be_replaced_by_other_rows():
    model = ScriptedModel(
        [
            call("kill_totals", round_set="R4", kind="kills", player="Kite"),
            call("kill_totals", round_set="R5", kind="kills", player="Quill"),
            call("kill_totals", round_set="R4", kind="kills", player="Quill"),
            call("write_answer", rows=["C1.1", "C2.1", "C3.1"]),
            call("write_answer", rows=["C3.1"]),
        ]
    )
    answer = ask(model, question="How many kills did Quill get on defense?")
    feedback = model.turns[-1].messages[-1]["content"]
    assert "Count the player named in the question" in feedback and "these rows don't cover them" in feedback
    assert [fact.text for fact in answer.claims] == ["Quill got 7 kills over 10 defense rounds."]


def test_unknown_winner_is_left_out_and_filtered_winners_are_rejected():
    detail, data = drill()
    detail.rounds[0].winner_team_id = None
    runner = variant_runner(detail, data)
    rounds = find_rounds(runner, side="attack")
    result = runner.run("rounds_won", round_set=rounds.name)
    (row,) = result.rows
    assert row.count is None and row.out_of == 0
    assert [(ref.round_number, ref.reason) for ref in result.excluded_rounds] == [(1, "winner not recorded")]
    rounds = find_rounds(runner, winner="team")
    with pytest.raises(ValueError, match="wasn't chosen by who won"):
        runner.run("rounds_won", round_set=rounds.name)


@pytest.mark.parametrize(
    "gap,reason",
    [
        ("end", "round end not recorded"),
        ("killer", "some kills have no recorded player or team"),
    ],
)
def test_incomplete_round_makes_total_unknown_even_with_known_kills(gap, reason):
    detail, data = drill()
    info = data[1]
    if gap == "end":
        data[1] = replace(with_kills(info, kill(info)), ended=False)
    else:
        data[1] = with_kills(info, kill(info), kill(info, pid=" ", seconds=22))
    runner = variant_runner(detail, data)
    rounds = find_rounds(runner, side="attack")
    result = runner.run("kill_totals", round_set=rounds.name, kind="kills", player="Kite")
    (row,) = result.rows
    assert row.total is None and row.missing["total"]
    assert row.left_out[0].reason == reason
    assert sentence(row, result, rounds) is None
    model = ScriptedModel(
        [call("kill_totals", round_set="R5", kind="kills", player="Kite")]
        + [call("write_answer", cannot_answer=True)] * 2
    )
    answer = ask(model, question="How many kills did Kite get on attack?", source=runner.source, game=GAME_ID)
    assert answer.status == "no_answer" and not answer.claims
    assert any("total could not be checked" in note and reason in note for note in answer.notes)


@pytest.mark.parametrize(
    "tool,filters",
    [("rounds_won", {}), ("kill_totals", {"kind": "kills", "player": "Quill"})],
)
def test_checker_requires_exact_sentence_and_rounds(full_match, tool, filters):
    runner, _ = full_match
    runner.run("check_coverage", team="blue", game_id=GAME)
    games = runner.run("find_games", game_id=GAME)
    rounds = runner.run("find_rounds", game_set=games.name, team="blue", side="attack")
    result = runner.run(tool, round_set=rounds.name, **filters)
    (row,) = result.rows
    text = sentence(row, result, rounds)
    correct = Claim(text=text, result=result.name, rounds=claim_rounds(row))

    def passed(claim):
        return check_draft(
            Draft(claims=[claim]), runner.results, question="What happened?", open_game_id=GAME, coach_team_id="blue"
        ).passed

    assert passed(correct)
    for wrong in (
        "Apparently " + text,
        text.removesuffix(".") + " because of early pressure.",
        text.replace("12", "11"),
        text + " That won the game.",
    ):
        assert not passed(correct.model_copy(update={"text": wrong}))
    assert not passed(correct.model_copy(update={"rounds": correct.rounds[1:]}))


def test_rank_retries_missing_team_and_completes_ties():
    model = ScriptedModel(
        [
            call("kill_totals", round_set="R6", kind="kills"),
            call("write_answer", rows=["C1.1"]),
            call("kill_totals", round_set="R3", kind="kills"),
            call("write_answer", rows=["C1.1"]),
        ]
    )
    answer = ask(model, question="Who got the most kills?")
    assert "each team's matching round set" in model.turns[2].messages[-1]["content"]
    assert [fact.text for fact in answer.claims] == [
        "Quill got 18 kills over 22 rounds.",
        "Juno got 18 kills over 22 rounds.",
    ]


def test_rank_retries_incorrect_least_deaths():
    model = ScriptedModel(
        [
            call("kill_totals", round_set="R6", kind="deaths"),
            call("write_answer", rows=["C1.1"]),
            call("write_answer", rows=["C1.5"]),
        ]
    )
    answer = ask(model, question="Who had the fewest deaths on our team?")
    assert "C1.5" in model.turns[2].messages[-1]["content"]
    assert [fact.text for fact in answer.claims] == ["Quill died 11 times over 22 rounds."]


@pytest.mark.parametrize("question", ["Why did we win on defense?", "Who played better?"])
def test_round_causes_and_performance_judgments_never_run_the_model(question):
    model = ScriptedModel([])
    answer = ask(model, question=question)
    assert answer.status == "no_answer" and not answer.claims and not model.turns
