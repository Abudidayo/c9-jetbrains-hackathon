"""Phase 2: corrected VALORANT site-prediction experiments.

Corrections vs Phase 1 (see reports/phase2/methodology_corrections.md):
* site geometry (k-means centroids) is fitted on TRAIN plants only and frozen; val/test plants are assigned to it;
* three separate tasks: A1 conditional plant site, A2 unconditional outcome (site k or no plant) over all attack
  rounds, A3 operational "site commitment" proxy;
* eligibility at horizon tau = round still running and outcome not yet observed at freeze_end + tau, reported per
  horizon, plus a common cohort (rounds eligible at the largest horizon) evaluated at every horizon;
* three information sets: B pre-match (priors + public context only), C defender-observable proxy (defenders' own
  positions, where defenders were hit or killed, kill counts), A full-information retrospective (attacker positions and
  utility);
* chronological TRAIN / VAL / TEST split by series date; hyperparameters picked on VAL, final fit on TRAIN+VAL;
  scalers fitted on the fitting data only; rolling priors use earlier series only; rounds replayed after a rollback
  are excluded.

Core transforms are pure Polars functions so leakage and cohort rules are unit-tested on synthetic frames.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from dataclasses import dataclass

import numpy as np
import polars as pl
from sklearn.cluster import KMeans
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import balanced_accuracy_score, f1_score
from sklearn.preprocessing import StandardScaler
from sklearn.tree import DecisionTreeClassifier

SITES = {"haven": 3, "lotus": 3}
MAX_SITES = 3
NONE = 3  # class index for "no plant" / "no commitment"
TRAIN_END = "2025-10-01"
VAL_END = "2026-01-01"
TAUS = (0, 5, 10, 20, 30, 45)
SEED = 7


# ----------------------------------------------------------------------------- pure transforms (tested)
def split_of(sched: str) -> str:
    """Chronological split by series scheduled start (ISO string); a series never spans two splits."""
    if sched < TRAIN_END:
        return "train"
    if sched < VAL_END:
        return "val"
    return "test"


def fit_site_geometry(plants: pl.DataFrame, min_plants: int = 60) -> dict[str, np.ndarray]:
    """Per-map site centroids fitted ONLY on the given (training) plants. Columns: map, x, y.
    Centroids are ordered by x then y; indices are not the in-game A/B/C names."""
    out = {}
    for mp in plants["map"].unique().to_list():
        sub = plants.filter(pl.col("map") == mp)
        if sub.height < min_plants:
            continue
        X = sub.select("x", "y").to_numpy()
        k = SITES.get(mp, 2)
        km = KMeans(k, n_init=10, random_state=SEED).fit(X)
        c = km.cluster_centers_
        out[mp] = c[np.lexsort((c[:, 1], c[:, 0]))]
    return out


def train_geometry(rounds: pl.DataFrame) -> dict[str, np.ndarray]:
    """Site geometry from TRAIN-split plants only (val/test plant coordinates never influence it)."""
    return fit_site_geometry(rounds.filter((pl.col("split") == "train") & pl.col("plant_t").is_not_null())
                             .select("map", x="plant_x", y="plant_y"))


def assign_site(map_name: str, x: float | None, y: float | None, geom: dict[str, np.ndarray]) -> int | None:
    if x is None or y is None or map_name not in geom:
        return None
    return int(np.linalg.norm(geom[map_name] - np.array([x, y]), axis=1).argmin())


def eligible(rounds: pl.DataFrame, tau: float, outcome_t: str = "plant_t") -> pl.DataFrame:
    """Rounds still running at freeze_end + tau whose outcome has not yet happened (outcome time null = never)."""
    return rounds.with_columns((pl.col("t_freeze_end") + tau).alias("t_cut")).filter(
        (pl.col("t_end") > pl.col("t_cut"))
        & (pl.col(outcome_t).is_null() | (pl.col(outcome_t) > pl.col("t_cut")))
    )


def latest_positions(positions: pl.DataFrame, elig: pl.DataFrame, min_after_start: float = 1.0) -> pl.DataFrame:
    """Each player's last fresh position with t in [t_start + min_after_start, t_cut]. Never uses later samples."""
    j = positions.join(elig.select("game_id", "round_seq", "t_start", "t_cut"), on=["game_id", "round_seq"])
    j = j.filter((pl.col("t") <= pl.col("t_cut")) & (pl.col("t") >= pl.col("t_start") + min_after_start))
    return j.sort("t").group_by(["game_id", "round_seq", "player_id"]).agg(
        pl.col("team_id").last(), pl.col("x").last(), pl.col("y").last()
    )


