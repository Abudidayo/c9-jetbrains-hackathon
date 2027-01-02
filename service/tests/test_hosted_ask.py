"""Judges ask little homie on the hosted sample site. Invented logins, a scripted model and no real OpenAI."""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from threading import Event

import pytest
from auth_helpers import PASSWORD, FakeAuth0
from fake_openai_server import fake_openai
from fastapi.testclient import TestClient
from test_ask_route import BODY, CASE, GAME, GIVE_UP, ROUTE, RouteModel

from scouter.app import create_app
from scouter.ask_turns import KEPT_ANSWERS, NOT_A_JUDGE, STILL_ANSWERING, JudgeTurns, KeptAnswers
from scouter.auth import SIGN_IN_REQUIRED
from scouter.harness.answer import Answer, _Question
from scouter.harness.model import HeldModel
from scouter.harness.openai_model import NOT_SET_UP, OpenAIModel
from scouter.harness.runner import QUESTION_SECONDS
from scouter.store import CoachStore

HOST = "http://127.0.0.1"
JUDGE, OTHER_JUDGE = "judge.one@example.test", "judge.two@example.test"
KEY = "invented-openai-key"


@pytest.fixture
def judging(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", KEY)
    monkeypatch.setenv("SCOUTER_ASK_EMAILS", f" Judge.One@example.test, {OTHER_JUDGE},")


def site(model=None):
    return create_app(hosted=True, auth0=FakeAuth0(), model=model)


def browser(app, email=None):
    client = TestClient(app, base_url=HOST)
    if email:
        assert client.post("/auth/sign-in", json={"email": email, "password": PASSWORD}).status_code == 200
    return client


def test_a_judge_gets_a_checked_answer(judging):
    script = [*CASE["expected_calls"], *({"tool": "write_answer", "arguments": draft} for draft in CASE["drafts"])]
    client = browser(site(RouteModel(script)), JUDGE.upper())
    assert client.get("/auth/session").json()["email"] == JUDGE.upper()
    response = client.post(ROUTE, json=BODY)
    assert response.status_code == 200
    assert [claim["text"] for claim in response.json()["claims"]] == CASE["expected_answer"]["facts"]


def test_only_listed_logins_can_ask(judging):
    model = RouteModel()
    app = site(model)
    client = browser(app)
    for path, method in ((ROUTE, "POST"), ("/auth/session", "GET"), ("/auth/sign-out", "POST")):
        response = client.request(method, path, json=BODY if path == ROUTE else None)
        assert (response.status_code, response.json()) == (401, {"detail": SIGN_IN_REQUIRED})
        assert response.headers["cache-control"] == "no-store"
    response = browser(app, "someone.else@example.test").post(ROUTE, json=BODY)
    assert (response.status_code, response.json()) == (403, {"detail": NOT_A_JUDGE})
    client = browser(app, JUDGE)
    assert client.post("/auth/sign-out").status_code == 204
    assert client.post(ROUTE, json=BODY).status_code == 401
    assert model.entries == 0


def test_everything_else_stays_open_without_sign_in(judging, monkeypatch):
    def no_store(*_args):
        pytest.fail("The hosted site opened a store")

    monkeypatch.setattr(CoachStore, "__init__", no_store)
    app = site(RouteModel())
    client = browser(app)
    for path in ("/games", f"/games/{GAME}", f"/games/{GAME}/rounds/1", f"/games/{GAME}/stats/duels", "/openapi.json"):
        assert client.get(path).status_code == 200, path
    assert client.post("/library/games", json={"source": "invented"}).status_code == 200
    # Since D-068 the hosted site takes new accounts, for people invited to a game.
    paths = client.get("/openapi.json").json()["paths"]
    assert {path for path in paths if path.startswith("/auth/")} == {
        "/auth/sign-in",
        "/auth/create-account",
        "/auth/forgot-password",
        "/auth/session",
        "/auth/sign-out",
    }
    needs_sign_in = {
        path
        for path, ops in paths.items()
        for op in ops.values()
        if SIGN_IN_REQUIRED in str(op["responses"].get("401"))
    }
    assert needs_sign_in == {
        "/auth/sign-in",
        "/auth/create-account",
        "/auth/session",
        "/auth/sign-out",
        "/games/{game_id}/ask",
    }
    for path in ("/rooms", "/rooms/some-room/ticket", "/rooms/some-room/evaluation", "/invites/accept"):
        response = client.request("GET" if path in ("/rooms", "/rooms/some-room/evaluation") else "POST", path)
        assert (response.status_code, response.json()) == (401, {"detail": SIGN_IN_REQUIRED}), path
    assert {"401", "403", "404", "409", "429", "503"} <= paths["/games/{game_id}/ask"]["post"]["responses"].keys()


def test_asking_is_the_only_way_to_the_model_on_the_hosted_site(judging):
    # A snapshot's note uses the same model, but the sign-in, the limits and the cost cover asking only, so the note
    # stays on the coach's own service even when judges can ask.
    model = RouteModel()
    client = browser(site(model), JUDGE)
    assert client.post(f"/games/{GAME}/snapshot-note", json={}).status_code == 404
    paths = client.get("/openapi.json").json()["paths"]
    assert sorted(path for path, ops in paths.items() if path.startswith("/games/") and "post" in ops) == [
        "/games/{game_id}/ask"
    ]
    assert model.entries == 0


@pytest.mark.parametrize(
    ("missing", "value"),
    [
        ("OPENAI_API_KEY", None),
        ("OPENAI_API_KEY", " "),
        ("SCOUTER_ASK_EMAILS", None),
        ("SCOUTER_ASK_EMAILS", " , "),
    ],
)
def test_no_ask_route_until_both_settings_are_there(judging, monkeypatch, missing, value):
    if value is None:
        monkeypatch.delenv(missing)
    else:
        monkeypatch.setenv(missing, value)
    client = browser(site(RouteModel()))
    assert client.get("/games").status_code == 200
    # Sign-in is there for working on a game together (D-068); asking isn't.
    assert client.post("/auth/sign-in", json={"email": JUDGE, "password": PASSWORD}).status_code == 200
    assert client.post(ROUTE, json=BODY).status_code == 404


class UnsetAuth0:
    configured = False


def test_no_ask_route_without_the_sign_in_settings(judging, caplog, monkeypatch):
    # On the sample site, a judge would otherwise be told to edit a .env file.
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "scouter-api.example.com")
    client = browser(create_app(hosted=True, auth0=UnsetAuth0(), model=RouteModel()))
    assert client.post(ROUTE, json=BODY).status_code == 404
    assert client.post("/auth/sign-in", json={"email": JUDGE, "password": PASSWORD}).status_code == 404
    assert client.get("/games").status_code == 200
    assert "the Auth0 settings are missing" in caplog.text


