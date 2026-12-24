"""Exercise the local model adapter with an invented HTTP server."""

import json
import os
import select
import signal
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from threading import Barrier, Event
from time import monotonic, sleep

import pytest

from scouter.catalog import sample_catalog
from scouter.harness.local_model import LocalModel, LocalModelSettings
from scouter.harness.model import ModelOutOfRoom, ModelReply, ModelTimeout, ModelUnavailable
from scouter.harness.source import CatalogGameSource
from time_little_homie import ask_sample, load_questions

FAKE = Path(__file__).with_name("fake_model_server.py")
OUT_OF_ROOM = {"status": 400, "body": {"error": {"type": "exceed_context_size_error"}}}


class FakeServer:
    def __init__(self, folder):
        self.scenario = folder / "scenario.json"
        self.record = folder / "requests.jsonl"
        model_file = folder / "pretend model.gguf"
        model_file.touch()
        self.settings = LocalModelSettings(
            server_command=[sys.executable, str(FAKE), str(self.scenario), str(self.record)],
            model_file=model_file,
            log_file=folder / "logs/server.log",
            idle_seconds=0.15,
            start_seconds=3,
        )

    def events(self):
        return [json.loads(line) for line in self.record.read_text().splitlines()]

    def starts(self):
        return [event for event in self.events() if "pid" in event]

    def requests(self, path):
        return [event for event in self.events() if event.get("path") == path]


@pytest.fixture
def fake(tmp_path):
    models = []
    server = FakeServer(tmp_path)

    def configure(scenario=None, **overrides):
        server.scenario.write_text(json.dumps(scenario or {}))
        model = LocalModel(replace(server.settings, **overrides))
        models.append(model)
        return model, server

    yield configure
    for model in models:
        model.stop()


def function(name, arguments, call_id=None):
    call = {"type": "function", "function": {"name": name, "arguments": arguments}}
    if call_id is not None:
        call["id"] = call_id
    return call


def chat(*calls, content="", reasoning=None):
    return {
        "body": {
            "choices": [
                {
                    "message": {
                        "role": "assistant",
                        "content": content,
                        "reasoning_content": reasoning,
                        "tool_calls": list(calls),
                    }
                }
            ]
        }
    }


def assert_gone(pid):
    deadline = monotonic() + 4
    while monotonic() < deadline:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return
        sleep(0.02)
    pytest.fail(f"Fake model process {pid} is still running")


def test_loads_and_passes_request_and_reply(fake, monkeypatch):
    # The coach's own llama.cpp settings could log prompts, so they don't reach the server.
    monkeypatch.setenv("LLAMA_ARG_LOG_VERBOSITY", "5")
    reply = chat(
        function("count_kills", '{"kind":"kills"}', "real-id"),
        function("write_answer", {"rows": ["C1.1"]}),
        function("map_areas", {}),
        content="a reply",
        reasoning="model reasoning",
    )
    model, server = fake({"loading": 0.25, "replies": [reply]})
    messages = [{"role": "assistant", "content": None, "reasoning_content": "earlier reasoning"}]
    tools = [{"type": "function", "function": {"name": "write_answer"}}]
    with model.in_use():
        result = model.reply(messages, tools, seconds=1)

    (start,) = server.starts()
    (request,) = server.requests("/v1/chat/completions")
    argv = start["argv"]
    port = argv[argv.index("--port") + 1]
    assert argv == [
        "-m",
        str(server.settings.model_file),
        "--host",
        "127.0.0.1",
        "--port",
        port,
        "-c",
        "16384",
        "--jinja",
        "--offline",
        "--no-ui",
        "-np",
        "1",
        "-ngl",
        "99",
        "--reasoning-effort",
        "low",
        "--no-slots",
    ]
    auth = request["headers"]["Authorization"]
    assert start["has_key"] and auth.startswith("Bearer ")
    assert start["llama_env"] == ["LLAMA_API_KEY"]
    assert auth.removeprefix("Bearer ") not in " ".join(argv)
    assert auth.removeprefix("Bearer ") not in server.settings.log_file.read_text()
    health = server.requests("/health")
    assert health[0]["status"] == 503 and health[-1]["status"] == 200
    assert all("Authorization" not in check["headers"] for check in health)
    assert request["body"] == {
        "messages": messages,
        "tools": tools,
        "tool_choice": "required",
        "temperature": 0,
        "max_tokens": 600,
        "stream": False,
    }
    assert (result.text, result.reasoning) == ("a reply", "model reasoning")
    first, second, third = result.calls
    assert (first.id, first.name, first.arguments) == ("real-id", "count_kills", '{"kind":"kills"}')
    assert second.name == "write_answer" and json.loads(second.arguments) == {"rows": ["C1.1"]}
    assert first.id and second.id and third.id and len({first.id, second.id, third.id}) == 3


