"""Path-level schema discovery for GRID events.

For every event type and every *section* of an event (``actor.state``,
``target.stateDelta``, ``seriesStateDelta``...) this records which JSON paths
occur, how often, with which value types, and how often they are null. Arrays
are collapsed to ``[]`` so ``games[].teams[].players[].position.x`` is one path.

Denominators: ``events`` counts events of the type; a path's ``events_present``
counts events of that type in which the path occurs at least once. So
``events_present / events`` is the structural presence rate for that type.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Any

SECTIONS = (
    "actor.state",
    "actor.stateDelta",
    "target.state",
    "target.stateDelta",
    "seriesStateDelta",
    "seriesState.partial",
    "seriesState.full",
)


def _type_name(v: Any) -> str:
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, int):
        return "int"
    if isinstance(v, float):
        return "float"
    if isinstance(v, str):
        return "str"
    if isinstance(v, list):
        return "array"
    return "object"


def walk_paths(obj: Any, prefix: str, out: dict[str, set[str]], max_depth: int = 12) -> None:
    """Collect ``path -> {types}`` for every leaf and container in ``obj``."""
    stack = [(prefix, obj, 0)]
    while stack:
        path, v, depth = stack.pop()
        t = _type_name(v)
        out.setdefault(path, set()).add(t)
        if depth >= max_depth:
            continue
        if t == "object":
            for k, child in v.items():
                stack.append((f"{path}.{k}" if path else k, child, depth + 1))
        elif t == "array":
            for child in v:
                stack.append((f"{path}[]", child, depth + 1))


@dataclass
class PathStats:
    events_present: int = 0
    types: Counter = field(default_factory=Counter)  # events in which each type occurred
    null_events: int = 0


@dataclass
class SchemaProfile:
    """Accumulates path statistics; mergeable across files."""

    events_by_type: Counter = field(default_factory=Counter)
    series_by_type: dict[str, set[str]] = field(default_factory=lambda: defaultdict(set))
    paths: dict[tuple[str, str, str], PathStats] = field(default_factory=dict)
    event_keys: dict[str, Counter] = field(default_factory=lambda: defaultdict(Counter))

    def add_event(self, series_id: str, event: dict[str, Any], full_state_sample: bool) -> None:
        et = event.get("type", "<missing>")
        self.events_by_type[et] += 1
        self.series_by_type[et].add(series_id)
        for k in event:
            self.event_keys[et][k] += 1
        sections: list[tuple[str, Any]] = []
        for side in ("actor", "target"):
            node = event.get(side) or {}
            for sub in ("state", "stateDelta"):
                if sub in node:
                    sections.append((f"{side}.{sub}", node[sub]))
        if "seriesStateDelta" in event:
            sections.append(("seriesStateDelta", event["seriesStateDelta"]))
        if "seriesState" in event:
            if event.get("includesFullState"):
                if full_state_sample:
                    sections.append(("seriesState.full", event["seriesState"]))
            else:
                sections.append(("seriesState.partial", event["seriesState"]))
        for section, obj in sections:
            seen: dict[str, set[str]] = {}
            walk_paths(obj, "", seen)
            for path, types in seen.items():
                ps = self.paths.setdefault((et, section, path), PathStats())
                ps.events_present += 1
                for t in types:
                    ps.types[t] += 1
                if types == {"null"}:
                    ps.null_events += 1

    def rows(self) -> list[dict[str, Any]]:
        out = []
        for (et, section, path), ps in self.paths.items():
            out.append(
                {
                    "event_type": et,
                    "section": section,
                    "path": path,
                    "events_of_type": self.events_by_type[et],
                    "events_present": ps.events_present,
                    "null_events": ps.null_events,
                    "types": ";".join(f"{t}:{c}" for t, c in sorted(ps.types.items())),
                }
            )
        return out
