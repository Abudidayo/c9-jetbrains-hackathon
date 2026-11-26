"""VALORANT engine regression tests carried over from the research repo (synthetic data only).

Copied verbatim from `tests/test_phase3.py` (VALORANT part) and `tests/test_phase4.py` (VALORANT: statistics) of the
research repository. The League of Legends tests stay in the research repo; that code is not part of Motif Scout.
"""
from __future__ import annotations

import pytest

from stl_research.valorant import playbook as PB
from stl_research.valorant import playbook_v2 as PV


def test_sequence_patterns_order_gap_players_and_collapse():
    ev = [(0.0, "p1", "a"), (1.0, "p1", "a"), (2.0, "p2", "b"), (20.0, "p3", "c")]
    pats = PB.sequence_patterns(ev)
    assert pats["single"] == {"a", "b", "c"}
    assert pats["ordered"] == {"a -> b"}           # c is > 10 s after b; same-player pairs excluded
    assert pats["unordered"] == {"a + b"}
    assert pats["opening"] == {"a | b | c"}         # consecutive duplicate 'a' collapsed


def test_zone_grid_clamps_to_bounds():
    b = (0.0, 100.0, 0.0, 100.0)
    assert PB.zone(-50, 50, b) == "02"
    assert PB.zone(150, 150, b) == "44"


# ----------------------------------------------------------------------------- VALORANT: statistics
def test_adjust_holm_and_bh_known_values():
    holm, bh = PV.adjust([0.01, 0.04, 0.03, 0.005])
    assert holm == pytest.approx([0.03, 0.06, 0.06, 0.02])
    assert bh == pytest.approx([0.02, 0.04, 0.04, 0.02])


def test_icc_zero_for_identical_clusters_and_high_for_all_or_nothing():
    assert PV.icc([(2, 10)] * 8) == 0.0
    assert PV.icc([(10, 10), (0, 10)] * 4) > 0.9


def test_cluster_test_has_no_probability_floor_and_respects_clustering():
    team = [(8, 10)] * 6            # 80% team rate
    peers = [(1, 10)] * 30          # 10% peer rate
    p_indep = PV.cluster_test(team, peers, rho=0.0)["p"]
    p_clust = PV.cluster_test(team, peers, rho=0.5)["p"]
    assert 0.0 < p_indep < 1e-6      # Phase 3 floored peer rates at 1e-3; the corrected test has no floor
    assert p_clust > p_indep         # series dependence widens the test
    # a zero peer rate does not produce p == 0 (Jeffreys prior keeps the peer uncertainty)
    assert PV.cluster_test([(3, 10)], [(0, 10)] * 3, rho=0.0)["p"] > 0.0


def test_shuffled_rounds_keep_tokens_and_time_slots():
    rounds = [{"game_id": "g", "round_seq": r, "pats": {}} for r in range(30)]
    toks = {("g", r): [(0.0, "p1", "a"), (1.0, "p2", "b"), (2.0, "p3", "c"), (3.0, "p4", "d")] for r in range(30)}
    shuf = PV.shuffled_rounds(rounds, toks)
    orig = [PB.sequence_patterns(toks[("g", r)]) for r in range(30)]
    for o, s in zip(orig, shuf):
        assert s["pats"]["single"] == o["single"]        # same multiset of tokens
        assert s["pats"]["unordered"] == o["unordered"]  # same co-occurring pairs (all within the 10 s gap)
    # order is actually permuted in at least one round
    assert any(s["pats"]["ordered"] != o["ordered"] for o, s in zip(orig, shuf))