def events_until(events: pl.DataFrame, elig: pl.DataFrame, after_freeze: bool = True) -> pl.DataFrame:
    """Events with t <= t_cut (and after freeze end if requested). Never uses later events."""
    j = events.join(elig.select("game_id", "round_seq", "t_freeze_end", "t_cut"), on=["game_id", "round_seq"])
    cond = pl.col("t") <= pl.col("t_cut")
    if after_freeze:
        cond = cond & (pl.col("t") > pl.col("t_freeze_end"))
    return j.filter(cond)


# ----------------------------------------------------------------------------- feature construction
def _site_dists(df: pl.DataFrame, rmap: dict, geom: dict) -> np.ndarray:
    """(n, MAX_SITES) distances in metres to each site centroid of the row's map (nan for missing sites)."""
    out = np.full((df.height, MAX_SITES), np.nan)
    keys = list(zip(df["game_id"].to_list(), df["round_seq"].to_list()))
    xs, ys = df["x"].to_numpy(), df["y"].to_numpy()
    for i, k in enumerate(keys):
        c = geom.get(rmap[k])
        if c is not None:
            out[i, : len(c)] = np.linalg.norm(c - np.array([xs[i], ys[i]]), axis=1) / 100.0
    return out


def _group_site_feats(df: pl.DataFrame, rmap, geom, prefix: str) -> dict[tuple, np.ndarray]:
    """Per round: [share nearest s (3), mean dist s (3), min dist s (3), count]."""
    if df.height == 0:
        return {}
    d = _site_dists(df, rmap, geom)
    keys = list(zip(df["game_id"].to_list(), df["round_seq"].to_list()))
    acc: dict[tuple, list] = defaultdict(list)
    for i, k in enumerate(keys):
        acc[k].append(d[i])
    res = {}
    for k, rowsd in acc.items():
        m = np.array(rowsd)
        valid = ~np.isnan(m[0])
        near = np.zeros(MAX_SITES)
        nn = np.nanargmin(np.where(np.isnan(m), np.inf, m), axis=1)
        for j in nn:
            near[j] += 1
        near /= len(m)
        mean = np.where(valid, np.nanmean(m, axis=0), 0.0)
        mn = np.where(valid, np.nanmin(m, axis=0), 0.0)
        res[k] = np.concatenate([near, mean, mn, [len(m)]])
    return res


@dataclass
class Inputs:
    rounds: pl.DataFrame  # one row per attack round with labels and split
    positions: pl.DataFrame
    casts: pl.DataFrame
    kills: pl.DataFrame
    damage: pl.DataFrame
    geom: dict
    priors: dict  # (game_id, round_seq) -> dict of prior arrays (len 4: sites 0-2 + none)


