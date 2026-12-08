import csv
from dataclasses import dataclass
from pathlib import Path

from .models import Game, Team

SAMPLE = Path(__file__).resolve().parents[1] / "sample"
DEFAULT_DATA = SAMPLE.parents[2] / "stl-hackathon-2026-grid-starter"


@dataclass
class Entry:
    game: Game
    grid_id: str
    session: int
    feed: Path
    supplement: Path | None


def rows(path: Path):
    with path.open(encoding="utf-8", newline="") as stream:
        yield from csv.DictReader(stream)


def catalog(root: Path) -> dict[str, Entry]:
    series = {row["series_id"]: row for row in rows(root / "val/series.csv")}
    entries = {}
    for row in rows(root / "meta/games.csv"):
        if row["title"] != "val" or row["session_valid"].lower() != "true":
            continue
        sid = row["series_id"]
        info = series[sid]
        game_id = f"{sid}.{row['session']}.{row['game_id']}"
        teams = []
        for prefix in ("team1", "team2"):
            score = row[f"{prefix}_score"]
            teams.append(
                Team(
                    id=row[f"{prefix}_id"],
                    name=row[f"{prefix}_name"] or None,
                    rounds_won=int(score) if score and row["finished"].lower() == "true" else None,
                )
            )
        game = Game(
            id=game_id,
            source="invented" if root == SAMPLE else "local",
            map=row["map"] or None,
            started_at=row["started_at"] or None,
            stage=info["stage"] or None,
            event=info["event"] or None,
            teams=teams,
        )
        entries[game_id] = Entry(
            game,
            row["game_id"],
            int(row["session"]),
            root / info["file"],
            root / info["ability_supplement"] if info["ability_supplement"] else None,
        )
    return entries