def test_a_path_with_a_final_newline_still_needs_a_session(judging):
    model = RouteModel()
    client = browser(site(model))
    for method, path in (("POST", f"{ROUTE}%0A"), ("GET", "/auth/session%0A"), ("POST", "/auth/sign-out%0A")):
        response = client.request(method, path, json=BODY if path.startswith(ROUTE) else None)
        assert (response.status_code, response.json()) == (401, {"detail": SIGN_IN_REQUIRED}), path
    assert model.entries == 0


@pytest.mark.parametrize("setting", ["ten", "-3", "2.5"])
def test_a_daily_limit_that_isnt_a_whole_number_keeps_the_site_up(judging, monkeypatch, caplog, setting):
    monkeypatch.setenv("SCOUTER_ASK_DAILY_LIMIT", setting)
    client = browser(site(RouteModel([GIVE_UP] * 2)), JUDGE)
    assert client.get("/games").status_code == 200
    assert client.post(ROUTE, json=BODY).status_code == 200
    assert JudgeTurns.from_environment().daily_limit == 200
    assert "SCOUTER_ASK_DAILY_LIMIT" in caplog.text


def test_one_question_at_a_time_for_each_login(judging):
    entered, release = Event(), Event()

    class WaitingModel(RouteModel):
        def reply(self, *args, **kwargs):
            if not entered.is_set():
                entered.set()
                assert release.wait(timeout=10)
            return super().reply(*args, **kwargs)

    app = site(WaitingModel([GIVE_UP] * 6))
    judge, same_login, other = browser(app, JUDGE), browser(app, JUDGE.title()), browser(app, OTHER_JUDGE)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(judge.post, ROUTE, json=BODY)
        try:
            assert entered.wait(timeout=10)
            busy = same_login.post(ROUTE, json=BODY)
            assert (busy.status_code, busy.json()) == (409, {"detail": STILL_ANSWERING})
            assert pool.submit(other.post, ROUTE, json=BODY).result(timeout=10).status_code == 200
            assert not first.done()
        finally:
            release.set()
        assert first.result(timeout=10).status_code == 200
    assert same_login.post(ROUTE, json=BODY).status_code == 200


