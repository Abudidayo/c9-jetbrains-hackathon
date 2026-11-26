"""Streaming readers for GRID feeds and the VALORANT ability supplement.

Files are zstd-compressed JSON Lines. They are streamed line by line and never
fully decompressed to disk. A feed can contain more than one *feed session*
(``grid-started-feed`` ... ``grid-ended-feed``); ``sequenceNumber`` restarts at 1
in each session, so every envelope is tagged with a 1-based session index.
"""

from __future__ import annotations

from collections.abc import Iterator
from compression import zstd
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import orjson


def iter_jsonl_zst(path: Path) -> Iterator[dict[str, Any]]:
    """Yield one parsed JSON object per line of a ``.jsonl.zst`` file."""
    with zstd.open(path, "rb") as fh:
        for line in fh:
            if line.strip():
                yield orjson.loads(line)


@dataclass(slots=True)
class EnvelopeCtx:
    """An envelope plus the context needed to interpret its events."""

    session: int
    line_no: int  # 1-based line number in the file (stable, file-order position)
    envelope: dict[str, Any]

    @property
    def occurred_at(self) -> str | None:
        return self.envelope.get("occurredAt")

    @property
    def sequence_number(self) -> int | None:
        return self.envelope.get("sequenceNumber")


def iter_envelopes(path: Path) -> Iterator[EnvelopeCtx]:
    """Yield envelopes tagged with their feed session.

    A new session starts at every envelope containing a ``grid-started-feed``
    event, which is the only reliable boundary (sequence numbers restart there).
    """
    session = 0
    for line_no, env in enumerate(iter_jsonl_zst(path), start=1):
        events = env.get("events") or []
        if session == 0:
            session = 1  # the first envelope always opens session 1
        elif any(e.get("type") == "grid-started-feed" for e in events):
            session += 1
        yield EnvelopeCtx(session=session, line_no=line_no, envelope=env)
