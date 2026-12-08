import csv
from dataclasses import dataclass
from pathlib import Path

from .models import Game, Team

SAMPLE = Path(__file__).resolve().parents[1] / "sample"
DEFAULT_DATA = SAMPLE.parents[2] / "stl-hackathon-2026-grid-starter"


@dataclass(eq=False)
class Entry:
    game: Game
    grid_id: str
    session: int
    feed: Path
    supplement: Path | None


def rows(path: Path):
    with path.open(encoding="utf-8", newline="") as stream:
        yield from csv.DictReader(stream)


def game_entry(root: Path, row: dict, info: dict, game_id: str, *, added: bool) -> Entry:
    session = int(row["session"])
    if not row["series_id"] or not row["game_id"] or "/" in game_id or session < 1:
        raise ValueError("The game is missing a usable ID.")
    teams = []
    for prefix in ("team1", "team2"):
        score = row[f"{prefix}_score"]
        teams.append(
            Team(
                id=row[f"{prefix}_id"],
                name=row[f"{prefix}_name"] or None,
                rounds_won=int(score) if score and (row["finished"] or "").lower() == "true" else None,
            )
        )
    game = Game(
        id=game_id,
        added=added,
        source="invented" if root == SAMPLE else "local",
        map=row["map"] or None,
        started_at=row["started_at"] or None,
        stage=info["stage"] or None,
        event=info["event"] or None,
        teams=teams,
    )
    return Entry(
        game,
        row["game_id"],
        session,
        root / info["file"],
        root / info["ability_supplement"] if info["ability_supplement"] else None,
    )


def indexed_games(root: Path, *, added: bool = False, game_id: str | None = None, feed: Path | None = None):
    series = {row["series_id"]: row for row in rows(root / "val/series.csv")}
    found = False
    invalid = False
    for row in rows(root / "meta/games.csv"):
        if row["title"] != "val" or (row["session_valid"] or "").lower() != "true":
            continue
        indexed_id = f"{row['series_id']}.{row['session']}.{row['game_id']}"
        if game_id is not None and indexed_id != game_id:
            continue
        try:
            info = series[row["series_id"]]
            if feed is not None and (root / info["file"]).resolve() != feed:
                continue
            entry = game_entry(root, row, info, indexed_id, added=added)
        except ValueError, TypeError, KeyError, OSError:
            # A bad card should not hide its readable neighbours during discovery.
            invalid = True
            continue
        found = True
        yield row, info, entry
    if invalid and not found:
        raise ValueError("No matching game has a readable index entry.")


def catalog(root: Path, *, added: bool = False) -> dict[str, Entry]:
    return {entry.game.id: entry for _, _, entry in indexed_games(root, added=added)}
