"""Write the synthetic sample match used by the frontend and by tests.

Everything here is invented: teams, players, rounds, timings and paths. Nothing is copied, sampled or perturbed from
GRID data or from a real replay. The only real-world inputs are public game metadata from valorant-api.com (the Ascent
map id, its callout coordinates, agent ids and ability names), retrieved 2026-11-27.

Players walk in straight lines between callouts, so they cross walls. That is fine for a fixture; it is not a model of
how anyone plays.

Run from the repo root:  python scripts/make_synthetic_match.py
The output is deterministic. A test checks that the committed file matches this script.
Standard library only.
"""

from __future__ import annotations

import json
import random
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
OUT = REPO / "fixtures" / "synthetic" / "match-timeline.sample.json"
SAMPLE_MS = 500
SEED = 20261127

ASCENT_ID = "7eaecc1b-4337-bbf6-6ab9-04b8f06b3319"
CALLOUTS = {
    "att_spawn": (60, 50), "a_lobby": (4489, -3014), "a_main": (5322, -4710), "a_site": (6154, -6626),
    "a_tree": (3981, -5939), "a_window": (4023, -8181), "a_garden": (3774, -7551), "a_rafters": (6130, -8210),
    "a_wine": (7359, -4689), "b_lobby": (-1491, -1390), "b_main": (-1984, -5841), "b_site": (-2344, -7549),
    "b_boat": (-4485, -7763), "mid_top": (2754, -2130), "mid_catwalk": (2316, -4127), "mid_courtyard": (1223, -4587),
    "mid_bottom": (1122, -5952), "mid_market": (1089, -7363), "mid_pizza": (1802, -7262), "mid_link": (-632, -4280),
    "mid_cubby": (3387, -5130), "def_spawn": (1995, -9745),
}  # fmt: skip

AGENTS = {
    "Omen": ("8e253930-4c05-31dd-1b6c-968525494517", {"smoke": ("Ability2", "Dark Cover"), "flash": ("Ability1", "Paranoia")}),
    "KAY/O": ("601dbbe7-43ce-be57-2a40-4abd24953621", {"flash": ("Ability1", "FLASH/drive"), "knife": ("Ability2", "ZERO/point")}),
    "Jett": ("add6443a-41bd-e414-f6ad-e58d267f4e95", {"dash": ("Ability2", "Tailwind"), "smoke": ("Grenade", "Cloudburst")}),
    "Sova": ("320b2a48-4d9b-a075-30f1-1f93a9b638fa", {"recon": ("Ability2", "Recon Bolt"), "drone": ("Grenade", "Owl Drone")}),
    "Killjoy": ("1e58de9c-4950-5125-93e9-a0aee9f98746", {"turret": ("Ability2", "TURRET"), "swarm": ("Grenade", "Nanoswarm")}),
    "Viper": ("707eab51-4836-f488-046a-cda6bf494859", {"wall": ("Ability2", "Toxic Screen"), "orb": ("Ability1", "Poison Cloud")}),
    "Raze": ("f94c3b30-42be-e959-889c-5aa313dba261", {"bot": ("Grenade", "Boom Bot"), "nade": ("Ability2", "Paint Shells")}),
    "Skye": ("6f2a04ca-43e0-be17-7f36-b3908627744d", {"flash": ("Ability2", "Guiding Light"), "dog": ("Ability1", "Trailblazer")}),
    "Cypher": ("117ed9e3-49f3-6512-3ccf-0cada7e3823b", {"cage": ("Ability1", "Cyber Cage"), "cam": ("Ability2", "Spycam")}),
    "Fade": ("dade69b4-4f5a-8528-247b-219e5a1facd6", {"eye": ("Ability2", "Haunt"), "seize": ("Ability1", "Seize")}),
}  # fmt: skip

TEAMS = [("team_alpha", "Team Alpha"), ("team_beta", "Team Beta")]
PLAYERS = [
    ("player_a1", "team_alpha", "Omen"), ("player_a2", "team_alpha", "KAY/O"), ("player_a3", "team_alpha", "Jett"),
    ("player_a4", "team_alpha", "Sova"), ("player_a5", "team_alpha", "Killjoy"),
    ("player_b1", "team_beta", "Viper"), ("player_b2", "team_beta", "Raze"), ("player_b3", "team_beta", "Skye"),
    ("player_b4", "team_beta", "Cypher"), ("player_b5", "team_beta", "Fade"),
]  # fmt: skip
AGENT_OF = {pid: agent for pid, _, agent in PLAYERS}

