"""Leakage-prevention and cohort-construction tests for the Phase 2 site prediction (synthetic data only)."""
from __future__ import annotations

import numpy as np
import polars as pl

from stl_research.valorant import site_v2 as S


def _rounds(**over):
    base = {"game_id": ["g1", "g1", "g2"], "round_seq": [1, 2, 1], "series_id": ["s1", "s1", "s2"],
            "map": ["ascent"] * 3, "patch": ["1"] * 3, "atk_team": ["A"] * 3, "def_team": ["D"] * 3,
            "sched": ["2025-01-01", "2025-01-01", "2026-02-01"], "t_start": [0.0, 100.0, 0.0],
            "t_freeze_end": [30.0, 130.0, 30.0], "t_end": [90.0, 200.0, 50.0],
            "plant_t": [60.0, None, 45.0], "plant_x": [0.0, None, 5000.0], "plant_y": [0.0, None, 0.0],
            "plant_site": [0, None, 1], "n_sites": [2, 2, 2]}
    base.update(over)
    return pl.DataFrame(base)


def test_split_is_chronological_and_series_level():
    assert S.split_of("2025-09-30T23:00:00Z") == "train"
    assert S.split_of("2025-10-01T00:00:00Z") == "val"
    assert S.split_of("2026-01-01T00:00:00Z") == "test"


def test_geometry_ignores_val_and_test_plants():
    rng = np.random.default_rng(0)
    n = 200
    df = pl.DataFrame({"map": ["ascent"] * n, "split": ["train"] * (n // 2) + ["test"] * (n // 2),
                       "plant_t": [1.0] * n,
                       "plant_x": np.r_[rng.normal(0, 50, n // 4), rng.normal(9000, 50, n // 4), rng.normal(0, 50, n // 2)],
                       "plant_y": rng.normal(0, 50, n)})
    g1 = S.train_geometry(df)
    moved = df.with_columns(pl.when(pl.col("split") == "test").then(pl.col("plant_x") + 1e6).otherwise(pl.col("plant_x")).alias("plant_x"))
    g2 = S.train_geometry(moved)
    assert np.allclose(g1["ascent"], g2["ascent"])


def test_eligibility_excludes_finished_and_already_planted_rounds():
    rd = _rounds()
    el = S.eligible(rd, 20.0)  # t_cut: 50, 150, 50
    keys = set(zip(el["game_id"], el["round_seq"]))
    # g2 round 1 ended at 50 (not > 50) -> excluded; g1 r1 plant at 60 > 50 -> kept; g1 r2 no plant, ends 200 -> kept
    assert keys == {("g1", 1), ("g1", 2)}
    el2 = S.eligible(rd, 35.0)  # t_cut 65: g1 r1 planted at 60 -> excluded
    assert ("g1", 1) not in set(zip(el2["game_id"], el2["round_seq"]))


def test_latest_positions_never_uses_future_or_carryover_samples():
    rd = _rounds().with_columns((pl.col("t_freeze_end") + 10).alias("t_cut"))
    pos = pl.DataFrame({"game_id": ["g1"] * 4, "round_seq": [1] * 4, "t": [0.5, 20.0, 39.0, 41.0],
                        "player_id": ["p"] * 4, "team_id": ["A"] * 4, "x": [1.0, 2.0, 3.0, 99.0], "y": [0.0] * 4})
    lp = S.latest_positions(pos, rd)
    row = lp.filter(pl.col("game_id") == "g1").row(0, named=True)
    assert row["x"] == 3.0  # 41 > t_cut (40) is future; 0.5 < t_start + 1 is carry-over


def test_events_until_excludes_future_and_buy_phase():
    rd = _rounds().with_columns((pl.col("t_freeze_end") + 10).alias("t_cut"))
    ev = pl.DataFrame({"game_id": ["g1"] * 3, "round_seq": [1] * 3, "t": [10.0, 35.0, 45.0]})
    out = S.events_until(ev, rd)
    assert out["t"].to_list() == [35.0]


def test_rolling_priors_use_only_earlier_series():
    rd = pl.DataFrame({"series_id": ["s1", "s1", "s2"], "game_id": ["g1", "g1", "g2"], "round_seq": [1, 2, 1],
                       "map": ["ascent"] * 3, "patch": ["1"] * 3, "atk_team": ["A"] * 3, "plant_site": [0, 0, 1],
                       "n_sites": [2, 2, 2], "sched": ["2025-01-01", "2025-01-01", "2025-02-01"]})
    pr = S.rolling_priors(rd)
    # both rounds of the first series see the same (empty-history) prior: no within-series leakage
    assert np.allclose(pr[("g1", 1)]["map"], pr[("g1", 2)]["map"])
    # the next series sees two earlier site-0 plants
    assert pr[("g2", 1)]["map"][0] > pr[("g1", 1)]["map"][0]


def test_commitment_proxy_requires_three_attackers_near_one_site():
    geom = {"ascent": np.array([[0.0, 0.0], [9000.0, 0.0]])}
    rd = pl.DataFrame({"game_id": ["g"], "round_seq": [1], "atk_team": ["A"], "t_freeze_end": [0.0], "map": ["ascent"]})
    pos = pl.DataFrame({"game_id": ["g"] * 4, "round_seq": [1] * 4, "t": [1.0, 2.0, 3.0, 4.0],
                        "player_id": ["a", "b", "c", "d"], "team_id": ["A"] * 4,
                        "x": [100.0, 200.0, 9000.0, 300.0], "y": [0.0] * 4})
    lab = S.commitment_labels(rd, pos, geom).row(0, named=True)
    assert lab["commit_site"] == 0 and lab["commit_t"] == 4.0
