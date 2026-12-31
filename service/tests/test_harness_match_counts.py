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


def test_checked_model_rows_stand_after_one_ranking_send_back():
    model = ScriptedModel(
        [
            call("kill_totals", round_set="R6", kind="kills"),
            call("write_answer", rows=["C1.2"]),
            call("write_answer", rows=["C1.2"]),
        ]
    )
    answer = ask(model, question="Who got the most kills on our team?")
    assert "C1.1" in model.turns[-1].messages[-1]["content"]
    assert len(answer.claims) == 1 and answer.claims[0].text.startswith("Orrin ")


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
    assert "R3" in model.turns[2].messages[-1]["content"]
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


@pytest.mark.parametrize(
    "text,tool,round_set,filters",
    [
        ("Where do they get the most kills?", "count_kills", "R3", {"kind": "kills"}),
        ("Where did Sentinels get the most kills on defense?", "count_kills", "R1", {"kind": "kills"}),
        ("Where did we have the most deaths?", "count_kills", "R6", {"kind": "deaths"}),
        ("Which area did they get the most kills in?", "count_kills", "R3", {"kind": "kills"}),
        ("Who did Quill get the most kills against?", "duels", "R6", {"player": "Quill"}),
        ("Who got the most kills in Market?", "count_kills", "R3", {"kind": "kills", "area": "Mid Market"}),
        ("Who got the most kills in post-plants?", "count_kills", "R3", {"kind": "kills", "part": "after_plant"}),
        ("Who gets the most kills when they push B?", "count_kills", "R2", {"kind": "kills"}),
        ("Which side did they get the most kills on?", "count_kills", "R1", {"kind": "kills"}),
        ("In which rounds did we get the most kills?", "count_kills", "R6", {"kind": "kills"}),
        (
            "How many rounds did Quill have a Vandal in the rounds we won?",
            "weapon_use",
            "R8",
            {"action": "had", "gun": "Vandal", "player": "Quill"},
        ),
        (
            "How many rounds did they use Recon Bolt in the rounds they won?",
            "ability_use",
            "R7",
            {"ability": "Recon Bolt"},
        ),
    ],
)
def test_questions_with_other_details_keep_the_existing_count(text, tool, round_set, filters):
    model = ScriptedModel([call(tool, round_set=round_set, **filters), call("write_answer", rows=["C1.1"])])
    answer = ask(model, question=text)
    assert answer.status == "answered" and answer.claims[0].tool == tool
    assert len(model.turns) == 2
    if tool == "weapon_use":
        assert (answer.claims[0].count, answer.claims[0].out_of) == (9, 13)
    elif tool == "ability_use":
        assert (answer.claims[0].count, answer.claims[0].out_of) == (9, 9)


@pytest.mark.parametrize("detail", ["after losing pistol", "after the plant", "with an Operator", "on A"])
def test_whole_match_wins_do_not_answer_a_more_specific_question(detail):
    model = ScriptedModel([call("rounds_won", round_set="R6"), *[call("write_answer", rows=["C1.1"])] * 3])
    answer = ask(model, question=f"How many rounds did we win {detail}?")
    assert not answer.claims


@pytest.mark.parametrize(
    "text,sets",
    [
        ("How many attack rounds did we win?", ["R5"]),
        ("How many of our attack rounds did we win?", ["R5"]),
        ("How many rounds do we win on attack?", ["R5"]),
        ("How many pistol rounds did we win?", ["R9", "R10"]),
        ("How many rounds did we lose on defense?", ["R4"]),
    ],
)
def test_simple_round_win_questions_accept_the_ready_sets(text, sets):
    model = ScriptedModel(
        [
            *(call("rounds_won", round_set=name) for name in sets),
            call("write_answer", rows=[f"C{i}.1" for i in range(1, len(sets) + 1)]),
        ]
    )
    answer = ask(model, question=text)
    assert answer.status == "answered" and len(answer.claims) == len(sets)
    assert len(model.turns) == len(sets) + 1


@pytest.mark.parametrize(
    "text,calls,keys",
    [
        ("Who got the most kills against us?", [call("kill_totals", round_set="R3", kind="kills")], ["C1.1"]),
        (
            "How many kills did Quill get against Sentinels?",
            [call("kill_totals", round_set="R6", kind="kills", player="Quill")],
            ["C1.1"],
        ),
        (
            "Who top fragged?",
            [call("kill_totals", round_set=rs, kind="kills") for rs in ("R3", "R6")],
            ["C1.1"],
        ),
        (
            "Who died the most?",
            [call("kill_totals", round_set=rs, kind="deaths") for rs in ("R3", "R6")],
            ["C1.1"],
        ),
        (
            "Who had the most kills and the most deaths?",
            [call("kill_totals", round_set="R6", kind=kind) for kind in ("kills", "deaths")],
            ["C1.1", "C2.1"],
        ),
        (
            "How many kills and how many deaths did Quill have?",
            [call("kill_totals", round_set="R6", player="Quill", kind=kind) for kind in ("kills", "deaths")],
            ["C1.1", "C2.1"],
        ),
    ],
)
def test_player_questions_keep_the_right_rows_on_the_first_draft(text, calls, keys):
    model = ScriptedModel([*calls, call("write_answer", rows=keys)])
    answer = ask(model, question=text)
    assert answer.status == "answered" and len(model.turns) == len(calls) + 1
    assert len(answer.claims) == (2 if len(calls) == 2 and text != "Who died the most?" else 1)


def test_rank_uses_ready_eco_sets_and_adds_ties():
    model = ScriptedModel(
        [
            *(call("kill_totals", round_set=f"R{i}", kind="kills") for i in range(7, 11)),
            call("write_answer", rows=["C1.1", "C2.1"]),
        ]
    )
    answer = ask(model, question="Who got the most kills on ecos?")
    assert answer.status == "answered" and len(model.turns) == 5
    assert {item.text.split()[0] for item in answer.claims} == {"Baxley", "Kite", "Solace"}
    assert len(answer.claims) == 4


def test_who_died_the_most_adds_a_tied_player_in_the_same_result(full_match):
    _, (detail, data) = full_match
    number, index = next(
        (number, index)
        for number, info in data.items()
        for index, frame in enumerate(info.frames)
        if isinstance(frame.action, Kill) and frame.action.victim_id == "juno" and not frame.reversed_action
    )
    info = data[number]
    frames = list(info.frames)
    frame = frames[index]
    frames[index] = replace(frame, action=frame.action.model_copy(update={"victim_id": "baxley"}))
    data = data | {number: replace(info, frames=frames)}
    source = CatalogGameSource(sample_catalog(), lambda _: (detail, data))
    model = ScriptedModel(
        [
            call("kill_totals", round_set="R3", kind="deaths"),
            call("kill_totals", round_set="R6", kind="deaths"),
            call("write_answer", rows=["C1.1"]),
        ]
    )
    answer = ask(model, question="Who died the most?", source=source)
    assert [item.text for item in answer.claims] == [
        "Juno died 16 times over 22 rounds.",
        "Pell died 16 times over 22 rounds.",
    ]
