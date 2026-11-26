"""Command line entry point.

Examples::

    uv run stl run schema --game val --sample pilot
    uv run stl run extract --game lol --all
    uv run stl run extract --game val --series 2748743
    uv run stl run extract --game val --events "VCT Americas" --date-from 2025-03-01
    uv run stl status extract --game val
"""

from __future__ import annotations

import argparse
import importlib
import os

from stl_research.ingestion.catalog import SeriesFilter, series_frame, stratified_sample
from stl_research.profiling.runner import manifest, run_task

# task name -> "module:function"; the function takes (game, series_id).
TASKS = {
    "schema": "stl_research.discovery.tasks:schema_task",
    "supplement_schema": "stl_research.discovery.tasks:supplement_schema_task",
    "extract": "stl_research.profiling.extract:extract_task",
    "supplement": "stl_research.valorant.supplement:supplement_task",
}


def _resolve(task: str):
    mod, fn = TASKS[task].split(":")
    return getattr(importlib.import_module(mod), fn)


def select(args) -> list[str]:
    df = series_frame(args.game)
    df = SeriesFilter(
        events=args.events,
        team_ids=args.team_ids,
        patches=args.patches,
        date_from=args.date_from,
        date_to=args.date_to,
        series_ids=args.series,
    ).apply(df)
    if args.sample == "pilot":
        df = stratified_sample(df, per_stratum=args.per_stratum)
    elif args.sample is None and not (args.all or args.series or args.events or args.team_ids):
        raise SystemExit("choose --all, --sample pilot or a filter")
    return df["series_id"].to_list()


def main() -> None:
    ap = argparse.ArgumentParser(prog="stl")
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("task", choices=sorted(TASKS))
    r.add_argument("--game", choices=["val", "lol"], required=True)
    r.add_argument("--all", action="store_true")
    r.add_argument("--sample", choices=["pilot"])
    r.add_argument("--per-stratum", type=int, default=1)
    r.add_argument("--series", nargs="*")
    r.add_argument("--events", nargs="*")
    r.add_argument("--team-ids", nargs="*")
    r.add_argument("--patches", nargs="*")
    r.add_argument("--date-from")
    r.add_argument("--date-to")
    r.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 4) - 4))
    r.add_argument("--force", action="store_true")
    s = sub.add_parser("status")
    s.add_argument("task", choices=sorted(TASKS))
    s.add_argument("--game", choices=["val", "lol"], required=True)
    args = ap.parse_args()

    if args.cmd == "run":
        ids = select(args)
        res = run_task(args.task, _resolve(args.task), args.game, ids, workers=args.workers, force=args.force)
        failed = [r for r in res if r["status"] == "failed"]
        print(f"done: {len(res)} run, {len(failed)} failed")
    else:
        m = manifest(args.task, args.game)
        if m.is_empty():
            print("no manifest")
            return
        print(m.group_by("status").len())
        print(m.filter(m["status"] != "ok").select("series_id", "status", *[c for c in ("error", "excluded_reason") if c in m.columns]))


if __name__ == "__main__":
    main()
