"""Signed notes the service hands out and takes back: sessions, invites and grants (DECISIONS D-068).

Each kind is signed with its own key, made from the one secret and the kind's name, and the kind is also written inside
the note. So a note of one kind never passes as another, even with the same secret. Every note expires.
"""

import base64
import hashlib
import hmac
import json
import logging
import os
import secrets
import time
from collections.abc import Callable
from functools import cached_property
from pathlib import Path
from typing import Literal

logger = logging.getLogger("uvicorn.error")
type Purpose = Literal["session", "invite", "grant"]
SECRET_FILE = "secret.key"
# A secret shorter than this is a typo or a placeholder, never a key.
SHORTEST_SECRET = 32


def _encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


class Signer:
    def __init__(self, secret: bytes | Callable[[], bytes]):
        """`secret` may be a function that finds it, so nothing is read or written until the first note."""
        self._find = secret if callable(secret) else lambda: secret

    @cached_property
    def _secret(self) -> bytes:
        return self._find()

    def _key(self, purpose: Purpose) -> bytes:
        return hmac.new(self._secret, b"team-scouter:" + purpose.encode(), hashlib.sha256).digest()

    def sign(self, purpose: Purpose, payload: dict, lifetime: float, *, now: float | None = None) -> str:
        expires = (time.time() if now is None else now) + lifetime
        body = _encode(json.dumps({**payload, "kind": purpose, "exp": expires}, separators=(",", ":")).encode())
        mac = hmac.new(self._key(purpose), body.encode(), hashlib.sha256).digest()
        return f"{body}.{_encode(mac)}"

    def read(self, purpose: Purpose, token: str | None, *, now: float | None = None) -> dict | None:
        """The note's payload, or None when it is not this kind, was changed, or has expired."""
        if not token or token.count(".") != 1 or len(token) > 4_000:
            return None
        body, mac = token.split(".")
        try:
            given = _decode(mac)
        except ValueError:
            return None
        expected = hmac.new(self._key(purpose), body.encode(), hashlib.sha256).digest()
        if not hmac.compare_digest(given, expected):
            return None
        try:
            payload = json.loads(_decode(body))
        except ValueError:
            return None
        if not isinstance(payload, dict) or payload.get("kind") != purpose:
            return None
        expires = payload.get("exp")
        if not isinstance(expires, int | float) or expires <= (time.time() if now is None else now):
            return None
        return payload


def _from_setting() -> bytes | None:
    setting = os.environ.get("SCOUTER_SECRET", "").strip()
    if not setting:
        return None
    if len(setting) < SHORTEST_SECRET:
        logger.error("SCOUTER_SECRET is too short to sign with, so a new secret is used until the service stops.")
        return None
    return setting.encode()


def hosted_signer() -> tuple[Signer, bool]:
    """The hosted site's signer, and whether its notes outlive the service. Without `SCOUTER_SECRET` every start makes a
    new secret: sessions and grants then end with the service, as they did before."""
    secret = _from_setting()
    return Signer(secret or secrets.token_bytes(32)), secret is not None


def local_signer(root: Path) -> Signer:
    """The coach's service signs with `SCOUTER_SECRET`, or with a secret it makes once in the store folder, readable by
    the coach's account alone. It is found when first needed."""
    return Signer(lambda: _from_setting() or _store_secret(root))


def _store_secret(root: Path) -> bytes:
    path = root / SECRET_FILE
    root.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        # Written whole under another name and then linked, so a service starting at the same moment never reads half
        # a secret, and the first one to link wins.
        staging = root / f".{SECRET_FILE}.{secrets.token_hex(8)}"
        descriptor = os.open(staging, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(descriptor, "w") as stream:
                stream.write(secrets.token_hex(32))
            os.link(staging, path)
        except FileExistsError:
            pass
        finally:
            staging.unlink(missing_ok=True)
    if path.stat().st_mode & 0o077:
        path.chmod(0o600)
    text = path.read_text().strip()
    if len(text) < SHORTEST_SECRET:
        raise RuntimeError(f"{path} does not hold a secret. Remove it and start the service again.")
    return text.encode()
