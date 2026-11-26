"""Discovery tasks: per-series schema profile and feed-level structural audit."""

from __future__ import annotations

from collections import Counter

from stl_research.config import feed_path, supplement_path
from stl_research.discovery.schema import SchemaProfile
from stl_research.ingestion.reader import iter_envelopes, iter_jsonl_zst
from stl_research.profiling.runner import TaskResult

TYPES = ("null", "bool", "int", "float", "str", "array", "object")


def schema_task(game: str, series_id: str) -> TaskResult:
    prof = SchemaProfile()
    for ctx in iter_envelopes(feed_path(game, series_id)):
        for ev in ctx.envelope.get("events") or []:
            prof.add_event(series_id, ev, full_state_sample=True)
    rows = []
    for (et, section, path), ps in prof.paths.items():
        row = {
            "series_id": series_id,
            "event_type": et,
            "section": section,
            "path": path,
            "events_of_type": prof.events_by_type[et],
            "events_present": ps.events_present,
            "null_only_events": ps.null_events,
        }
        for t in TYPES:
            row[f"n_{t}"] = ps.types.get(t, 0)
        rows.append(row)
    keys = [
        {"series_id": series_id, "event_type": et, "key": k, "count": c, "events_of_type": prof.events_by_type[et]}
        for et, ctr in prof.event_keys.items()
        for k, c in ctr.items()
    ]
    return TaskResult(tables={"paths": rows, "event_keys": keys})


def supplement_schema_task(game: str, series_id: str) -> TaskResult:
    """Schema of the VALORANT ability supplement (one record per cast)."""
    from stl_research.discovery.schema import walk_paths

    path = supplement_path(series_id)
    if not path.exists():
        return TaskResult(excluded_reason="no supplement file")
    counts: Counter = Counter()
    types: dict[str, Counter] = {}
    n = 0
    for rec in iter_jsonl_zst(path):
        n += 1
        seen: dict[str, set[str]] = {}
        walk_paths(rec, "", seen)
        for p, ts in seen.items():
            counts[p] += 1
            c = types.setdefault(p, Counter())
            for t in ts:
                c[t] += 1
    rows = []
    for p, c in counts.items():
        row = {"series_id": series_id, "path": p, "records": n, "present": c}
        for t in TYPES:
            row[f"n_{t}"] = types[p].get(t, 0)
        rows.append(row)
    return TaskResult(tables={"paths": rows}, summary={"records": n})
