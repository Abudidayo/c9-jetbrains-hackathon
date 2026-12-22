"""Local sessions and the default-deny gate for HTTP routes."""

import re
import secrets
import time
from hashlib import sha256
from threading import Lock
from typing import Annotated

from fastapi import APIRouter, FastAPI, HTTPException, Request, Response
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, RootModel, StringConstraints
from starlette.concurrency import run_in_threadpool

from .auth0 import Auth0, Coach, Identity
from .models import ErrorResponse
from .store import CoachStore

COOKIE = "scouter_session"
LIFETIME = 30 * 24 * 60 * 60
SIGN_IN_REQUIRED = "Sign in to use Team Scouter."
RESET_NOTICE = "If there is an account for this email, we sent a link to reset the password."
PUBLIC_POSTS = {"/auth/sign-in", "/auth/create-account", "/auth/forgot-password"}
# All that needs a session on the hosted sample site. Like the routes' own patterns, `$` also matches before a final
# newline, so no form of these paths gets past the gate.
HOSTED_PROTECTED = re.compile(r"(?:/auth/session|/auth/sign-out|/games/[^/]+/ask)$")


class EmailInput(BaseModel):
    email: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
    ]


class SignIn(EmailInput):
    password: Annotated[str, Field(min_length=1, json_schema_extra={"format": "password", "writeOnly": True})]


class CreateAccount(SignIn):
    password: Annotated[str, Field(min_length=8, json_schema_extra={"format": "password", "writeOnly": True})]
    team: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class Notice(BaseModel):
    message: str


class Session(Identity):
    expires_at: float


class SessionFile(RootModel[dict[str, Session]]):
    pass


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
        response.set_cookie(
            COOKIE, token, max_age=LIFETIME, httponly=True, samesite="strict", path="/", secure=self.secure
        )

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


def install_auth(app: FastAPI, provider: Auth0, store: CoachStore | None, *, secure: bool = False):
    """Sign-in for the coach's own service, where every route needs it. Without a store it is the hosted sample
    site's (DECISIONS D-060): only asking little homie needs a session, sessions are kept in memory, and no account can
    be created."""
    hosted = store is None
    sessions = Sessions(store, secure=secure)
    router = APIRouter(prefix="/auth", tags=["Sign in"])

    @app.middleware("http")
    async def require_session(request: Request, call_next):
        path = request.scope["path"]
        if request.method == "POST" and path in PUBLIC_POSTS or hosted and not HOSTED_PROTECTED.match(path):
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
        }.get(field, "Check the details you entered and try again.")
        return JSONResponse({"detail": detail}, status_code=422)

    errors = {422: {"model": ErrorResponse}, 429: {"model": ErrorResponse}}
    # The hosted app has no 401 of its own on every route, as the coach's has.
    signed_out = {401: {"model": ErrorResponse, "description": SIGN_IN_REQUIRED}} if hosted else {}

    @router.post("/sign-in", operation_id="signIn", responses={**signed_out, **errors})
    def sign_in(details: SignIn, response: Response) -> Coach:
        coach = provider.sign_in(details.email, details.password)
        sessions.start(coach, response)
        response.headers["Cache-Control"] = "no-store"
        return coach

    if not hosted:

        @router.post(
            "/create-account", operation_id="createAccount", responses={**errors, 400: {"model": ErrorResponse}}
        )
        def create_account(details: CreateAccount, response: Response) -> Coach:
            provider.create_account(details.email, details.password, details.team)
            return sign_in(details, response)

        @router.post("/forgot-password", operation_id="forgotPassword", responses=errors)
        def forgot_password(details: EmailInput) -> Notice:
            provider.forgot_password(details.email)
            return Notice(message=RESET_NOTICE)

    @router.get("/session", operation_id="getSession", responses=signed_out)
    def current_session(request: Request) -> Coach:
        return request.state.coach

    @router.post("/sign-out", operation_id="signOut", status_code=204, responses=signed_out)
    def sign_out(request: Request, response: Response) -> None:
        sessions.lookup(request.cookies.get(COOKIE), remove=True)
        response.delete_cookie(COOKIE, path="/", httponly=True, samesite="strict", secure=secure)

    app.include_router(router)
