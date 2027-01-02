"""Sessions and the default-deny gate for HTTP routes. The live connection has its own check (live.py)."""

import re
import secrets
import time
from collections.abc import Callable
from hashlib import sha256
from threading import Lock
from typing import Annotated, Protocol

from fastapi import APIRouter, FastAPI, HTTPException, Request, Response
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, RootModel, StringConstraints, model_validator
from starlette.concurrency import run_in_threadpool

from .auth0 import Auth0, Coach, Identity
from .limits import Window, client_ip, count_all
from .models import ErrorResponse
from .signing import Signer
from .store import CoachStore

COOKIE = "scouter_session"
LIFETIME = 30 * 24 * 60 * 60
SIGN_IN_REQUIRED = "Sign in to use Team Scouter."
RESET_NOTICE = "If there is an account for this email, we sent a link to reset the password."
PUBLIC_POSTS = {"/auth/sign-in", "/auth/create-account", "/auth/forgot-password"}
# Reading an invite needs no session anywhere: the signed token is the proof (docs/LIVE_SHARING.md).
OPEN_POSTS = {"/invites/open"}
# Their bodies hold a signed token, which a validation error must never repeat.
TOKEN_POSTS = {"/invites/open", "/invites/accept", "/rooms/restore"}
# All that needs a session on the hosted sample site: asking little homie, and working on a game together. Like the
# routes' own patterns, a final newline is allowed, and a room ID may hold any character, so no form of these paths
# gets past the gate.
HOSTED_PROTECTED = re.compile(
    r"(?:/auth/session|/auth/sign-out|/games/[^/]+/ask|/rooms(?:/.*)?|/invites/accept)\n?", re.DOTALL
)
ASKING = re.compile(r"/games/[^/]+/ask\n?")
TOO_MANY_ACCOUNTS = "Too many new accounts on the sample site right now. Try again in 10 minutes."
TOO_MANY_RESETS = "Too many password resets on the sample site right now. Try again in 10 minutes."
# The day's limits, which start again a day after each one counted.
TOO_MANY_ACCOUNTS_TODAY = "Too many new accounts on the sample site today. Try again tomorrow."
TOO_MANY_RESETS_TODAY = "Too many password resets on the sample site today. Try again tomorrow."
RESERVED_EMAIL = "This email can't make an account here. Sign in with the login you were given."
# Printable ASCII without spaces or @: letters from other alphabets can look like these and fold into them.
EMAIL_PATTERN = r"^[!-?A-~]+@[!-?A-~]+\.[!-?A-~]+$"


def email_key(email: str) -> str | None:
    """What two emails are compared by: ASCII in lower case. None for one that isn't ASCII, which matches nothing, as
    `casefold()` would make some different emails the same (ß is ss)."""
    email = email.strip()
    return email.lower() if email.isascii() and email else None


def same_email(one: str, other: str) -> bool:
    key = email_key(one)
    return key is not None and key == email_key(other)


class EmailInput(BaseModel):
    email: Annotated[str, StringConstraints(strip_whitespace=True, max_length=254, pattern=EMAIL_PATTERN)]


class SignIn(EmailInput):
    password: Annotated[str, Field(min_length=1, json_schema_extra={"format": "password", "writeOnly": True})]


class CreateAccount(SignIn):
    password: Annotated[str, Field(min_length=8, json_schema_extra={"format": "password", "writeOnly": True})]
    team: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)] | None = Field(
        None, description="The coach's team. Left out by someone who came to join a game, who gives their name."
    )
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)] | None = Field(
        None, description="The person's name, as the others in a shared game see it."
    )

    @model_validator(mode="after")
    def team_or_name(self):
        if not self.team and not self.name:
            raise ValueError("A team or a name is needed.")
        return self


class SignedIn(Coach):
    guest: bool = Field(
        description="Someone invited to a game on the coach's own computer, who reaches only the games shared with "
        "them. Always false on the hosted site."
    )


def signed_in(request: Request) -> Identity:
    """The signed-in person. The gate sees to it; this also refuses anyone it didn't see, such as on a site without
    sign-in, where the gate isn't there."""
    found = getattr(request.state, "coach", None)
    if found is None:
        raise HTTPException(401, SIGN_IN_REQUIRED)
    return found


class Limits:
    """Limits for each computer, under higher ones for the whole site."""

    def __init__(self, each: list[Window] | None = None, site: list[Window] | None = None):
        self.each = each or []
        self.site = site or []

    def count(self, address: str) -> None:
        count_all([*((window, address) for window in self.each), *((window, "") for window in self.site)])


class Notice(BaseModel):
    message: str


class Session(Identity):
    expires_at: float


class SessionFile(RootModel[dict[str, Session]]):
    pass


