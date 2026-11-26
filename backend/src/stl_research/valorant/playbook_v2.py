"""Phase 4: corrected statistical validation of VALORANT ordered utility patterns (Phase 3 `playbook.py` kept unchanged).

Corrections (all verified in the Phase 3 code first):
1. Composition matching: Phase 3 peers only had to contain the pattern's agents. Now three nested peer levels are
   evaluated - agent subset (Phase 3), partial composition (>= 4 of the team's modal 5-agent discovery composition and the
   pattern's agents), exact composition - plus a patch-matched variant. The primary cohort is the strictest level with
   >= 10 peer series; sample sizes are reported for every level.
2. Dependence: rounds in a series are correlated. Primary test = cluster-adjusted beta-binomial: team and peer counts are
   deflated by a design effect 1 + (m - 1) * ICC (ICC from between-series variation of the pattern in peer series, pooled
   per map and floored at 0), and the team's held-out count is compared with the posterior predictive of the peer rate.
   Robustness check = series-level permutation test (labels permuted between whole series).
3. Zero-event peers: no 0.001 floor. The peer rate gets a Jeffreys Beta(k + 0.5, n - k + 0.5) posterior; cohorts with < 10
   peer series are labelled "insufficient peer evidence".
4. Temporal validation: discovery (first 60% of each team-map's series) fixes the candidate list before the held-out 40% is
   touched; peers are other teams in the held-out calendar window; Holm and BH over every candidate of a family that has
   a testable peer cohort (>= 10 peer series). Untestable candidates can never be Robust or Promising.
   Spatial zones reuse the Phase 3 5x5 bounds after checking they are insensitive to the calibration period (see
   `zone_stability`).
5. Ordering: (a) a shuffled-order null - token order randomly permuted within each round (same tokens, same time slots) -
   run through the identical pipeline; (b) per-pattern directionality share A->B / (A->B + B->A) in the team's rounds.

Classification per pattern:
  Robust - Holm p < 0.05 (beta-binomial), held-out rate >= 20% in >= 2 held-out series, >= 10 peer series,
           directionality >= 0.7 (order is consistent);
  Promising but uncertain - BH q < 0.10 and held-out rate >= 20% (but fails another Robust condition);
  Exploratory only - raw p < 0.05;
  Not supported - otherwise.

Run: uv run python -m stl_research.valorant.playbook_v2   (writes reports/metrics/phase4_playbook.json)
"""

from __future__ import annotations

from collections import Counter, defaultdict

import numpy as np
from scipy.special import betaln, gammaln

from stl_research.profiling.db import connect, rows, save_metrics
from stl_research.valorant import playbook as PB

SEED = 7
MIN_PEER_SERIES = 10


# ----------------------------------------------------------------------------- statistics
def betabinom_sf(k: float, n: float, a: float, b: float) -> float:
    """P(K >= k) for K ~ BetaBinomial(n, a, b) with possibly non-integer (design-effect adjusted) n and k."""
    n_i, k_i = max(0, round(n)), max(0, round(k))
    if k_i <= 0:
        return 1.0
    ks = np.arange(k_i, n_i + 1)
    logp = (gammaln(n_i + 1) - gammaln(ks + 1) - gammaln(n_i - ks + 1) + betaln(ks + a, n_i - ks + b) - betaln(a, b))
    return float(min(1.0, np.exp(logp).sum()))


def icc(series_counts: list[tuple[int, int]]) -> float:
    """Method-of-moments intraclass correlation of a binary outcome across clusters (series); floored at 0."""
    sc = [(k, n) for k, n in series_counts if n > 0]
    if len(sc) < 3:
        return 0.0
    N = sum(n for _, n in sc)
    p = sum(k for k, _ in sc) / N
    if p in (0.0, 1.0):
        return 0.0
    m0 = (N - sum(n * n for _, n in sc) / N) / (len(sc) - 1)
    msb = sum(n * (k / n - p) ** 2 for k, n in sc) / (len(sc) - 1)
    msw = sum(k * (1 - k / n) for k, n in sc) / (N - len(sc))
    rho = (msb - msw) / (msb + (m0 - 1) * msw) if (msb + (m0 - 1) * msw) > 0 else 0.0
    return float(max(0.0, min(1.0, rho)))


