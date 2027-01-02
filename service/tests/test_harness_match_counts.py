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
from test_service import starter as starter
from test_service import write_feed

from scouter.catalog import catalog, sample_catalog
from scouter.harness.answer import _Question
from scouter.harness.asked_count import match_question
from scouter.harness.checker import check_draft
from scouter.harness.draft import Claim, Draft
from scouter.harness.model import ModelTimeout
from scouter.harness.runner import ToolRunner
from scouter.harness.sentences import claim_rounds, sentence
from scouter.harness.source import CatalogGameSource
from scouter.heatmap import HeatQuery, collect_heat_evidence, count_heat
from scouter.models import Kill


@pytest.fixture(autouse=True)
def asks_the_model(monkeypatch):
    """Plain code answers most of these questions itself (test_harness_direct.py). Here it can't, so the model does."""
    monkeypatch.setattr(_Question, "count_directly", lambda _: (None, []))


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
            [call("kill_totals", round_set=rs, kind=kind) for rs in ("R3", "R6") for kind in ("kills", "deaths")],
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
    assert len(answer.claims) == (
        3 if len(calls) == 4 else 2 if len(calls) == 2 and text != "Who died the most?" else 1
    )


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


@pytest.mark.parametrize(
    "text,tool,filters",
    [
        ("How many kills did Kite get with the Operator?", "kill_totals", {"kind": "kills", "player": "Kite"}),
        ("How many kills did Kite get after the plant?", "kill_totals", {"kind": "kills", "player": "Kite"}),
        ("How many kills did Kite get on A?", "kill_totals", {"kind": "kills", "player": "Kite"}),
        ("How many kills did Kite get in round 5?", "kill_totals", {"kind": "kills", "player": "Kite"}),
        ("How many kills did Kite get against Juno?", "kill_totals", {"kind": "kills", "player": "Kite"}),
        ("How many kills did Kite get in B Main?", "kill_totals", {"kind": "kills", "player": "Kite"}),
        ("Where do they get the most kills?", "kill_totals", {"kind": "kills"}),
        ("How many rounds did we win on their ecos?", "rounds_won", {}),
        ("How many rounds did they win on our ecos?", "rounds_won", {}),
        ("How many rounds did Cloud9 win on Sentinels' ecos?", "rounds_won", {}),
        ("Who on our team got the most kills on their ecos?", "kill_totals", {"kind": "kills"}),
        ("Who got the most kills on their ecos?", "kill_totals", {"kind": "kills"}),
        ("How many rounds did Quill win?", "rounds_won", {}),
        ("How many kills did we get?", "kill_totals", {"kind": "kills"}),
        ("How many kills did Quill get against Cloud9?", "kill_totals", {"kind": "kills", "player": "Quill"}),
        ("How many deaths did Kite have?", "kill_totals", {"kind": "kills", "player": "Kite"}),
        ("How many kills did Kite get?", "kill_totals", {"kind": "kills"}),
    ],
)
def test_whole_round_count_cannot_answer_the_wrong_question_or_player(text, tool, filters):
    rank = "most" in text
    # The inserted buy sets are theirs first and ours second.
    round_set = (
        "R7"
        if "ecos" in text and "they win" not in text
        else "R10"
        if "ecos" in text
        else "R3"
        if "they" in text
        else "R6"
    )
    model = ScriptedModel([call(tool, round_set=round_set, **filters), *[call("write_answer", rows=["C1.1"])] * 3])
    answer = ask(model, question=text)
    assert not answer.claims
    feedback = model.turns[-1].messages[-1]["content"]
    if tool == "kill_totals" and not rank and text == "How many kills did Kite get?":
        assert "Choose the row for Kite." in feedback
    elif tool == "kill_totals":
        assert "count_kills" in feedback and "weapon_use" in feedback


