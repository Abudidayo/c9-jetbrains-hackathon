"""The 219 extra questions of `time_little_homie.py --extra`, asked with a stand-in for the model."""

import json
import sys
from contextlib import nullcontext

import pytest
from extra_games import MATCH, game
from pydantic import TypeAdapter

import time_little_homie as timing
from scouter.harness.model import ModelReply, ModelTimeout, ModelUnavailable, ToolCall
from scouter.harness.prompt import Asked
from scouter.harness.runner import ToolRunner
from scouter.places import places_for_map
from scouter.store import SnapshotView

EXTRA = timing.load_questions("extra_questions.json")
GAMES = list(dict.fromkeys(case["game"] for case in EXTRA))
ON_THE_SAMPLE = next(case for case in EXTRA if case["game"] == "sample")
GAVE_UP = '{"cannot_answer": true}'
GIVE_UP = ModelReply(None, [ToolCall("1", "write_answer", GAVE_UP)], "No count fits.")


class StandIn:
    """Sends these replies or errors, then gives up on every question."""

    settings = None

    def __init__(self, replies=()):
        self.replies = iter(replies)

    def in_use(self):
        return nullcontext()

    def stop(self):
        pass

    def reply(self, messages, tools, *, seconds):
        reply = next(self.replies, GIVE_UP)
        if isinstance(reply, Exception):
            raise reply
        return reply


def ask(cases, *replies):
    model = StandIn(replies)
    return timing.ask_each(cases, model, lambda case: timing.ask_extra(case, model))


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
    ((_, status),) = ask([case])
    printed = capsys.readouterr().out
    assert status == "no_answer" and f"[1/1] {case['id']}\n  Game {name}\n" in printed
    assert f"Asked {case['asked']['question']}" in printed and "Thought No count fits." in printed


def test_every_step_is_printed_so_a_poor_answer_can_be_explained(capsys):
    replies = [ModelReply(None, []), ModelReply("Smoke the site.", []), GIVE_UP, ModelTimeout()]
    ask([ON_THE_SAMPLE], *replies)
    printed = capsys.readouterr().out.splitlines()
    steps = [line.strip() for line in printed if line.startswith(("  No ", "  Wrote", "  Tool", "  Result"))]
    assert steps[:4] == ["No tool call", "Wrote Smoke the site.", "No tool call", f"Tool write_answer {GAVE_UP}"]
    assert steps[4].startswith("Result Is there a count that fits?") and steps[5] == "No reply: ModelTimeout"


def test_a_question_that_fails_does_not_end_the_run(capsys):
    note = next(case for case in EXTRA if "note" in case)
    failed, noted, asked = ask([ON_THE_SAMPLE, note, ON_THE_SAMPLE], RuntimeError("Broken."))
    printed = capsys.readouterr().out
    assert failed is None and noted[1] == "note" and asked[1] == "no_answer"
    assert "RuntimeError: Broken." in printed and "Written {" in printed


def test_a_model_that_is_gone_ends_the_run_after_three_questions(capsys):
    gone = [ModelUnavailable("Gone.")] * 2
    assert len(ask([ON_THE_SAMPLE] * 7, *gone, GIVE_UP, GIVE_UP, *gone, *gone)) == 6
    assert "Stopped: the model failed three times in a row." in capsys.readouterr().out


def test_a_run_goes_on_after_the_model_stops_and_is_saved(monkeypatch, tmp_path, capsys):
    class Stops(StandIn):
        def __init__(self):
            # Two replies for each of the first two questions, then the model stops at the first of the 24.
            super().__init__([GIVE_UP] * 4 + [ModelUnavailable("Gone.")])

    questions = {"extra_questions.json": [ON_THE_SAMPLE], "questions.json": timing.load_questions()[:2]}
    monkeypatch.setattr(timing, "load_questions", lambda name="questions.json": questions[name])
    monkeypatch.setattr(timing, "LocalModel", Stops)
    monkeypatch.setattr(timing, "describe_machine", lambda settings: None)
    monkeypatch.setattr(timing, "SAVED", tmp_path)
    monkeypatch.setattr(timing.platform, "system", lambda: "Linux")  # Nothing to keep awake.
    monkeypatch.setattr(sys, "argv", ["time_little_homie.py", "--extra"])
    timing.main()
    printed = capsys.readouterr().out
    assert "0/2 matched." in printed and "Extra: 1 no_answer." in printed
    (saved,) = tmp_path.iterdir()
    assert printed == f"{saved.read_text(encoding='utf-8')}\nAll of this is also in {saved}\n"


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
