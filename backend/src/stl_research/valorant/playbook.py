"""Phase 3, Experiment A: VALORANT playbook discovery from ordered tactical event sequences.

Representation (robust at 1 Hz; no landing points, no aim vectors):
  token = "{agent}:{ability}@{zone}", zone = cell of a 5x5 grid over the map's TRAIN-period cast-position range
  (GRID 2D positions; a 1 Hz lag of ~1 m rarely changes the cell). A round's attack sequence = the attacking team's casts
  0-40 s after freeze end, time ordered, consecutive duplicates collapsed. Only full-buy attack rounds (team mean freeze-end
  loadout >= 3,500) outside pistol rounds are used, so economy is controlled.

Patterns:
  * single token (frequency baseline), * unordered pair of tokens by two different players within 10 s (bag baseline),
  * ordered pair A -> B by two different players within 10 s (the playbook unit), * opening = first 3 tokens.

Held-out recurrence test, per (team, map) with >= 4 series: the team's series are split chronologically 60/40. Patterns are
discovered on the team's earlier series (support >= 20% of rounds and >= 2 series). In the team's later series we measure the
pattern rate and compare it with OTHER teams' buy-round attack rounds on the same map in the same calendar window:
  * league rate (standard map default), * composition-matched rate: other teams whose attack composition contains every
  agent of the pattern (deterministic agent-kit combinations), * lift = team held-out rate / comp-matched rate.
A pattern is "team-specific and persistent" if it recurs in >= 20% of held-out rounds AND its held-out count is
significantly above the comp-matched rate (one-sided exact binomial, Holm across all tested patterns of that type).

Run: uv run python -m stl_research.valorant.playbook   (writes reports/metrics/phase3_playbook.json)
"""

from __future__ import annotations

from collections import Counter, defaultdict

import numpy as np
from scipy.stats import binomtest

from stl_research.profiling.db import connect, rows, save_metrics
from stl_research.valorant import site_v2 as S

GRID = 5
WINDOW = (0.0, 40.0)
PAIR_GAP = 10.0
BUY_MIN = 3500


def zone(x: float, y: float, b: tuple) -> str:
    x0, x1, y0, y1 = b
    i = min(GRID - 1, max(0, int(GRID * (x - x0) / (x1 - x0 + 1e-9))))
    j = min(GRID - 1, max(0, int(GRID * (y - y0) / (y1 - y0 + 1e-9))))
    return f"{i}{j}"


def sequence_patterns(events: list[tuple]) -> dict[str, set]:
    """events: time-ordered (t, player, token). Returns pattern sets for one round."""
    seq = []
    for e in events:
        if not seq or seq[-1][2] != e[2]:
            seq.append(e)
    singles = {e[2] for e in seq}
    ordered, unordered = set(), set()
    for i, a in enumerate(seq):
        for b in seq[i + 1:]:
            if b[0] - a[0] > PAIR_GAP:
                break
            if a[1] != b[1]:
                ordered.add(f"{a[2]} -> {b[2]}")
                unordered.add(" + ".join(sorted((a[2], b[2]))))
    opening = " | ".join(e[2] for e in seq[:3]) if len(seq) >= 3 else None
    return {"single": singles, "unordered": unordered, "ordered": ordered,
            "opening": {opening} if opening else set()}


def pattern_agents(p: str) -> set:
    return {tok.split(":")[0] for tok in p.replace(" -> ", "|").replace(" + ", "|").replace(" | ", "|").split("|")}