@pytest.mark.parametrize(
    "question,round_set,tool,filters",
    [
        ("How many rounds did we win this game?", "R6", "rounds_won", {}),
        ("How many defensive rounds did we win?", "R4", "rounds_won", {}),
        ("How many rounds did we win as defenders?", "R4", "rounds_won", {}),
        ("How many attacking rounds did they win?", "R2", "rounds_won", {}),
        ("How many rounds did they win against us?", "R3", "rounds_won", {}),
        (
            "How many kills did Quill normally have this game?",
            "R6",
            "kill_totals",
            {"kind": "kills", "player": "Quill"},
        ),
        ("What was our record on our ecos?", "R10", "rounds_won", {}),
        ("What was Cloud9's record on Cloud9's ecos?", "R10", "rounds_won", {}),
        ("Who on our team got the most kills on our ecos?", "R10", "kill_totals", {"kind": "kills"}),
    ],
)
def test_simple_match_question_variants(question, round_set, tool, filters):
    model = ScriptedModel([call(tool, round_set=round_set, **filters), call("write_answer", rows=["C1.1"])])
    answer = ask(model, question=question)
    assert answer.status == "answered" and len(model.turns) == 2


def test_partial_pistol_win_count_asks_once_and_labels_missing_rounds():
    model = ScriptedModel(
        [
            call("rounds_won", round_set="R9"),
            call("write_answer", rows=["C1.1"]),
            call("write_answer", rows=["C1.1"]),
        ]
    )
    answer = ask(model, question="How many pistol rounds did we win?")
    assert "R10" in model.turns[-1].messages[-1]["content"]
    assert answer.status == "answered" and len(answer.claims) == 1
    assert "This leaves out our attack pistol rounds." in answer.notes


def test_ranking_matches_team_and_rounds_despite_different_round_set_names():
    model = ScriptedModel(
        [
            call("kill_totals", round_set="R6", kind="kills"),
            call("kill_totals", round_set="R6", kind="kills", team="Sentinels"),
            call("write_answer", rows=["C1.1"]),
        ]
    )
    answer = ask(model, question="Who got the most kills?")
    assert answer.status == "answered" and len(model.turns) == 3
    assert len(answer.claims) == 2


@pytest.mark.parametrize("rows", [["C1.1", "C2.1", "C3.1"], ["C1.1", "C3.1"], ["C1.1", "C2.1"], ["C1.1"]])
@pytest.mark.parametrize("again", [{"round_set": "R6", "team": "Sentinels"}, {"round_set": "R3"}])
def test_a_total_counted_twice_is_shown_once_with_the_players_own_team(rows, again):
    # The hosted site showed Juno twice, the first time as counted over Cloud9's rounds.
    other = {"round_set": "R3"} if "team" in again else {"round_set": "R6", "team": "Sentinels"}
    model = ScriptedModel(
        [
            call("kill_totals", round_set="R6", kind="kills"),
            call("kill_totals", kind="kills", **again),
            call("kill_totals", kind="kills", **other),
            call("write_answer", rows=rows),
        ]
    )
    answer = ask(model, question="Who got the most kills?")
    assert answer.status == "answered" and not answer.notes
    assert [(fact.text, fact.counted_over) for fact in answer.claims] == [
        ("Quill got 18 kills over 22 rounds.", "Cloud9"),
        ("Juno got 18 kills over 22 rounds.", "Sentinels"),
    ]


@pytest.mark.parametrize("rows", [["C1.1"], ["C2.1"], ["C2.1", "C3.1"], ["C1.1", "C2.1", "C3.1"]])
def test_a_players_own_count_before_the_ranking_keeps_the_tie(rows):
    model = ScriptedModel(
        [
            call("kill_totals", round_set="R6", kind="kills", player="Quill"),
            call("kill_totals", round_set="R6", kind="kills"),
            call("kill_totals", round_set="R3", kind="kills"),
            call("write_answer", rows=rows),
        ]
    )
    answer = ask(model, question="Who got the most kills?")
    assert [fact.text.split()[0] for fact in answer.claims] == ["Quill", "Juno"]