def cluster_test(team: list[tuple[int, int]], peers: list[tuple[int, int]], rho: float) -> dict:
    """team/peers: per-series (pattern rounds, rounds). Design-effect adjusted beta-binomial upper-tail test."""
    kt, nt = sum(k for k, _ in team), sum(n for _, n in team)
    kp, np_ = sum(k for k, _ in peers), sum(n for _, n in peers)
    mt = nt / max(1, len(team))
    mp = np_ / max(1, len(peers))
    dt, dp = 1 + (mt - 1) * rho, 1 + (mp - 1) * rho
    a, b = kp / dp + 0.5, (np_ - kp) / dp + 0.5
    p = betabinom_sf(kt / dt, nt / dt, a, b)
    return {"team_rate": kt / nt if nt else None, "peer_rate": kp / np_ if np_ else None,
            "peer_rate_jeffreys_95": [float(np.quantile(np.random.default_rng(SEED).beta(a, b, 4000), q)) for q in (0.025, 0.975)],
            "design_effect_team": round(dt, 2), "design_effect_peer": round(dp, 2), "p": p,
            "effective_team_rounds": round(nt / dt, 1)}


def permutation_p(team: list[tuple[int, int]], peers: list[tuple[int, int]], n_perm: int = 2000) -> float:
    allc = team + peers
    k = len(team)
    rng = np.random.default_rng(SEED)

    def rate(idx):
        kk = sum(allc[i][0] for i in idx)
        nn = sum(allc[i][1] for i in idx)
        return kk / nn if nn else 0.0

    obs = rate(range(k)) - rate(range(k, len(allc)))
    ge = 0
    for _ in range(n_perm):
        perm = rng.permutation(len(allc))
        if rate(perm[:k]) - rate(perm[k:]) >= obs - 1e-12:
            ge += 1
    return (ge + 1) / (n_perm + 1)


def cluster_boot_ci(team: list[tuple[int, int]], peers: list[tuple[int, int]], n: int = 1000) -> list[float]:
    rng = np.random.default_rng(SEED)
    out = []
    for _ in range(n):
        t = [team[i] for i in rng.integers(0, len(team), len(team))]
        p = [peers[i] for i in rng.integers(0, len(peers), len(peers))] if peers else []
        tr = sum(k for k, _ in t) / max(1, sum(n_ for _, n_ in t))
        pr = sum(k for k, _ in p) / max(1, sum(n_ for _, n_ in p)) if p else 0.0
        out.append(tr - pr)
    return [round(float(np.percentile(out, 2.5)), 3), round(float(np.percentile(out, 97.5)), 3)]


def adjust(ps: list[float]) -> tuple[list[float], list[float]]:
    m = len(ps)
    order = sorted(range(m), key=lambda i: ps[i])
    holm, bh = [0.0] * m, [0.0] * m
    run = 0.0
    for r, i in enumerate(order):
        run = max(run, min(1.0, (m - r) * ps[i]))
        holm[i] = run
    prev = 1.0
    for r in range(m - 1, -1, -1):
        i = order[r]
        prev = min(prev, ps[i] * m / (r + 1))
        bh[i] = prev
    return holm, bh


# ----------------------------------------------------------------------------- data
def shuffled_rounds(rounds: list[dict], tokens_of: dict, seed: int = SEED) -> list[dict]:
    """Same rounds, token order randomly permuted within each round over the observed time slots."""
    rng = np.random.default_rng(seed)
    out = []
    for r in rounds:
        evs = tokens_of.get((r["game_id"], r["round_seq"]), [])
        if evs:
            times = [e[0] for e in evs]
            perm = rng.permutation(len(evs))
            evs = sorted(((times[i], evs[j][1], evs[j][2]) for i, j in enumerate(perm)), key=lambda e: e[0])
        out.append({**r, "pats": PB.sequence_patterns(evs)})
    return out


def token_events(con, rounds: list[dict]) -> dict:
    """Re-create each round's time-ordered (t, player, token) list exactly as playbook.build_rounds does."""
    keep = {(r["game_id"], r["round_seq"]): r for r in rounds}
    agent_of = {(x["game_id"], x["player_id"]): x["character_name"] for x in rows(con,
                "select game_id, player_id, character_name from meta_rosters where title='val'")}
    casts = rows(con, """
        select a.game_id, a.round_seq, a.t, a.player_id, a.team_id, a.ability_id, a.x, a.y
        from val_abilities a join ok_events using(event_id)
        join rd on rd.game_id=a.game_id and rd.round_seq=a.round_seq and a.round_attempt=rd.final_attempt
        where a.x is not null and a.d_t_since_freeze_end between 0 and 40
        order by a.game_id, a.round_seq, a.t, a.player_id, a.ability_id""")
    bounds = PB_BOUNDS
    out = defaultdict(list)
    for c in casts:
        r = keep.get((c["game_id"], c["round_seq"]))
        if r is None or c["team_id"] != r["team"]:
            continue
        ag = agent_of.get((c["game_id"], c["player_id"]))
        if ag is None:
            continue
        out[(c["game_id"], c["round_seq"])].append((c["t"], c["player_id"], f"{ag}:{c['ability_id']}@{PB.zone(c['x'], c['y'], bounds[r['map']])}"))
    for k in out:
        out[k].sort(key=lambda e: (e[0], e[1], e[2]))
    return out


