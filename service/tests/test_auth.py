"""Invented profiles only. The fake transport records requests without contacting Auth0."""

import json
import re
from hashlib import sha256
from io import BytesIO
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit

import pytest
from auth_helpers import DETAILS, EMAIL, PASSWORD, FakeAuth0
from fastapi.testclient import TestClient

from scouter.app import create_app
from scouter.auth import COOKIE, LIFETIME, RESET_NOTICE, SIGN_IN_REQUIRED
from scouter.auth0 import DEFAULT_CONNECTION, NOT_CONFIGURED, OFFLINE, UNAVAILABLE, Auth0
from scouter.catalog import SAMPLE

HOST = "http://127.0.0.1"
COACH = {"name": "Practice Coach", "email": EMAIL, "guest": False}
PUBLIC = {
    ("POST", "/auth/sign-in"),
    ("POST", "/auth/create-account"),
    ("POST", "/auth/forgot-password"),
    ("GET", "/auth/session"),
    ("POST", "/invites/open"),
}


def local_api(root, provider):
    return TestClient(create_app(SAMPLE, root, auth0=provider), base_url=HOST)


def test_hosted_sample_site_reads_need_no_sign_in(tmp_path):
    # Since D-068 the hosted site has sign-in for working on a game together, but reading the sample needs none.
    hosted = TestClient(create_app(store_dir=tmp_path, hosted=True, auth0=FakeAuth0()), base_url=HOST)

    assert hosted.get("/games").status_code == 200
    assert hosted.get("/auth/session").status_code == 401
    assert hosted.post("/auth/sign-in", json=DETAILS).status_code == 200
    assert hosted.get("/auth/session").json() == COACH
    assert not (tmp_path / "sessions.json").exists()
    assert not (tmp_path / "secret.key").exists()


def test_hosted_sample_site_without_auth0_has_no_sign_in(tmp_path, monkeypatch):
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "scouter-api.example.test")
    hosted = TestClient(create_app(store_dir=tmp_path, hosted=True, auth0=Auth0("", "", "")), base_url=HOST)
    assert hosted.get("/games").status_code == 200
    assert hosted.post("/auth/sign-in", json=DETAILS).status_code == 404
    assert hosted.get("/rooms").json() == {"detail": SIGN_IN_REQUIRED}
    schema = hosted.get("/openapi.json").json()
    assert all(not path.startswith("/auth/") for path in schema["paths"])


def test_sample_site_on_your_own_computer_says_sign_in_is_not_set_up(tmp_path):
    """Started as the README says, without the Auth0 settings: the same words as the coach's own app."""
    hosted = TestClient(create_app(store_dir=tmp_path, hosted=True, auth0=Auth0("", "", "")), base_url=HOST)
    assert hosted.get("/games").status_code == 200
    assert hosted.get("/auth/session").status_code == 401
    account = {**DETAILS, "team": "Practice"}
    tries = (("sign-in", DETAILS), ("create-account", account), ("forgot-password", {"email": EMAIL}))
    for path, body in tries:
        answer = hosted.post(f"/auth/{path}", json=body)
        assert (answer.status_code, answer.json()) == (503, {"detail": NOT_CONFIGURED}), path
    assert hosted.get("/rooms").json() == {"detail": SIGN_IN_REQUIRED}


def test_every_route_is_gated_by_default(tmp_path):
    api = local_api(tmp_path, FakeAuth0())

    @api.app.get("/future")
    def future():
        pytest.fail("A signed-out request reached a new route")

    for route in api.app.routes:
        routes = route.effective_route_contexts() if hasattr(route, "effective_route_contexts") else [route]
        for entry in routes:
            for method in getattr(entry, "methods", None) or ():  # The live connection checks its own tickets.
                if (method, entry.path) in PUBLIC:
                    continue
                path = re.sub(r"\{[^}]+\}", "1", entry.path)
                response = api.request(method, path)
                assert response.status_code == 401, (method, path)
                if method != "HEAD":
                    assert response.json() == {"detail": SIGN_IN_REQUIRED}
                if entry.path != "/openapi.json":
                    assert "401" in api.app.openapi()["paths"][entry.path][method.lower()]["responses"]
    assert api.get("/auth/session").status_code == 401


