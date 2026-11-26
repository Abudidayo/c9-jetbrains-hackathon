"""Resumable, parallel per-series task runner.

A *task* is a function ``(game, series_id) -> TaskResult`` that streams one
series and returns row-level tables. The runner:

* writes each table to ``data/derived/<task>/<game>/<table>/<series_id>.parquet``;
* records a manifest entry per series (``ok`` / ``failed`` / ``excluded``) so an
  interrupted run resumes where it stopped (``--force`` re-runs everything);
* logs one JSON line per series to ``data/logs/<task>.jsonl``.

Everything written here is a restricted derivative and stays git-ignored.
"""

from __future__ import annotations

import json
import time
import traceback
from collections.abc import Callable
from concurrent.futures import ProcessPoolExecutor, as_completed
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import polars as pl

from stl_research.config import DERIVED_DIR, LOG_DIR


@dataclass
class TaskResult:
    tables: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    summary: dict[str, Any] = field(default_factory=dict)
    excluded_reason: str | None = None


TaskFn = Callable[[str, str], TaskResult]


def task_dir(task: str, game: str) -> Path:
    return DERIVED_DIR / task / game


def _manifest_path(task: str, game: str, series_id: str) -> Path:
    return task_dir(task, game) / "_manifest" / f"{series_id}.json"


def _run_one(task: str, fn: TaskFn, game: str, series_id: str) -> dict[str, Any]:
    t0 = time.perf_counter()
    entry: dict[str, Any] = {"task": task, "game": game, "series_id": series_id}
    try:
        res = fn(game, series_id)
        out = task_dir(task, game)
        rows_written = {}
        for name, rows in res.tables.items():
            if not rows:
                continue
            d = out / name
            d.mkdir(parents=True, exist_ok=True)
            df = pl.DataFrame(rows, infer_schema_length=None, strict=False)
            df.write_parquet(d / f"{series_id}.parquet")
            rows_written[name] = df.height
        entry.update(
            status="excluded" if res.excluded_reason else "ok",
            excluded_reason=res.excluded_reason,
            rows=rows_written,
            summary=res.summary,
        )
    except Exception as exc:  # noqa: BLE001 - any failure is recorded per series, never silently dropped
        entry.update(status="failed", error=repr(exc), traceback=traceback.format_exc(limit=6))
    entry["seconds"] = round(time.perf_counter() - t0, 3)
    mp = _manifest_path(task, game, series_id)
    mp.parent.mkdir(parents=True, exist_ok=True)
    mp.write_text(json.dumps(entry, default=str))
    return entry


def run_task(
    task: str,
    fn: TaskFn,
    game: str,
    series_ids: list[str],
    workers: int = 12,
    force: bool = False,
) -> list[dict[str, Any]]:
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    todo = []
    for sid in series_ids:
        mp = _manifest_path(task, game, sid)
        if not force and mp.exists() and json.loads(mp.read_text()).get("status") in ("ok", "excluded"):
            continue
        todo.append(sid)
    print(f"[{task}/{game}] {len(series_ids)} selected, {len(series_ids) - len(todo)} already done, {len(todo)} to run")
    results = []
    t0 = time.perf_counter()
    with open(LOG_DIR / f"{task}.jsonl", "a") as log, ProcessPoolExecutor(max_workers=workers) as pool:
        futs = {pool.submit(_run_one, task, fn, game, sid): sid for sid in todo}
        for i, fut in enumerate(as_completed(futs), 1):
            entry = fut.result()
            results.append(entry)
            log.write(json.dumps({k: v for k, v in entry.items() if k != "summary"}, default=str) + "\n")
            if entry["status"] == "failed":
                print(f"  FAILED {entry['series_id']}: {entry['error']}")
            if i % 50 == 0 or i == len(todo):
                print(f"  {i}/{len(todo)} done ({time.perf_counter() - t0:.0f}s)")
    return results


def manifest(task: str, game: str) -> pl.DataFrame:
    d = task_dir(task, game) / "_manifest"
    rows = [json.loads(p.read_text()) for p in sorted(d.glob("*.json"))] if d.exists() else []
    return pl.DataFrame(
        [{k: (json.dumps(v) if isinstance(v, (dict, list)) else v) for k, v in r.items()} for r in rows],
        infer_schema_length=None,
    )