def build_rounds(con) -> list[dict]:
    inp = S.build_inputs(con)
    rd = inp.rounds
    # attack composition and economy at freeze end (deduplicated per player)
    lo = rows(con, """
        with l as (select game_id, round_seq, player_id, any_value(team_id) team_id, any_value(agent) agent,
                          max(loadout_value) lv from val_loadouts group by 1, 2, 3)
        select game_id, round_seq, team_id, list(agent order by agent) comp, avg(lv) mean_lv, count(*) n,
               list(player_id order by player_id) players
        from l group by 1, 2, 3""")
    econ = {(r["game_id"], r["round_seq"], r["team_id"]): r for r in lo}
    agent_of = {(r["game_id"], r["player_id"]): r["character_name"] for r in rows(con,
                "select game_id, player_id, character_name from meta_rosters where title='val'")}
    casts = rows(con, """
        select a.game_id, a.round_seq, a.t, a.player_id, a.team_id, a.ability_id, a.x, a.y, a.d_t_since_freeze_end dt
        from val_abilities a join ok_events using(event_id)
        join rd on rd.game_id=a.game_id and rd.round_seq=a.round_seq and a.round_attempt=rd.final_attempt
        where a.x is not null and a.d_t_since_freeze_end between 0 and 40
        order by a.game_id, a.round_seq, a.t, a.player_id, a.ability_id""")  # deterministic tie order
    # map bounds from TRAIN-period casts (2.5-97.5 percentiles)
    split_of_game = dict(zip(rd["game_id"].to_list(), rd["split"].to_list()))
    map_of_game = dict(zip(rd["game_id"].to_list(), rd["map"].to_list()))
    pts = defaultdict(list)
    for c in casts:
        if split_of_game.get(c["game_id"]) == "train":
            pts[map_of_game[c["game_id"]]].append((c["x"], c["y"]))
    bounds = {}
    for mp, p in pts.items():
        a = np.array(p)
        bounds[mp] = (*np.percentile(a[:, 0], [2.5, 97.5]), *np.percentile(a[:, 1], [2.5, 97.5]))
    by_round = defaultdict(list)
    for c in casts:
        by_round[(c["game_id"], c["round_seq"], c["team_id"])].append(c)
    out = []
    for r in rd.sort("game_id", "round_seq").iter_rows(named=True):
        key = (r["game_id"], r["round_seq"], r["atk_team"])
        e = econ.get(key)
        if r["map"] not in bounds or e is None or r["round_seq"] in (1, 13) or e["mean_lv"] < BUY_MIN:
            continue
        evs = sorted(by_round.get(key, []), key=lambda c: (c["t"], c["player_id"], c["ability_id"]))
        toks = []
        for c in evs:
            ag = agent_of.get((c["game_id"], c["player_id"]))
            if ag is None:
                continue
            toks.append((c["t"], c["player_id"], f"{ag}:{c['ability_id']}@{zone(c['x'], c['y'], bounds[r['map']])}"))
        out.append({"game_id": r["game_id"], "round_seq": r["round_seq"], "series_id": r["series_id"], "sched": r["sched"],
                    "map": r["map"], "patch": r["patch"], "event": r["event"], "level": r["level"], "team": r["atk_team"],
                    "comp": set(e["comp"]), "players": frozenset(e["players"]), "plant_site": r["plant_site"],
                    "commit_site": r["commit_site"], "pats": sequence_patterns(toks), "n_tokens": len(toks)})
    return out


def holm(ps):
    order = sorted(range(len(ps)), key=lambda i: ps[i])
    adj, run = [0.0] * len(ps), 0.0
    for rank, i in enumerate(order):
        run = max(run, min(1.0, (len(ps) - rank) * ps[i]))
        adj[i] = run
    return adj


