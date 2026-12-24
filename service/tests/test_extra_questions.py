"""The 219 extra questions of `time_little_homie.py --extra`, asked with a stand-in for the model."""

import json
import sys
from contextlib import nullcontext

import pytest
from extra_games import MATCH, game
from pydantic import TypeAdapter

import time_little_homie as timing
from scouter.harness.model import ModelReply, ModelUnavailable, ToolCall
from scouter.harness.prompt import Asked
from scouter.harness.runner import ToolRunner
from scouter.places import places_for_map
from scouter.store import SnapshotView

EXTRA = timing.load_questions("extra_questions.json")
GAMES = list(dict.fromkeys(case["game"] for case in EXTRA))


class StandIn:
    """Gives up on every question, or fails as `errors` says."""

    def __init__(self, errors=()):
        self.errors = iter(errors)

    def in_use(self):
        return nullcontext()

    def reply(self, messages, tools, *, seconds):
        if error := next(self.errors, None):
            raise error
        return ModelReply(None, [ToolCall("1", "write_answer", '{"cannot_answer": true}')], "No count fits.")


def test_every_extra_question_is_one_the_app_could_send():
    assert len(EXTRA) == len({case["id"] for case in EXTRA}) == 219
    places = {place.name for place in places_for_map("Ascent")}
    asked = [Asked.model_validate(case["asked"]) for case in EXTRA if "note" not in case]
    assert {place for item in asked for place in item.highlighted} <= places
    notes = [TypeAdapter(SnapshotView).validate_python(case["note"]) for case in EXTRA if "note" in case]
    assert len(asked) + len(notes) == 219 and notes
    # The 24 with a known answer are asked on their own.
    assert not {json.dumps(case.get("asked")) for case in EXTRA} & {
        json.dumps({key: case[key] for key in ("question", "highlighted", "view") if case.get(key)})
        for case in timing.load_questions()
    }


@pytest.mark.parametrize("name", GAMES)
def test_every_invented_game_can_be_asked_about(name, capsys):
    case = next(case for case in EXTRA if case["game"] == name and "asked" in case)
    timing.ask_extras([case], StandIn())
    printed = capsys.readouterr().out
    assert f"[1/1] {case['id']} ({name})" in printed and f"Asked {case['asked']['question']}" in printed
    assert "Thought No count fits." in printed and "Extra: 1 no_answer." in printed


def test_a_note_is_printed_and_a_question_that_fails_does_not_end_the_run(capsys):
    note = next(case for case in EXTRA if "note" in case)
    question = next(case for case in EXTRA if case["game"] == "sample")
    timing.ask_extras([question, note, question], StandIn([RuntimeError("Broken.")]))
    printed = capsys.readouterr().out
    assert "Failed: RuntimeError: Broken." in printed and "Written {" in printed
    assert "Extra: 1 failed, 1 note, 1 no_answer." in printed


def test_a_model_that_is_gone_ends_the_run_after_three_questions(capsys):
    question = next(case for case in EXTRA if case["game"] == "sample")
    timing.ask_extras([question] * 5, StandIn([ModelUnavailable("Gone.")] * 5))
    printed = capsys.readouterr().out
    assert "Stopped: the model failed three times in a row." in printed and "Extra: 3 no model." in printed


def test_the_extra_questions_never_go_to_openai(monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", ["time_little_homie.py", "--extra", "--openai", "invented-model"])
    with pytest.raises(SystemExit):
        timing.main()
    assert "--extra is for the local model only" in capsys.readouterr().err


def test_the_damaged_games_are_damaged_as_they_say():
    def rows(name, action):
        source, game_id, team_id = game(name)
        runner = ToolRunner(source, game_id, team_id)
        games = runner.run("find_games", game_id=MATCH)
        rounds = runner.run("find_rounds", game_set=games.name, team=team_id, side="attack")
        result = runner.run("weapon_use", round_set=rounds.name, action=action, gun="Operator", split_by="player")
        return {row.subject: row.count for row in result.rows}, {ref.round_number for ref in result.unlisted}

    kills, unsure = rows("damaged-kills", "kill")
    assert (kills["Kite"], kills["Quill"], unsure) == (1, 1, {4})
    held, unsure = rows("damaged-held", "had")
    assert held["Kite"] == 1 and 8 in unsure
    detail, rounds = game("damaged-times")[0].read_game(MATCH)
    assert rounds[7].times_unusable and detail.rounds[6].clock is not None