class SessionKeeper(Protocol):
    def start(self, coach: Identity, response: Response) -> None: ...

    def lookup(self, token: str | None, *, remove: bool = False) -> Session | None: ...


def set_session_cookie(response: Response, token: str, secure: bool):
    response.set_cookie(COOKIE, token, max_age=LIFETIME, httponly=True, samesite="strict", path="/", secure=secure)


class Sessions:
    # One local service process. Share its read-modify-write lock across app instances.
    lock = Lock()

    def __init__(self, store: CoachStore | None, *, secure: bool = False):
        """Without a store, sessions are kept in memory and end when the service stops."""
        self.store = store
        self.secure = secure
        self._in_memory = SessionFile({})

    def _read(self) -> SessionFile | None:
        return (
            self._in_memory if self.store is None else self.store.read(self.store.root / "sessions.json", SessionFile)
        )

    def _save(self, sessions: SessionFile):
        if self.store is None:
            self._in_memory = sessions
        else:
            self.store.save(self.store.root / "sessions.json", sessions)

    def _active(self):
        saved = self._read()
        entries = saved.root if saved else {}
        now = time.time()
        active = {key: value for key, value in entries.items() if value.expires_at > now}
        return SessionFile(active), len(active) < len(entries)

    def start(self, coach: Identity, response: Response):
        token = secrets.token_urlsafe(32)
        with self.lock:
            sessions, _ = self._active()
            sessions.root[sha256(token.encode()).hexdigest()] = Session(
                **coach.model_dump(), expires_at=time.time() + LIFETIME
            )
            self._save(sessions)
        set_session_cookie(response, token, self.secure)

    def lookup(self, token: str | None, *, remove=False) -> Session | None:
        if not token:
            return None
        key = sha256(token.encode()).hexdigest()
        with self.lock:
            sessions, expired = self._active()
            found = sessions.root.pop(key, None) if remove else sessions.root.get(key)
            if expired or (remove and found):
                self._save(sessions)
            return found


class SignedSessions:
    """The hosted site's sessions when it has `SCOUTER_SECRET`: the cookie is a signed session, so it outlives a
    restart. A session signed out is remembered until it would have expired, so it ends at once in the running
    service. After a restart that memory is gone, but the browser deleted the cookie when it signed out."""

    def __init__(self, signer: Signer, *, secure: bool = False):
        self.signer = signer
        self.secure = secure
        self._lock = Lock()
        self._ended: dict[str, float] = {}

    def start(self, coach: Identity, response: Response):
        payload = {"sid": secrets.token_urlsafe(16), **coach.model_dump(include={"sub", "name", "email"})}
        set_session_cookie(response, self.signer.sign("session", payload, LIFETIME), self.secure)

    def lookup(self, token: str | None, *, remove=False) -> Session | None:
        payload = self.signer.read("session", token)
        if payload is None:
            return None
        fields = [payload.get(key) for key in ("sid", "sub", "name", "email")]
        if not all(isinstance(value, str) and value for value in fields):
            return None
        sid, sub, name, email = fields
        now = time.time()
        with self._lock:
            self._ended = {key: until for key, until in self._ended.items() if until > now}
            if sid in self._ended:
                return None
            if remove:
                self._ended[sid] = payload["exp"]
        return Session(sub=sub, name=name, email=email, expires_at=payload["exp"])