@pytest.mark.parametrize(
    "sets,rows",
    [
        ([("R9", "Sentinels"), ("R10", "Sentinels")], ["C1.1", "C2.1"]),
        ([("R9", "Sentinels"), ("R10", "Sentinels"), ("R7", None), ("R8", None)], ["C3.1", "C4.1"]),
        ([("R9", "Sentinels"), ("R10", "Sentinels"), ("R7", None), ("R8", None)], ["C1.1", "C2.1", "C3.1", "C4.1"]),
        ([("R7", None), ("R8", None), ("R9", "Sentinels"), ("R10", "Sentinels")], ["C1.1", "C2.1", "C3.1", "C4.1"]),
    ],
)
def test_pistol_totals_name_the_players_own_team(sets, rows):
    counts = [
        call("kill_totals", round_set=name, kind="kills", **({"team": team} if team else {})) for name, team in sets
    ]
    model = ScriptedModel([*counts, *[call("write_answer", rows=rows)] * 2])
    answer = ask(model, question="Who on their team got the most kills on pistol rounds?")
    # Juno got 4 on defense and 1 on attack.
    shown = [(fact.text.split()[2], fact.counted_over) for fact in answer.claims]
    assert sorted(shown) == [("1", "Sentinels on attack, pistol rounds"), ("4", "Sentinels on defense, pistol rounds")]


def test_rounds_won_name_the_winning_teams_own_side():
    model = ScriptedModel([call("rounds_won", round_set="R4", team="Sentinels"), call("write_answer", rows=["C1.1"])])
    answer = ask(model, question="How many rounds did they win on attack?")
    (fact,) = answer.claims
    assert (fact.text, fact.counted_over) == ("Sentinels won 2 of 10 attack rounds.", "Sentinels on attack")


def test_ties_over_the_claim_limit_get_a_note(full_match):
    _, (detail, data) = full_match
    source = CatalogGameSource(sample_catalog(), lambda _: (detail, {n: with_kills(info) for n, info in data.items()}))
    model = ScriptedModel(
        [
            call("kill_totals", round_set="R3", kind="kills"),
            call("kill_totals", round_set="R6", kind="kills"),
            call("write_answer", rows=["C1.1"]),
        ]
    )
    answer = ask(model, question="Who got the most kills?", source=source)
    assert len(answer.claims) == 5
    assert "5 other players are tied with these." in answer.notes


@pytest.mark.parametrize(
    "text,player,expected",
    [
        ("How many kills did Kite get with the Operator?", "Kite", None),
        ("How many kills did Kite get?", None, "Kite"),
    ],
)
def test_timeout_fallback_checks_new_count_and_player_scope(text, player, expected):
    args = {"player": player} if player else {}
    model = ScriptedModel([call("kill_totals", round_set="R6", kind="kills", **args), ModelTimeout()])
    answer = ask(model, question=text)
    assert answer.status == "ran_out"
    assert [fact.text.split()[0] for fact in answer.claims] == ([expected] if expected else [])


def test_ranking_against_us_refuses_our_own_player_row():
    model = ScriptedModel(
        [
            call("kill_totals", round_set="R6", kind="kills"),
            call("write_answer", rows=["C1.1"]),
            call("kill_totals", round_set="R3", kind="kills"),
            call("write_answer", rows=["C2.1"]),
        ]
    )
    answer = ask(model, question="Who got the most kills against us?")
    assert "Choose a row for the team and rounds" in model.turns[2].messages[-1]["content"]
    assert [fact.text for fact in answer.claims] == ["Juno got 18 kills over 22 rounds."]


@pytest.mark.parametrize(
    "question",
    [
        f"How many rounds did {team} win against {whose} {buy}?"
        for team, whose in (("we", "their"), ("we", "Sentinels"), ("we", "Sentinels'"), ("they", "our"))
        for buy in ("ecos", "eco rounds", "full buys", "force buys", "pistols")
    ]
    + [
        "Who got the most kills against their ecos?",
        "Who on our team got the most kills against their full buys?",
        "How many kills did Quill get against their ecos?",
    ],
)
def test_the_other_teams_buys_are_not_read_as_our_own(question):
    teams = {"blue": "Cloud9", "sentinels": "Sentinels"}
    assert match_question(question, teams, "blue", {"Quill": "blue"}) is None


