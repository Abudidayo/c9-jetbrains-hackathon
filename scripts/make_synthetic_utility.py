"""Write the synthetic scouting samples: one UtilityDataset and the matching team list.

Everything here is invented: the team, its opponents, players, games, rounds, loadouts and every cast. Nothing is
copied, sampled or perturbed from GRID data. The only real-world inputs are public game metadata (Ascent callout
coordinates from valorant-api.com, retrieved 2026-11-27, and agent and ability names).

The sample exists so the scouting lenses can be built and tested without licensed data. It has a few habits written
into it on purpose, so a lens has something to find:

- Cypher places a Trapwire at B Main in most defense rounds, and a Spycam at B Site in most of them.
- Killjoy places an Alarmbot at A Main early in most defense rounds.
- On attack, Omen casts Dark Cover from A Lobby in the first seconds of about half the rounds.

Run from the repo root:  python scripts/make_synthetic_utility.py
The output is deterministic. A test checks that the committed files match this script. Standard library only.
"""

from __future__ import annotations

import json
import math
import random
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
OUT_DIR = REPO / "fixtures" / "synthetic"
UTILITY_OUT = OUT_DIR / "utility-dataset.sample.json"
TEAMS_OUT = OUT_DIR / "scout-teams.sample.json"
SEED = 20261130

CALLOUTS = {
    "att_spawn": (60, 50), "a_lobby": (4489, -3014), "a_main": (5322, -4710), "a_site": (6154, -6626),
    "a_tree": (3981, -5939), "a_garden": (3774, -7551), "b_lobby": (-1491, -1390), "b_main": (-1984, -5841),
    "b_site": (-2344, -7549), "mid_top": (2754, -2130), "mid_catwalk": (2316, -4127), "mid_bottom": (1122, -5952),
    "mid_market": (1089, -7363), "mid_link": (-632, -4280), "def_spawn": (1995, -9745),
}  # fmt: skip

TEAM = {"id": "team_alpha", "name": "Team Alpha"}
OPPONENTS = [("team_beta", "Team Beta"), ("team_gamma", "Team Gamma"), ("team_delta", "Team Delta")]
PLAYERS = [
    ("player_a1", "alpha_one", "omen"), ("player_a2", "alpha_two", "kay/o"), ("player_a3", "alpha_three", "jett"),
    ("player_a4", "alpha_four", "cypher"), ("player_a5", "alpha_five", "killjoy"),
]  # fmt: skip

# id -> (name, category). Kept in step with backend/src/motif_api/abilities.py by a test.
ABILITIES = {
    "trapwire": ("Trapwire", "placeable"), "spycam": ("Spycam", "placeable"), "cyber-cage": ("Cyber Cage", "placeable"),
    "alarmbot": ("Alarmbot", "placeable"), "turret": ("Turret", "placeable"), "nanoswarm": ("Nanoswarm", "placeable"),
    "zero-point": ("ZERO/point", "recon"), "dark-cover": ("Dark Cover", "smoke"), "cloudburst": ("Cloudburst", "smoke"),
    "frag-ment": ("FRAG/ment", "stall"), "flash-drive": ("FLASH/drive", "flash"), "paranoia": ("Paranoia", "flash"),
    "tailwind": ("Tailwind", "movement"), "updraft": ("Updraft", "movement"),
}  # fmt: skip
CATEGORY_ORDER = ["placeable", "recon", "smoke", "stall", "flash", "movement", "support", "ultimate", "other"]