# Each round: paths are (seconds, callout) waypoints per player; a player with a death time stops being tracked there.
# Team Alpha attacks in all three rounds and opens two of them with the same order: smoke, then flash, then dash.
ROUNDS = [
    {
        "winner": "team_alpha", "end_reason": "spike_detonated", "duration_s": 88,
        "paths": {
            "player_a1": [(0, "att_spawn"), (12, "a_lobby"), (30, "a_main"), (50, "a_site"), (88, "a_wine")],
            "player_a2": [(0, "att_spawn"), (11, "a_lobby"), (28, "a_main"), (46, "a_site"), (88, "a_site")],
            "player_a3": [(0, "att_spawn"), (10, "a_lobby"), (26, "a_main"), (34, "a_site"), (88, "a_rafters")],
            "player_a4": [(0, "att_spawn"), (14, "mid_top"), (30, "mid_catwalk"), (55, "a_tree"), (88, "a_tree")],
            "player_a5": [(0, "att_spawn"), (15, "mid_top"), (40, "mid_catwalk"), (88, "mid_cubby")],
            "player_b1": [(0, "def_spawn"), (12, "b_site"), (45, "mid_market"), (70, "a_garden"), (88, "a_garden")],
            "player_b2": [(0, "def_spawn"), (10, "a_site"), (33, "a_site")],
            "player_b3": [(0, "def_spawn"), (11, "a_garden"), (37, "a_window")],
            "player_b4": [(0, "def_spawn"), (13, "b_site"), (50, "mid_market"), (75, "mid_pizza"), (88, "mid_pizza")],
            "player_b5": [(0, "def_spawn"), (12, "mid_pizza"), (30, "mid_bottom"), (62, "a_tree")],
        },
        "casts": [
            (9, "player_b4", "cam"), (11, "player_b1", "wall"), (18, "player_a4", "recon"), (24, "player_a1", "smoke"),
            (27, "player_a2", "flash"), (29, "player_a3", "dash"), (31, "player_b2", "nade"), (36, "player_a2", "knife"),
            (58, "player_a5", "swarm"),
        ],
        "kills": [(33, "player_a3", "player_b2"), (37, "player_a2", "player_b3"), (62, "player_a4", "player_b5")],
        "plant": (48, "player_a2", "A"), "defuse": None,
    },
    {
        "winner": "team_beta", "end_reason": "spike_defused", "duration_s": 96,
        "paths": {
            "player_a1": [(0, "att_spawn"), (13, "b_lobby"), (33, "b_main"), (52, "b_site"), (70, "b_boat")],
            "player_a2": [(0, "att_spawn"), (12, "b_lobby"), (31, "b_main"), (48, "b_site"), (64, "b_site")],
            "player_a3": [(0, "att_spawn"), (11, "b_lobby"), (29, "b_main"), (38, "b_site"), (41, "b_site")],
            "player_a4": [(0, "att_spawn"), (14, "mid_top"), (36, "mid_link"), (60, "b_main"), (82, "b_main")],
            "player_a5": [(0, "att_spawn"), (16, "b_lobby"), (45, "b_main"), (96, "b_main")],
            "player_b1": [(0, "def_spawn"), (12, "b_site"), (40, "b_boat"), (96, "b_site")],
            "player_b2": [(0, "def_spawn"), (10, "a_site"), (45, "mid_market"), (70, "b_site"), (96, "b_site")],
            "player_b3": [(0, "def_spawn"), (11, "mid_market"), (50, "b_site"), (96, "b_site")],
            "player_b4": [(0, "def_spawn"), (13, "b_site"), (39, "b_site")],
            "player_b5": [(0, "def_spawn"), (12, "mid_pizza"), (44, "mid_market"), (66, "b_site")],
        },
        "casts": [
            (8, "player_b4", "cage"), (12, "player_b1", "orb"), (20, "player_a4", "drone"), (27, "player_a1", "smoke"),
            (30, "player_a2", "flash"), (32, "player_a3", "dash"), (35, "player_b5", "eye"), (47, "player_b3", "flash"),
            (72, "player_b2", "bot"),
        ],
        "kills": [
            (39, "player_a3", "player_b4"), (41, "player_b1", "player_a3"), (64, "player_b3", "player_a2"),
            (66, "player_a1", "player_b5"), (70, "player_b2", "player_a1"), (82, "player_b1", "player_a4"),
        ],
        "plant": (55, "player_a2", "B"), "defuse": (93, "player_b3"),
    },
    {
        "winner": "team_beta", "end_reason": "elimination", "duration_s": 61,
        "paths": {
            "player_a1": [(0, "att_spawn"), (14, "mid_top"), (30, "mid_catwalk"), (44, "mid_courtyard")],
            "player_a2": [(0, "att_spawn"), (13, "mid_top"), (28, "mid_catwalk"), (40, "mid_bottom"), (49, "mid_market")],
            "player_a3": [(0, "att_spawn"), (12, "mid_top"), (24, "mid_catwalk"), (36, "mid_bottom")],
            "player_a4": [(0, "att_spawn"), (15, "a_lobby"), (35, "a_main"), (55, "a_main")],
            "player_a5": [(0, "att_spawn"), (16, "a_lobby"), (40, "a_main"), (61, "a_site")],
            "player_b1": [(0, "def_spawn"), (12, "mid_market"), (40, "mid_pizza"), (61, "a_garden")],
            "player_b2": [(0, "def_spawn"), (10, "mid_pizza"), (35, "mid_bottom"), (61, "mid_bottom")],
            "player_b3": [(0, "def_spawn"), (11, "a_garden"), (30, "a_tree"), (61, "a_site")],
            "player_b4": [(0, "def_spawn"), (13, "b_site"), (45, "mid_market"), (61, "mid_market")],
            "player_b5": [(0, "def_spawn"), (12, "a_site"), (50, "a_site"), (61, "a_site")],
        },
        "casts": [
            (7, "player_b1", "wall"), (10, "player_b4", "cam"), (17, "player_a2", "knife"), (22, "player_a4", "recon"),
            (26, "player_a3", "smoke"), (33, "player_b2", "nade"), (38, "player_a1", "flash"), (41, "player_b3", "dog"),
        ],
        "kills": [
            (36, "player_b2", "player_a3"), (44, "player_b1", "player_a1"), (49, "player_b4", "player_a2"),
            (55, "player_b3", "player_a4"), (61, "player_b5", "player_a5"),
        ],
        "plant": None, "defuse": None,
    },
]  # fmt: skip

