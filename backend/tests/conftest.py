"""Synthetic fixtures. No licensed GRID data is used or stored by the tests."""

from __future__ import annotations

import json
from compression import zstd
from pathlib import Path

import pytest


def write_jsonl_zst(path: Path, records: list[dict]) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    with zstd.open(path, "wb") as fh:
        for r in records:
            fh.write((json.dumps(r) + "\n").encode())
    return path


def env(seq: int, t: str, events: list[dict], sid: str = "1") -> dict:
    return {"id": f"env-{sid}-{seq}-{t}", "correlationId": "c", "occurredAt": t, "seriesId": sid,
            "sequenceNumber": seq, "events": events}


def ev(eid: str, actor_type: str, action: str, target_type: str, actor: dict | None = None,
       target: dict | None = None, full: bool = False, series_state: dict | None = None, ssd: dict | None = None) -> dict:
    e = {"id": eid, "type": f"{actor_type}-{action}-{target_type}", "action": action,
         "actor": {"type": actor_type, **(actor or {})}, "target": {"type": target_type, **(target or {})},
         "includesFullState": full}
    if series_state is not None:
        e["seriesState"] = series_state
    if ssd is not None:
        e["seriesStateDelta"] = ssd
    return e


def player(pid: str, tid: str, x: float, y: float) -> dict:
    return {"id": pid, "name": pid, "position": {"x": x, "y": y}}


def game_state(gid: str, positions: dict[str, tuple[float, float]], full: bool = False) -> dict:
    teams = [
        {"id": "T1", "side": "attacker", "players": [player(p, "T1", *xy) for p, xy in positions.items() if p.startswith("a")]},
        {"id": "T2", "side": "defender", "players": [player(p, "T2", *xy) for p, xy in positions.items() if p.startswith("d")]},
    ]
    g = {"id": gid, "started": True, "finished": False, "clock": {"currentSeconds": 100}, "teams": teams}
    if full:
        g.update({"map": {"name": "ascent"}, "titleVersion": {"name": "1.0"}, "segments": []})
    return {"id": "1", "valid": True, "games": [g]}


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    """A fake data repo with one VALORANT series (two sessions) wired into the config."""
    root = tmp_path / "data_repo"
    gid = "G1"
    pos = {"a1": (0.0, 0.0), "d1": (100.0, 100.0)}
    s1 = [
        env(1, "2025-01-01T00:00:00.000Z", [ev("e1", "grid", "started", "feed", full=True, series_state={"id": "1", "games": []})]),
        env(2, "2025-01-01T00:00:01.000Z", [ev("e2", "series", "started", "game", target={"id": gid}, full=True,
                                               series_state=game_state(gid, pos, full=True))]),
        env(3, "2025-01-01T00:00:02.000Z", [ev("e3", "game", "started", "round", actor={"id": gid},
                                               target={"id": "round-1", "state": {"sequenceNumber": 1}},
                                               series_state=game_state(gid, pos), ssd={"games": [{"id": gid}]})]),
        # ability cast moves a1; d1 unchanged -> 1 fresh + 1 stale observation
        env(4, "2025-01-01T00:00:03.000Z", [ev("e4", "player", "used", "ability",
                                               actor={"id": "a1", "state": {"teamId": "T1", "side": "attacker", "game": {"position": {"x": 5.0, "y": 5.0}}}},
                                               target={"id": "smoke", "state": {"charges": 0}},
                                               series_state=game_state(gid, {"a1": (5.0, 5.0), "d1": (100.0, 100.0)}),
                                               ssd={"games": [{"id": gid}]})]),
        # reversal of the cast above (new id, same actor/target)
        env(6, "2025-01-01T00:00:04.000Z", [ev("e5", "player", "!used", "ability", actor={"id": "a1", "state": {}},
                                               target={"id": "smoke", "state": {}}, ssd={"games": [{"id": gid}]})]),
    ]
    s2 = [
        env(1, "2025-01-03T00:00:00.000Z", [ev("f1", "grid", "started", "feed", full=True, series_state={"id": "1", "games": []})]),
        env(2, "2025-01-03T00:00:01.000Z", [ev("f2", "grid", "ended", "feed")]),
    ]
    write_jsonl_zst(root / "val" / "events_1_grid.jsonl.zst", s1 + s2)
    write_jsonl_zst(root / "val-ability-supplements" / "1.jsonl.zst", [
        {"series_id": "1", "game_id": gid, "grid_event_id": "e4", "in_grid": True, "occurred_at": "2025-01-01T00:00:03.000Z",
         "player_id": "a1", "ability": "smoke", "slot": "ABILITY_2", "charges_consumed": 1, "quality": "ok",
         "frame_before": {"offset_ms": -50, "position": {"x": 1, "y": 2, "z": 3}, "view": {"x": 1, "y": 0, "z": 0}, "velocity": {"x": 0, "y": 0, "z": 0}},
         "frame_after": {"offset_ms": 150, "position": {"x": 2, "y": 2, "z": 3}, "view": {"x": 1, "y": 0, "z": 0}, "velocity": {"x": 0, "y": 0, "z": 0}},
         "interpolated": {"weight": 0.25, "position": {"x": 1.25, "y": 2, "z": 3}, "view": {"x": 1, "y": 0, "z": 0}, "velocity": {"x": 0, "y": 0, "z": 0}}},
    ])
    import stl_research.config as cfg

    monkeypatch.setattr(cfg, "DATA_DIR", root)
    for mod in ("stl_research.profiling.extract", "stl_research.valorant.supplement", "stl_research.discovery.tasks"):
        m = __import__(mod, fromlist=["x"])
        if hasattr(m, "feed_path"):
            monkeypatch.setattr(m, "feed_path", lambda g, s: root / g / f"events_{s}_grid.jsonl.zst")
        if hasattr(m, "supplement_path"):
            monkeypatch.setattr(m, "supplement_path", lambda s: root / "val-ability-supplements" / f"{s}.jsonl.zst")
    return root