def build_inputs(con) -> Inputs:
    """Assemble all attack rounds (planted or not) from the Phase 1 derived tables."""
    from stl_research.valorant import experiments as E

    E.build_base(con)
    rd = pl.from_arrow(con.sql("""
        select rd.game_id, rd.round_seq, rd.series_id, rd.map, vg.patch, rd.event, rd.level, rd.atk_team, rd.def_team,
               s.scheduled_start sched, rd.t_start, rd.t_freeze_end, rd.t_end, rd.atk_won, rd.win_type,
               p.t plant_t, p.x plant_x, p.y plant_y
        from rd join vg using(game_id) join val_series s on s.series_id = rd.series_id
        left join plants p using(game_id, round_seq)
        where rd.attempts = 1 and rd.t_end is not null and rd.t_start is not null""").to_arrow_table())
    rd = rd.with_columns(pl.col("sched").map_elements(split_of, return_dtype=pl.Utf8).alias("split"))
    geom = train_geometry(rd)
    rd = rd.filter(pl.col("map").is_in(list(geom)))
    rd = rd.with_columns(pl.struct("map", "plant_x", "plant_y").map_elements(
        lambda s: assign_site(s["map"], s["plant_x"], s["plant_y"], geom), return_dtype=pl.Int64).alias("plant_site"))
    rd = rd.with_columns(pl.col("map").replace_strict({m: len(c) for m, c in geom.items()}).alias("n_sites"))
    keys = rd.select("game_id", "round_seq")
    positions = pl.from_arrow(con.sql("""
        select game_id, round_seq, t, player_id, team_id, x, y from val_positions where round_seq is not null""").to_arrow_table()
    ).join(keys, on=["game_id", "round_seq"])
    casts = pl.from_arrow(con.sql("""
        select a.game_id, a.round_seq, a.t, a.team_id, a.x, a.y from val_abilities a join ok_events using(event_id)
        join rd on rd.game_id=a.game_id and rd.round_seq=a.round_seq and a.round_attempt=rd.final_attempt
        where a.x is not null""").to_arrow_table())
    kills = pl.from_arrow(con.sql("""
        select k.game_id, k.round_seq, k.t, k.killer_team, k.victim_team, k.victim_x x, k.victim_y y from val_kills k
        join ok_events using(event_id)
        join rd on rd.game_id=k.game_id and rd.round_seq=k.round_seq and k.round_attempt=rd.final_attempt
        where k.kind='killed' and k.victim_x is not null""").to_arrow_table())
    damage = pl.from_arrow(con.sql("""
        select d.game_id, d.round_seq, d.t, d.victim_team, d.victim_x x, d.victim_y y from val_damage d
        join ok_events using(event_id)
        join rd on rd.game_id=d.game_id and rd.round_seq=d.round_seq and d.round_attempt=rd.final_attempt
        where d.kind='damaged' and d.victim_x is not null""").to_arrow_table())
    commit = commitment_labels(rd, positions, geom)
    rd = rd.join(commit, on=["game_id", "round_seq"], how="left")
    return Inputs(rd, positions, casts, kills, damage, geom, rolling_priors(rd))


def commitment_labels(rd: pl.DataFrame, positions: pl.DataFrame, geom: dict, radius_m: float = 12.0,
                      min_players: int = 3) -> pl.DataFrame:
    """A3 operational proxy: first time after freeze end at which >= min_players attackers' latest positions are within
    radius_m of the same site centroid. NOT ground truth for intent."""
    atk = rd.select("game_id", "round_seq", "atk_team", "t_freeze_end", "map")
    p = positions.join(atk, on=["game_id", "round_seq"]).filter(
        (pl.col("team_id") == pl.col("atk_team")) & (pl.col("t") > pl.col("t_freeze_end"))).sort(
        ["game_id", "round_seq", "t"])
    out = []
    gid, rs, ts, pid, xs, ys, mp = (p[c].to_list() for c in ("game_id", "round_seq", "t", "player_id", "x", "y", "map"))
    i, n = 0, len(gid)
    while i < n:
        j = i
        while j < n and gid[j] == gid[i] and rs[j] == rs[i]:
            j += 1
        cents = geom.get(mp[i])
        last: dict = {}
        found = (None, None)
        for k in range(i, j):
            last[pid[k]] = (xs[k], ys[k])
            pts = np.array(list(last.values()))
            d = np.linalg.norm(pts[:, None, :] - cents[None], axis=2) / 100.0
            cnt = (d <= radius_m).sum(0)
            if cnt.max() >= min_players:
                found = (int(cnt.argmax()), ts[k])
                break
        out.append((gid[i], rs[i], found[0], found[1]))
        i = j
    return pl.DataFrame(out, schema=["game_id", "round_seq", "commit_site", "commit_t"], orient="row")


