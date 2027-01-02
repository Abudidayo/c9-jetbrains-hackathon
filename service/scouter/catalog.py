import csv
from dataclasses import dataclass, field
from pathlib import Path

from .models import Game, Team, UnreadableGame

SAMPLE = Path(__file__).resolve().parents[1] / "sample"
# The invented sample is two collections: the two-round practice drill in `sample/` and the full match that
# `sample/generate_full_match.py` writes to `sample/full-match/`. Each has its own games and series index.
FULL_MATCH = SAMPLE / "full-match"
SAMPLE_COLLECTIONS = (SAMPLE, FULL_MATCH)
REPO = SAMPLE.parents[1]
STARTER = "stl-hackathon-2026-grid-starter"


def main_checkout(repo: Path) -> Path:
    """The main checkout when `repo` is a git worktree, else `repo` itself.

    A worktree's `.git` is a file naming `<main>/.git/worktrees/<name>`, so the main checkout is read from it without
    running git.
    """
    marker = repo / ".git"
    if not marker.is_file():
        return repo
    text = marker.read_text(encoding="utf-8").strip()
    if not text.startswith("gitdir:"):
        return repo
    gitdir = Path(text.removeprefix("gitdir:").strip())
    if not gitdir.is_absolute():
        gitdir = (repo / gitdir).resolve()
    if gitdir.parent.name == "worktrees" and gitdir.parent.parent.name == ".git":
        return gitdir.parent.parent.parent
    return repo


def default_data_dir(repo: Path = REPO) -> Path:
    """The starter clone beside this checkout, or else beside the main checkout when this is a worktree.

    Worktrees live away from the main checkout, so without the second place a worktree never finds the match data
    and quietly shows only the invented sample.
    """
    beside = repo.parent / STARTER
    if beside.is_dir():
        return beside
    shared = main_checkout(repo).parent / STARTER
    return shared if shared.is_dir() else beside


DEFAULT_DATA = default_data_dir()


@dataclass(eq=False)
class Entry:
    game: Game
    grid_id: str
    session: int
    feed: Path
    supplement: Path | None
    # Whether the games index marks the game as finished. Only finished games can be added.
    finished: bool = True
    # The game's patch as the games index gives it, such as "11.04". The ability rules are picked by it (D-061).
    patch: str | None = None


@dataclass
class Catalog:
    entries: dict[str, Entry]
    unreadable: list[UnreadableGame]
    unreadable_folders: dict[str, str] = field(default_factory=dict)

    def contains(self, game_id: str) -> bool:
        return game_id in self.entries or any(problem.id == game_id for problem in self.unreadable)


class InvalidScore(ValueError):
    pass


def rows(path: Path):
    with path.open(encoding="utf-8", newline="") as stream:
        yield from csv.DictReader(stream)


def indexed_game_id(row: dict) -> str:
    return f"{row['series_id']}.{row['session']}.{row['game_id']}"


SAMPLE_GAME_IDS = frozenset(
    indexed_game_id(row) for root in SAMPLE_COLLECTIONS for row in rows(root / "meta/games.csv")
)


def game_entry(root: Path, row: dict, info: dict, game_id: str, session: int, *, added: bool) -> Entry:
    teams = []
    for prefix in ("team1", "team2"):
        score = row[f"{prefix}_score"]
        try:
            rounds_won = int(score) if score and (row["finished"] or "").lower() == "true" else None
        except ValueError:
            raise InvalidScore from None
        if rounds_won is not None and rounds_won < 0:
            raise InvalidScore
        teams.append(
            Team(
                id=row[f"{prefix}_id"],
                name=row[f"{prefix}_name"] or None,
                rounds_won=rounds_won,
            )
        )
    invented = root in SAMPLE_COLLECTIONS or game_id in SAMPLE_GAME_IDS or row.get("source") == "invented"
    game = Game(
        id=game_id,
        added=added,
        source="invented" if invented else "local",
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
        (row["finished"] or "").lower() == "true",
        (row.get("patch") or "").strip() or None,
    )


def index_rows(root: Path, added: bool, game_id: str | None, feed: Path | None):
    series = {row["series_id"]: row for row in rows(root / "val/series.csv")}
    for row in rows(root / "meta/games.csv"):
        title, valid = (row["title"] or "").strip(), (row["session_valid"] or "").strip().lower()
        if (title and title != "val") or (valid and valid != "true"):
            continue  # Another game's row, or a session the index marks as not valid.
        indexed_id = indexed_game_id(row)
        if game_id is not None and indexed_id != game_id:
            continue
        try:
            session = int(row["session"] or "")
            if not row["series_id"] or not row["game_id"] or "/" in indexed_id or session < 1:
                raise ValueError
        except ValueError:
            yield UnreadableGame(id=None, reason="This game is missing a usable ID.")
            continue
        if not title or not valid:
            # A blank title or validity is not recorded, which is not the same as another game or an invalid session.
            yield UnreadableGame(id=indexed_id, reason="The game index does not say whether this is a valid game.")
            continue
        try:
            info = series[row["series_id"]]
            if feed is not None and (root / info["file"]).resolve() != feed:
                continue
            entry = game_entry(root, row, info, indexed_id, session, added=added)
        except InvalidScore:
            yield UnreadableGame(id=indexed_id, reason="The recorded final score could not be read.")
        except ValueError, TypeError, KeyError, OSError:
            yield UnreadableGame(id=indexed_id, reason="The game details could not be read from its files.")
        else:
            yield row, info, entry


def indexed_games(root: Path, *, added: bool = False, game_id: str | None = None, feed: Path | None = None):
    """The Library and Add a game must see the same conflicts, in either order of the rows."""
    games = {}
    conflicts = set()
    for item in index_rows(root, added, game_id, feed):
        if isinstance(item, UnreadableGame):
            yield item
            continue
        key = item[2].game.id
        if key in conflicts:
            continue
        if key in games and games[key][:2] != item[:2]:
            conflicts.add(key)
            del games[key]
            yield UnreadableGame(id=key, reason=TWO_ROWS)
        else:
            games[key] = item
    yield from games.values()


def catalog(root: Path, *, added: bool = False) -> Catalog:
    result = Catalog({}, [])
    for item in indexed_games(root, added=added):
        if isinstance(item, UnreadableGame):
            result.unreadable.append(item)
        else:
            _, _, entry = item
            result.entries[entry.game.id] = entry
    return result


def sample_catalog() -> Catalog:
    """Every invented sample game: the practice drill and the full match."""
    result = Catalog({}, [])
    for root in SAMPLE_COLLECTIONS:
        listing = catalog(root)
        result.entries |= listing.entries
        result.unreadable += listing.unreadable
    return result


TWO_ROWS = "The game index lists this game twice, with different details."
