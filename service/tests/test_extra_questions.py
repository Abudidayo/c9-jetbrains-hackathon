"""The 219 extra questions of `time_little_homie.py --extra`, asked with a stand-in for the model."""

import io
import json
import re
import sys
from contextlib import nullcontext

import pytest
from extra_games import MATCH, game
from pydantic import TypeAdapter

import time_little_homie as timing
from scouter.harness.answer import MAX_DRAFTS, MAX_TURNS
from scouter.harness.model import ModelReply, ModelTimeout, ModelUnavailable, ToolCall
from scouter.harness.prompt import Asked
from scouter.harness.runner import ToolRunner
from scouter.places import places_for_map
from scouter.store import SnapshotView

EXTRA = timing.load_questions("extra_questions.json")
GAMES = list(dict.fromkeys(case["game"] for case in EXTRA))
ON_THE_SAMPLE = next(case for case in EXTRA if case["game"] == "sample")
A_NOTE = next(case for case in EXTRA if "note" in case)
GAVE_UP = '{"cannot_answer": true}'
GIVE_UP = ModelReply(None, [ToolCall("1", "write_answer", GAVE_UP)], "No count fits.")
BROKEN = ModelReply(None, [], problem="HTTP 500,\nInvented error.")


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


def steps(capsys):
    printed = capsys.readouterr().out.splitlines()
    return [line.strip() for line in printed if line.startswith(("  No ", "  Un", "  Wrote", "  Tool", "  Result"))]


def test_every_step_is_printed_so_a_poor_answer_can_be_explained(capsys):
    ask([ON_THE_SAMPLE], BROKEN, ModelReply("Smoke the site.", []), GIVE_UP, ModelTimeout())
    broken, *wrote, gave_up, sent_back, timed_out = steps(capsys)
    assert broken == "Unreadable reply: HTTP 500, Invented error."
    assert wrote == ["Wrote Smoke the site.", "No tool call"] and gave_up == f"Tool write_answer {GAVE_UP}"
    assert sent_back.startswith("Result Is there a count that fits?") and timed_out == "No reply: ModelTimeout"


def test_the_last_draft_is_printed_with_why_it_was_turned_down(capsys):
    ask([ON_THE_SAMPLE], *[ModelReply(None, [ToolCall("1", "write_answer", '{"rows": ["C99.1"]}')])] * MAX_DRAFTS)
    printed = steps(capsys)
    assert len(printed) == 2 * MAX_DRAFTS and printed[-1].startswith("Result") and "C99" in printed[-1]


def test_a_question_that_fails_does_not_end_the_run(capsys):
    failed, noted, asked = ask([ON_THE_SAMPLE, A_NOTE, ON_THE_SAMPLE], RuntimeError("Broken."))
    printed = capsys.readouterr().out
    assert failed is None and noted[1] == "note" and asked[1] == "no_answer"
    assert "RuntimeError: Broken." in printed and "Written {" in printed


def test_a_question_without_one_readable_reply_has_failed(capsys):
    # Not the model being gone: the server may not be able to read what the model wrote for these.
    *failed, (_, status) = ask([A_NOTE, *[ON_THE_SAMPLE] * 4], *[BROKEN] * (1 + 3 * MAX_TURNS))
    assert failed == [None] * 4 and status == "no_answer"
    printed = capsys.readouterr().out
    assert printed.count("RuntimeError: None of the model's replies could be read.\n") == 4
    # With what the coach would see.
    assert printed.count("  Written {") == 1 and printed.count("0 model replies, status ran_out") == 3


def test_the_last_line_counts_what_was_not_answered():
    counted = timing.summary(["1/4 matched"], [(1.0, True), None], [{}] * 4)
    assert counted == "1/4 matched, 1 failed, 2 not asked. Median 1.00 s, longest 1.00 s."
    assert timing.summary([], [None], [{}]) == "1 failed. None was answered."


def test_a_model_that_is_gone_ends_the_run_after_three_questions(capsys):
    gone = [ModelUnavailable("Gone.")] * 2
    assert len(ask([ON_THE_SAMPLE] * 7, *gone, GIVE_UP, GIVE_UP, *gone, *gone)) == 6
    assert "Stopped: the model failed three times in a row." in capsys.readouterr().out


@pytest.fixture
def whole_run(monkeypatch, tmp_path, capsys):
    """Runs `--extra` on three questions with this stand-in, and gives what it printed after checking the saved copy."""

    def run(model):
        questions = {"extra_questions.json": [ON_THE_SAMPLE], "questions.json": timing.load_questions()[:2]}
        monkeypatch.setattr(timing, "load_questions", lambda name="questions.json": questions[name])
        monkeypatch.setattr(timing, "LocalModel", lambda: model)
        monkeypatch.setattr(timing, "describe_machine", lambda settings: None)
        monkeypatch.setattr(timing, "SAVED", tmp_path)
        monkeypatch.setattr(timing.platform, "system", lambda: "Linux")  # Nothing to keep awake.
        monkeypatch.setattr(sys, "argv", ["time_little_homie.py", "--extra"])
        try:
            timing.main()
        except SystemExit as stopped:
            assert stopped.code == 1
        printed = capsys.readouterr().out
        (saved,) = tmp_path.iterdir()
        assert printed == saved.read_text(encoding="utf-8") and printed.endswith(f"\nAll of this is also in {saved}\n")
        return printed

    return run


def test_a_run_goes_on_after_the_model_stops_and_is_saved(whole_run):
    # The model stops at the first question, and again at the first of the 24. Giving up takes two replies.
    gone = ModelUnavailable("Gone.")
    printed = whole_run(StandIn([gone, GIVE_UP, GIVE_UP, gone]))
    # Asking again takes under a second here, but not on a busy Mac.
    assert re.search(r"Example 1: first failed, second \d+\.\d\d s, matches expected: no and no\.", printed)
    assert "0/2 matched, 1 failed. Median" in printed and "Extra: 1 no_answer. Median" in printed


@pytest.mark.parametrize("error", [ModelUnavailable("Not there."), RuntimeError("Not there.")])
def test_why_a_run_could_not_start_is_saved(whole_run, error):
    class NotThere(StandIn):
        def in_use(self):
            error.add_note("The server's last line.")
            raise error

    printed = whole_run(NotThere())
    assert "Not there." in printed and "The server's last line." in printed and "example-1" not in printed


def test_the_saved_copy_goes_on_when_the_terminal_stops_reading():
    class Closed(io.StringIO):
        def write(self, text):
            raise BrokenPipeError

    saved = io.StringIO()
    print("Kept.", file=timing.Both(saved, Closed()), flush=True)
    assert saved.getvalue() == "Kept.\n"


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
