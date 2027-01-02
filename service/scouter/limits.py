"""How often something may happen, counted in memory. The counts start again when the service does."""

import asyncio
import time
from collections import Counter, deque
from collections.abc import Callable, Iterable
from datetime import UTC, datetime
from threading import Lock
from weakref import WeakKeyDictionary

from fastapi import HTTPException
from starlette.requests import HTTPConnection


class Window:
    """At most `most` times in any `seconds`, for each key."""

    def __init__(self, most: int, seconds: float, message: str, *, clock: Callable[[], float] = time.monotonic):
        self.most = most
        self.seconds = seconds
        self.message = message
        self._clock = clock
        self._lock = Lock()
        self._times: dict[str, deque[float]] = {}

    def _recent(self, key: str, now: float) -> deque[float]:
        times = self._times.setdefault(key, deque())
        while times and times[0] <= now - self.seconds:
            times.popleft()
        return times

    def check(self, key: str = "") -> None:
        """Raises 429 when this would be one too many. Counts nothing."""
        with self._lock:
            if len(self._recent(key, self._clock())) >= self.most:
                raise HTTPException(429, self.message)

    def count(self, key: str = "") -> None:
        """Raises 429 when this is one too many, and counts it otherwise."""
        with self._lock:
            now = self._clock()
            times = self._recent(key, now)
            if len(times) >= self.most:
                raise HTTPException(429, self.message)
            times.append(now)
            if len(self._times) > 10_000:
                # Keys seen once and long gone stay out of memory.
                for stale in [other for other, kept in self._times.items() if not self._recent(other, now)]:
                    del self._times[stale]


class Daily:
    """At most `most` times a UTC day, for each key."""

    def __init__(self, most: int, message: str, *, today: Callable[[], str] | None = None):
        self.most = most
        self.message = message
        self._today = today or (lambda: datetime.now(UTC).date().isoformat())
        self._lock = Lock()
        self._day = ""
        self._counts: Counter[str] = Counter()

    def _fresh(self) -> Counter[str]:
        if (today := self._today()) != self._day:
            self._day, self._counts = today, Counter()
        return self._counts

    def check(self, key: str = "") -> None:
        with self._lock:
            if self._fresh()[key] >= self.most:
                raise HTTPException(429, self.message)

    def count(self, key: str = "") -> None:
        with self._lock:
            counts = self._fresh()
            if counts[key] >= self.most:
                raise HTTPException(429, self.message)
            counts[key] += 1


type Limit = Window | Daily


def count_all(limits: Iterable[tuple[Limit, str]]) -> None:
    """Counts one try against every limit, or none when any of them is reached."""
    limits = list(limits)
    for limit, key in limits:
        limit.check(key)
    for limit, key in limits:
        limit.count(key)


def client_ip(connection: HTTPConnection) -> str:
    """The address of the person's computer, as well as it can be known.

    On Render, requests reach the service through Cloudflare and Render's load balancer, so the connection's own address
    is theirs. Cloudflare writes `CF-Connecting-IP` on every request that reaches a Render web service and replaces
    whatever the caller sent, while `X-Forwarded-For` is only added to, so its first entries are the caller's to choose
    (https://render.com/articles/host-pocketbase-on-render, and "Render appended the visitor IP to X-Forwarded-For and
    also sent it in True-Client-Ip and CF-Connecting-Ip" in https://render.com/articles/how-to-proxy-analytics-through-
    your-own-domain). So the header is read only on Render, where nobody can reach the service without Cloudflare."""
    if getattr(connection.app.state, "behind_render", False):
        given = connection.headers.get("cf-connecting-ip", "").strip()
        if given:
            return given[:64]
    return connection.client.host if connection.client else ""


class BodyLimit:
    """Refuses request bodies over `most` bytes on paths under `prefix`, and over `elsewhere` on the others, before they
    are read into memory. A body over `big` bytes waits for the one before it to be done, so only one is parsed and
    checked at a time: parsed JSON takes many times the room of its text."""

    def __init__(self, app, most: int, prefix: str, elsewhere: int | None = None, big: int = 256 * 1024):
        self.app = app
        self.most = most
        self.prefix = prefix
        self.elsewhere = elsewhere
        self.big = big
        # One lock for each event loop: the service has one; the tests start several.
        self._turns: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Lock] = WeakKeyDictionary()

    def _turn(self) -> asyncio.Lock:
        loop = asyncio.get_running_loop()
        if (lock := self._turns.get(loop)) is None:
            lock = self._turns[loop] = asyncio.Lock()
        return lock

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        most = self.most if scope["path"].startswith(self.prefix) else self.elsewhere
        if most is None:
            return await self.app(scope, receive, send)
        headers = dict(scope["headers"])
        declared = headers.get(b"content-length", b"0")
        if not declared.isdigit() or int(declared) > most:
            return await _too_big(send)
        if int(declared) <= self.big and b"transfer-encoding" not in headers:
            return await self._limited(scope, receive, send, most)
        # A big body, or one sent in pieces that doesn't say how big it is, is read whole first, so someone sending
        # slowly never holds up the others, and then waits its turn.
        body = await _whole(receive, most)
        if body is None:
            return await _too_big(send)
        if isinstance(body, dict):
            return  # The caller went away.
        async with self._turn():
            await self.app(scope, _replay(body, receive), send)

    async def _limited(self, scope, receive, send, most: int):
        seen = 0

        async def limited():
            nonlocal seen
            message = await receive()
            if message["type"] == "http.request":
                seen += len(message.get("body", b""))
                if seen > most:
                    raise _TooBig
            return message

        try:
            await self.app(scope, limited, send)
        except _TooBig:
            await _too_big(send)


async def _whole(receive, most: int) -> bytes | dict | None:
    """The whole body, None when it is over `most`, or the disconnect message when the caller went away."""
    chunks: list[bytes] = []
    seen = 0
    while True:
        message = await receive()
        if message["type"] != "http.request":
            return message
        chunk = message.get("body", b"")
        seen += len(chunk)
        if seen > most:
            return None
        chunks.append(chunk)
        if not message.get("more_body", False):
            return b"".join(chunks)


def _replay(body: bytes, receive):
    given = False

    async def replay():
        nonlocal given
        if given:
            return await receive()
        given = True
        return {"type": "http.request", "body": body, "more_body": False}

    return replay


class _TooBig(Exception):
    pass


async def _too_big(send):
    body = b'{"detail":"This is too big to keep on the sample site. Remove some drawings or snapshots."}'
    await send(
        {
            "type": "http.response.start",
            "status": 413,
            "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
        }
    )
    await send({"type": "http.response.body", "body": body})