def rolling_priors(rd: pl.DataFrame, recent_n: int = 20) -> dict:
    """Priors over 4 outcomes (sites 0-2 + no plant) from EARLIER series only: map, team-map, recent team-map,
    patch-map. Laplace/Dirichlet smoothed; sites a map does not have get probability 0."""
    order = rd.sort(["sched", "series_id", "game_id", "round_seq"]).select(
        "series_id", "game_id", "round_seq", "map", "patch", "atk_team", "plant_site", "n_sites").to_dicts()
    cmap, cpatch = defaultdict(Counter), defaultdict(Counter)
    cteam: dict = defaultdict(Counter)
    recent: dict = defaultdict(list)
    out, pending, cur = {}, [], None

    def norm(counter, k, alpha, base=None):
        v = np.zeros(4)
        idx = list(range(k)) + [NONE]
        tot = sum(counter[i] for i in idx)
        for i in idx:
            prior = base[i] if base is not None else 1.0 / len(idx)
            v[i] = (counter[i] + alpha * prior) / (tot + alpha)
        return v

    for r in order:
        if r["series_id"] != cur:
            for (mp, pt, tm, y) in pending:
                cmap[mp][y] += 1
                cpatch[(mp, pt)][y] += 1
                cteam[(tm, mp)][y] += 1
                recent[(tm, mp)].append(y)
            pending, cur = [], r["series_id"]
        k = r["n_sites"]
        mprior = norm(cmap[r["map"]], k, 4.0)
        tprior = norm(cteam[(r["atk_team"], r["map"])], k, 6.0, mprior)
        rc = Counter(recent[(r["atk_team"], r["map"])][-recent_n:])
        rprior = norm(rc, k, 6.0, mprior)
        pprior = norm(cpatch[(r["map"], r["patch"])], k, 10.0, mprior)
        out[(r["game_id"], r["round_seq"])] = {"map": mprior, "team": tprior, "recent": rprior, "patch": pprior,
                                               "team_n": sum(cteam[(r["atk_team"], r["map"])].values())}
        y = NONE if r["plant_site"] is None else r["plant_site"]
        pending.append((r["map"], r["patch"], r["atk_team"], y))
    return out


FEATURE_SETS = ("B_prematch", "C_defender_observable", "A_full_information")
BLOCKS = {  # which per-site feature blocks each information set may use
    "B_prematch": (),
    "C_defender_observable": ("def_pos", "def_deaths", "def_hit"),
    "A_full_information": ("atk_pos", "atk_casts"),
}
_CACHE: dict = {}


def feature_dicts(inp: Inputs, tau: float) -> dict:
    """Per-round feature blocks using only events with t <= freeze_end + tau, computed over ALL rounds.
    Eligibility is applied afterwards; because no block reads beyond t_cut, this is equivalent and cheaper."""
    if tau in _CACHE:
        return _CACHE[tau]
    allr = inp.rounds.with_columns((pl.col("t_freeze_end") + tau).alias("t_cut"))
    rmap = dict(zip(zip(allr["game_id"].to_list(), allr["round_seq"].to_list()), allr["map"].to_list()))
    sides = allr.select("game_id", "round_seq", "atk_team", "def_team")
    lp = latest_positions(inp.positions, allr).join(sides, on=["game_id", "round_seq"])
    out = {
        "atk_pos": _group_site_feats(lp.filter(pl.col("team_id") == pl.col("atk_team")), rmap, inp.geom, "atk"),
        "def_pos": _group_site_feats(lp.filter(pl.col("team_id") == pl.col("def_team")), rmap, inp.geom, "def"),
    }
    c = events_until(inp.casts, allr).join(sides, on=["game_id", "round_seq"])
    out["atk_casts"] = _group_site_feats(c.filter(pl.col("team_id") == pl.col("atk_team")), rmap, inp.geom, "cast")
    k = events_until(inp.kills, allr).join(sides, on=["game_id", "round_seq"])
    out["def_deaths"] = _group_site_feats(k.filter(pl.col("victim_team") == pl.col("def_team")), rmap, inp.geom, "dd")
    d = events_until(inp.damage, allr).join(sides, on=["game_id", "round_seq"])
    out["def_hit"] = _group_site_feats(d.filter(pl.col("victim_team") == pl.col("def_team")), rmap, inp.geom, "dh")
    kc = {}
    for r in k.group_by(["game_id", "round_seq"]).agg(
            (pl.col("victim_team") == pl.col("atk_team")).sum().alias("atk_dead"),
            (pl.col("victim_team") == pl.col("def_team")).sum().alias("def_dead")).iter_rows(named=True):
        kc[(r["game_id"], r["round_seq"])] = (r["atk_dead"], r["def_dead"])
    out["kills"] = kc
    _CACHE[tau] = out
    return out