def recurrence_test(rounds: list[dict], names: dict) -> dict:
    by_tm = defaultdict(list)
    for r in rounds:
        by_tm[(r["team"], r["map"])].append(r)
    by_map = defaultdict(list)
    for r in rounds:
        by_map[r["map"]].append(r)
    results = {k: [] for k in ("single", "unordered", "ordered", "opening")}
    for (team, mp), rs in by_tm.items():
        ser = sorted({(r["sched"], r["series_id"]) for r in rs})
        if len(ser) < 4:
            continue
        cut = {s for _, s in ser[: round(0.6 * len(ser))]}
        tr = [r for r in rs if r["series_id"] in cut]
        ho = [r for r in rs if r["series_id"] not in cut]
        if len(tr) < 15 or len(ho) < 10:
            continue
        lo_d, hi_d = min(r["sched"] for r in ho), max(r["sched"] for r in ho)
        others = [r for r in by_map[mp] if r["team"] != team and lo_d <= r["sched"] <= hi_d]
        roster_j = len(set().union(*[r["players"] for r in tr]) & set().union(*[r["players"] for r in ho])) / \
            max(1, len(set().union(*[r["players"] for r in tr]) | set().union(*[r["players"] for r in ho])))
        patch_overlap = bool({r["patch"] for r in tr} & {r["patch"] for r in ho})
        for kind, found in results.items():
            cnt = Counter(p for r in tr for p in r["pats"][kind])
            ser_of = defaultdict(set)
            for r in tr:
                for p in r["pats"][kind]:
                    ser_of[p].add(r["series_id"])
            for p, c in cnt.items():
                if c / len(tr) < 0.2 or len(ser_of[p]) < 2:
                    continue
                ags = pattern_agents(p)
                k_ho = sum(p in r["pats"][kind] for r in ho)
                league = [r for r in others]
                comp = [r for r in others if ags <= r["comp"]]
                lr = sum(p in r["pats"][kind] for r in league) / len(league) if league else None
                cr = sum(p in r["pats"][kind] for r in comp) / len(comp) if len(comp) >= 20 else None
                pval = binomtest(k_ho, len(ho), min(max(cr, 1e-3), 0.999), alternative="greater").pvalue if cr is not None else None
                found.append({
                    "team": names.get(team, team), "map": mp, "pattern": p, "train_rounds": len(tr), "train_rate": c / len(tr),
                    "train_series": len(ser_of[p]), "heldout_rounds": len(ho), "heldout_series": len({r["series_id"] for r in ho}),
                    "heldout_rate": k_ho / len(ho), "league_rate": lr, "comp_matched_rate": cr, "comp_matched_n": len(comp),
                    "p": pval, "roster_jaccard": round(roster_j, 2), "patch_overlap": patch_overlap,
                    "level": tr[0]["level"], "heldout_series_ids": sorted({r["series_id"] for r in ho if p in r["pats"][kind]})})
    summary = {}
    for kind, lst in results.items():
        tested = [x for x in lst if x["p"] is not None]
        adj = holm([x["p"] for x in tested])
        for x, a in zip(tested, adj):
            x["p_holm"] = a
        persist = [x for x in tested if x["heldout_rate"] >= 0.2]
        specific = [x for x in tested if x["heldout_rate"] >= 0.2 and x["p_holm"] < 0.05]
        lifts = [x["heldout_rate"] / x["comp_matched_rate"] for x in tested if x["comp_matched_rate"]]
        summary[kind] = {
            "discovered": len(lst), "tested_with_comp_baseline": len(tested),
            "recur_heldout_ge20pct": len(persist), "recur_share": round(len(persist) / len(tested), 3) if tested else None,
            "team_specific_persistent": len(specific),
            "team_specific_share": round(len(specific) / len(tested), 3) if tested else None,
            "median_train_rate": round(float(np.median([x["train_rate"] for x in tested])), 3) if tested else None,
            "median_heldout_rate": round(float(np.median([x["heldout_rate"] for x in tested])), 3) if tested else None,
            "median_league_rate": round(float(np.median([x["league_rate"] for x in tested if x["league_rate"] is not None])), 3) if tested else None,
            "median_comp_matched_rate": round(float(np.median([x["comp_matched_rate"] for x in tested])), 3) if tested else None,
            "median_lift_vs_comp": round(float(np.median(lifts)), 3) if lifts else None,
            "by_level": {lv: {"tested": sum(x["level"] == lv for x in tested),
                              "specific": sum(x["level"] == lv for x in specific)} for lv in ("VCT Americas", "Masters", "Game Changers")},
            "patch_change_vs_same": {
                "same_patch_recur_share": round(np.mean([x["heldout_rate"] >= 0.2 for x in tested if x["patch_overlap"]]), 3)
                if any(x["patch_overlap"] for x in tested) else None,
                "patch_change_recur_share": round(np.mean([x["heldout_rate"] >= 0.2 for x in tested if not x["patch_overlap"]]), 3)
                if any(not x["patch_overlap"] for x in tested) else None},
            "roster_stable_vs_changed": {
                "jaccard_ge_0.8_recur_share": round(np.mean([x["heldout_rate"] >= 0.2 for x in tested if x["roster_jaccard"] >= 0.8]), 3)
                if any(x["roster_jaccard"] >= 0.8 for x in tested) else None,
                "jaccard_lt_0.8_recur_share": round(np.mean([x["heldout_rate"] >= 0.2 for x in tested if x["roster_jaccard"] < 0.8]), 3)
                if any(x["roster_jaccard"] < 0.8 for x in tested) else None},
        }
        summary[kind]["top_specific"] = sorted(specific, key=lambda x: x["p_holm"])[:12]
        summary[kind]["_all_tested"] = tested  # not saved to metrics (row-level pattern list), used by callers
    return summary