# Round 2: one player's positions are missing for a stretch, to exercise the "unknown, not frozen" rule.
GAP = {"round": 2, "player_id": "player_a5", "from_s": 50, "to_s": 62}
# Round 3: one cast has no position, to exercise null plus a reason.
NULL_CAST = {"round": 3, "t_s": 41, "player_id": "player_b3"}


def position_at(path: list[tuple[int, str]], t_s: float, offset: tuple[float, float]) -> tuple[float, float]:
    """Linear walk between waypoints, plus the player's fixed offset so teammates do not overlap."""
    if t_s <= path[0][0]:
        x, y = CALLOUTS[path[0][1]]
    elif t_s >= path[-1][0]:
        x, y = CALLOUTS[path[-1][1]]
    else:
        for (t0, c0), (t1, c1) in zip(path, path[1:]):
            if t0 <= t_s <= t1:
                f = (t_s - t0) / (t1 - t0)
                (x0, y0), (x1, y1) = CALLOUTS[c0], CALLOUTS[c1]
                x, y = x0 + (x1 - x0) * f, y0 + (y1 - y0) * f
                break
    return round(x + offset[0], 1), round(y + offset[1], 1)


def build_round(number: int, spec: dict, score: dict[str, int], rng: random.Random) -> dict:
    offsets = {pid: (rng.uniform(-180, 180), rng.uniform(-180, 180)) for pid, _, _ in PLAYERS}
    death_s = {victim: t for t, _, victim in spec["kills"]}

    def pos(pid: str, t_s: float) -> dict:
        x, y = position_at(spec["paths"][pid], t_s, offsets[pid])
        return {"x": x, "y": y}

    tracks = []
    for pid, _, _ in PLAYERS:
        end_ms = int(min(death_s.get(pid, spec["duration_s"]), spec["duration_s"]) * 1000)
        t_ms, xs, ys = [], [], []
        for t in range(0, end_ms + 1, SAMPLE_MS):
            if number == GAP["round"] and pid == GAP["player_id"] and GAP["from_s"] * 1000 < t < GAP["to_s"] * 1000:
                continue
            p = pos(pid, t / 1000)
            t_ms.append(t)
            xs.append(p["x"])
            ys.append(p["y"])
        tracks.append({"player_id": pid, "t_ms": t_ms, "x": xs, "y": ys})

    events = []
    for t, pid, key in spec["casts"]:
        slot, name = AGENTS[AGENT_OF[pid]][1][key]
        missing = number == NULL_CAST["round"] and t == NULL_CAST["t_s"] and pid == NULL_CAST["player_id"]
        events.append({"type": "ability_cast", "t_ms": t * 1000, "player_id": pid, "ability": {"slot": slot, "name": name},
                       "position": None if missing else pos(pid, t), "position_kind": "caster"})  # fmt: skip
    for t, killer, victim in spec["kills"]:
        events.append({"type": "kill", "t_ms": t * 1000, "player_id": killer, "victim_id": victim,
                       "position": pos(killer, t), "victim_position": pos(victim, t)})  # fmt: skip
    if spec["plant"]:
        t, pid, site = spec["plant"]
        events.append({"type": "plant", "t_ms": t * 1000, "player_id": pid, "site": site, "position": pos(pid, t)})
    if spec["defuse"]:
        t, pid = spec["defuse"]
        events.append({"type": "defuse", "t_ms": t * 1000, "player_id": pid, "position": pos(pid, t)})
    events.sort(key=lambda e: (e["t_ms"], e["type"], e["player_id"] or ""))

    score[spec["winner"]] += 1
    return {
        "number": number, "attacking_team_id": "team_alpha", "winner_team_id": spec["winner"],
        "end_reason": spec["end_reason"], "duration_ms": spec["duration_s"] * 1000, "score_after": dict(score),
        "sample_rate_hz": 1000 / SAMPLE_MS, "tracks": tracks, "events": events,
    }  # fmt: skip