def test_reply_errors(fake):
    model, _ = fake(
        {
            "replies": [
                {"status": 500},
                {"body": {"choices": []}},
                chat(),
                OUT_OF_ROOM,
                {"delay": 0.35},
            ]
        }
    )
    with pytest.raises(ModelUnavailable):
        model.reply([], [], seconds=1)
    with model.in_use():
        unreadable = [model.reply([], [], seconds=1) for _ in range(3)]
        assert unreadable == [ModelReply(None, [])] * 3
        # What the server sent, for whoever runs the model. The third was sound but empty.
        assert [reply.problem for reply in unreadable] == ["HTTP 500, {}", 'HTTP 200, {"choices": []}', None]
        with pytest.raises(ModelOutOfRoom):
            model.reply([], [], seconds=1)
        with pytest.raises(ModelTimeout):
            model.reply([], [], seconds=0.1)


@pytest.mark.parametrize("missing", ["binary", "model"])
def test_missing_installation_does_not_start(fake, tmp_path, missing):
    overrides = (
        {"server_command": str(tmp_path / "missing-server")}
        if missing == "binary"
        else {"model_file": tmp_path / "missing.gguf"}
    )
    model, server = fake(**overrides)
    with (
        pytest.raises(ModelUnavailable, match="isn't installed on this computer|model file is missing") as error,
        model.in_use(),
    ):
        pytest.fail("Started without the installation")
    assert "service/README.md" in str(error.value)
    if missing == "model":
        assert str(overrides["model_file"]) in str(error.value)
    assert not server.record.exists()
    assert not model.settings.log_file.exists()


def test_server_exits_while_starting(fake):
    model, _ = fake({"exit": True})
    with pytest.raises(ModelUnavailable, match="stopped while starting") as error, model.in_use():
        pytest.fail("Started a server that exited")
    # The server's own words go to the service's log with the error, not into its message.
    assert "Could not load pretend model" not in str(error.value)
    assert "Could not load pretend model" in "\n".join(error.value.__notes__)


def test_start_timeout_cleans_up(fake):
    model, server = fake({"loading": 10}, start_seconds=0.7)
    with pytest.raises(ModelUnavailable, match="did not start in time"), model.in_use():
        pytest.fail("Started a server that was never ready")
    (start,) = server.starts()
    assert_gone(start["pid"])


def test_idle_and_explicit_stop(fake):
    model, server = fake({"replies": [chat()]})
    with model.in_use():
        (start,) = server.starts()
        with model.in_use():
            pass
        sleep(2 * model.settings.idle_seconds)
        model.reply([], [], seconds=1)
    assert_gone(start["pid"])
    model.settings.log_file.write_text("old log")
    with model.in_use():
        model.reply([], [], seconds=1)
        original, restarted = server.starts()
        assert original["argv"] != restarted["argv"]
        first, second = server.requests("/v1/chat/completions")
        assert first["headers"]["Authorization"] != second["headers"]["Authorization"]
        assert "old log" not in model.settings.log_file.read_text()
        model.stop()
        model.stop()
        assert_gone(restarted["pid"])


def test_a_server_left_by_a_killed_guard_is_stopped(fake):
    # Force-quitting the guard alone leaves its server running until the next question or stop.
    model, server = fake()
    with model.in_use():
        (start,) = server.starts()
        guard = model._guard
        guard.kill()
        guard.wait(timeout=3)
    with model.in_use():
        assert_gone(start["pid"])
        assert len(server.starts()) == 2


def test_a_finished_guard_is_collected_only_after_its_group_is_stopped(fake, monkeypatch):
    # The guard's ID names its process group. Collected first, it could pass to another program, whose group would
    # then be stopped instead.
    model, server = fake()
    waiting = []
    stop_group = os.killpg

    def killpg(group, sig):
        waiting.append(os.waitid(os.P_PID, group, os.WEXITED | os.WNOHANG | os.WNOWAIT) is not None)
        stop_group(group, sig)

    monkeypatch.setattr(os, "killpg", killpg)
    with model.in_use():
        (start,) = server.starts()
        guard = model._guard
        os.kill(guard.pid, signal.SIGKILL)
        deadline = monotonic() + 3
        while os.waitid(os.P_PID, guard.pid, os.WEXITED | os.WNOHANG | os.WNOWAIT) is None and monotonic() < deadline:
            sleep(0.02)
        model.settings.log_file.write_text("Pretend last words.")
        with pytest.raises(ModelUnavailable) as error:
            model.reply([], [], seconds=1)
        assert error.value.__notes__ == ["Pretend last words."]
        # The reply stopped the server left behind, and only then collected the guard.
        assert waiting == [True]
        assert guard.returncode is not None
        assert_gone(start["pid"])
    with model.in_use():
        assert len(server.starts()) == 2


