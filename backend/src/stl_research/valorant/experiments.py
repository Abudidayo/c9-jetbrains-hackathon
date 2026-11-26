"""VALORANT feasibility experiments (Phases 6-7). Writes reports/metrics/val_experiments.json.

Run: ``uv run python -m stl_research.valorant.experiments``

Validity rules applied to every experiment:
* only GRID-valid sessions, the final attempt of each round, and events that were
  not later reversed by a ``!`` event;
* a round's *site* is derived (not observed): plant positions are clustered per
  map with k = the map's real site count, validated by silhouette score;
* prediction features at horizon tau use only events with t <= freeze_end + tau,
  and rounds are kept only if the plant happened after tau + 5 s (no leakage);
* chronological evaluation, grouped by series.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict

import numpy as np
from sklearn.cluster import DBSCAN, KMeans
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import silhouette_score

from stl_research.profiling.db import connect, rows, save_metrics

SITES = {"haven": 3, "lotus": 3}
SPLIT = "2026-01-01"
TAUS = (0, 10, 20, 30, 45)


def build_base(con) -> None:
    con.execute("""
        create or replace temp table vg as
        select g.game_id, g.series_id, g.map, g.patch, g.started_at, g.started_at::timestamptz started,
               s.event, case when s.event like 'VCT Americas%' then 'VCT Americas'
                             when s.event like 'VALORANT Masters%' then 'Masters' else 'Game Changers' end level
        from meta_games g join val_series s using(series_id)
        where g.title='val' and g.session_valid='True' and g.finished='True'""")
    con.execute("""
        create or replace temp table rd as
        select r.*, vg.map, vg.started, vg.level, vg.event,
               case when team1_side='attacker' then team1_id else team2_id end atk_team,
               case when team1_side='attacker' then team2_id else team1_id end def_team,
               case when team1_side='attacker' then team1_won else team2_won end atk_won,
               coalesce(team1_win_type, team2_win_type) win_type
        from val_rounds r join vg using(game_id) where r.t_freeze_end is not null""")
    con.execute("""
        create or replace temp table ok_events as
        select event_id from val_events where not reversed and not is_reversal""")
    con.execute("""
        create or replace temp table plants as
        select b.game_id, b.round_seq, b.t, b.x, b.y, b.team_id, b.player_id, b.d_t_since_freeze_end
        from val_bomb b join ok_events using(event_id) join rd on rd.game_id=b.game_id and rd.round_seq=b.round_seq
             and b.round_attempt = rd.final_attempt
        where b.type='player-completed-plantBomb' and b.x is not null
        qualify row_number() over (partition by b.game_id, b.round_seq order by b.t) = 1""")


# --------------------------------------------------------------------------- sites
def label_sites(con) -> dict:
    data = rows(con, "select p.*, vg.map from plants p join vg using(game_id)")
    by_map = defaultdict(list)
    for d in data:
        by_map[d["map"]].append(d)
    site_rows, report, centroids = [], {}, {}
    for mp, ds in by_map.items():
        if len(ds) < 60:
            report[mp] = {"plants": len(ds), "status": "skipped (<60 plants)"}
            continue
        X = np.array([[d["x"], d["y"]] for d in ds])
        k = SITES.get(mp, 2)
        sil = {}
        for kk in (2, 3, 4):
            lab = KMeans(kk, n_init=10, random_state=0).fit_predict(X)
            sub = np.random.default_rng(0).choice(len(X), min(4000, len(X)), replace=False)
            sil[kk] = round(float(silhouette_score(X[sub], lab[sub])), 3)
        km = KMeans(k, n_init=10, random_state=0).fit(X)
        # order sites by x then y so labels are deterministic (letters are NOT the in-game A/B/C names)
        order = np.lexsort((km.cluster_centers_[:, 1], km.cluster_centers_[:, 0]))
        remap = {int(o): i for i, o in enumerate(order)}
        cents = km.cluster_centers_[order]
        centroids[mp] = cents
        d_to = np.linalg.norm(X[:, None, :] - cents[None], axis=2)
        lab = d_to.argmin(1)
        spread = [float(np.median(d_to[lab == i, i])) for i in range(k)]
        report[mp] = {"plants": len(ds), "k_real": k, "silhouette_by_k": sil, "best_k_by_silhouette": max(sil, key=sil.get),
                      "median_dist_to_centroid_cm": [round(s) for s in spread],
                      "min_centroid_separation_cm": round(float(min(np.linalg.norm(cents[i] - cents[j]) for i in range(k) for j in range(i + 1, k))))}
        for d, l in zip(ds, lab):
            site_rows.append((d["game_id"], d["round_seq"], int(l)))
        _ = remap
    con.execute("create or replace temp table site(game_id varchar, round_seq bigint, site int)")
    con.executemany("insert into site values (?, ?, ?)", site_rows)
    con.execute("create or replace temp table cent(map varchar, site int, cx double, cy double)")
    con.executemany("insert into cent values (?, ?, ?, ?)",
                    [(mp, i, float(c[0]), float(c[1])) for mp, cs in centroids.items() for i, c in enumerate(cs)])
    return report


# --------------------------------------------------------------------------- predictability
def _round_table(con):
    return rows(con, """
        select rd.game_id, rd.round_seq, rd.series_id, rd.map, rd.started, rd.level, rd.atk_team, rd.t_freeze_end,
               p.t plant_t, s.site
        from rd join plants p using(game_id, round_seq) join site s using(game_id, round_seq)""")


def _site_inputs(con, min_pos_after_round_start_s: float | None = None):
    """Rounds with a plant (+ rolling map/team priors), positions, casts and site centroids.

    ``min_pos_after_round_start_s`` drops position samples taken earlier than that many seconds after
    ``game-started-round`` (round-start full states can still carry end-of-previous-round positions).
    """
    rounds = _round_table(con)
    start_of = {(r["game_id"], r["round_seq"]): r["t_start"] for r in rows(con, "select game_id, round_seq, t_start from rd")}
    cent = defaultdict(dict)
    for r in rows(con, "select * from cent"):
        cent[r["map"]][r["site"]] = (r["cx"], r["cy"])
    pos = defaultdict(list)  # (game, round) -> [(t, player, team, x, y)]
    for r in rows(con, """select p.game_id, p.round_seq, p.t, p.player_id, p.team_id, p.x, p.y from val_positions p
                          join (select distinct game_id, round_seq from plants) k using(game_id, round_seq)"""):
        if min_pos_after_round_start_s is not None:
            st = start_of.get((r["game_id"], r["round_seq"]))
            if st is None or r["t"] < st + min_pos_after_round_start_s:
                continue
        pos[(r["game_id"], r["round_seq"])].append((r["t"], r["player_id"], r["team_id"], r["x"], r["y"]))
    casts = defaultdict(list)
    for r in rows(con, """select a.game_id, a.round_seq, a.t, a.team_id, a.x, a.y from val_abilities a join ok_events using(event_id)
                          join (select distinct game_id, round_seq from plants) k using(game_id, round_seq) where a.x is not null"""):
        casts[(r["game_id"], r["round_seq"])].append((r["t"], r["team_id"], r["x"], r["y"]))
    rounds.sort(key=lambda r: (r["started"], r["round_seq"]))
    # rolling team-map prior over previous *series* only
    hist: dict[tuple, Counter] = defaultdict(Counter)
    map_hist: dict[str, Counter] = defaultdict(Counter)
    pending: list = []
    cur_series = None
    records = []
    for r in rounds:
        if r["series_id"] != cur_series:
            for (k1, k2, st) in pending:
                hist[k1][st] += 1
                map_hist[k2][st] += 1
            pending, cur_series = [], r["series_id"]
        k = len(cent[r["map"]]) if r["map"] in cent else 0
        if k == 0:
            continue
        mh = map_hist[r["map"]]
        th = hist[(r["atk_team"], r["map"])]
        map_prior = np.array([(mh[s] + 1) / (sum(mh.values()) + k) for s in range(k)])
        team_prior = np.array([(th[s] + 3 * map_prior[s]) / (sum(th.values()) + 3) for s in range(k)])
        records.append((r, map_prior, team_prior))
        pending.append(((r["atk_team"], r["map"]), r["map"], r["site"]))
    return records, pos, casts, cent


def _site_features(records, pos, casts, cent, tau):
    """Conditional-logit rows (one per round x candidate site) using only information at freeze_end + tau."""
    X_rows, y, grp, meta = [], [], [], []
    for r, mp_, tp_ in records:
        if r["plant_t"] - r["t_freeze_end"] <= tau + 5:
            continue
        t_cut = r["t_freeze_end"] + tau
        k = len(mp_)
        cs = cent[r["map"]]
        last = {}
        for (t, pid, tid, x, yv) in pos[(r["game_id"], r["round_seq"])]:
            if t <= t_cut and tid == r["atk_team"]:
                last[pid] = (x, yv)
        pts = np.array(list(last.values())) if last else np.zeros((0, 2))
        cpts = np.array([(x, yv) for (t, tid, x, yv) in casts[(r["game_id"], r["round_seq"])]
                         if r["t_freeze_end"] < t <= t_cut and tid == r["atk_team"]]).reshape(-1, 2)
        for s in range(k):
            c = np.array(cs[s])
            if len(pts):
                d = np.linalg.norm(pts - c, axis=1)
                dall = np.stack([np.linalg.norm(pts - np.array(cs[j]), axis=1) for j in range(k)], 1)
                f_pos = [d.mean() / 1000, d.min() / 1000, float((dall.argmin(1) == s).mean())]
            else:
                f_pos = [0.0, 0.0, 1.0 / k]
            if len(cpts):
                dcall = np.stack([np.linalg.norm(cpts - np.array(cs[j]), axis=1) for j in range(k)], 1)
                f_c = [float((dcall.argmin(1) == s).mean()), math.log1p(len(cpts))]
            else:
                f_c = [1.0 / k, 0.0]
            X_rows.append([math.log(mp_[s]), math.log(tp_[s])] + f_pos + f_c)
            y.append(int(r["site"] == s))
            grp.append(len(meta))
        meta.append((r, mp_, tp_))
    return np.array(X_rows), np.array(y), np.array(grp), meta


def _softmax(v):
    e = np.exp(v - v.max())
    return e / e.sum()


def _evaluate(rounds_idx, grp, y, get_probs):
    acc, ll, br, conf = [], [], [], []
    for gi in rounds_idx:
        idx = np.where(grp == gi)[0]
        p = get_probs(gi, idx)
        lab = y[idx]
        acc.append(float(p.argmax() == lab.argmax()))
        ll.append(-math.log(max(p[lab.argmax()], 1e-9)))
        br.append(float(((p - lab) ** 2).sum()))
        conf.append((float(p.max()), float(p.argmax() == lab.argmax())))
    conf = np.array(conf)
    bins = np.clip((conf[:, 0] * 10).astype(int), 0, 9)
    ece = sum(abs(conf[bins == b, 0].mean() - conf[bins == b, 1].mean()) * (bins == b).mean()
              for b in range(10) if (bins == b).any())
    return {"n_test_rounds": len(acc), "accuracy": round(float(np.mean(acc)), 4), "log_loss": round(float(np.mean(ll)), 4),
            "brier": round(float(np.mean(br)), 4), "ece": round(float(ece), 4)}


FEATURES = ["log_map_prior", "log_team_prior", "atk_mean_dist_km", "atk_min_dist_km", "share_atk_nearest",
            "share_casts_nearest", "log_n_casts"]


def site_predictability(con, min_pos_after_round_start_s: float | None = None, taus=TAUS) -> dict:
    """Chronological evaluation: train on 2025 rounds, test on 2026 rounds."""
    records, pos, casts, cent = _site_inputs(con, min_pos_after_round_start_s)
    results = {}
    for tau in taus:
        X, y, grp, meta = _site_features(records, pos, casts, cent, tau)
        tr_rounds = np.array([m[0]["started"].isoformat() < SPLIT for m in meta])
        model = LogisticRegression(max_iter=3000).fit(X[tr_rounds[grp]], y[tr_rounds[grp]])
        score = model.decision_function(X)
        test_idx = np.where(~tr_rounds)[0]
        res = {
            "n_train_rounds": int(tr_rounds.sum()),
            "uniform": _evaluate(test_idx, grp, y, lambda gi, idx: np.ones(len(idx)) / len(idx)),
            "map_prior_rolling": _evaluate(test_idx, grp, y, lambda gi, idx, meta=meta: meta[gi][1]),
            "team_map_prior_rolling": _evaluate(test_idx, grp, y, lambda gi, idx, meta=meta: meta[gi][2]),
            "model_prior_plus_live_features": _evaluate(test_idx, grp, y, lambda gi, idx, score=score: _softmax(score[idx])),
            "model_coefficients": dict(zip(FEATURES, [round(float(c), 3) for c in model.coef_[0]])),
        }
        results[f"tau_{tau}s"] = res
    return results


def team_readability(con, taus=(0, 20), min_rounds: int = 80, boot: int = 500) -> dict:
    """Per-team readability: leave-one-team-out model accuracy on that team's planted attack rounds,
    compared with the map prior. Bootstrap CI (resampling series) for Cloud9 and Cloud9 GC."""
    records, pos, casts, cent = _site_inputs(con, 1.0)
    names = {r["team_id"]: r["name"] for r in rows(con, "select team_id, name from meta_teams where title='val'")}
    out = {}
    rng = np.random.default_rng(0)
    for tau in taus:
        X, y, grp, meta = _site_features(records, pos, casts, cent, tau)
        team_of = np.array([m[0]["atk_team"] for m in meta])
        series_of = np.array([m[0]["series_id"] for m in meta])
        cnt = Counter(team_of)
        teams = [t for t, c in cnt.items() if c >= min_rounds]
        per = []
        for t in teams:
            tr = team_of != t
            model = LogisticRegression(max_iter=3000).fit(X[tr[grp]], y[tr[grp]])
            score = model.decision_function(X)
            idx = np.where(team_of == t)[0]
            hits_m = np.array([float(_softmax(score[grp == gi]).argmax() == y[grp == gi].argmax()) for gi in idx])
            hits_p = np.array([float(meta[gi][1].argmax() == y[grp == gi].argmax()) for gi in idx])
            row = {"team_id": t, "team": names.get(t, t), "rounds": len(idx),
                   "model_accuracy": round(float(hits_m.mean()), 4), "map_prior_accuracy": round(float(hits_p.mean()), 4),
                   "lift": round(float(hits_m.mean() - hits_p.mean()), 4)}
            # split-half: alternate the team's series (chronological) into two halves
            ser_order = sorted(set(series_of[idx]), key=lambda sid: min(meta[gi][0]["started"] for gi in idx if series_of[gi] == sid))
            half = {sid: i % 2 for i, sid in enumerate(ser_order)}
            hv = np.array([half[series_of[gi]] for gi in idx])
            if (hv == 0).sum() >= 20 and (hv == 1).sum() >= 20:
                row["_half_acc"] = (float(hits_m[hv == 0].mean() - hits_p[hv == 0].mean()),
                                    float(hits_m[hv == 1].mean() - hits_p[hv == 1].mean()),
                                    float(hits_m[hv == 0].mean()), float(hits_m[hv == 1].mean()))
            if names.get(t) in ("Cloud9", "Cloud9 GC"):
                ser = series_of[idx]
                uniq = np.unique(ser)
                bs = []
                for _ in range(boot):
                    pick = rng.choice(uniq, len(uniq), replace=True)
                    sel = np.concatenate([np.where(ser == s)[0] for s in pick])
                    bs.append(hits_m[sel].mean())
                row["model_accuracy_ci95"] = [round(float(np.percentile(bs, 2.5)), 4), round(float(np.percentile(bs, 97.5)), 4)]
            per.append(row)
        halves = [r.pop("_half_acc") for r in per if "_half_acc" in r]
        split_half = {
            "teams": len(halves),
            "corr_accuracy": round(float(np.corrcoef([h[2] for h in halves], [h[3] for h in halves])[0, 1]), 4),
            "corr_lift_over_map_prior": round(float(np.corrcoef([h[0] for h in halves], [h[1] for h in halves])[0, 1]), 4),
        } if len(halves) > 5 else None
        per.sort(key=lambda r: -r["model_accuracy"])
        accs = [r["model_accuracy"] for r in per]
        out[f"tau_{tau}s"] = {"split_half_reliability": split_half, "teams": len(per), "median_model_accuracy": round(float(np.median(accs)), 4),
                              "p10": round(float(np.percentile(accs, 10)), 4), "p90": round(float(np.percentile(accs, 90)), 4),
                              "cloud9": [r for r in per if r["team"] in ("Cloud9", "Cloud9 GC")],
                              "rank_of_cloud9": [i + 1 for i, r in enumerate(per) if r["team"] == "Cloud9"],
                              "most_readable": per[:5], "least_readable": per[-5:]}
    return out


# --------------------------------------------------------------------------- fingerprint identifiability
def team_identifiability(con) -> dict:
    """Can a team be identified from a round's spatial-temporal fingerprint (no agent labels)?

    Attack rounds on each map; features = 6x6 grid histogram (map bounds from data) of attackers'
    positions at freeze_end+20 s plus histogram of their ability casts in the first 20 s.
    Train/test split per team chronologically (first 70% of its series vs. last 30%).
    Compared with an agent-composition-only model and a majority-team baseline.
    """
    out = {}
    for mp in ("haven", "lotus", "ascent", "split", "pearl"):
        rr = rows(con, f"""
            select rd.game_id, rd.round_seq, rd.series_id, rd.atk_team, rd.started, rd.t_freeze_end from rd
            where rd.map='{mp}' and rd.t_end - rd.t_freeze_end > 25""")
        if len(rr) < 500:
            continue
        b = rows(con, f"""select min(x) x0, max(x) x1, min(y) y0, max(y) y1 from val_positions p join vg using(game_id) where vg.map='{mp}'""")[0]
        pos = defaultdict(list)
        for r in rows(con, f"""select p.game_id, p.round_seq, p.t, p.player_id, p.team_id, p.x, p.y from val_positions p join vg using(game_id) where vg.map='{mp}'"""):
            pos[(r["game_id"], r["round_seq"])].append(r)
        ab = defaultdict(list)
        for r in rows(con, f"""select a.game_id, a.round_seq, a.t, a.team_id, a.x, a.y from val_abilities a join ok_events using(event_id) join vg using(game_id) where vg.map='{mp}' and a.x is not null"""):
            ab[(r["game_id"], r["round_seq"])].append(r)
        comp = defaultdict(set)
        for r in rows(con, f"""select l.game_id, l.round_seq, l.team_id, l.agent from val_loadouts l join vg using(game_id) where vg.map='{mp}'"""):
            comp[(r["game_id"], r["round_seq"], r["team_id"])].add(r["agent"])
        agents = sorted({a for s in comp.values() for a in s if a})

        def cell(x, y, b=b):
            i = min(5, max(0, int(6 * (x - b["x0"]) / (b["x1"] - b["x0"] + 1e-9))))
            j = min(5, max(0, int(6 * (y - b["y0"]) / (b["y1"] - b["y0"] + 1e-9))))
            return i * 6 + j

        feats_sp, feats_comp, teams, series, dates = [], [], [], [], []
        for r in rr:
            key = (r["game_id"], r["round_seq"])
            t_cut = r["t_freeze_end"] + 20
            last = {}
            for p in pos[key]:
                if p["team_id"] == r["atk_team"] and p["t"] <= t_cut:
                    last[p["player_id"]] = (p["x"], p["y"])
            h1 = np.zeros(36)
            for x, yv in last.values():
                h1[cell(x, yv)] += 1
            h2 = np.zeros(36)
            for a in ab[key]:
                if a["team_id"] == r["atk_team"] and r["t_freeze_end"] < a["t"] <= t_cut:
                    h2[cell(a["x"], a["y"])] += 1
            if h1.sum() == 0:
                continue
            feats_sp.append(np.concatenate([h1 / max(h1.sum(), 1), h2 / max(h2.sum(), 1)]))
            cset = comp.get((r["game_id"], r["round_seq"], r["atk_team"]), set())
            feats_comp.append(np.array([a in cset for a in agents], dtype=float))
            teams.append(r["atk_team"]); series.append(r["series_id"]); dates.append(r["started"])
        teams = np.array(teams)
        cnt = Counter(teams)
        keep_teams = {t for t, c in cnt.items() if c >= 60}
        idx = np.array([i for i, t in enumerate(teams) if t in keep_teams])
        if len(keep_teams) < 5:
            continue
        # per-team chronological 70/30 split by series
        train = np.zeros(len(teams), bool)
        for t in keep_teams:
            ser = sorted({(dates[i], series[i]) for i in idx if teams[i] == t})
            cut = {s for _, s in ser[: max(1, int(0.7 * len(ser)))]}
            for i in idx:
                if teams[i] == t and series[i] in cut:
                    train[i] = True
        test = np.zeros(len(teams), bool); test[idx] = True; test &= ~train
        Xs, Xc = np.array(feats_sp), np.array(feats_comp)
        res = {"teams": len(keep_teams), "train_rounds": int(train.sum()), "test_rounds": int(test.sum())}
        maj = Counter(teams[train]).most_common(1)[0][0]
        res["majority_team_accuracy"] = round(float((teams[test] == maj).mean()), 4)
        for name, X in (("spatial_only", Xs), ("composition_only", Xc), ("spatial_plus_composition", np.hstack([Xs, Xc]))):
            m = LogisticRegression(max_iter=3000, C=0.5).fit(X[train], teams[train])
            res[name + "_accuracy"] = round(float((m.predict(X[test]) == teams[test]).mean()), 4)
        out[mp] = res
    return out


# --------------------------------------------------------------------------- Operator
def operator_profile(con) -> dict:
    m = {}
    con.execute("""create or replace temp table lo as
        select l.* from val_loadouts l join rd on rd.game_id=l.game_id and rd.round_seq=l.round_seq and l.round_attempt=rd.final_attempt""")
    m["loadout_completeness"] = rows(con, """
        with c as (select game_id, round_seq, count(distinct player_id) n from lo group by all)
        select (select count(*) from rd) rounds, count(*) rounds_with_loadout, count(*) filter (where n=10) rounds_10_players,
               count(*) filter (where n<10) rounds_lt10, count(*) filter (where n>10) rounds_gt10 from c""")[0]
    m["operator_rounds"] = rows(con, """
        select count(*) player_rounds, count(*) filter (where items like '%Operator%') with_operator,
               count(distinct game_id || round_seq) filter (where items like '%Operator%') rounds_with_any_operator,
               count(distinct game_id || round_seq) rounds from lo""")[0]
    m["operator_kill_attribution"] = rows(con, """
        with k as (select k.* from val_kills k join ok_events using(event_id) join rd on rd.game_id=k.game_id and rd.round_seq=k.round_seq
                   and k.round_attempt=rd.final_attempt where k.kind='killed' and k.weapon='operator')
        select count(*) operator_kills, count(*) filter (where lo.items like '%Operator%') killer_had_op_at_freeze_end,
               count(*) filter (where lo.player_id is null) killer_no_loadout_row
        from k left join lo on lo.game_id=k.game_id and lo.round_seq=k.round_seq and lo.player_id=k.killer_id""")[0]
    m["operator_pickups"] = rows(con, """
        select count(*) filter (where action='pickedUp' and item_name='Operator') op_pickups,
               count(*) filter (where action='dropped' and item_name='Operator') op_drops from val_items i join ok_events using(event_id)""")[0]
    m["operator_rounds_vs_kills"] = rows(con, """
        with own as (select game_id, round_seq, player_id from lo where items like '%Operator%'),
        kills as (select game_id, round_seq, killer_id player_id, count(*) n from val_kills where weapon='operator' and kind='killed' group by all)
        select count(*) owner_rounds, count(k.n) owner_rounds_with_op_kill, round(avg(coalesce(k.n,0)),3) op_kills_per_owner_round
        from own left join kills k using(game_id, round_seq, player_id)""")[0]
    return m


# --------------------------------------------------------------------------- lineups (supplement)
LINEUP_ABILITIES = ("recon-bolt", "shock-bolt", "snake-bite", "poison-cloud", "nanoswarm", "incendiary", "haunt",
                    "zero-point", "paint-shells", "cloudburst", "mosh-pit", "toxic-screen", "fault-line", "trademark")


def lineups(con) -> dict:
    out = {}
    data = rows(con, f"""
        select c.series_id, c.ability, vg.map, s.event like 'VCT Americas%' low_rate, c.interp_pos_x x, c.interp_pos_y y, c.interp_pos_z z,
               c.interp_view_x vx, c.interp_view_y vy, c.interp_view_z vz,
               sqrt(c.interp_vel_x^2 + c.interp_vel_y^2) spd
        from val_casts c join vg using(game_id) join val_series s on s.series_id=c.series_id
        join ok_events e on e.event_id=c.grid_event_id
        where c.quality='ok' and c.ability in {LINEUP_ABILITIES}""")
    groups = defaultdict(list)
    for d in data:
        groups[(d["ability"], d["map"], d["low_rate"])].append(d)
    agg = defaultdict(lambda: Counter())
    for (ab, mp, low), ds in groups.items():
        if len(ds) < 30:
            continue
        X = np.array([[d["x"] / 30, d["y"] / 30, d["z"] / 30, d["vx"] / 0.02, d["vy"] / 0.02, d["vz"] / 0.02] for d in ds])
        lab = DBSCAN(eps=1.0, min_samples=3).fit_predict(X)
        ser = defaultdict(set)
        for d, l in zip(ds, lab):
            if l >= 0:
                ser[l].add(d["series_id"])
        repeated = {l for l, s in ser.items() if len(s) >= 2}
        a = agg[(ab, "low_rate" if low else "5hz")]
        a["casts"] += len(ds)
        a["in_repeated_lineup"] += int(sum(l in repeated for l in lab))
        a["stationary_casts"] += sum(d["spd"] < 50 for d in ds)
        a["repeated_lineup_clusters"] += len(repeated)
    for (ab, rate), a in sorted(agg.items()):
        out.setdefault(ab, {})[rate] = {**a, "share_in_repeated_lineup": round(a["in_repeated_lineup"] / a["casts"], 4),
                                        "share_stationary": round(a["stationary_casts"] / a["casts"], 4)}
    return out


def lineups_size_matched(con, repeats: int = 5) -> dict:
    """Fair 1 Hz vs 5 Hz comparison: subsample 5 Hz casts to the 1 Hz group size per (ability, map)."""
    data = rows(con, f"""
        select c.series_id, c.ability, vg.map, s.event like 'VCT Americas%' low_rate, c.interp_pos_x x, c.interp_pos_y y,
               c.interp_pos_z z, c.interp_view_x vx, c.interp_view_y vy, c.interp_view_z vz
        from val_casts c join vg using(game_id) join val_series s on s.series_id=c.series_id
        join ok_events e on e.event_id=c.grid_event_id
        where c.quality='ok' and c.ability in {LINEUP_ABILITIES}""")
    groups = defaultdict(list)
    for d in data:
        groups[(d["ability"], d["map"], d["low_rate"])].append(d)

    def share(ds):
        X = np.array([[d["x"] / 30, d["y"] / 30, d["z"] / 30, d["vx"] / 0.02, d["vy"] / 0.02, d["vz"] / 0.02] for d in ds])
        lab = DBSCAN(eps=1.0, min_samples=3).fit_predict(X)
        ser = defaultdict(set)
        for d, l in zip(ds, lab):
            if l >= 0:
                ser[l].add(d["series_id"])
        rep = {l for l, v in ser.items() if len(v) >= 2}
        return sum(l in rep for l in lab), len(ds)

    rng = np.random.default_rng(0)
    agg = defaultdict(lambda: [0, 0, 0, 0])
    for (ab, mp, low), ds in groups.items():
        if not low or len(ds) < 30 or (ab, mp, False) not in groups:
            continue
        hi = groups[(ab, mp, False)]
        if len(hi) < len(ds):
            continue
        a = agg[ab]
        r, n = share(ds)
        a[0] += r; a[1] += n
        for _ in range(repeats):
            sub = [hi[i] for i in rng.choice(len(hi), len(ds), replace=False)]
            r, n = share(sub)
            a[2] += r / repeats; a[3] += n / repeats
    return {ab: {"casts_matched": v[1], "low_rate_share_repeated": round(v[0] / v[1], 4),
                 "five_hz_subsampled_share_repeated": round(v[2] / v[3], 4)} for ab, v in sorted(agg.items())}


def ability_attribution(con) -> dict:
    """Casts whose ability is not part of the caster's agent kit (kit = abilities with >=1% of that agent's casts)."""
    return rows(con, """
        with c as (select c.ability, ro.character_name agent from val_casts c
                   join meta_rosters ro on ro.title='val' and ro.game_id=c.game_id and ro.player_id=c.player_id),
        a0 as (select agent, ability, count(*) n from c group by agent, ability),
        a as (select *, sum(n) over (partition by agent) tot from a0)
        select sum(n) total_casts, sum(n) filter (where n < 0.01*tot) casts_outside_kit,
               round(sum(n) filter (where n < 0.01*tot) / sum(n), 6) rate from a""")[0]


# --------------------------------------------------------------------------- Cloud9 self-scouting
def cloud9_scouting(con) -> dict:
    c9 = rows(con, "select team_id from meta_teams where title='val' and name='Cloud9'")[0]["team_id"]
    m = {"team_id": c9}
    m["attack_site_by_map"] = rows(con, f"""
        with r as (select rd.map, rd.atk_team = '{c9}' is_c9, s.site from rd join site s using(game_id, round_seq)
                   where rd.level in ('VCT Americas','Masters'))
        select map, is_c9, count(*) planted_rounds, list(site order by site) sites_raw from r group by 1,2 order by 1,2""")
    # compact distribution
    dist = []
    for r in m.pop("attack_site_by_map"):
        c = Counter(r["sites_raw"])
        dist.append({"map": r["map"], "cloud9": r["is_c9"], "planted_rounds": r["planted_rounds"],
                     "site_share": {int(k): round(v / r["planted_rounds"], 3) for k, v in sorted(c.items())}})
    m["attack_site_distribution_vct_masters"] = dist
    m["pistol_rounds"] = rows(con, f"""
        select rd.map, case when rd.atk_team='{c9}' then 'attack' else 'defense' end c9_side, count(*) rounds,
               sum(case when (rd.atk_team='{c9}') = rd.atk_won then 1 else 0 end) c9_wins
        from rd where rd.round_seq in (1, 13) and '{c9}' in (rd.atk_team, rd.def_team) group by all order by 1, 2""")
    m["first_utility_attack"] = rows(con, f"""
        with a as (select a.game_id, a.round_seq, a.ability_id, a.d_t_since_freeze_end dt, rd.map
                   from val_abilities a join ok_events using(event_id) join rd using(game_id, round_seq)
                   where a.team_id='{c9}' and rd.atk_team='{c9}' and a.d_t_since_freeze_end between 0 and 100 and a.round_attempt=rd.final_attempt),
        f as (select * from a qualify row_number() over (partition by game_id, round_seq order by dt)=1)
        select map, ability_id, count(*) n, round(median(dt),1) median_s_after_freeze_end,
               sum(count(*)) over (partition by map) map_rounds from f group by map, ability_id qualify n >= 5 order by map, n desc""")
    return m


def main(only: set[str] | None = None) -> dict:
    import json as _json

    from stl_research.config import METRICS_DIR

    con = connect(threads=14)
    build_base(con)
    prev = METRICS_DIR / "val_experiments.json"
    res = _json.loads(prev.read_text()) if only and prev.exists() else {}
    res["sites"] = label_sites(con)
    for name, fn in (("site_predictability", site_predictability),
                     ("site_predictability_no_carryover",
                      lambda c: site_predictability(c, min_pos_after_round_start_s=1.0, taus=(0, 10, 20))),
                     ("team_readability", team_readability),
                     ("team_identifiability", team_identifiability),
                     ("operator", operator_profile), ("lineups", lineups), ("lineups_size_matched", lineups_size_matched),
                     ("ability_attribution", ability_attribution),
                     ("cloud9", cloud9_scouting)):
        if only and name not in only:
            continue
        try:
            res[name] = fn(con)
        except Exception as exc:  # noqa: BLE001 - recorded as a failed experiment, never silently dropped
            res[name] = {"failed": repr(exc)}
    save_metrics("val_experiments", res)
    return res


if __name__ == "__main__":
    import json
    import sys

    sel = set(sys.argv[1:]) or None
    print(json.dumps(main(sel), indent=1, default=str)[:20000])