@pytest.mark.parametrize(
    "words", ["on attacking", "on defending", "on defensive", "on offensive", "on the defensive", "in attacking"]
)
def test_a_side_the_harness_cannot_read_is_not_answered_for_the_whole_game(words):
    model = ScriptedModel([call("rounds_won", round_set="R6"), *[call("write_answer", rows=["C1.1"])] * 3])
    assert not ask(model, question=f"How many rounds did we win {words}?").claims


@pytest.mark.parametrize(
    "words,round_set",
    [
        ("on attacking rounds", "R5"),
        ("on defending rounds", "R4"),
        ("on defensive rounds", "R4"),
        ("on offensive rounds", "R5"),
        ("on offense", "R5"),
        ("on defence", "R4"),
    ],
)
def test_named_side_rounds_are_answered_from_that_side(words, round_set):
    model = ScriptedModel([call("rounds_won", round_set=round_set), call("write_answer", rows=["C1.1"])])
    answer = ask(model, question=f"How many rounds did we win {words}?")
    assert answer.status == "answered" and len(model.turns) == 2 and not answer.notes


def test_both_sides_together_are_the_whole_game():
    model = ScriptedModel(
        [
            call("rounds_won", round_set="R4"),
            call("rounds_won", round_set="R5"),
            call("write_answer", rows=["C1.1", "C2.1"]),
        ]
    )
    answer = ask(model, question="How many rounds did we win?")
    assert answer.status == "answered" and len(model.turns) == 3
    assert len(answer.claims) == 2 and not answer.notes


def test_one_side_of_a_whole_game_question_names_the_other_side():
    model = ScriptedModel([call("rounds_won", round_set="R4"), *[call("write_answer", rows=["C1.1"])] * 2])
    answer = ask(model, question="How many rounds did we win?")
    assert "This leaves out our attack rounds." in answer.notes
    assert "This leaves out our rounds." not in answer.notes


def test_kills_without_the_deaths_asked_for_names_the_deaths():
    model = ScriptedModel(
        [
            call("kill_totals", round_set="R6", kind="kills", player="Quill"),
            *[call("write_answer", rows=["C1.1"])] * 2,
        ]
    )
    answer = ask(model, question="How many kills and deaths did Quill have?")
    assert answer.claims and "This leaves out the deaths." in answer.notes
    assert not any("rounds" in note for note in answer.notes)


def test_a_ranking_from_one_players_count_does_not_say_rounds_are_missing():
    model = ScriptedModel(
        [
            call("kill_totals", round_set="R6", kind="kills", player="Quill"),
            *[call("write_answer", rows=["C1.1"])] * 2,
        ]
    )
    answer = ask(model, question="Who on our team got the most kills?")
    assert answer.claims
    assert "This doesn't compare every player over all these rounds." in answer.notes
    assert not any("leaves out" in note for note in answer.notes)


@pytest.mark.parametrize(
    "question,kind,least",
    [
        ("Who got the fewest kills?", "kills", True),
        ("Who died the least?", "deaths", True),
        ("Who got the most kills?", "kills", False),
    ],
)
def test_a_ranking_that_ran_out_of_time_shows_the_right_end(full_match, question, kind, least):
    counts = [call("kill_totals", round_set=name, kind=kind) for name in ("R3", "R6")]
    answer = ask(ScriptedModel([*counts, ModelTimeout()]), question=question)
    runner, _ = full_match
    games = runner.run("find_games", game_id=GAME)
    rows = []
    for team in ("sentinels", "blue"):
        rounds = runner.run("find_rounds", game_set=games.name, team=team)
        rows += runner.run("kill_totals", round_set=rounds.name, kind=kind).rows
    best = (min if least else max)(row.total for row in rows)
    assert answer.status == "ran_out" and answer.claims
    assert {fact.text.split()[0] for fact in answer.claims} == {row.names[0] for row in rows if row.total == best}


def test_a_ranking_that_cannot_be_checked_shows_no_player_after_a_timeout():
    model = ScriptedModel([call("kill_totals", round_set="R6", kind="kills", player="Quill"), ModelTimeout()])
    answer = ask(model, question="Who got the fewest kills?")
    assert answer.status == "ran_out" and not answer.claims


