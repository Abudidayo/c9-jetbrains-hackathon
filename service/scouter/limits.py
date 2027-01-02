"""How often something may happen, counted in memory. The counts start again when the service does."""

import time
from collections import Counter, deque
from collections.abc import Callable
from datetime import UTC, datetime
from threading import Lock

from fastapi import HTTPException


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


class BodyLimit:
    """Refuses request bodies over `most` bytes on paths under `prefix`, before they are read into memory."""

    def __init__(self, app, most: int, prefix: str):
        self.app = app
        self.most = most
        self.prefix = prefix

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].startswith(self.prefix):
            return await self.app(scope, receive, send)
        headers = dict(scope["headers"])
        declared = headers.get(b"content-length", b"0")
        if not declared.isdigit() or int(declared) > self.most:
            return await _too_big(send)
        seen = 0

        async def limited():
            nonlocal seen
            message = await receive()
            if message["type"] == "http.request":
                seen += len(message.get("body", b""))
                if seen > self.most:
                    raise _TooBig
            return message

        try:
            await self.app(scope, limited, send)
        except _TooBig:
            await _too_big(send)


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
