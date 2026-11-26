"""Reproduce the Phase 4 VALORANT reference results with the engine copy in this repo (local mode only).

Runs the same pipeline as ``stl_research.valorant.playbook_v2.main`` (single, unordered and ordered families plus the
shuffled-order null) and compares it with the research repo's ``phase4_playbook.json``. The Phase 3 "fate of the 19"
section is research history and is not recomputed.

Needs the licensed GRID data and the derived Parquet extracts, both outside the tracked tree:

    STL_DATA_DIR=<GRID starter clone> STL_DERIVED_DIR=<derived dir> \
    MOTIF_SCOUT_REFERENCE=<research repo>/reports/metrics/phase4_playbook.json \
    uv run --project backend python scripts/check_golden.py

Prints only aggregate counts. Exit code 0 = identical, 1 = mismatch, 2 = inputs missing.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

FAMILY_KEYS = ("candidates", "tested_with_peers", "insufficient_peer_evidence", "classes", "primary_peer_level",
               "median_rate_ratio")
RETAINED_KEYS = ("team", "map", "pattern", "class", "primary_peer_level", "team_rate", "peer_rate", "p_holm", "q_bh",
                 "permutation_p", "directionality")


def run_engine() -> dict:
    from stl_research.profiling.db import connect, rows
    from stl_research.valorant import playbook as PB
    from stl_research.valorant import playbook_v2 as PV

    con = connect(threads=max(1, (os.cpu_count() or 4) - 2))
    names = {r["team_id"]: r["name"] for r in rows(con, "select team_id, name from meta_teams where title='val'")}
    rounds = PB.build_rounds(con)
    PV.PB_BOUNDS.update(PV.capture_bounds(con)["phase3"])
    out: dict = {"rounds": len(rounds), "series": len({r["series_id"] for r in rounds})}
    ordered = []
    for kind in ("single", "unordered", "ordered"):
        res = PV.corrected_test(rounds, names, kind)
        out[kind] = PV.summarise(res)
        if kind == "ordered":
            ordered = res
    shuf = PV.shuffled_rounds(rounds, PV.token_events(con, rounds))
    out["ordered_shuffled_null"] = PV.summarise(PV.corrected_test(shuf, names, "ordered"))
    keep = [r for r in ordered if r["class"] in ("Robust", "Promising but uncertain")]
    out["ordered_retained"] = sorted(
        keep, key=lambda r: (r["class"] != "Robust", r.get("p_holm", 1), r["team"], r["map"], r["pattern"]))
    return out


def canon(x) -> str:
    """Order-insensitive JSON form; the round trip first turns non-string keys (e.g. None) into strings."""
    return json.dumps(json.loads(json.dumps(x, default=str)), sort_keys=True)


def compare(got: dict, ref: dict) -> list[str]:
    diffs = []
    for k in ("rounds", "series"):
        if got[k] != ref[k]:
            diffs.append(f"{k}: {got[k]} != {ref[k]}")
    for fam in ("single", "unordered", "ordered", "ordered_shuffled_null"):
        for k in FAMILY_KEYS:
            if canon(got[fam].get(k)) != canon(ref[fam].get(k)):
                diffs.append(f"{fam}.{k} differs")
    g = [tuple(canon(r.get(k)) for k in RETAINED_KEYS) for r in got["ordered_retained"]]
    r = [tuple(canon(x.get(k)) for k in RETAINED_KEYS) for x in ref["ordered_retained"]]
    if g != r:
        diffs.append(f"ordered_retained differs ({len(g)} vs {len(r)} patterns)")
    return diffs


def main() -> int:
    ref_path = os.environ.get("MOTIF_SCOUT_REFERENCE")
    if not ref_path or not Path(ref_path).is_file():
        print("MOTIF_SCOUT_REFERENCE must point to the research repo's phase4_playbook.json", file=sys.stderr)
        return 2
    from stl_research.config import DATA_DIR, DERIVED_DIR

    if not (DATA_DIR / "val" / "series.csv").is_file() or not (DERIVED_DIR / "extract" / "val").is_dir():
        print(f"GRID data or derived extracts not found (STL_DATA_DIR={DATA_DIR}, STL_DERIVED_DIR={DERIVED_DIR})",
              file=sys.stderr)
        return 2
    ref = json.loads(Path(ref_path).read_text())
    got = run_engine()
    for fam in ("single", "unordered", "ordered", "ordered_shuffled_null"):
        f = got[fam]
        print(f"{fam:22s} candidates={f['candidates']:5d} tested={f['tested_with_peers']:4d} classes={f['classes']}")
    robust = sum(1 for r in got["ordered_retained"] if r["class"] == "Robust")
    print(f"rounds={got['rounds']} series={got['series']} ordered Robust={robust} "
          f"retained={len(got['ordered_retained'])}")
    diffs = compare(got, ref)
    if diffs:
        print("MISMATCH vs Phase 4 reference:\n  " + "\n  ".join(diffs))
        return 1
    print("OK: identical to the Phase 4 reference")
    return 0


if __name__ == "__main__":
    sys.exit(main())