@pytest.mark.parametrize(
    "tool,args", [("count_kills", {"kind": "kills"}), ("economy", {}), ("weapon_use", {"action": "had"})]
)
def test_other_counts_do_not_answer_how_many_rounds_were_won(tool, args):
    model = ScriptedModel([call(tool, round_set="R6", **args), *[call("write_answer", rows=["C1.1"])] * 3])
    answer = ask(model, question="How many rounds did we win?")
    assert not answer.claims
    assert "Use rounds_won." in model.turns[-1].messages[-1]["content"]


def teammates(starter, *, name="Reed", agent="Omen", substitute=False, nameless=False):
    """Fern gets the only kill. A second teammate plays both rounds without a kill."""
    root, feed = starter
    for i in (2, 3, 8, 9):
        players = feed[i]["events"][0]["seriesState"]["games"][0]["teams"][1]["players"]
        players.append(dict(players[0], id="reed", name=name, character={"name": agent}))
        if substitute and i < 8:
            players[0].update(id="starter", name="Starter")
        if nameless:
            del players[0]["name"]
    write_feed(root, feed)
    return CatalogGameSource(catalog(root))


@pytest.mark.parametrize("timeout", [False, True])
@pytest.mark.parametrize("nameless", [False, True])
def test_ranking_includes_unnamed_and_incomplete_teammates(starter, timeout, nameless):
    source = teammates(starter, substitute=not nameless, nameless=nameless)
    wrong = "C1.2" if nameless else "C1.1"
    choices = [ModelTimeout()] if timeout else [call("write_answer", rows=[wrong])] * 3
    model = ScriptedModel([call("kill_totals", round_set="R3", kind="kills"), *choices])
    answer = ask(model, question="Who got the most kills on their team?", source=source, game=GAME_ID)
    if nameless:
        assert len(answer.claims) == 1 and answer.claims[0].text.startswith("The Sage player got 1 kill")
    else:
        assert not answer.claims
        assert any("the player was not recorded" in note for note in answer.notes)


@pytest.mark.parametrize("agent", ["Omen", "Sage"])
@pytest.mark.parametrize("filtered", [False, True])
def test_teammates_who_share_a_name_must_be_told_apart(starter, agent, filtered):
    source = teammates(starter, name="Fern", agent=agent)
    filters = {"player": "reed"} if filtered else {}
    choices = ["C1.1"] if filtered else ["C1.1", "C1.2"]
    model = ScriptedModel(
        [
            call("kill_totals", round_set="R3", kind="kills", **filters),
            *[call("write_answer", rows=choices)] * 3,
        ]
    )
    answer = ask(model, question="How many kills did Fern get?", source=source, game=GAME_ID)
    if agent == "Sage":
        assert not answer.claims
    else:
        assert [claim.text.split(" over")[0] for claim in answer.claims] == (
            ["Fern (Omen) got 0 kills"] if filtered else ["Fern (Sage) got 1 kill", "Fern (Omen) got 0 kills"]
        )


def test_ranking_does_not_skip_a_leader_without_a_unique_name_or_agent(starter):
    source = teammates(starter, nameless=True, agent="Sage")
    model = ScriptedModel([call("kill_totals", round_set="R3", kind="kills"), ModelTimeout()])
    answer = ask(model, question="Who got the most kills on their team?", source=source, game=GAME_ID)
    assert not answer.claims and any("which player" in note for note in answer.notes)


def test_a_comparison_of_both_sides_answers_which_side_won_more():
    model = ScriptedModel(
        [
            call("compare", tool="rounds_won", first="R5", second="R4"),
            call("write_answer", rows=["C1.1", "C2.1"]),
        ]
    )
    answer = ask(model, question="Did we win more rounds on attack or defense?")
    assert [fact.text for fact in answer.claims] == [
        "Cloud9 won 5 of 12 attack rounds.",
        "Cloud9 won 8 of 10 defense rounds.",
    ]