def build() -> dict:
    rng = random.Random(SEED)
    score = {tid: 0 for tid, _ in TEAMS}
    rounds = [build_round(i, spec, score, rng) for i, spec in enumerate(ROUNDS, start=1)]
    null_cast_index = next(i for i, e in enumerate(rounds[NULL_CAST["round"] - 1]["events"])
                           if e["type"] == "ability_cast" and e["position"] is None)  # fmt: skip
    return {
        "schema_version": "0.1.0",
        "synthetic": True,
        "source": {"kind": "synthetic", "parser": "scripts/make_synthetic_match.py", "parser_version": "1",
                   "game_version": None, "imported_at": None},
        "match": {"id": "synthetic-ascent-001", "map": {"id": ASCENT_ID, "name": "Ascent"}, "started_at": None,
                  "mode": None},
        "teams": [{"id": tid, "name": name} for tid, name in TEAMS],
        "players": [{"id": pid, "team_id": tid, "name": pid, "agent": {"id": AGENTS[agent][0], "name": agent}}
                    for pid, tid, agent in PLAYERS],
        "rounds": rounds,
        "unavailable": [
            {"path": "/source/game_version", "reason": "synthetic fixture, no game build"},
            {"path": "/source/imported_at", "reason": "synthetic fixture, kept out so the file is reproducible"},
            {"path": "/match/started_at", "reason": "synthetic fixture, never played"},
            {"path": "/match/mode", "reason": "synthetic fixture, never played"},
            {"path": f"/rounds/{NULL_CAST['round'] - 1}/events/{null_cast_index}/position",
             "reason": "left out on purpose to exercise a cast without a position"},
        ],
    }  # fmt: skip


def render(doc: dict) -> str:
    """Indented JSON with each number array on one line, so the file stays small and diffs stay readable."""
    text = json.dumps(doc, indent=1, ensure_ascii=False)
    return re.sub(r"\[\s*(-?\d[^\[\]{}\"]*?)\s*\]", lambda m: "[" + re.sub(r"\s+", "", m.group(1)) + "]", text) + "\n"


if __name__ == "__main__":
    OUT.write_text(render(build()), encoding="utf-8")
    print(f"wrote {OUT.relative_to(REPO)} ({OUT.stat().st_size // 1024} KB)")