def build_matrix(inp: Inputs, tau: float, task: str, feature_set: str):
    """Rows = eligible rounds at tau. Returns (eligible df, X, y, valid-class mask).
    Column layout: 16 log-prior columns (map, team, recent, patch x 4 outcomes), 4 context columns, then (for C and A)
    2 kill counts (public kill feed), then 10 columns per allowed block."""
    outcome_t = {"A1": "plant_t", "A2": "plant_t", "A3": "commit_t"}[task]
    rd = inp.rounds
    if task == "A1":
        rd = rd.filter(pl.col("plant_site").is_not_null())
    el = eligible(rd, tau, outcome_t)
    fd = feature_dicts(inp, tau)
    X, y, mask = [], [], []
    for r in el.iter_rows(named=True):
        key = (r["game_id"], r["round_seq"])
        pr = inp.priors[key]
        k = r["n_sites"]
        m = np.zeros(4, bool)
        m[:k] = True
        if task != "A1":
            m[NONE] = True
        row = []
        for name in ("map", "team", "recent", "patch"):
            p = pr[name].copy()
            if task == "A1":
                p[NONE] = 0
            p = np.where(m, p, 0)
            p = p / p.sum()
            row += list(np.log(np.where(m, p, 1.0) + 1e-6))
        row += [math.log1p(pr["team_n"]), float(k == 3), float(r["round_seq"] in (1, 13)), tau / 45.0]
        if feature_set != "B_prematch":
            row += list(fd["kills"].get(key, (0, 0)))
        for name in BLOCKS[feature_set]:
            v = fd[name].get(key)
            row += list(v) if v is not None else [0.0] * (3 * MAX_SITES + 1)
        X.append(row)
        if task == "A3":
            y.append(NONE if r["commit_site"] is None else int(r["commit_site"]))
        else:
            y.append(NONE if r["plant_site"] is None else int(r["plant_site"]))
        mask.append(m)
    return el, np.array(X, float).reshape(len(X), -1), np.array(y, int), np.array(mask).reshape(len(mask), 4)


# ----------------------------------------------------------------------------- models and metrics
def masked_proba(p: np.ndarray, mask: np.ndarray, classes: np.ndarray) -> np.ndarray:
    full = np.zeros((len(p), 4))
    full[:, classes] = p
    full = np.where(mask, full, 0) + mask * 1e-9
    return full / full.sum(1, keepdims=True)


def fit_predict(kind: str, X_fit, y_fit, X_eval, mask_eval, param):
    if kind == "logistic":
        sc = StandardScaler().fit(X_fit)  # fitted on the fitting rows only
        m = LogisticRegression(C=param, max_iter=4000, random_state=SEED).fit(sc.transform(X_fit), y_fit)
        p = m.predict_proba(sc.transform(X_eval))
    else:
        m = DecisionTreeClassifier(max_depth=param, min_samples_leaf=50, random_state=SEED).fit(X_fit, y_fit)
        p = m.predict_proba(X_eval)
    return masked_proba(p, mask_eval, m.classes_)


