"""Ask little homie about invented games through the signed-in service."""

import json
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Event
from unittest.mock import Mock

import pytest
from auth_helpers import signed_in_client
from fastapi.testclient import TestClient
from invented_library import OPEN, write_library
from scripted_model import ScriptedModel, call
from test_library import ADDED, copy_local_game, start

from scouter.app import create_app
from scouter.catalog import SAMPLE
from scouter.harness.answer import UNREADABLE
from scouter.harness.model import HeldModel, ModelReply, ModelUnavailable
from scouter.library import FILE_MISSING

GAME = "showmatch.1.ascent"
ROUTE = f"/games/{GAME}/ask"
CASES = {case["id"]: case for case in json.loads((SAMPLE / "questions.json").read_text())}
CASE = CASES["example-1"]
BODY = {key: CASE[key] for key in ("question", "highlighted", "view")} | {"team_id": "blue"}
GIVE_UP = call("write_answer", cannot_answer=True)


class RouteModel(ScriptedModel):
    def __init__(self, replies=(), *, start_error=None):
        super().__init__(replies)
        self.entries = 0
        self.start_error = start_error

    @contextmanager
    def in_use(self):
        self.entries += 1
        if self.start_error is not None:
            raise self.start_error
        yield


@pytest.fixture
def client_for(tmp_path):
    return lambda model: signed_in_client(tmp_path / "no-local-data", model=model)


def test_ask_returns_checked_facts_and_options(client_for):
    model = RouteModel([*CASE["expected_calls"], *(call("write_answer", **draft) for draft in CASE["drafts"])])
    response = client_for(model).post(ROUTE, json=BODY)

    assert response.status_code == 200
    answer = response.json()
    expected = CASE["expected_answer"]
    assert answer["status"] == expected["status"]
    assert [claim["text"] for claim in answer["claims"]] == expected["facts"]
    assert [option["agent"] for option in answer["options"]] == expected["option_agents"]
    assert model.entries == 1


def test_the_coachs_own_service_asks_again(client_for):
    # Their games can be replaced between two questions.
    replies = [*CASE["expected_calls"], *(call("write_answer", **draft) for draft in CASE["drafts"])]
    model = RouteModel([*replies, *replies])
    client = client_for(model)
    first, second = (client.post(ROUTE, json=BODY).json() for _ in range(2))
    assert first == second
    assert model.entries == 2


def test_ask_reads_other_games_as_far_as_the_coach_chose(tmp_path):
    client = signed_in_client(
        write_library(tmp_path / "games"),
        model=RouteModel([call("economy", round_set="R2"), call("write_answer", rows=["C1.2"])]),
    )
    body = {"question": "How often do they save?", "team_id": "100-thieves", "look": "same_map"}
    answer = client.post(f"/games/{OPEN}/ask", json=body | {"leave_out": ["ex2-paper-1.1.ascent"]}).json()

    assert answer["status"] == "answered"
    read = {item["game"]["game_id"] for item in answer["looked_at"]}
    assert read == {OPEN, "ex2-thieves.1.ascent", "ex2-paper-2.1.ascent"}
    assert client.post(f"/games/{OPEN}/ask", json=body | {"look": "everything"}).status_code == 422


def test_ask_checks_game_and_team_before_using_model(client_for):
    model = RouteModel()
    client = client_for(model)
    for route, body, detail in [
        ("/games/unknown/ask", BODY, "Game not found."),
        (ROUTE, BODY | {"team_id": "unknown"}, "Team not found."),
    ]:
        response = client.post(route, json=body)
        assert response.status_code == 404
        assert response.json() == {"detail": detail}
    assert model.entries == 0


def test_busy_question_rejects_another_without_blocking_game_panels(client_for):
    entered, release = Event(), Event()

    class WaitingModel(RouteModel):
        def reply(self, *args, **kwargs):
            entered.set()
            assert release.wait(timeout=10)
            return super().reply(*args, **kwargs)

    model = WaitingModel([GIVE_UP] * 4)
    client = client_for(model)
    with ThreadPoolExecutor(max_workers=3) as pool:
        first = pool.submit(client.post, ROUTE, json=BODY)
        try:
            assert entered.wait(timeout=10)
            busy = pool.submit(client.post, "/games/practice.1.ascent/ask", json=BODY).result(timeout=5)
            assert busy.status_code == 409
            assert busy.json() == {"detail": "Little homie is still answering the last question."}
            assert pool.submit(client.get, f"/games/{GAME}").result(timeout=5).status_code == 200
            assert model.entries == 1
            assert not first.done()
        finally:
            release.set()
        assert first.result(timeout=10).status_code == 200

    assert client.post(ROUTE, json=BODY).status_code == 200
    assert model.entries == 2


