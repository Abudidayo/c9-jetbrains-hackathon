"""An invented library of several games for the questions that look beyond the open game.

Every game is written by `sample/generate_full_match.py` with its own seed and invented names, into a folder the test
gives. Nothing here comes from GRID data.
"""

import csv
import importlib.util
import json
import sys
from pathlib import Path

from scouter.catalog import SAMPLE

OPEN = "ex2-open.1.ascent"
# The games of example 2 in docs/research/assistant-harness.md: Sentinels against 100 Thieves, open, and three more on
# Ascent. Then Sentinels on another map, and two games without Sentinels.
GAMES = (
    ("ex2-open", "100 Thieves", "Sentinels", "Ascent", "2026-11-14", 11),
    ("ex2-thieves", "100 Thieves", "Sentinels", "Ascent", "2026-10-12", 12),
    ("ex2-paper-1", "Paper Rex", "Sentinels", "Ascent", "2026-10-30", 13),
    ("ex2-paper-2", "Paper Rex", "Sentinels", "Ascent", "2026-09-21", 14),
    ("ex2-haven", "Paper Rex", "Sentinels", "Haven", "2026-09-02", 15),
    ("ex2-others", "Paper Rex", "100 Thieves", "Ascent", "2026-08-20", 16),
)
HANDLES = {
    "100 Thieves": ("Asterly", "Brook", "Corvin", "Dell", "Ember"),
    "Paper Rex": ("Fennick", "Garnet", "Hollis", "Ivo", "Jory"),
    "Sentinels": ("Baxley", "Pell", "Wrenna", "Juno", "Solace"),
}


def team_id(name: str) -> str:
    return name.lower().replace(" ", "-")


def _generator():
    spec = importlib.util.spec_from_file_location("invented_library_games", SAMPLE / "generate_full_match.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # Its dataclasses look their module up while the module loads.
    try:
        spec.loader.exec_module(module)
    finally:
        del sys.modules[spec.name]
    return module


def _renamed(value, words: dict[str, str]):
    if isinstance(value, dict):
        return {key: _renamed(item, words) for key, item in value.items()}
    if isinstance(value, list):
        return [_renamed(item, words) for item in value]
    return words.get(value, value) if isinstance(value, str) else value


def write_library(root: Path, games=GAMES) -> Path:
    generator = _generator()
    for folder in ("meta", "val"):
        (root / folder).mkdir(parents=True, exist_ok=True)
    index, series = [], []
    for series_id, first, second, map_name, date, seed in games:
        generator.SEED, generator.SERIES_ID, generator.GAME_ID = seed, series_id, map_name.lower()
        feed, score = generator.play_match()
        words = {}
        for (old_id, old_name, roster), new in zip(generator.TEAMS, (first, second), strict=True):
            words |= {old_id: team_id(new), old_name: new}
            for (player_id, player_name, *_), handle in zip(roster, HANDLES[new], strict=True):
                words |= {player_id: handle.lower(), player_name: handle}
        feed_file, casts_file = f"val/{series_id}.json", f"val/{series_id}-casts.json"
        (root / feed_file).write_text(json.dumps(_renamed(feed.envelopes(), words)))
        (root / casts_file).write_text(json.dumps(_renamed(feed.casts, words)))
        blue, red = score["blue"], score["sentinels"]
        index.append(
            {
                "title": "val",
                "series_id": series_id,
                "game_id": map_name.lower(),
                "session": 1,
                "session_valid": "true",
                "finished": "true",
                "map": map_name,
                "started_at": f"{date}T18:00:00Z",
                "team1_id": team_id(first),
                "team1_name": first,
                "team1_score": blue,
                "team2_id": team_id(second),
                "team2_name": second,
                "team2_score": red,
                "source": "invented",
            }
        )
        series.append(
            {
                "series_id": series_id,
                "file": feed_file,
                "ability_supplement": casts_file,
                "stage": "Full match",
                "event": "Invented games",
            }
        )
    for name, rows in (("meta/games.csv", index), ("val/series.csv", series)):
        with (root / name).open("w", encoding="utf-8", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=list(rows[0]), lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
    return root