# (player, ability, side, callout, facing callout, chance per round, earliest s, latest s, in buy phase)
HABITS = [
    ("player_a4", "trapwire", "defense", "b_main", "b_lobby", 0.78, 0, 0, True),
    ("player_a4", "spycam", "defense", "b_site", "b_main", 0.70, 0, 0, True),
    ("player_a4", "cyber-cage", "defense", "b_site", "b_main", 0.35, 18, 45, False),
    ("player_a5", "alarmbot", "defense", "a_main", "a_lobby", 0.72, 2, 9, False),
    ("player_a5", "turret", "defense", "a_site", "a_main", 0.60, 0, 0, True),
    ("player_a5", "turret", "defense", "a_garden", "a_tree", 0.25, 0, 0, True),
    ("player_a5", "nanoswarm", "defense", "a_site", "a_main", 0.40, 15, 50, False),
    ("player_a1", "dark-cover", "defense", "mid_market", "mid_bottom", 0.55, 4, 14, False),
    ("player_a1", "paranoia", "defense", "a_tree", "a_main", 0.30, 20, 55, False),
    ("player_a2", "zero-point", "defense", "mid_market", "mid_catwalk", 0.45, 6, 25, False),
    ("player_a2", "flash-drive", "defense", "a_garden", "a_main", 0.35, 22, 60, False),
    ("player_a3", "cloudburst", "defense", "mid_bottom", "mid_catwalk", 0.30, 10, 40, False),
    ("player_a1", "dark-cover", "attack", "a_lobby", "a_site", 0.52, 3, 12, False),
    ("player_a1", "dark-cover", "attack", "mid_top", "mid_market", 0.38, 5, 20, False),
    ("player_a1", "paranoia", "attack", "a_main", "a_site", 0.40, 14, 32, False),
    ("player_a2", "flash-drive", "attack", "a_main", "a_site", 0.48, 10, 28, False),
    ("player_a2", "zero-point", "attack", "b_main", "b_site", 0.36, 12, 40, False),
    ("player_a2", "frag-ment", "attack", "a_main", "a_site", 0.30, 25, 60, False),
    ("player_a3", "tailwind", "attack", "a_main", "a_site", 0.46, 12, 34, False),
    ("player_a3", "cloudburst", "attack", "a_main", "a_site", 0.42, 11, 30, False),
    ("player_a3", "updraft", "attack", "a_lobby", "a_main", 0.22, 8, 26, False),
    ("player_a5", "alarmbot", "attack", "b_lobby", "mid_link", 0.34, 6, 20, False),
    ("player_a4", "trapwire", "attack", "mid_top", "mid_catwalk", 0.30, 8, 30, False),
]  # fmt: skip

GAMES = [
    # (opponent index, date, patch, rounds won by Team Alpha, rounds won by the opponent)
    (0, "2026-09-12T17:00:00.000Z", "11.04", 13, 9),
    (1, "2026-09-26T18:30:00.000Z", "11.06", 10, 13),
    (2, "2026-10-10T16:00:00.000Z", "11.06", 13, 11),
    (0, "2026-10-24T19:00:00.000Z", "11.08", 13, 7),
]


def round_type(number: int, loadout: int) -> str:
    if number in (1, 13):
        return "pistol"
    return "full_buy" if loadout >= 20_000 else "half_buy" if loadout >= 10_000 else "eco"