def test_sessions_survive_restart_and_individual_sign_out(tmp_path):
    api = local_api(tmp_path, FakeAuth0())
    response = api.post("/auth/sign-in", json=DETAILS)
    assert response.json() == COACH
    cookie = response.headers["set-cookie"].lower()
    for flag in ("httponly", "samesite=strict", "path=/", f"max-age={LIFETIME}"):
        assert flag in cookie
    assert "secure" not in cookie
    token = api.cookies.get(COOKIE)
    stored = (tmp_path / "sessions.json").read_text()
    assert list(json.loads(stored)) == [sha256(token.encode()).hexdigest()]
    assert token not in stored and PASSWORD not in stored
    other = local_api(tmp_path, FakeAuth0())
    assert other.post("/auth/sign-in", json=DETAILS).status_code == 200
    restarted = local_api(tmp_path, FakeAuth0())
    restarted.cookies.update(api.cookies)
    assert restarted.get("/auth/session").json() == COACH
    assert restarted.get("/games").status_code == 200
    response = restarted.post("/auth/sign-out")
    assert response.status_code == 204 and "Max-Age=0" in response.headers["set-cookie"]
    assert not restarted.cookies.get(COOKIE)
    assert api.get("/games").status_code == 401
    assert other.get("/games").status_code == 200


def test_expired_session_is_pruned(tmp_path):
    api = local_api(tmp_path, FakeAuth0())
    assert api.post("/auth/sign-in", json=DETAILS).status_code == 200
    path = tmp_path / "sessions.json"
    entries = json.loads(path.read_text())
    next(iter(entries.values()))["expires_at"] = 0
    path.write_text(json.dumps(entries))
    assert api.get("/auth/session").status_code == 401
    assert api.get("/games").status_code == 401
    assert json.loads(path.read_text()) == {}


def test_settings_and_fail_closed(tmp_path, monkeypatch):
    for key in ("AUTH0_DOMAIN", "AUTH0_CLIENT_ID", "AUTH0_CONNECTION"):
        monkeypatch.delenv(key, raising=False)
    path = tmp_path / ".env"
    api = local_api(tmp_path, Auth0.from_environment(path))
    response = api.post("/auth/sign-in", json=DETAILS)
    assert response.status_code == 503 and response.json() == {"detail": NOT_CONFIGURED}
    assert api.get("/games").status_code == 401
    path.write_text('AUTH0_DOMAIN=tenant.example.test\nAUTH0_CLIENT_ID="file-id"\nAUTH0_CONNECTION=\n')
    monkeypatch.setenv("AUTH0_CLIENT_ID", "env-id")
    assert Auth0.from_environment(path) == Auth0("tenant.example.test", "env-id", DEFAULT_CONNECTION)


@pytest.fixture
def transport(tmp_path, monkeypatch):
    from unittest.mock import Mock

    opener = Mock()
    monkeypatch.setattr("scouter.auth0.build_opener", lambda *args: opener)
    return local_api(tmp_path, Auth0("tenant.example.test", "practice", "practice-db")), opener.open


def reply(body):
    return BytesIO(json.dumps(body).encode())


def test_someone_invited_gives_their_name_instead_of_a_team(transport):
    api, send = transport
    send.side_effect = [
        reply({"_id": "assistant"}),
        reply({"access_token": "invented-token"}),
        reply({"sub": "assistant", "name": "Practice Assistant", "nickname": "practice", "email": EMAIL}),
    ]
    response = api.post("/auth/create-account", json={**DETAILS, "name": " Practice Assistant "})
    assert response.status_code == 200 and response.json()["name"] == "Practice Assistant"
    signup = json.loads(send.call_args_list[0].args[0].data)
    assert signup["name"] == "Practice Assistant" and "user_metadata" not in signup


