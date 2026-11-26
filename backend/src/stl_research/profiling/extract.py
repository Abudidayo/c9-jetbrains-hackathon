"""Per-series extraction of analysis tables and structural audit metrics.

One streaming pass per feed produces:

common tables
    ``feed_audit``  one row per feed session: envelope/event counts, ordering
                    anomalies, duplicates, type-invariant violations, validity.
    ``events``      one row per event (type, actor/target ids, game, round,
                    clock, positions of actor/target) incl. reversal matching.
    ``positions``   *fresh* player position observations (a player's position
                    is recorded only when it differs from that player's previous
                    observed value, so stale copies in partial states are not
                    counted as samples). ``source`` says which event carried it.
    ``games`` / ``player_games``  final per-game box score from the last full
                    state of each feed session.

VALORANT: ``kills``, ``damage``, ``abilities``, ``items``, ``bomb``,
``rounds`` (from the final state's segments + event timing), ``loadouts``
(every player's inventory and economy at each round's freeze-time end, taken
from the full state).

League of Legends: ``draft``, ``kills``, ``objectives``, ``npc_kills``,
``items``, ``levels``, ``abilities``, ``econ`` (player net worth whenever it
changes), ``team_econ``.

Observed vs. derived: every column copies a value present in the feed, except
columns prefixed ``d_`` which are derived here (e.g. time since freeze end).
"""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime
from typing import Any

from stl_research.config import feed_path
from stl_research.ingestion.reader import iter_envelopes
from stl_research.profiling.runner import TaskResult

AUDIT_KEYS = (
    "envelopes", "events", "empty_envelopes", "full_states", "full_states_with_games", "missing_sequence",
    "seq_non_increasing", "seq_gaps", "seq_missing_numbers", "missing_occurred_at", "time_backwards",
    "time_backwards_max_s", "dup_envelope_ids", "dup_event_ids", "missing_event_id", "type_invariant_violations",
    "series_id_mismatch", "reversals_matched", "reversals_unmatched",
)


def ts(s: str | None) -> float | None:
    if not s:
        return None
    return datetime.fromisoformat(s).timestamp()


def _pos(state: dict | None) -> tuple[float | None, float | None]:
    if not state:
        return None, None
    p = state.get("position")
    if not p and isinstance(state.get("game"), dict):
        p = state["game"].get("position")
    if not p:
        return None, None
    return p.get("x"), p.get("y")


def _current_game(ss: dict, full: bool) -> dict | None:
    games = ss.get("games") or []
    if not games:
        return None
    if not full and len(games) == 1:
        return games[0]
    started = [g for g in games if g.get("started")]
    unfinished = [g for g in started if not g.get("finished")]
    if unfinished:
        return unfinished[-1]
    return (started or games)[-1]


def _items(inv: dict | None) -> list[str]:
    if not inv:
        return []
    return [str(i.get("name") or i.get("id")) for i in inv.get("items") or []]