def test_a_limit_of_one_question_reads_right(judging, monkeypatch):
    monkeypatch.setenv("SCOUTER_ASK_DAILY_LIMIT", "1")
    judge = browser(site(RouteModel([GIVE_UP] * 4)), JUDGE)
    assert judge.post(ROUTE, json=BODY).status_code == 200
    assert judge.post(ROUTE, json=BODY).json()["detail"].startswith("You have reached today's limit of 1 question. ")


def test_daily_limit_for_each_login(judging, monkeypatch):
    now = datetime(2026, 12, 31, 23, 59, tzinfo=UTC)
    monkeypatch.setattr("scouter.ask_turns._now", lambda: now)
    monkeypatch.setenv("SCOUTER_ASK_DAILY_LIMIT", "2")
    model = RouteModel([GIVE_UP] * 8)
    app = site(model)
    judge, other = browser(app, JUDGE), browser(app, OTHER_JUDGE)
    # A question that never reaches little homie isn't counted.
    assert judge.post("/games/unknown/ask", json=BODY).status_code == 404
    assert [judge.post(ROUTE, json=BODY).status_code for _ in range(2)] == [200, 200]
    refused = browser(app, JUDGE.upper()).post(ROUTE, json=BODY)
    assert refused.status_code == 429
    assert refused.json() == {
        "detail": "You have reached today's limit of 2 questions. "
        "You can ask again from midnight UTC, the start of 1 January."
    }
    assert model.entries == 2
    assert other.post(ROUTE, json=BODY).status_code == 200
    now = datetime(2027, 1, 1, tzinfo=UTC)
    assert judge.post(ROUTE, json=BODY).status_code == 200


def solved():
    return [*CASE["expected_calls"], *({"tool": "write_answer", "arguments": draft} for draft in CASE["drafts"])]


def test_a_question_asked_again_doesnt_ask_the_model_again(judging, monkeypatch):
    monkeypatch.setenv("SCOUTER_ASK_DAILY_LIMIT", "1")
    model = RouteModel(solved())
    app = site(model)
    judge = browser(app, JUDGE)
    first = judge.post(ROUTE, json=BODY)
    assert first.json()["status"] == "answered"
    # Every judge gets it, and it doesn't count towards the day's limit.
    for client in (judge, judge, browser(app, OTHER_JUDGE)):
        again = client.post(ROUTE, json=BODY)
        assert (again.status_code, again.json()) == (200, first.json())
    assert model.entries == 1
    assert judge.post(ROUTE, json=BODY | {"question": "Something else?"}).status_code == 429
    # It is still only for the judges.
    assert browser(app).post(ROUTE, json=BODY).status_code == 401
    assert browser(app, "someone.else@example.test").post(ROUTE, json=BODY).status_code == 403


def test_another_size_of_screen_is_the_same_question(judging):
    model = RouteModel(solved())
    judge = browser(site(model), JUDGE)
    wider = BODY["view"] | {"region": {"x_min": -9000, "y_min": -9000, "x_max": 0, "y_max": 0}}
    assert judge.post(ROUTE, json=BODY).json() == judge.post(ROUTE, json=BODY | {"view": wider}).json()
    assert model.entries == 1


@pytest.mark.parametrize(
    "change",
    [
        {"team_id": "sentinels"},
        {"highlighted": ["A Site"]},
        {"view": None},
        {"view": BODY["view"] | {"seconds": 10}},
        {"view": BODY["view"] | {"region": None}},
        {"look": "this_game"},
    ],
)
def test_a_question_about_something_else_is_asked(judging, change):
    model = RouteModel([*solved(), *[GIVE_UP] * 3])
    judge = browser(site(model), JUDGE)
    assert judge.post(ROUTE, json=BODY).status_code == 200
    assert judge.post(ROUTE, json=BODY | change).status_code == 200
    assert model.entries == 2