def test_create_account_calls_auth0_then_signs_in(transport, tmp_path):
    api, send = transport
    send.side_effect = [
        reply({"_id": "coach"}),
        reply({"access_token": "invented-token"}),
        reply({"sub": "practice", "name": EMAIL, "nickname": COACH["name"], "email": EMAIL}),
    ]
    response = api.post("/auth/create-account", json={**DETAILS, "team": " Practice Blue ", "email": f" {EMAIL} "})
    assert response.status_code == 200 and response.json() == COACH
    assert api.get("/auth/session").json() == COACH
    signup, token, profile = [call.args[0] for call in send.call_args_list]
    assert all(call.kwargs == {"timeout": 10} for call in send.call_args_list)
    assert all(urlsplit(req.full_url).netloc == "tenant.example.test" for req in (signup, token, profile))
    assert signup.selector == "/dbconnections/signup"
    assert json.loads(signup.data) == {
        **DETAILS,
        "client_id": "practice",
        "connection": "practice-db",
        "user_metadata": {"team": "Practice Blue"},
    }
    assert token.selector == "/oauth/token"
    assert json.loads(token.data) == {
        "grant_type": "http://auth0.com/oauth/grant-type/password-realm",
        "scope": "openid profile email",
        "client_id": "practice",
        "realm": "practice-db",
        "username": EMAIL,
        "password": PASSWORD,
    }
    assert profile.selector == "/userinfo" and profile.get_method() == "GET"
    assert profile.get_header("Authorization") == "Bearer invented-token"
    assert "invented-token" not in (tmp_path / "sessions.json").read_text()


def test_blocked_account_with_description(transport):
    api, send = transport
    send.side_effect = HTTPError(
        "https://tenant.example.test",
        403,
        "",
        {},
        reply({"error": "unauthorized", "error_description": "user is blocked"}),
    )
    response = api.post("/auth/sign-in", json=DETAILS)
    assert response.status_code == 429 and "check your email" in response.json()["detail"]


def test_reset_password(transport):
    api, send = transport
    send.return_value = BytesIO(b"We have sent an email to reset your password.")
    response = api.post("/auth/forgot-password", json={"email": EMAIL})
    assert response.status_code == 200 and response.json() == {"message": RESET_NOTICE}
    request = send.call_args.args[0]
    assert request.selector == "/dbconnections/change_password"
    assert json.loads(request.data) == {"client_id": "practice", "email": EMAIL, "connection": "practice-db"}
    assert api.get("/auth/session").status_code == 401


@pytest.mark.parametrize(
    ("http_status", "code", "status", "message"),
    [
        (403, "invalid_grant", 401, "Wrong email or password."),
        (429, "rate_limit", 429, "Wait"),
        (403, "too_many_attempts", 429, "Wait"),
        (403, "blocked_user", 429, "Wait"),
        (400, "invalid_signup", 400, "Could not create"),
        (400, "password_strength_error", 400, "stronger password"),
        (403, "unauthorized_client", 503, UNAVAILABLE),
        (500, "server_error", 503, UNAVAILABLE),
    ],
)
def test_provider_refusals(transport, http_status, code, status, message):
    api, send = transport
    send.side_effect = HTTPError("https://tenant.example.test", http_status, "", {}, reply({"error": code}))
    route = "/auth/create-account" if http_status == 400 else "/auth/sign-in"
    response = api.post(route, json={**DETAILS, "team": "Invented team"})
    assert response.status_code == status
    assert message in response.json()["detail"]
    assert api.get("/auth/session").status_code == 401


@pytest.mark.parametrize(
    ("failure", "message"),
    [(URLError("offline"), OFFLINE), (TimeoutError(), OFFLINE), (b"unreadable", UNAVAILABLE), (b"{}", UNAVAILABLE)],
)
def test_unreachable_or_unexpected_provider(transport, failure, message):
    api, send = transport
    if isinstance(failure, bytes):
        send.return_value = BytesIO(failure)
    else:
        send.side_effect = failure
    response = api.post("/auth/sign-in", json=DETAILS)
    assert response.status_code == 503 and response.json() == {"detail": message}


@pytest.mark.parametrize(
    "edit",
    [
        {"email": "bad"},
        {"team": "   "},
        {"team": "x" * 81},
        {"team": None},
        {"team": None, "name": "   "},
        {"name": "x" * 81},
        {"password": "short"},
    ],
)
def test_inputs_checked_before_provider(transport, edit):
    api, send = transport
    response = api.post("/auth/create-account", json={**DETAILS, "team": "Practice", **edit})
    assert response.status_code == 422
    assert PASSWORD not in response.text
    send.assert_not_called()