def metrics(y, P, series, n_boot: int = 400, base_P=None) -> dict:
    pred = P.argmax(1)
    ll_i = -np.log(np.clip(P[np.arange(len(y)), y], 1e-9, 1))
    onehot = np.eye(4)[y]
    br_i = ((P - onehot) ** 2).sum(1)
    conf = P.max(1)
    hit = (pred == y).astype(float)
    bins = np.clip((conf * 10).astype(int), 0, 9)
    ece = float(sum(abs(conf[bins == b].mean() - hit[bins == b].mean()) * (bins == b).mean()
                    for b in range(10) if (bins == b).any()))
    out = {"n": len(y), "class_dist": {int(k): int(v) for k, v in sorted(Counter(y.tolist()).items())},
           "accuracy": float(hit.mean()), "balanced_accuracy": float(balanced_accuracy_score(y, pred)),
           "macro_f1": float(f1_score(y, pred, average="macro")), "log_loss": float(ll_i.mean()),
           "brier": float(br_i.mean()), "ece": ece,
           "confusion": [[int(((y == a) & (pred == b)).sum()) for b in range(4)] for a in range(4)]}
    # series-clustered bootstrap
    uniq, inv = np.unique(series, return_inverse=True)
    idx_by = [np.where(inv == i)[0] for i in range(len(uniq))]
    rng = np.random.default_rng(SEED)
    bs = defaultdict(list)
    bll = -np.log(np.clip(base_P[np.arange(len(y)), y], 1e-9, 1)) if base_P is not None else None
    bhit = (base_P.argmax(1) == y).astype(float) if base_P is not None else None
    for _ in range(n_boot):
        sel = np.concatenate([idx_by[i] for i in rng.integers(0, len(uniq), len(uniq))])
        bs["accuracy"].append(hit[sel].mean())
        bs["log_loss"].append(ll_i[sel].mean())
        bs["balanced_accuracy"].append(balanced_accuracy_score(y[sel], pred[sel]))
        if base_P is not None:
            bs["d_log_loss_vs_base"].append(bll[sel].mean() - ll_i[sel].mean())
            bs["d_accuracy_vs_base"].append(hit[sel].mean() - bhit[sel].mean())
            bs["d_bal_acc_vs_base"].append(balanced_accuracy_score(y[sel], pred[sel])
                                           - balanced_accuracy_score(y[sel], base_P.argmax(1)[sel]))
    out["ci95"] = {k: [float(np.percentile(v, 2.5)), float(np.percentile(v, 97.5))] for k, v in bs.items()}
    if base_P is not None:
        out["d_log_loss_vs_base"] = float(bll.mean() - ll_i.mean())
        out["d_accuracy_vs_base"] = float(hit.mean() - bhit.mean())
        out["d_bal_acc_vs_base"] = float(out["balanced_accuracy"] - balanced_accuracy_score(y, base_P.argmax(1)))
    out["abstention"] = [{"min_conf": t, "coverage": float((conf >= t).mean()),
                          "accuracy": float(hit[conf >= t].mean()) if (conf >= t).any() else None}
                         for t in (0.4, 0.5, 0.6, 0.7, 0.8)]
    return out


def prior_proba(X: np.ndarray, mask: np.ndarray, which: int) -> np.ndarray:
    """Probabilities from one of the log-prior blocks (0 map, 1 team, 2 recent, 3 patch)."""
    P = np.exp(X[:, which * 4:(which + 1) * 4])
    P = np.where(mask, P, 0)
    return P / P.sum(1, keepdims=True)


