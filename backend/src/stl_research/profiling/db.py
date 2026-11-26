"""DuckDB views over the derived Parquet tables and the index CSVs.

``connect()`` returns an in-memory DuckDB connection with one view per derived
table, named ``{game}_{table}`` (e.g. ``val_kills``, ``lol_draft``), plus:

* ``{game}_series``  - ``{game}/series.csv``
* ``meta_{name}``    - ``meta/{name}.csv`` (all columns as VARCHAR)
* ``val_casts``      - the flattened ability supplement
"""

from __future__ import annotations

import json
from pathlib import Path

import duckdb

from stl_research.config import DATA_DIR, DERIVED_DIR, METRICS_DIR


def connect(threads: int = 8) -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    con.execute(f"set threads={threads}")
    for game in ("val", "lol"):
        con.execute(
            f"create view {game}_series as select * from read_csv('{DATA_DIR / game / 'series.csv'}', all_varchar=true)"
        )
        base = DERIVED_DIR / "extract" / game
        if base.exists():
            for d in sorted(p for p in base.iterdir() if p.is_dir() and not p.name.startswith("_")):
                con.execute(
                    f"create view {game}_{d.name} as select * from "
                    f"read_parquet('{d}/*.parquet', union_by_name=true)"
                )
    for name in ("games", "rosters", "teams", "players", "tournaments", "characters"):
        con.execute(
            f"create view meta_{name} as select * from read_csv('{DATA_DIR / 'meta' / f'{name}.csv'}', all_varchar=true)"
        )
    casts = DERIVED_DIR / "supplement" / "val" / "casts"
    if casts.exists():
        con.execute(f"create view val_casts as select * from read_parquet('{casts}/*.parquet', union_by_name=true)")
    return con


def save_metrics(name: str, obj) -> Path:
    """Write aggregate-only metrics (safe to commit) to reports/metrics/<name>.json."""
    METRICS_DIR.mkdir(parents=True, exist_ok=True)
    p = METRICS_DIR / f"{name}.json"
    p.write_text(json.dumps(obj, indent=2, default=str))
    return p


def rows(con: duckdb.DuckDBPyConnection, sql: str) -> list[dict]:
    cur = con.execute(sql)
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]
