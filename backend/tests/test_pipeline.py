from __future__ import annotations

from stl_research.discovery.schema import SchemaProfile, walk_paths
from stl_research.ingestion.reader import iter_envelopes
from stl_research.profiling.extract import extract_task
from stl_research.valorant.supplement import supplement_task


def test_sessions_split_on_grid_started_feed(data_dir):
    envs = list(iter_envelopes(data_dir / "val" / "events_1_grid.jsonl.zst"))
    assert [e.session for e in envs] == [1, 1, 1, 1, 1, 2, 2]
    assert [e.line_no for e in envs] == list(range(1, 8))


def test_walk_paths_collapses_arrays():
    out: dict = {}
    walk_paths({"games": [{"teams": [{"id": "a"}, {"id": None}]}]}, "", out)
    assert out["games[].teams[].id"] == {"str", "null"}
    assert out["games"] == {"array"}


def test_schema_profile_counts_presence_once_per_event():
    p = SchemaProfile()
    e = {"type": "x-y-z", "actor": {"state": {"a": [1, 2, 3]}}}
    p.add_event("s", e, full_state_sample=False)
    p.add_event("s", e, full_state_sample=False)
    assert p.events_by_type["x-y-z"] == 2
    assert p.paths[("x-y-z", "actor.state", "a[]")].events_present == 2


def test_extract_reversal_rounds_positions_and_audit(data_dir):
    res = extract_task("val", "1")
    t = res.tables
    events = {e["event_id"]: e for e in t["events"]}
    # the reversal has a new id and must be matched to the original cast by (type, actor, target, game)
    assert events["e4"]["reversed"] is True
    assert events["e5"]["is_reversal"] is True
    # round state machine assigns the cast to round 1
    assert events["e4"]["round_seq"] == 1
    # stale positions (unchanged d1) are not recorded twice
    fresh_d1 = [p for p in t["positions"] if p["player_id"] == "d1"]
    assert len(fresh_d1) == 1
    audits = {a["session"]: a for a in t["feed_audit"]}
    assert set(audits) == {1, 2}
    assert audits[1]["reversals_matched"] == 1
    assert audits[1]["seq_gaps"] == 1 and audits[1]["seq_missing_numbers"] == 1  # sequence 5 is missing
    assert audits[1]["type_invariant_violations"] == 0
    assert len(t["games"]) == 1 and t["games"][0]["map"] == "ascent"


def test_supplement_flatten_derived_fields(data_dir):
    rows = supplement_task("val", "1").tables["casts"]
    assert len(rows) == 1
    r = rows[0]
    assert r["d_frame_interval_ms"] == 200
    assert r["d_nearest_frame_ms"] == 50
    assert r["interp_pos_x"] == 1.25 and r["quality"] == "ok"