def install_auth(
    app: FastAPI,
    provider: Auth0,
    store: CoachStore | None,
    *,
    secure: bool = False,
    signer: Signer | None = None,
    reserved: frozenset[str] = frozenset(),
    is_guest: Callable[[Identity], bool] = lambda person: False,
):
    """Sign-in for the coach's own service, where every route needs it. Without a store it is the hosted sample
    site's (DECISIONS D-060, D-068): only asking little homie and working on a game together need a session there.
    Its sessions are signed with `signer` when one is given, and kept in memory otherwise. No account is made for a
    `reserved` email: on the hosted site those are the judges', which may ask little homie. `is_guest` tells someone
    invited to a game on the coach's service from the coach."""
    hosted = store is None
    sessions: SessionKeeper = (
        SignedSessions(signer, secure=secure) if hosted and signer else Sessions(store, secure=secure)
    )
    reserved_keys = {key for email in reserved if (key := email_key(email))}
    # The hosted site takes new accounts for people invited to a game (D-068), but never in bulk. Each computer has a
    # limit of its own, so a stranger can't use up what the people invited need; the site as a whole has a higher one.
    new_accounts = (
        Limits(
            each=[Window(10, 600, TOO_MANY_ACCOUNTS), Window(30, 86_400, TOO_MANY_ACCOUNTS_TODAY)],
            site=[Window(50, 600, TOO_MANY_ACCOUNTS), Window(300, 86_400, TOO_MANY_ACCOUNTS_TODAY)],
        )
        if hosted
        else Limits()
    )
    resets = (
        Limits(
            each=[Window(10, 600, TOO_MANY_RESETS), Window(30, 86_400, TOO_MANY_RESETS_TODAY)],
            site=[Window(50, 600, TOO_MANY_RESETS), Window(500, 86_400, TOO_MANY_RESETS_TODAY)],
        )
        if hosted
        else Limits()
    )
    router = APIRouter(prefix="/auth", tags=["Sign in"])

    def signed_in_as(person: Identity) -> SignedIn:
        return SignedIn(name=person.name, email=person.email, guest=is_guest(person))

    @app.middleware("http")
    async def require_session(request: Request, call_next):
        path = request.scope["path"]
        if (
            request.method == "POST"
            and (path in PUBLIC_POSTS or path in OPEN_POSTS)
            or hosted
            and not HOSTED_PROTECTED.fullmatch(path)
            # Nobody can sign in, so there is no such route, and the page says little homie can't answer yet.
            or hosted
            and not provider.configured
            and ASKING.fullmatch(path)
        ):
            return await call_next(request)
        # The public session check needs the same local lookup and 401 as a protected route.
        try:
            coach = (
                await run_in_threadpool(sessions.lookup, request.cookies.get(COOKIE)) if provider.configured else None
            )
        except HTTPException as error:
            return JSONResponse({"detail": error.detail}, status_code=error.status_code)
        if coach is None:
            return JSONResponse({"detail": SIGN_IN_REQUIRED}, status_code=401, headers={"Cache-Control": "no-store"})
        request.state.coach = coach
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, error: RequestValidationError):
        if request.scope["path"] in TOKEN_POSTS:
            # Where and why, never what was sent: the body holds a signed token.
            detail = [{key: problem[key] for key in ("type", "loc", "msg")} for problem in error.errors()]
            if any(problem["loc"][-1] in ("token", "grant") for problem in detail):
                detail = "This link doesn't work. Ask for a new one."
            return JSONResponse({"detail": detail}, status_code=422)
        if request.scope["path"] not in PUBLIC_POSTS:
            return await request_validation_exception_handler(request, error)
        # Validation errors can contain the original input. Never echo a password.
        field = error.errors()[0]["loc"][-1]
        detail = {
            "email": "Enter a valid email address.",
            "password": "Enter a password with 8 or more characters."
            if request.scope["path"] == "/auth/create-account"
            else "Enter your password.",
            "team": "Enter a team name of up to 80 characters.",
            "name": "Enter a name of up to 80 characters.",
        }.get(field, "Check the details you entered and try again.")
        return JSONResponse({"detail": detail}, status_code=422)

    errors = {422: {"model": ErrorResponse}, 429: {"model": ErrorResponse}}
    # The hosted app has no 401 of its own on every route, as the coach's has.
    signed_out = {401: {"model": ErrorResponse, "description": SIGN_IN_REQUIRED}} if hosted else {}

    @router.post("/sign-in", operation_id="signIn", responses={**signed_out, **errors})
    def sign_in(details: SignIn, response: Response) -> SignedIn:
        coach = provider.sign_in(details.email, details.password)
        sessions.start(coach, response)
        response.headers["Cache-Control"] = "no-store"
        return signed_in_as(coach)

    @router.post(
        "/create-account",
        operation_id="createAccount",
        responses={**signed_out, **errors, 400: {"model": ErrorResponse}, 403: {"model": ErrorResponse}},
    )
    def create_account(details: CreateAccount, request: Request, response: Response) -> SignedIn:
        # Sign-up doesn't confirm the email, so anyone could otherwise take a judge's email before the judges do.
        if email_key(details.email) in reserved_keys:
            raise HTTPException(403, RESERVED_EMAIL)
        # Every try counts, so a script can't keep trying either.
        new_accounts.count(client_ip(request))
        provider.create_account(details.email, details.password, team=details.team, name=details.name)
        return sign_in(details, response)

    @router.post("/forgot-password", operation_id="forgotPassword", responses=errors)
    def forgot_password(details: EmailInput, request: Request) -> Notice:
        resets.count(client_ip(request))
        provider.forgot_password(details.email)
        return Notice(message=RESET_NOTICE)

    @router.get("/session", operation_id="getSession", responses=signed_out)
    def current_session(request: Request) -> SignedIn:
        return signed_in_as(request.state.coach)

    @router.post("/sign-out", operation_id="signOut", status_code=204, responses=signed_out)
    def sign_out(request: Request, response: Response) -> None:
        sessions.lookup(request.cookies.get(COOKIE), remove=True)
        response.delete_cookie(COOKIE, path="/", httponly=True, samesite="strict", secure=secure)

    app.include_router(router)
