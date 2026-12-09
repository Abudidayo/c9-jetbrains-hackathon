"""Invented coach and in-process sign-in for tests of protected routes."""

from fastapi.testclient import TestClient

from scouter.app import create_app
from scouter.auth0 import Identity

EMAIL = "coach@example.test"
PASSWORD = "invented password"
DETAILS = {"email": EMAIL, "password": PASSWORD}


class FakeAuth0:
    configured = True

    def sign_in(self, email, password):
        assert password == PASSWORD
        return Identity(sub="practice-coach", name="Practice Coach", email=email)


def signed_in_client(*args, **kwargs):
    app = create_app(*args, **kwargs, auth0=FakeAuth0())
    client = TestClient(app, base_url="http://127.0.0.1")
    assert client.post("/auth/sign-in", json=DETAILS).status_code == 200
    return client
