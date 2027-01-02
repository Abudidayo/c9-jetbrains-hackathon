"""Invented people, documents and a stand-in for Brevo, for the tests of working on a game together."""

import base64
import json
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from fastapi.testclient import TestClient

from scouter.app import create_app
from scouter.auth0 import Identity, provider_error
from scouter.catalog import SAMPLE

HOST = "http://127.0.0.1"
GAME = "practice.1.ascent"
OTHER_GAME = "showmatch.1.ascent"
PASSWORD = "invented password"
COACH, ASSISTANT, ANALYST, STRANGER = (
    "coach@example.test",
    "assistant@example.test",
    "analyst@example.test",
    "stranger@example.test",
)
NAMES = {COACH: "Practice Coach", ASSISTANT: "Practice Assistant", ANALYST: "Practice Analyst"}
LOCAL_PAGE = "http://127.0.0.1:5622"


class People:
    """Signs in any invented person with the invented password, and takes new accounts. Nothing reaches Auth0."""

    configured = True

    def __init__(self):
        self.created: list[str] = []

    def sign_in(self, email: str, password: str) -> Identity:
        if password != PASSWORD:
            raise provider_error(403, b'{"error":"invalid_grant"}')
        key = email.strip().casefold()
        return Identity(sub=f"invented|{key}", name=NAMES.get(key, key.split("@")[0].title()), email=email.strip())

    def create_account(self, email: str, password: str, *, team: str | None = None, name: str | None = None):
        self.created.append(email)

    def forgot_password(self, email: str):
        pass


def local_app(root, **kwargs):
    return create_app(SAMPLE, root, auth0=kwargs.pop("auth0", People()), **kwargs)


def hosted_app(**kwargs):
    return create_app(hosted=True, auth0=kwargs.pop("auth0", People()), **kwargs)


def browser(app, email: str | None = None, *, origin: str = LOCAL_PAGE) -> TestClient:
    client = TestClient(app, base_url=HOST, headers={"origin": origin})
    if email:
        response = client.post("/auth/sign-in", json={"email": email, "password": PASSWORD})
        assert response.status_code == 200, response.text
    return client


def evaluation(text: str = "Invented notes.", blocks: list | None = None) -> dict:
    return {
        "schema_version": 1,
        "updated_at": "2027-01-02T12:00:00Z",
        "content": {"title": "Invented review", "blocks": blocks or [{"id": "b1", "kind": "text", "text": text}]},
        "status": "In progress",
    }


def drawings(label: str = "invented") -> dict:
    return {"schema_version": 1, "updated_at": "2027-01-02T12:00:00Z", "content": {"lines": [label]}}


def token_of(link: str) -> str:
    return link.split("#", 1)[1]


def payload_of(token: str) -> dict:
    """What anyone holding a signed note can read of it."""
    body = token.split(".")[0]
    return json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))


def share_and_join(owner: TestClient, guest: TestClient, email: str, role: str = "edit", **share) -> tuple[dict, dict]:
    """The owner shares the game and invites `email`, who accepts. Returns the owner's room and the guest's."""
    room = owner.post("/rooms", json={"game_id": GAME, **share}).json()
    invite = owner.post(f"/rooms/{room['id']}/members", json={"email": email, "role": role}).json()
    accepted = guest.post("/invites/accept", json={"token": token_of(invite["link"])})
    assert accepted.status_code == 200, accepted.text
    return room, accepted.json()


class FakeBrevo:
    def __init__(self, port: int):
        self.url = f"http://127.0.0.1:{port}/v3/smtp/email"
        self.requests: list[dict] = []
        self.status = 201
        self.delay = 0.0


@contextmanager
def fake_brevo():
    """An HTTP stand-in for Brevo's transactional email API on this machine. It keeps what it was sent."""
    from time import sleep

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *_args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            fake.requests.append({"path": self.path, "headers": dict(self.headers), "body": body})
            sleep(fake.delay)
            data = json.dumps({"messageId": "<invented@example.test>"} if fake.status < 300 else {}).encode()
            try:
                self.send_response(fake.status)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            except BrokenPipeError, ConnectionResetError:
                pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        fake = FakeBrevo(server.server_port)
        Thread(target=server.serve_forever, args=(0.01,), daemon=True).start()
        yield fake
        server.shutdown()
