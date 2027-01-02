"""The local service's only connection to the sign-in provider."""

import json
import os
import re
from dataclasses import dataclass
from http.client import HTTPException as HTTPClientError
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from fastapi import HTTPException
from pydantic import BaseModel

OFFLINE = "No internet connection. Signing in needs the internet. Connect and try again."
NOT_CONFIGURED = "Sign-in is not set up on this machine yet. Add the Auth0 settings to .env (see the README)."
UNAVAILABLE = "The sign-in service could not complete the request. Try again later."
DEFAULT_CONNECTION = "Username-Password-Authentication"
ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


class Coach(BaseModel):
    name: str
    email: str


class Identity(Coach):
    sub: str


class NoRedirect(HTTPRedirectHandler):
    # Credentials and bearer tokens belong only to the configured tenant.
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def provider_error(status: int, payload: bytes) -> HTTPException:
    try:
        data = json.loads(payload)
    except ValueError:
        data = {}
    code = (data.get("code") or data.get("error")) if isinstance(data, dict) else None
    if status >= 500:
        return HTTPException(503, UNAVAILABLE)
    description = data.get("error_description") if isinstance(data, dict) else None
    blocked = isinstance(description, str) and "user is blocked" in description.lower()
    if status == 429 or code in ("too_many_attempts", "blocked_user", "user_blocked") or blocked:
        return HTTPException(429, "Too many attempts. Wait before trying again, or check your email.")
    if code == "invalid_grant":
        return HTTPException(401, "Wrong email or password.")
    if code == "invalid_password" or isinstance(code, str) and code.startswith("password_"):
        return HTTPException(400, "Choose a stronger password and try again.")
    if code in ("invalid_signup", "user_exists", "username_exists"):
        return HTTPException(400, "Could not create this account. Try signing in or resetting your password.")
    return HTTPException(503, UNAVAILABLE)


@dataclass
class Auth0:
    domain: str
    client_id: str
    connection: str = DEFAULT_CONNECTION

    @classmethod
    def from_environment(cls, path: Path = ENV_FILE):
        keys = ("AUTH0_DOMAIN", "AUTH0_CLIENT_ID", "AUTH0_CONNECTION")
        values = {}
        try:
            for line in path.read_text().splitlines():
                key, sep, value = line.partition("=")
                if sep and key.strip() in keys:
                    values[key.strip()] = value.strip().strip("\"'")
        except FileNotFoundError:
            pass
        domain, client_id, connection = (os.environ.get(key, values.get(key, "")).strip() for key in keys)
        return cls(domain, client_id, connection or DEFAULT_CONNECTION)

    @property
    def configured(self):
        return bool(self.client_id and re.fullmatch(r"[A-Za-z0-9.-]+", self.domain))

    def _request(self, path, body=None, token=None):
        if not self.configured:
            raise HTTPException(503, NOT_CONFIGURED)
        request = Request(f"https://{self.domain}{path}")
        if body is not None:
            request.data = json.dumps({"client_id": self.client_id, **body}).encode()
            request.add_header("Content-Type", "application/json")
        if token:
            request.add_header("Authorization", f"Bearer {token}")
        try:
            with build_opener(NoRedirect).open(request, timeout=10) as response:
                raw = response.read()
                if path == "/dbconnections/change_password":
                    # Auth0 acknowledges a reset with a plain-text email notice.
                    if raw.strip() and not raw.lstrip().startswith((b"<", b"{", b"[")):
                        return
                    raise HTTPException(503, UNAVAILABLE)
                result = json.loads(raw)
                if not isinstance(result, dict):
                    raise ValueError
                return result
        except HTTPError as error:
            with error:
                raise provider_error(error.code, error.read()) from None
        except URLError, TimeoutError, OSError, HTTPClientError:
            raise HTTPException(503, OFFLINE) from None
        except ValueError:
            raise HTTPException(503, UNAVAILABLE) from None

    def sign_in(self, email: str, password: str) -> Identity:
        tokens = self._request(
            "/oauth/token",
            {
                "grant_type": "http://auth0.com/oauth/grant-type/password-realm",
                "username": email,
                "password": password,
                "realm": self.connection,
                "scope": "openid profile email",
            },
        )
        token = tokens.get("access_token")
        if not isinstance(token, str) or not token or not token.isascii() or any(ch.isspace() for ch in token):
            raise HTTPException(503, UNAVAILABLE)
        profile = self._request("/userinfo", token=token)
        name = profile.get("name")
        email = profile.get("email")
        subject = profile.get("sub")
        if not name or name == email:
            name = profile.get("nickname")
        if not all(isinstance(value, str) and value.strip() for value in (subject, name, email)):
            raise HTTPException(503, UNAVAILABLE)
        return Identity(sub=subject, name=name, email=email)

    def create_account(self, email: str, password: str, *, team: str | None = None, name: str | None = None):
        result = self._request(
            "/dbconnections/signup",
            {
                "email": email,
                "password": password,
                "connection": self.connection,
                **({"name": name} if name else {}),
                **({"user_metadata": {"team": team}} if team else {}),
            },
        )
        if not result.get("_id"):
            raise HTTPException(503, UNAVAILABLE)

    def forgot_password(self, email: str):
        self._request("/dbconnections/change_password", {"email": email, "connection": self.connection})