def opening_variations(rounds: list[dict], names: dict, min_n: int = 8) -> list[dict]:
    """For each team-map opening (first 3 tokens) seen >= min_n times: distribution of the commit/plant outcome."""
    groups = defaultdict(list)
    for r in rounds:
        for o in r["pats"]["opening"]:
            groups[(r["team"], r["map"], o)].append(r)
    out = []
    for (team, mp, o), rs in groups.items():
        if len(rs) < min_n or len({r["series_id"] for r in rs}) < 3:
            continue
        outcome = Counter("none" if r["commit_site"] is None else f"site {r['commit_site']}" for r in rs)
        out.append({"team": names.get(team, team), "map": mp, "opening": o, "rounds": len(rs),
                    "series": len({r["series_id"] for r in rs}), "commit_outcomes": dict(outcome),
                    "top_share": round(max(outcome.values()) / len(rs), 3)})
    return sorted(out, key=lambda x: -x["rounds"])


def zone_reliability(con) -> dict:
    """Coarse-zone agreement between GRID 2D cast position and the supplement interpolated position, by sampling regime."""
    r = rows(con, """
        with b as (select g.map, quantile_cont(a.x, 0.025) x0, quantile_cont(a.x, 0.975) x1,
                          quantile_cont(a.y, 0.025) y0, quantile_cont(a.y, 0.975) y1
                   from val_abilities a join meta_games g on g.title='val' and g.game_id=a.game_id where a.x is not null group by 1),
        j as (select s.event like 'VCT Americas%' low_rate, a.x gx, a.y gy, c.interp_pos_x sx, c.interp_pos_y sy, b.*
              from val_abilities a join val_casts c on c.grid_event_id=a.event_id
              join meta_games g on g.title='val' and g.game_id=a.game_id join b on b.map=g.map
              join val_series s on s.series_id=a.series_id where c.quality='ok' and a.x is not null)
        select low_rate, count(*) n,
               avg((least(4, greatest(0, floor(5*(gx-x0)/(x1-x0)))) = least(4, greatest(0, floor(5*(sx-x0)/(x1-x0))))
                    and least(4, greatest(0, floor(5*(gy-y0)/(y1-y0)))) = least(4, greatest(0, floor(5*(sy-y0)/(y1-y0)))))::int) same_cell
        from j group by 1""")
    return {("1hz" if x["low_rate"] else "5hz"): {"casts": x["n"], "same_5x5_cell_rate": round(x["same_cell"], 4)} for x in r}


def main() -> dict:
    con = connect(threads=14)
    names = {r["team_id"]: r["name"] for r in rows(con, "select team_id, name from meta_teams where title='val'")}
    rounds = build_rounds(con)
    res = {"config": {"grid": GRID, "window_s": WINDOW, "pair_gap_s": PAIR_GAP, "buy_min": BUY_MIN,
                      "discovery": "support >= 20% of team-map train rounds and >= 2 series; chronological 60/40 per team-map",
                      "specific": "held-out rate >= 20% and one-sided binomial vs comp-matched rate, Holm < 0.05"},
           "rounds_used": len(rounds), "series": len({r["series_id"] for r in rounds}),
           "mean_tokens_per_round": round(float(np.mean([r["n_tokens"] for r in rounds])), 2)}
    res["recurrence"] = recurrence_test(rounds, names)
    for kind in res["recurrence"]:
        res["recurrence"][kind].pop("_all_tested", None)
    res["opening_variations_top"] = opening_variations(rounds, names)[:15]
    res["zone_reliability"] = zone_reliability(con)
    save_metrics("phase3_playbook", res)
    return res


if __name__ == "__main__":
    out = main()
    print({k: out[k] for k in ("rounds_used", "series", "mean_tokens_per_round", "zone_reliability")})
    for kind, s in out["recurrence"].items():
        print(kind, {k: v for k, v in s.items() if k != "top_specific"})