def heuristic_proba(X: np.ndarray, mask: np.ndarray, block_start: int, which: str) -> np.ndarray:
    """Nearest-site (min mean distance) or concentration (share nearest) heuristic from an attacker position block,
    mixed with a small map-prior weight so probabilities are proper; 'no plant' gets the map prior mass."""
    near = X[:, block_start:block_start + 3]
    mean = X[:, block_start + 3:block_start + 6]
    if which == "concentration":
        s = near + 1e-3
    else:
        s = np.where(mean > 0, 1.0 / (mean + 1.0), 0.0) + 1e-3
    P = np.zeros((len(X), 4))
    P[:, :3] = s / s.sum(1, keepdims=True)
    mp = prior_proba(X, mask, 0)
    P[:, :3] *= (1 - mp[:, [NONE]])
    P[:, NONE] = mp[:, NONE]
    P = np.where(mask, P, 0) + mask * 1e-9
    return P / P.sum(1, keepdims=True)


# ----------------------------------------------------------------------------- experiment driver
def _round(o):
    if isinstance(o, float):
        return round(o, 4)
    if isinstance(o, dict):
        return {k: _round(v) for k, v in o.items()}
    if isinstance(o, list):
        return [_round(v) for v in o]
    return o


def evaluate_cell(inp: Inputs, task: str, feature_set: str, tau: float, cohort_keys: set | None = None) -> dict:
    el, X, y, mask = build_matrix(inp, tau, task, feature_set)
    split = np.array(el["split"].to_list())
    series = np.array(el["series_id"].to_list())
    keys = list(zip(el["game_id"].to_list(), el["round_seq"].to_list()))
    tr, va, te = split == "train", split == "val", split == "test"
    res = {"eligible_total": len(y), "eligible_by_split": {s: int((split == s).sum()) for s in ("train", "val", "test")}}
    if te.sum() < 50 or tr.sum() < 200:
        return {**res, "status": "insufficient data"}
    # baselines (no fitting except the global majority from TRAIN)
    glob = np.bincount(y[tr], minlength=4).astype(float) + 1.0
    base = {"global_majority": np.where(mask, glob, 0) / np.where(mask, glob, 0).sum(1, keepdims=True)}
    for i, name in enumerate(("map_prior", "team_map_prior", "recent_team_map_prior", "patch_map_prior")):
        base[name] = prior_proba(X, mask, i)
    if feature_set == "A_full_information":
        base["nearest_site_heuristic"] = heuristic_proba(X, mask, 22, "nearest")
        base["attacker_concentration_heuristic"] = heuristic_proba(X, mask, 22, "concentration")
    # strongest simple baseline chosen on VAL by log loss
    def ll(P, sel):
        return float(-np.log(np.clip(P[sel][np.arange(sel.sum()), y[sel]], 1e-9, 1)).mean())
    best_base = min(base, key=lambda b: ll(base[b], va)) if va.sum() else "map_prior"
    # models: hyperparameters on VAL, refit on TRAIN+VAL, evaluate TEST
    models = {}
    for kind, grid in (("logistic", (0.1, 1.0, 10.0)), ("tree", (2, 4, 6, 8))):
        scores = {p: ll(fit_predict(kind, X[tr], y[tr], X, mask, p), va) for p in grid} if va.sum() else {grid[0]: 0}
        best = min(scores, key=scores.get)
        fitm = tr | va
        P = fit_predict(kind, X[fitm], y[fitm], X, mask, best)
        models[kind] = (best, P, scores)
    res["strongest_simple_baseline_on_val"] = best_base
    res["test"] = {}
    for name, P in base.items():
        res["test"][name] = metrics(y[te], P[te], series[te], n_boot=200)
    for kind, (best, P, scores) in models.items():
        m = metrics(y[te], P[te], series[te], n_boot=400, base_P=base[best_base][te])
        m["hyperparameter"] = best
        m["val_log_loss_by_param"] = {str(k): v for k, v in scores.items()}
        res["test"][kind] = m
    # breakdowns for the logistic model
    P = models["logistic"][1]
    for col in ("map", "event", "patch"):
        vals = np.array(el[col].to_list())
        res.setdefault("by", {})[col] = {
            v: {"n": int(((vals == v) & te).sum()), "accuracy": float((P[(vals == v) & te].argmax(1) == y[(vals == v) & te]).mean()),
                "base_accuracy": float((base[best_base][(vals == v) & te].argmax(1) == y[(vals == v) & te]).mean())}
            for v in sorted(set(vals[te].tolist())) if ((vals == v) & te).sum() >= 30}
    if cohort_keys is not None:
        sel = te & np.array([k in cohort_keys for k in keys])
        if sel.sum() >= 50:
            res["common_cohort"] = {
                "n": int(sel.sum()),
                "logistic": metrics(y[sel], P[sel], series[sel], n_boot=200, base_P=base[best_base][sel]),
                best_base: metrics(y[sel], base[best_base][sel], series[sel], n_boot=100),
            }
    return res