PB_BOUNDS: dict = {}


def capture_bounds(con) -> dict:
    """Phase 3 bounds (TRAIN-split casts) and calibration-period bounds (earliest 30% of each map's series)."""
    from stl_research.valorant import site_v2 as S

    inp = S.build_inputs(con)
    rd = inp.rounds
    split = dict(zip(rd["game_id"].to_list(), rd["split"].to_list()))
    mp = dict(zip(rd["game_id"].to_list(), rd["map"].to_list()))
    sched = dict(zip(rd["game_id"].to_list(), rd["sched"].to_list()))
    casts = rows(con, "select game_id, x, y from val_abilities where x is not null and d_t_since_freeze_end between 0 and 40")
    by_map_train, by_map_all = defaultdict(list), defaultdict(list)
    for c in casts:
        m = mp.get(c["game_id"])
        if m is None:
            continue
        by_map_all[m].append((sched[c["game_id"]], c["x"], c["y"]))
        if split.get(c["game_id"]) == "train":
            by_map_train[m].append((c["x"], c["y"]))

    def q(p):
        a = np.array(p)
        return (*np.percentile(a[:, 0], [2.5, 97.5]), *np.percentile(a[:, 1], [2.5, 97.5]))

    phase3 = {m: q(p) for m, p in by_map_train.items()}
    calib = {}
    for m, p in by_map_all.items():
        p.sort()
        early = [(x, y) for _, x, y in p[: max(200, int(0.3 * len(p)))]]
        calib[m] = q(early)
    # share of casts whose zone changes between the two bound definitions
    changed, total = 0, 0
    for m, p in by_map_all.items():
        if m not in phase3:
            continue
        for _, x, y in p[::20]:
            total += 1
            changed += PB.zone(x, y, phase3[m]) != PB.zone(x, y, calib[m])
    return {"phase3": phase3, "calibration": calib, "zone_change_share": round(changed / max(1, total), 4)}


