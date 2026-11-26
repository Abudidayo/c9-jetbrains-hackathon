"""Flatten the VALORANT ability supplement into one row per cast.

Observed fields (copied as-is): ids, ``in_grid``, ``occurred_at``, ``ability``,
``slot``, ``charges_consumed``, ``quality``, both movement frames.
Interpolated fields (supplied by Cloud9, *not* observations): ``interp_*``.
Derived here (prefixed ``d_``): frame interval and nearest-frame distance.
"""

from __future__ import annotations

from stl_research.config import supplement_path
from stl_research.ingestion.reader import iter_jsonl_zst
from stl_research.profiling.runner import TaskResult


def _vec(prefix: str, v: dict | None) -> dict:
    v = v or {}
    return {f"{prefix}_{k}": v.get(k) for k in ("x", "y", "z")}


def _frame(prefix: str, f: dict | None) -> dict:
    if not f:
        return {f"{prefix}_offset_ms": None, **_vec(f"{prefix}_pos", None), **_vec(f"{prefix}_view", None),
                **_vec(f"{prefix}_vel", None)}
    return {f"{prefix}_offset_ms": f.get("offset_ms"), **_vec(f"{prefix}_pos", f.get("position")),
            **_vec(f"{prefix}_view", f.get("view")), **_vec(f"{prefix}_vel", f.get("velocity"))}


def supplement_task(game: str, series_id: str) -> TaskResult:
    path = supplement_path(series_id)
    if not path.exists():
        return TaskResult(excluded_reason="no supplement file")
    rows = []
    for line_no, rec in enumerate(iter_jsonl_zst(path), 1):
        it = rec.get("interpolated") or {}
        fb, fa = rec.get("frame_before"), rec.get("frame_after")
        row = {
            "series_id": str(rec.get("series_id")),
            "line_no": line_no,
            "game_id": rec.get("game_id"),
            "grid_event_id": rec.get("grid_event_id"),
            "in_grid": rec.get("in_grid"),
            "occurred_at": rec.get("occurred_at"),
            "player_id": rec.get("player_id"),
            "ability": rec.get("ability"),
            "slot": rec.get("slot"),
            "charges_consumed": rec.get("charges_consumed"),
            "quality": rec.get("quality"),
            "has_interpolated": bool(it),
            "interp_weight": it.get("weight"),
            **_vec("interp_pos", it.get("position")),
            **_vec("interp_view", it.get("view")),
            **_vec("interp_vel", it.get("velocity")),
            **_frame("fb", fb),
            **_frame("fa", fa),
            "extra_keys": ";".join(sorted(set(rec) - {
                "series_id", "game_id", "grid_event_id", "in_grid", "occurred_at", "player_id", "ability", "slot",
                "charges_consumed", "frame_before", "frame_after", "interpolated", "quality"})) or None,
        }
        if fb and fa and fb.get("offset_ms") is not None and fa.get("offset_ms") is not None:
            row["d_frame_interval_ms"] = fa["offset_ms"] - fb["offset_ms"]
        else:
            row["d_frame_interval_ms"] = None
        offs = [abs(f["offset_ms"]) for f in (fb, fa) if f and f.get("offset_ms") is not None]
        row["d_nearest_frame_ms"] = min(offs) if offs else None
        rows.append(row)
    return TaskResult(tables={"casts": rows}, summary={"casts": len(rows)})