def run(con, tasks=("A1", "A2", "A3"), sets=FEATURE_SETS, taus=TAUS) -> dict:
    inp = build_inputs(con)
    rd = inp.rounds
    out = {"config": {"train_end": TRAIN_END, "val_end": VAL_END, "taus": list(taus), "seed": SEED,
                      "commitment_proxy": "first time >= 3 attackers within 12 m of one train-fitted site centroid"},
           "geometry": {m: c.round(1).tolist() for m, c in inp.geom.items()},
           "rounds": {s: int((rd["split"] == s).sum()) for s in ("train", "val", "test")},
           "series": {s: rd.filter(pl.col("split") == s)["series_id"].n_unique() for s in ("train", "val", "test")}}
    # A3 proxy validation: agreement with plant site where both exist, and share of unplanted rounds with a commitment
    both = rd.filter(pl.col("plant_site").is_not_null() & pl.col("commit_site").is_not_null())
    out["commitment_proxy_validation"] = {
        "rounds": rd.height, "with_commitment": int(rd["commit_site"].is_not_null().sum()),
        "planted": int(rd["plant_site"].is_not_null().sum()),
        "agreement_with_plant_site": float((both["plant_site"] == both["commit_site"]).mean()),
        "commit_before_plant_share": float((both["commit_t"] <= both["plant_t"]).mean()),
        "unplanted_rounds_with_commitment": float(rd.filter(pl.col("plant_site").is_null())["commit_site"].is_not_null().mean()),
        "median_commit_s_after_freeze_end": float((rd["commit_t"] - rd["t_freeze_end"]).median()),
    }
    for task in tasks:
        outcome_t = {"A1": "plant_t", "A2": "plant_t", "A3": "commit_t"}[task]
        base_rd = rd.filter(pl.col("plant_site").is_not_null()) if task == "A1" else rd
        exclusion = {}
        for tau in taus:
            el = eligible(base_rd, tau, outcome_t)
            exclusion[str(tau)] = {"eligible": el.height, "excluded_share": 1 - el.height / base_rd.height,
                                   "eligible_test": int((el["split"] == "test").sum()),
                                   "planted_share_among_eligible": float(el["plant_site"].is_not_null().mean())}
        cohort = eligible(base_rd, max(taus), outcome_t)
        cohort_keys = set(zip(cohort["game_id"].to_list(), cohort["round_seq"].to_list()))
        out.setdefault(task, {})["eligibility"] = exclusion
        for fs in sets:
            for tau in taus:
                print(f"  {task} {fs} tau={tau}", flush=True)
                out[task].setdefault(fs, {})[f"tau_{tau}"] = evaluate_cell(inp, task, fs, tau, cohort_keys)
    return _round(out)


if __name__ == "__main__":
    import sys

    from stl_research.profiling.db import connect, save_metrics

    args = sys.argv[1:]
    tasks = tuple(a for a in args if a in ("A1", "A2", "A3")) or ("A1", "A2", "A3")
    res = run(connect(threads=14), tasks=tasks)
    save_metrics("phase2_site_prediction" + ("_" + "_".join(tasks) if args else ""), res)
    print("saved")