# ----------------------------------------------------------------------------- corrected test
def corrected_test(rounds: list[dict], names: dict, kind: str = "ordered") -> list[dict]:
    by_tm = defaultdict(list)
    for r in rounds:
        by_tm[(r["team"], r["map"])].append(r)
    by_map = defaultdict(list)
    for r in rounds:
        by_map[r["map"]].append(r)
    results = []
    for (team, mp), rs in by_tm.items():
        ser = sorted({(r["sched"], r["series_id"]) for r in rs})
        if len(ser) < 4:
            continue
        disc_ids = {s for _, s in ser[: round(0.6 * len(ser))]}
        disc = [r for r in rs if r["series_id"] in disc_ids]
        hold = [r for r in rs if r["series_id"] not in disc_ids]
        if len(disc) < 15 or len(hold) < 10:
            continue
        # candidates fixed on discovery only
        cnt = Counter(p for r in disc for p in r["pats"][kind])
        ser_of = defaultdict(set)
        for r in disc:
            for p in r["pats"][kind]:
                ser_of[p].add(r["series_id"])
        cands = [p for p, c in cnt.items() if c / len(disc) >= 0.2 and len(ser_of[p]) >= 2]
        if not cands:
            continue
        modal = max(Counter(frozenset(r["comp"]) for r in disc).items(), key=lambda kv: (kv[1], sorted(kv[0])))[0]  # deterministic tie-break
        lo_d, hi_d = min(r["sched"] for r in hold), max(r["sched"] for r in hold)
        others = [r for r in by_map[mp] if r["team"] != team and lo_d <= r["sched"] <= hi_d]
        hold_patches = {r["patch"] for r in hold}
        for p in cands:
            ags = PB.pattern_agents(p)
            levels = {
                "agent_subset": [r for r in others if ags <= r["comp"]],
                "partial_comp_4of5": [r for r in others if ags <= r["comp"] and len(modal & r["comp"]) >= 4],
                "exact_comp": [r for r in others if frozenset(r["comp"]) == modal],
            }
            levels["agent_subset_patch_matched"] = [r for r in levels["agent_subset"] if r["patch"] in hold_patches]
            sizes = {lv: {"rounds": len(v), "series": len({r["series_id"] for r in v})} for lv, v in levels.items()}
            primary = next((lv for lv in ("exact_comp", "partial_comp_4of5", "agent_subset")
                            if sizes[lv]["series"] >= MIN_PEER_SERIES), None)

            def per_series(rr, p=p):
                d = defaultdict(lambda: [0, 0])
                for r in rr:
                    d[r["series_id"]][0] += p in r["pats"][kind]
                    d[r["series_id"]][1] += 1
                return [tuple(v) for v in d.values()]

            team_s = per_series(hold)
            hold_series_with = len({r["series_id"] for r in hold if p in r["pats"][kind]})
            rec = {"team": names.get(team, team), "map": mp, "pattern": p, "kind": kind,
                   "discovery_rounds": len(disc), "discovery_series": len(disc_ids), "discovery_rate": round(cnt[p] / len(disc), 3),
                   "holdout_rounds": len(hold), "holdout_series": len({r["series_id"] for r in hold}),
                   "holdout_series_with_pattern": hold_series_with, "peer_sizes": sizes, "primary_peer_level": primary,
                   "league_rate": round(sum(p in r["pats"][kind] for r in others) / len(others), 4) if others else None,
                   "modal_comp": sorted(modal)}
            if primary is None:
                peers_s = per_series(levels["agent_subset"])
                rec.update({"team_rate": round(sum(k for k, _ in team_s) / sum(n for _, n in team_s), 3),
                            "peer_rate": round(sum(k for k, _ in peers_s) / max(1, sum(n for _, n in peers_s)), 4) if peers_s else None,
                            "p": None, "status_note": "insufficient peer evidence (< 10 peer series at every level)"})
                results.append(rec)
                continue
            peers_s = per_series(levels[primary])
            rho = icc(per_series([r for r in by_map[mp] if r["team"] != team]))  # map-level ICC from all other teams
            t = cluster_test(team_s, peers_s, rho)
            rec.update({k: (round(v, 4) if isinstance(v, float) else v) for k, v in t.items()})
            rec["icc"] = round(rho, 3)
            rec["risk_difference_ci95"] = cluster_boot_ci(team_s, peers_s)
            rec["rate_ratio_smoothed"] = round(((sum(k for k, _ in team_s) + 0.5) / (sum(n for _, n in team_s) + 1))
                                              / ((sum(k for k, _ in peers_s) + 0.5) / (sum(n for _, n in peers_s) + 1)), 2)
            rec["permutation_p"] = round(permutation_p(team_s, peers_s), 4)
            if kind == "ordered":
                a_tok, b_tok = p.split(" -> ")
                rev = f"{b_tok} -> {a_tok}"
                fwd = sum(p in r["pats"]["ordered"] for r in rs)
                bwd = sum(rev in r["pats"]["ordered"] for r in rs)
                rec["directionality"] = round(fwd / (fwd + bwd), 3) if fwd + bwd else None
            results.append(rec)
    tested = [r for r in results if r.get("p") is not None]
    holm, bh = adjust([r["p"] for r in tested])
    for r, h, b in zip(tested, holm, bh):
        r["p_holm"], r["q_bh"] = round(h, 5), round(b, 5)
        robust = (h < 0.05 and r["team_rate"] >= 0.2 and r["holdout_series_with_pattern"] >= 2
                  and (r.get("directionality") is None or r["directionality"] >= 0.7))
        if robust:
            r["class"] = "Robust"
        elif b < 0.10 and r["team_rate"] >= 0.2:
            r["class"] = "Promising but uncertain"
        elif r["p"] < 0.05:
            r["class"] = "Exploratory only"
        else:
            r["class"] = "Not supported"
    for r in results:
        r.setdefault("class", "Exploratory only" if r.get("team_rate", 0) >= 0.2 else "Not supported")
    return results


def summarise(res: list[dict]) -> dict:
    tested = [r for r in res if r.get("p") is not None]
    cls = Counter(r["class"] for r in res)
    return {"candidates": len(res), "tested_with_peers": len(tested), "insufficient_peer_evidence": len(res) - len(tested),
            "classes": dict(cls),
            "primary_peer_level": dict(Counter(r["primary_peer_level"] for r in res)),
            "median_peer_rounds_by_level": {lv: int(np.median([r["peer_sizes"][lv]["rounds"] for r in res]))
                                            for lv in ("agent_subset", "partial_comp_4of5", "exact_comp", "agent_subset_patch_matched")} if res else {},
            "median_rate_ratio": round(float(np.median([r["rate_ratio_smoothed"] for r in tested])), 2) if tested else None}