class Extractor:
    def __init__(self, game: str, series_id: str):
        self.game = game
        self.sid = series_id
        self.t: dict[str, list[dict[str, Any]]] = defaultdict(list)
        self.audit: dict[int, Counter] = defaultdict(Counter)
        self.audit_meta: dict[int, dict[str, Any]] = defaultdict(dict)
        self.last_pos: dict[tuple[str, str], tuple[float, float]] = {}
        self.pos_stats: Counter = Counter()
        self.cur_game_id: str | None = None
        self.round: dict[str, dict[str, Any]] = {}  # game_id -> current round info
        self.round_timing: dict[tuple[str, int, int], dict[str, Any]] = {}
        self.round_attempt: Counter = Counter()
        self.clock: dict[str, float] = {}
        self.player_team: dict[str, str] = {}
        self.player_side: dict[tuple[str, str], str] = {}
        self.last_full: dict[int, dict] = {}
        self.open_events: dict[tuple, list[int]] = defaultdict(list)  # for reversal matching
        self.econ_last: dict[tuple[str, str], tuple] = {}
        self.rolled_back_games: set[str] = set()
        self.seen_event_ids: set[str] = set()
        self.seen_env_ids: set[str] = set()

    # ------------------------------------------------------------------ helpers
    def _row_base(self, sess, ctx, ev, idx, gid, t):
        r = self.round.get(gid or "", {})
        return {
            "series_id": self.sid,
            "session": sess,
            "line_no": ctx.line_no,
            "ev_idx": idx,
            "event_id": ev.get("id"),
            "occurred_at": ctx.occurred_at,
            "t": t,
            "game_id": gid,
            "clock_s": self.clock.get(gid or ""),
            "round_seq": r.get("seq"),
            "round_attempt": r.get("attempt"),
            "d_t_since_round_start": (t - r["start"]) if r.get("start") and t else None,
            "d_t_since_freeze_end": (t - r["freeze_end"]) if r.get("freeze_end") and t else None,
        }

    def _record_positions(self, game: dict | None, gid: str | None, t, source: str, actor_id, target_id, sess):
        if not game:
            return
        for team in game.get("teams") or []:
            tid = team.get("id")
            for p in team.get("players") or []:
                pid = p.get("id")
                if pid and tid:
                    self.player_team[pid] = tid
                pos = p.get("position")
                if not pos:
                    continue
                self.pos_stats[(source, "with_position")] += 1
                xy = (pos.get("x"), pos.get("y"))
                key = (gid, pid)
                if self.last_pos.get(key) == xy:
                    self.pos_stats[(source, "stale")] += 1
                    continue
                self.pos_stats[(source, "fresh")] += 1
                self.last_pos[key] = xy
                self.t["positions"].append(
                    {
                        "series_id": self.sid,
                        "session": sess,
                        "game_id": gid,
                        "round_seq": self.round.get(gid or "", {}).get("seq"),
                        "t": t,
                        "clock_s": self.clock.get(gid or ""),
                        "player_id": pid,
                        "team_id": tid,
                        "x": xy[0],
                        "y": xy[1],
                        "alive": p.get("alive"),
                        "source": source,
                        "is_actor_or_target": pid in (actor_id, target_id),
                    }
                )

    # --------------------------------------------------------------- main loop
    def run(self) -> TaskResult:
        prev_seq: dict[int, int] = {}
        prev_t: dict[int, float] = {}
        for ctx in iter_envelopes(feed_path(self.game, self.sid)):
            env = ctx.envelope
            sess = ctx.session
            a = self.audit[sess]
            a["envelopes"] += 1
            eid = env.get("id")
            if eid in self.seen_env_ids:
                a["dup_envelope_ids"] += 1
            self.seen_env_ids.add(eid)
            seq = env.get("sequenceNumber")
            if seq is None:
                a["missing_sequence"] += 1
            elif sess in prev_seq:
                if seq <= prev_seq[sess]:
                    a["seq_non_increasing"] += 1
                elif seq != prev_seq[sess] + 1:
                    a["seq_gaps"] += 1
                    a["seq_missing_numbers"] += seq - prev_seq[sess] - 1
            if seq is not None:
                prev_seq[sess] = seq
            t = ts(env.get("occurredAt"))
            if t is None:
                a["missing_occurred_at"] += 1
            else:
                if sess in prev_t and t < prev_t[sess]:
                    a["time_backwards"] += 1
                    a["time_backwards_max_s"] = max(a["time_backwards_max_s"], round(prev_t[sess] - t, 3))
                prev_t[sess] = t
                m = self.audit_meta[sess]
                m.setdefault("first_t", env.get("occurredAt"))
                m["last_t"] = env.get("occurredAt")
            if str(env.get("seriesId")) != self.sid:
                a["series_id_mismatch"] += 1
            events = env.get("events") or []
            if not events:
                a["empty_envelopes"] += 1
            for idx, ev in enumerate(events):
                self._event(sess, ctx, ev, idx, t)
        return self._finish()

    def _event(self, sess, ctx, ev, idx, t):
        a = self.audit[sess]
        a["events"] += 1
        et = ev.get("type") or ""
        actor = ev.get("actor") or {}
        target = ev.get("target") or {}
        expected = f"{actor.get('type')}-{ev.get('action')}-{target.get('type')}"
        if et != expected:
            a["type_invariant_violations"] += 1
        evid = ev.get("id")
        if evid is None:
            a["missing_event_id"] += 1
        elif evid in self.seen_event_ids:
            a["dup_event_ids"] += 1
        self.seen_event_ids.add(evid)
        full = bool(ev.get("includesFullState"))
        ss = ev.get("seriesState") or {}
        if full:
            a["full_states"] += 1
            if "games" in ss:  # feed-level events (e.g. grid-ended-feed) can carry an empty state
                self.last_full[sess] = ss
                self.audit_meta[sess]["last_valid"] = ss.get("valid")
                a["full_states_with_games"] += 1
        if et.startswith("grid-") and "valid" in et:
            a[et] += 1

        game = _current_game(ss, full) if ss else None
        gid = None
        ssd = ev.get("seriesStateDelta") or {}
        if ssd.get("games"):
            gid = ssd["games"][0].get("id")
        if gid is None and game is not None:
            gid = game.get("id")
        if et in ("series-started-game", "series-!started-game"):
            gid = target.get("id") or gid
            if et == "series-!started-game" and gid:
                self.rolled_back_games.add(gid)
        if gid is None:
            gid = self.cur_game_id
        else:
            self.cur_game_id = gid
        if game is not None and game.get("id") == gid:
            clk = (game.get("clock") or {}).get("currentSeconds")
            if clk is not None:
                self.clock[gid] = clk

        base_type = et.replace("!", "")
        is_rev = "-!" in et
        akey = (base_type, actor.get("id"), target.get("id"), gid)

        # round state machine (VALORANT)
        if self.game == "val" and gid:
            self._round_sm(et, target, gid, t)

        row = self._row_base(sess, ctx, ev, idx, gid, t)
        ax, ay = _pos(actor.get("state"))
        tx, ty = _pos(target.get("state"))
        actor_state = actor.get("state") or {}
        row.update(
            type=et,
            base_type=base_type,
            is_reversal=is_rev,
            reversed=False,
            actor_type=actor.get("type"),
            actor_id=actor.get("id"),
            actor_team=actor_state.get("teamId"),
            actor_side=actor_state.get("side"),
            target_type=target.get("type"),
            target_id=target.get("id"),
            full_state=full,
            actor_x=ax,
            actor_y=ay,
            target_x=tx,
            target_y=ty,
        )
        events = self.t["events"]
        if is_rev:
            stack = self.open_events.get(akey)
            if stack:
                events[stack.pop()]["reversed"] = True
                a["reversals_matched"] += 1
            else:
                a["reversals_unmatched"] += 1
        else:
            self.open_events[akey].append(len(events))
        events.append(row)

        if game is not None and ss:
            self._record_positions(game, gid, t, et, actor.get("id"), target.get("id"), sess)
        if self.game == "val":
            self._val_event(et, ev, row, actor, target, ss, full, gid, t)
        else:
            self._lol_event(et, ev, row, actor, target, ss, full, gid, t)

    # ---------------------------------------------------------------- VALORANT
    def _round_sm(self, et, target, gid, t):
        if et == "game-started-round":
            seq = (target.get("state") or {}).get("sequenceNumber")
            if seq is None:
                rid = target.get("id") or ""
                seq = int(rid.split("-")[-1]) if rid.split("-")[-1].isdigit() else None
            self.round_attempt[(gid, seq)] += 1
            self.round[gid] = {"seq": seq, "attempt": self.round_attempt[(gid, seq)], "start": t, "freeze_end": None}
            self.round_timing[(gid, seq, self.round_attempt[(gid, seq)])] = {"start": t}
        elif et == "round-ended-freezetime" and gid in self.round:
            r = self.round[gid]
            r["freeze_end"] = t
            self.round_timing.setdefault((gid, r["seq"], r["attempt"]), {})["freeze_end"] = t
        elif et == "game-ended-round" and gid in self.round:
            r = self.round[gid]
            self.round_timing.setdefault((gid, r["seq"], r["attempt"]), {})["end"] = t
        elif et == "game-!started-round" and gid in self.round:
            r = self.round[gid]
            self.round_timing.setdefault((gid, r["seq"], r["attempt"]), {})["rolled_back"] = True

    def _val_event(self, et, ev, row, actor, target, ss, full, gid, t):
        ast = actor.get("state") or {}
        tst = target.get("state") or {}
        ad = actor.get("stateDelta") or {}
        common = {k: row[k] for k in ("series_id", "session", "event_id", "t", "game_id", "round_seq", "round_attempt",
                                     "clock_s", "d_t_since_freeze_end", "d_t_since_round_start")}
        common["reversed_event"] = row["is_reversal"]
        if et in ("player-killed-player", "player-teamkilled-player", "player-selfkilled-player"):
            rd = ad.get("round") or {}
            wk = rd.get("weaponKills") or (ad.get("game") or {}).get("weaponKills") or {}
            tg = tst.get("game") or {}
            self.t["kills"].append({
                **common, "kind": et.split("-")[1],
                "killer_id": actor.get("id"), "killer_team": ast.get("teamId"), "killer_side": ast.get("side"),
                "victim_id": target.get("id"), "victim_team": tst.get("teamId"), "victim_side": tst.get("side"),
                "weapon": ";".join(wk.keys()) if wk else None,
                "first_kill_round": bool(rd.get("firstKill")),
                "assists_delta": (ad.get("round") or {}).get("killAssistsReceived"),
                "killer_x": row["actor_x"], "killer_y": row["actor_y"],
                "victim_x": row["target_x"], "victim_y": row["target_y"],
                "victim_armor": tg.get("currentArmor"),
                "state_round_id": (ast.get("round") or {}).get("id"),
            })
        elif et in ("player-damaged-player", "player-teamdamaged-player", "player-selfdamaged-player"):
            g = ad.get("game") or {}
            srcs = g.get("damageDealtSources") or []
            tgts = g.get("damageDealtTargets") or []
            self.t["damage"].append({
                **common, "kind": et.split("-")[1],
                "attacker_id": actor.get("id"), "attacker_team": ast.get("teamId"),
                "victim_id": target.get("id"), "victim_team": tst.get("teamId"),
                "source": ";".join(str((s.get("source") or {}).get("name")) for s in srcs) or None,
                "hit": ";".join(str((x.get("target") or {}).get("name")) for x in tgts) or None,
                "amount": g.get("damageDealt") if g.get("damageDealt") is not None else (g.get("selfdamageDealt") or g.get("teamdamageDealt")),
                "victim_health_after": (tst.get("game") or {}).get("currentHealth"),
                "attacker_x": row["actor_x"], "attacker_y": row["actor_y"],
                "victim_x": row["target_x"], "victim_y": row["target_y"],
            })
        elif et in ("player-used-ability", "player-!used-ability"):
            self.t["abilities"].append({
                **common, "player_id": actor.get("id"), "team_id": ast.get("teamId"), "side": ast.get("side"),
                "ability_id": target.get("id"), "charges_after": tst.get("charges"), "ready_after": tst.get("ready"),
                "x": row["actor_x"], "y": row["actor_y"],
                "phase": "freeze" if row["d_t_since_freeze_end"] is None else "action",
            })
        elif et.endswith("-item") and et.startswith("player-"):
            self.t["items"].append({
                **common, "action": ev.get("action"), "player_id": actor.get("id"), "team_id": ast.get("teamId"),
                "item_id": target.get("id"), "item_name": tst.get("name"),
                "x": row["actor_x"], "y": row["actor_y"],
                "inventory_after": ";".join(_items((ast.get("game") or {}).get("inventory"))),
            })
        elif "Bomb" in et:
            self.t["bomb"].append({
                **common, "type": et, "player_id": actor.get("id"), "team_id": ast.get("teamId"),
                "actor_type": actor.get("type"), "x": row["actor_x"], "y": row["actor_y"],
            })
        if full and et == "round-ended-freezetime" and gid:
            g = _current_game(ss, True)
            if g and g.get("id") == gid:
                r = self.round.get(gid, {})
                for team in g.get("teams") or []:
                    for p in team.get("players") or []:
                        pos = p.get("position") or {}
                        self.t["loadouts"].append({
                            "series_id": self.sid, "game_id": gid, "round_seq": r.get("seq"),
                            "round_attempt": r.get("attempt"), "t": t,
                            "team_id": team.get("id"), "side": team.get("side"), "player_id": p.get("id"),
                            "player_name": p.get("name"), "agent": (p.get("character") or {}).get("id"),
                            "money": p.get("money"), "loadout_value": p.get("loadoutValue"), "net_worth": p.get("netWorth"),
                            "armor": p.get("currentArmor"), "alive": p.get("alive"),
                            "items": ";".join(_items(p.get("inventory"))),
                            "x": pos.get("x"), "y": pos.get("y"),
                            "ult_points": p.get("ultimatePoints"),
                        })

    # ------------------------------------------------------- League of Legends
    def _lol_event(self, et, ev, row, actor, target, ss, full, gid, t):
        ast = actor.get("state") or {}
        tst = target.get("state") or {}
        ag = ast.get("game") or {}
        common = {k: row[k] for k in ("series_id", "session", "event_id", "t", "game_id", "clock_s")}
        common["reversed_event"] = row["is_reversal"]
        if actor.get("type") == "player" and ag:
            key = (gid, actor.get("id"))
            val = (ag.get("netWorth"), ag.get("totalMoneyEarned"), ag.get("money"))
            if val != self.econ_last.get(key) and val[0] is not None:
                self.econ_last[key] = val
                self.t["econ"].append({**common, "player_id": actor.get("id"), "team_id": ast.get("teamId"),
                                       "net_worth": val[0], "total_money_earned": val[1], "money": val[2]})
        if et in ("team-picked-character", "team-banned-character", "team-!picked-character", "team-!banned-character"):
            ssd = ev.get("seriesStateDelta") or {}
            da = ((ssd.get("games") or [{}])[0].get("draftActions") or [{}])[0]
            self.t["draft"].append({
                **common, "action": ev.get("action"), "team_id": actor.get("id"), "side": ast.get("side"),
                "character_id": target.get("id"), "character_name": tst.get("name"),
                "draft_seq": da.get("sequenceNumber"), "draft_action_id": da.get("id"),
            })
        elif et in ("player-killed-player", "team-killed-player", "game-killed-player"):
            self.t["kills"].append({
                **common, "kind": actor.get("type"), "killer_id": actor.get("id"), "killer_team": ast.get("teamId"),
                "victim_id": target.get("id"), "victim_team": tst.get("teamId"),
                "assists_delta": ((actor.get("stateDelta") or {}).get("game") or {}).get("killAssistsReceived"),
                "killer_x": row["actor_x"], "killer_y": row["actor_y"], "victim_x": row["target_x"], "victim_y": row["target_y"],
            })
        elif ev.get("action") in ("completed", "destroyed") and actor.get("type") in ("player", "team") and et != "player-completed-increaseLevel":
            self.t["objectives"].append({
                **common, "type": et, "actor_type": actor.get("type"), "actor_id": actor.get("id"),
                "team_id": ast.get("teamId") if actor.get("type") == "player" else actor.get("id"),
                "target_id": target.get("id"), "target_type": target.get("type"),
                "x": row["actor_x"], "y": row["actor_y"],
            })
        elif et.startswith("player-killed-") and et.endswith("NPC"):
            self.t["npc_kills"].append({
                **common, "tier": target.get("type"), "npc_id": target.get("id"), "player_id": actor.get("id"),
                "team_id": ast.get("teamId"), "x": row["actor_x"], "y": row["actor_y"],
            })
        elif et.startswith("player-") and et.endswith("-item"):
            self.t["items"].append({
                **common, "action": ev.get("action"), "player_id": actor.get("id"), "team_id": ast.get("teamId"),
                "item_id": target.get("id"), "item_name": tst.get("name"), "money_after": ag.get("money"),
                "x": row["actor_x"], "y": row["actor_y"],
            })
        elif et == "player-completed-increaseLevel":
            self.t["levels"].append({**common, "player_id": actor.get("id"), "team_id": ast.get("teamId"),
                                     "completion_count": tst.get("completionCount")})
        elif et in ("player-used-ability", "player-!used-ability"):
            self.t["abilities"].append({**common, "player_id": actor.get("id"), "team_id": ast.get("teamId"),
                                        "ability_id": target.get("id"), "x": row["actor_x"], "y": row["actor_y"]})
        if et == "game-set-npcRespawnClock" or et.startswith("game-respawned"):
            for team in ast.get("teams") or []:
                self.t["team_econ"].append({**common, "team_id": team.get("id"), "net_worth": team.get("netWorth"),
                                            "total_money_earned": team.get("totalMoneyEarned")})

    # ---------------------------------------------------------------- finish
    def _finish(self) -> TaskResult:
        for sess, ss in self.last_full.items():
            for g in ss.get("games") or []:
                gid = g.get("id")
                teams = g.get("teams") or []
                self.t["games"].append({
                    "series_id": self.sid, "session": sess, "game_id": gid, "seq": g.get("sequenceNumber"),
                    "map": (g.get("map") or {}).get("name"), "patch": (g.get("titleVersion") or {}).get("name"),
                    "started": g.get("started"), "finished": g.get("finished"), "started_at": g.get("startedAt"),
                    "duration": g.get("duration"), "clock_final_s": (g.get("clock") or {}).get("currentSeconds"),
                    "n_teams": len(teams), "n_players": sum(len(x.get("players") or []) for x in teams),
                    "n_segments": len(g.get("segments") or []), "n_draft_actions": len(g.get("draftActions") or []),
                    "rolled_back": gid in self.rolled_back_games, "series_valid": ss.get("valid"),
                    "series_format": ss.get("format"),
                    **{f"team{i + 1}_{k}": tm.get(k) for i, tm in enumerate(teams[:2]) for k in ("id", "name", "side", "score", "won")},
                })
                for tm in teams:
                    for p in tm.get("players") or []:
                        rec = {
                            "series_id": self.sid, "session": sess, "game_id": gid, "team_id": tm.get("id"),
                            "side": tm.get("side"), "player_id": p.get("id"), "player_name": p.get("name"),
                            "character_id": (p.get("character") or {}).get("id"),
                            "character_name": (p.get("character") or {}).get("name"),
                            "participation": p.get("participationStatus"),
                        }
                        for k in ("kills", "deaths", "killAssistsGiven", "killAssistsReceived", "netWorth",
                                  "totalMoneyEarned", "damageDealt", "damageTaken", "experiencePoints", "visionScore",
                                  "headshots", "firstKill", "structuresDestroyed"):
                            rec[k] = p.get(k)
                        rec["unit_kills"] = sum(u.get("count") or 0 for u in p.get("unitKills") or [])
                        rec["items"] = ";".join(_items(p.get("inventory")))
                        self.t["player_games"].append(rec)
                if self.game == "val":
                    for seg in g.get("segments") or []:
                        if seg.get("type") != "round":
                            continue
                        seq = seg.get("sequenceNumber")
                        attempts = [k for k in self.round_timing if k[0] == gid and k[1] == seq]
                        last = max(attempts, key=lambda k: k[2]) if attempts else None
                        tm_ = self.round_timing.get(last, {}) if last else {}
                        rec = {"series_id": self.sid, "session": sess, "game_id": gid, "round_seq": seq,
                               "attempts": len(attempts), "final_attempt": last[2] if last else None,
                               "t_start": tm_.get("start"), "t_freeze_end": tm_.get("freeze_end"), "t_end": tm_.get("end"),
                               "duration": seg.get("duration")}
                        for i, st in enumerate((seg.get("teams") or [])[:2]):
                            rec[f"team{i + 1}_id"] = st.get("id")
                            rec[f"team{i + 1}_side"] = st.get("side")
                            rec[f"team{i + 1}_won"] = st.get("won")
                            rec[f"team{i + 1}_win_type"] = st.get("winType")
                            rec[f"team{i + 1}_kills"] = st.get("kills")
                        self.t["rounds"].append(rec)
        for sess, a in self.audit.items():
            m = self.audit_meta[sess]
            self.t["feed_audit"].append({
                "series_id": self.sid, "session": sess, **{k: a.get(k, 0) for k in AUDIT_KEYS},
                "extra_counts": ";".join(f"{k}={v}" for k, v in sorted(a.items()) if k not in AUDIT_KEYS) or None,
                "first_t": m.get("first_t"), "last_t": m.get("last_t"), "final_valid": m.get("last_valid"),
                "rolled_back_games": len(self.rolled_back_games),
            })
        for (src, kind), c in self.pos_stats.items():
            self.t["position_stats"].append({"series_id": self.sid, "source": src, "kind": kind, "count": c})
        return TaskResult(tables=dict(self.t), summary={"sessions": len(self.audit)})


def extract_task(game: str, series_id: str) -> TaskResult:
    return Extractor(game, series_id).run()