def test_question_of_only_spaces_is_refused_before_the_model(client_for):
    model = RouteModel()
    response = client_for(model).post(ROUTE, json=BODY | {"question": "   "})

    assert response.status_code == 422
    assert model.entries == 0


@pytest.mark.parametrize("during_start", [True, False])
def test_ask_reports_model_unavailable_without_log_notes(client_for, caplog, during_start):
    error = ModelUnavailable("Little homie's model stopped.")
    error.add_note("Invented model server log line.")
    model = RouteModel(start_error=error) if during_start else RouteModel([error])
    response = client_for(model).post(ROUTE, json=BODY)

    assert response.status_code == 503
    assert response.json() == {"detail": str(error)}
    assert str(error) in caplog.text
    assert error.__notes__[0] in caplog.text


def test_removing_added_game_during_question_is_told_to_the_model_not_the_coach_as_an_error(client_for, tmp_path):
    entered, release = Event(), Event()

    class WaitingModel(RouteModel):
        def reply(self, *args, **kwargs):
            if not entered.is_set():
                entered.set()
                assert release.wait(timeout=10)
            return super().reply(*args, **kwargs)

    model = WaitingModel([call("find_rounds", team="Cloud9"), GIVE_UP, GIVE_UP])
    client = client_for(model)
    assert start(client, copy_local_game(tmp_path / "chosen"))["status"] == "done"
    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = pool.submit(
            client.post, f"/games/{ADDED}/ask", json={"question": "Where did we get our kills?", "team_id": "blue"}
        )
        try:
            assert entered.wait(timeout=10)
            removed = pool.submit(client.delete, f"/library/games/{ADDED}").result(timeout=5)
            assert removed.status_code == 204
        finally:
            release.set()
        response = pending.result(timeout=10)

    # The harness reads the game again for each tool and tells the model what it couldn't read, so the coach gets an
    # answer rather than a server error.
    assert FILE_MISSING in model.turns[1].messages[-1]["content"]
    assert response.status_code == 200
    assert response.json()["status"] == "no_answer"


@pytest.mark.parametrize("render_host", ["", "scouter-api.example.test"])
def test_hosted_app_has_no_ask_route(monkeypatch, render_host):
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", render_host)
    client = TestClient(create_app(hosted=True), base_url="http://127.0.0.1")
    assert client.post(ROUTE, json=BODY).status_code == 404
    assert "/games/{game_id}/ask" not in client.app.openapi()["paths"]


def test_owned_model_is_stopped_on_app_shutdown(monkeypatch, tmp_path):
    model = Mock()
    monkeypatch.setattr("scouter.app.LocalModel", lambda: model)
    app = create_app(tmp_path / "no-local-data")
    with TestClient(app):
        model.in_use.assert_not_called()
        model.stop.assert_not_called()
    model.stop.assert_called_once_with()


def test_open_game_that_cannot_be_read_gets_an_answer_saying_so(client_for, tmp_path):
    model = RouteModel(start_error=ModelUnavailable("Little homie's model isn't installed on this computer."))
    client = client_for(model)
    assert start(client, copy_local_game(tmp_path / "chosen"))["status"] == "done"
    next((tmp_path / "added-games").glob("*/val/feed.json")).unlink()

    response = client.post(f"/games/{ADDED}/ask", json={"question": "Where did we get our kills?", "team_id": "blue"})

    assert response.status_code == 200
    assert response.json()["status"] == "no_answer"
    assert response.json()["message"] == UNREADABLE
    assert model.entries == 0


@pytest.mark.parametrize("case_id", ["no-landings", "no-comms", "why-we-lost"])
def test_answers_from_plain_code_never_start_the_model(client_for, case_id):
    case = CASES[case_id]
    model = RouteModel(start_error=ModelUnavailable("Little homie's model isn't installed on this computer."))
    body = {key: case[key] for key in ("question", "highlighted", "view") if key in case} | {"team_id": "blue"}
    response = client_for(model).post(ROUTE, json=body)

    assert response.status_code == 200
    assert response.json()["status"] == case["expected_answer"]["status"]
    assert model.entries == 0


def test_question_clock_stops_while_the_model_loads():
    now = [100.0]
    held = []

    class SlowStart:
        @contextmanager
        def in_use(self):
            now[0] += 30  # Loading the model.
            held.append(True)
            yield
            held.append(False)

        def reply(self, messages, tools, *, seconds):
            now[0] += 2
            return ModelReply(None, [])

    with HeldModel(SlowStart(), clock=lambda: now[0]) as model:
        assert model.clock() == 100.0
        model.reply([], [], seconds=60)
        assert model.clock() == 102.0
        model.reply([], [], seconds=58)
        assert (model.clock(), held) == (104.0, [True])
    assert held == [True, False]