def build() -> tuple[dict, dict]:
    rng = random.Random(SEED)
    games, rounds, casts = [], [], []
    for index, (opponent, started_at, patch, won, lost) in enumerate(GAMES, start=1):
        game_id = f"synthetic-game-{index}"
        total = won + lost
        games.append(
            {
                "id": game_id,
                "series_id": f"synthetic-series-{index}",
                "started_at": started_at,
                "patch": patch,
                "opponent": {"id": OPPONENTS[opponent][0], "name": OPPONENTS[opponent][1]},
                "score": won,
                "opponent_score": lost,
                "won": won > lost,
            }
        )
        results = [True] * won + [False] * lost
        rng.shuffle(results)
        first_half_side = "attack" if index % 2 else "defense"
        other_side = "defense" if first_half_side == "attack" else "attack"
        for number in range(1, total + 1):
            side = first_half_side if number <= 12 else other_side
            if number in (1, 13):
                loadout = rng.randrange(3_200, 4_600, 50)
            else:
                loadout = rng.choice([rng.randrange(3_000, 9_500, 50)] + [rng.randrange(11_000, 19_500, 50)] * 2
                                     + [rng.randrange(20_500, 28_500, 50)] * 7)  # fmt: skip
            rounds.append(
                {
                    "game_id": game_id,
                    "round": number,
                    "side": side,
                    "won": results[number - 1],
                    "team_loadout": loadout,
                    "round_type": round_type(number, loadout),
                }
            )
            for player, ability, habit_side, at, facing, chance, earliest, latest, in_buy in HABITS:
                if habit_side != side or rng.random() >= chance:
                    continue
                x0, y0 = CALLOUTS[at]
                x, y = x0 + rng.gauss(0, 140), y0 + rng.gauss(0, 140)
                fx, fy = CALLOUTS[facing]
                angle = math.atan2(fy - y, fx - x) + rng.gauss(0, 0.18)
                has_view = rng.random() > 0.03
                casts.append(
                    {
                        "game_id": game_id,
                        "round": number,
                        "player_id": player,
                        "agent": next(agent for pid, _, agent in PLAYERS if pid == player),
                        "ability": ability,
                        "phase": "buy" if in_buy else "live",
                        "t_ms": None if in_buy else rng.randrange(earliest * 1000, latest * 1000 + 1, 100),
                        "x": round(x, 1),
                        "y": round(y, 1),
                        "view_x": round(math.cos(angle), 4) if has_view else None,
                        "view_y": round(math.sin(angle), 4) if has_view else None,
                        "position_source": "supplement" if has_view else "feed",
                    }
                )
    used = sorted({cast["ability"] for cast in casts}, key=lambda a: (CATEGORY_ORDER.index(ABILITIES[a][1]), ABILITIES[a][0]))
    dataset = {
        "schema_version": "0.1.0",
        "synthetic": True,
        "team": TEAM,
        "map": "ascent",
        "position_kind": "caster",
        "unavailable": ["landing_position"],
        "round_type_rule": {
            "pistol_rounds": [1, 13],
            "half_buy_from": 10_000,
            "full_buy_from": 20_000,
            "basis": "team loadout value at the end of buy phase",
        },
        "games": games,
        "rounds": rounds,
        "players": [{"id": pid, "name": name, "agents": [agent]} for pid, name, agent in sorted(PLAYERS, key=lambda p: p[1])],
        "abilities": [
            {
                "id": ability,
                "name": ABILITIES[ability][0],
                "category": ABILITIES[ability][1],
                "agents": sorted({cast["agent"] for cast in casts if cast["ability"] == ability}),
            }
            for ability in used
        ],
        "casts": casts,
    }
    teams = {"synthetic": True, "teams": [{"id": TEAM["id"], "name": TEAM["name"], "games": len(GAMES), "maps": [{"map": "ascent", "games": len(GAMES)}]}]}
    return dataset, teams


def render(doc: dict) -> str:
    """One cast, round or game per line: small enough to diff, without a line per field."""
    lines = []
    for key, value in doc.items():
        if isinstance(value, list) and value and isinstance(value[0], dict):
            items = ",\n".join("  " + json.dumps(item, ensure_ascii=False) for item in value)
            lines.append(f" {json.dumps(key)}: [\n{items}\n ]")
        else:
            lines.append(f" {json.dumps(key)}: {json.dumps(value, ensure_ascii=False)}")
    return "{\n" + ",\n".join(lines) + "\n}\n"


if __name__ == "__main__":
    dataset, teams = build()
    UTILITY_OUT.write_text(render(dataset), encoding="utf-8")
    TEAMS_OUT.write_text(json.dumps(teams, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {UTILITY_OUT.relative_to(REPO)} ({len(dataset['casts'])} casts) and {TEAMS_OUT.relative_to(REPO)}")