def test_a_question_without_an_answer_is_asked_again(judging):
    model = RouteModel([GIVE_UP, GIVE_UP, *solved()])
    judge = browser(site(model), JUDGE)
    assert [judge.post(ROUTE, json=BODY).json()["status"] for _ in range(2)] == ["no_answer", "answered"]
    assert model.entries == 2


def test_an_answer_that_lost_a_note_to_the_clock_is_asked_again(judging, monkeypatch):
    now, slow = [0.0], [QUESTION_SECONDS + 1, 0.0]
    plant_notes = _Question._plant_notes

    def late(self, claims):
        now[0] += slow.pop(0)
        return plant_notes(self, claims)

    monkeypatch.setattr(HeldModel, "clock", lambda _: now[0])
    monkeypatch.setattr(_Question, "_plant_notes", late)
    count = {"round_set": "R1", "team": "Sentinels", "area": "B Site", "part": "after_plant"}
    steps = [
        {"tool": "position_heat", "arguments": count},
        {"tool": "write_answer", "arguments": {"rows": ["C1.1"]}},
    ]
    model = RouteModel(steps * 2)
    judge = browser(site(model), JUDGE)
    body = {"question": "Where were they recorded at B Site after the plant on defense?", "team_id": "blue"}
    first, second = (judge.post(ROUTE, json=body).json() for _ in range(2))
    assert first["status"] == second["status"] == "answered"
    note = "The spike was planted at B Site in 3 of those 6 rounds."
    assert note not in first["notes"] and note in second["notes"]
    assert judge.post(ROUTE, json=body).json() == second
    assert model.entries == 2


def test_only_whole_answers_are_kept():
    answers = KeptAnswers()
    whole = Answer(status="answered")
    for poor in (Answer(status="answered", left_out=True), Answer(status="ran_out"), Answer(status="no_answer")):
        answers.keep("question", poor)
        assert answers.find("question") is None
    for number in range(KEPT_ANSWERS + 1):
        answers.keep(number, whole)
    assert answers.find(0) is None
    assert answers.find(1) is whole


def test_sessions_are_in_memory_and_end_with_the_service(judging):
    judge = browser(site(RouteModel()), JUDGE)
    restarted = browser(site(RouteModel()))
    restarted.cookies.update(judge.cookies)
    assert judge.get("/auth/session").status_code == 200
    assert restarted.get("/auth/session").status_code == 401


def test_the_cookie_only_travels_over_https_on_render(judging, monkeypatch):
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "scouter-api.example.com")
    client = TestClient(site(RouteModel()), base_url="https://scouter-api.example.com")
    response = client.post("/auth/sign-in", json={"email": JUDGE, "password": PASSWORD})
    assert "secure" in response.headers["set-cookie"].lower()
    assert client.get("/auth/session").status_code == 200


def test_the_hosted_site_asks_openai_and_never_shows_the_key(judging, monkeypatch, caplog):
    with fake_openai() as fake:
        monkeypatch.setattr("scouter.app.OpenAIModel", lambda: OpenAIModel(connect=fake.connect))
        fake.replies = [{"status": 401, "body": {"error": {"code": "invalid_api_key", "message": f"Wrong key {KEY}"}}}]
        response = browser(site(), JUDGE).post(ROUTE, json=BODY)
    assert (response.status_code, response.json()) == (503, {"detail": NOT_SET_UP})
    assert fake.requests[0]["headers"]["Authorization"] == f"Bearer {KEY}"
    assert "OpenAI answered 401 (invalid_api_key)." in caplog.text
    assert KEY not in caplog.text + response.text


def test_the_coachs_own_service_only_uses_the_local_model(judging, monkeypatch, tmp_path):
    def never(*_args, **_kwargs):
        pytest.fail("The coach's own service built the OpenAI model")

    class Local(RouteModel):
        def stop(self):
            pass

    monkeypatch.setenv("SCOUTER_OPENAI_MODEL", "gpt-6-luna")
    monkeypatch.setenv("SCOUTER_OPENAI_REASONING", "low")
    monkeypatch.setattr("scouter.app.OpenAIModel", never)
    local = Local([GIVE_UP] * 2)
    monkeypatch.setattr("scouter.app.LocalModel", lambda: local)
    # The judges' list means nothing here either: the coach isn't on it.
    client = browser(create_app(tmp_path / "no-local-data", auth0=FakeAuth0()), "coach@example.test")
    assert client.post(ROUTE, json=BODY).status_code == 200
    assert local.entries == 1