def main() -> dict:
    con = connect(threads=14)
    names = {r["team_id"]: r["name"] for r in rows(con, "select team_id, name from meta_teams where title='val'")}
    rounds = PB.build_rounds(con)  # Phase 3 representation (bounds from the Phase 3 TRAIN split)
    b = capture_bounds(con)
    PB_BOUNDS.update(b["phase3"])
    out = {"zone_stability": {"share_of_casts_changing_zone_if_bounds_from_earliest_30pct": b["zone_change_share"]},
           "rounds": len(rounds), "series": len({r["series_id"] for r in rounds})}
    fam = {}
    for kind in ("single", "unordered", "ordered"):
        res = corrected_test(rounds, names, kind)
        fam[kind] = res
        out[kind] = summarise(res)
    # shuffled-order null for the ordered family (same pipeline)
    toks = token_events(con, rounds)
    shuf = shuffled_rounds(rounds, toks)
    shuf_res = corrected_test(shuf, names, "ordered")
    out["ordered_shuffled_null"] = summarise(shuf_res)
    # retained patterns (ordered) with full detail; and the fate of the Phase 3 19
    keep = [r for r in fam["ordered"] if r["class"] in ("Robust", "Promising but uncertain")]
    out["ordered_retained"] = sorted(keep, key=lambda r: (r["class"] != "Robust", r.get("p_holm", 1), r["team"], r["map"], r["pattern"]))
    import json

    from stl_research.config import METRICS_DIR
    p3_top = json.loads((METRICS_DIR.parent / "phase3_metrics_snapshot" / "phase3_playbook.json").read_text())
    top12 = {(x["team"], x["map"], x["pattern"]) for x in p3_top["recurrence"]["ordered"]["top_specific"]}
    # all Phase 3 "team-specific and persistent" ordered patterns (held-out rate >= 20%, Holm < 0.05), recomputed
    # with the Phase 3 code on identical rounds; only the top 12 were saved in Phase 3 metrics
    p3_tested = PB.recurrence_test(rounds, names)["ordered"]["_all_tested"]
    p3_specific = [x for x in p3_tested if x["heldout_rate"] >= 0.2 and x["p_holm"] < 0.05]
    by_key = {(r["team"], r["map"], r["pattern"]): r for r in fam["ordered"]}
    fate = []
    for x in sorted(p3_specific, key=lambda x: x["p_holm"]):
        k = (x["team"], x["map"], x["pattern"])
        r = by_key.get(k)
        fate.append({"team": x["team"], "map": x["map"], "pattern": x["pattern"], "in_phase3_top12": k in top12,
                     "phase3": {"heldout_rate": x["heldout_rate"], "comp_matched_rate": x["comp_matched_rate"],
                                "p_holm": x["p_holm"]},
                     "class": r["class"] if r else "not a candidate",
                     "phase4": None if r is None else {
                         "team_rate": r["team_rate"], "peer_rate": r.get("peer_rate"),
                         "primary_peer_level": r["primary_peer_level"], "p_holm": r.get("p_holm"),
                         "q_bh": r.get("q_bh"), "permutation_p": r.get("permutation_p"),
                         "directionality": r.get("directionality")}})
    out["phase3_specific_count_recomputed"] = len(p3_specific)
    out["phase3_patterns_fate"] = fate
    out["phase3_patterns_fate_classes"] = dict(Counter(f["class"] for f in fate))
    save_metrics("phase4_playbook", out)
    return out


if __name__ == "__main__":
    o = main()
    print("zone stability", o["zone_stability"], o["rounds"], o["series"])
    for k in ("single", "unordered", "ordered", "ordered_shuffled_null"):
        print(k, o[k])
    for r in o["ordered_retained"][:15]:
        print(r["class"], r["team"], r["map"], r["pattern"], r["team_rate"], r["peer_rate"], r["primary_peer_level"],
              r["peer_sizes"][r["primary_peer_level"]], r.get("p_holm"), r.get("permutation_p"), r.get("directionality"))
    print(o["phase3_specific_count_recomputed"], o["phase3_patterns_fate_classes"])
    for f in o["phase3_patterns_fate"]:
        print(f["class"], f["team"], f["map"], f["pattern"], f["in_phase3_top12"])