def test_a_reply_that_loses_its_server_starts_a_new_one_for_the_next_question(fake):
    # Without this, a question asked again at once got the same error until the guard noticed.
    model, server = fake({"replies": [{"drop": True}]})
    with model.in_use(), pytest.raises(ModelUnavailable) as error:
        model.reply([], [], seconds=1)
    # Its last words are kept, since the next start empties the server's log.
    assert "Lost the pretend reply." in "\n".join(error.value.__notes__) and "Lost" not in str(error.value)
    with model.in_use():
        assert len(server.starts()) == 2


def test_a_reply_waits_no_longer_than_its_time_while_the_server_starts(fake):
    model, server = fake({"loading": 2})
    loaded = Event()

    def other_question():
        with model.in_use():
            loaded.set()

    with ThreadPoolExecutor(max_workers=1) as pool:
        starting = pool.submit(other_question)
        deadline = monotonic() + 3
        while not (server.record.exists() and server.starts()) and monotonic() < deadline:
            sleep(0.02)
        assert server.starts(), "The other question did not start the server"
        began = monotonic()
        with pytest.raises(ModelTimeout):
            model.reply([], [], seconds=0.3)
        assert monotonic() - began < 1 and not loaded.is_set()
        starting.result(timeout=5)


def test_starts_from_any_working_folder(fake, tmp_path, monkeypatch):
    model, server = fake()
    monkeypatch.chdir(tmp_path)
    with model.in_use():
        (start,) = server.starts()
    model.stop()
    assert_gone(start["pid"])


def test_overlapping_questions_share_one_server(fake):
    model, server = fake()
    both_inside = Barrier(2, timeout=4)

    def ask():
        with model.in_use():
            both_inside.wait()

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.submit(ask), pool.submit(ask)
        first.result(timeout=5)
        second.result(timeout=5)
    assert len(server.starts()) == 1


def test_killing_service_stops_server(fake):
    model, server = fake()
    script = """
from pathlib import Path
import sys
from threading import Event
from scouter.harness.local_model import LocalModel, LocalModelSettings

model = LocalModel(LocalModelSettings(
    server_command=sys.argv[4:], model_file=Path(sys.argv[1]), log_file=Path(sys.argv[2]), start_seconds=4,
))
with model.in_use():
    import json
    print(json.loads(Path(sys.argv[3]).read_text().splitlines()[0])["pid"], flush=True)
    Event().wait()
"""
    with subprocess.Popen(
        [
            sys.executable,
            "-c",
            script,
            str(model.settings.model_file),
            str(model.settings.log_file),
            str(server.record),
            *model.settings.command,
        ],
        stdout=subprocess.PIPE,
        text=True,
    ) as child:
        try:
            assert select.select([child.stdout], [], [], 5)[0], "Child did not report the server pid"
            pid = int(child.stdout.readline())
            child.send_signal(signal.SIGKILL)
            assert child.wait(timeout=3) == -signal.SIGKILL
            assert_gone(pid)
        finally:
            if child.poll() is None:
                child.kill()
                child.wait(timeout=3)


@pytest.mark.parametrize("runs_out", [False, True])
def test_answer_question_through_local_model(fake, runs_out):
    case = next(case for case in load_questions() if case["id"] == "kills-by-place")
    (count,) = case["expected_calls"]
    draft = case["drafts"][0]
    replies = [chat(function(count["tool"], count["arguments"]))]
    if runs_out:
        replies.extend([chat(function("write_answer", {"rows": [draft["rows"][0], "C9.1"]})), OUT_OF_ROOM])
    else:
        replies.append(chat(function("write_answer", draft)))
    model, _ = fake({"replies": replies})
    with model.in_use():
        answer = ask_sample(case, model, CatalogGameSource(sample_catalog()))
    expected = case["expected_answer"]
    assert answer.status == ("ran_out" if runs_out else expected["status"])
    assert [fact.text for fact in answer.claims] == (expected["facts"][:1] if runs_out else expected["facts"])
