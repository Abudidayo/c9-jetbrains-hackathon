"""Import one indexed map into a private, atomically published folder."""

import csv
import hashlib
import os
import re
import shutil
import sys
from collections import Counter, deque
from compression.zstd import ZstdError
from dataclasses import dataclass, field, replace
from datetime import datetime
from functools import cached_property, lru_cache
from pathlib import Path
from stat import S_ISDIR, S_ISREG
from tempfile import TemporaryDirectory
from threading import Lock, RLock
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel, Field

from .catalog import SAMPLE, Catalog, Entry, catalog, indexed_games
from .feed import InvalidRounds, RoundData, read_game, supplement_casts
from .models import ErrorResponse, Game, GameDetail, Timeline, UnreadableGame


def default_library() -> Path:
    if sys.platform == "darwin":
        base = Path.home() / "Library/Application Support"
    elif sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData/Local")
    else:
        base = Path(os.environ.get("XDG_DATA_HOME") or "")
        if not base.is_absolute():
            base = Path.home() / ".local/share"
    return base / "Team Scouter/library"


CONTENT_READ_ERRORS = (
    EOFError,
    ValueError,
    KeyError,
    IndexError,
    TypeError,
    AttributeError,
    RuntimeError,
    OverflowError,
    csv.Error,
    ZstdError,
)
READ_ERRORS = (OSError, *CONTENT_READ_ERRORS)


class GamePick(BaseModel):
    path: str = Field(min_length=1)
    game_id: str | None = None


class LibraryChoice(BaseModel):
    game: Game
    already_in_library: bool
    library_copy_problem: str | None = None
    library_records_missing: str | None = None


class GameCheck(BaseModel):
    readable: bool
    already_in_library: bool
    library_copy_problem: str | None = None
    library_records_missing: str | None = None
    game_id: str | None = None
    game: Game | None = None
    choices: list[LibraryChoice] = Field(default_factory=list)
    message: str
    can_retry: bool = True


class ImportJob(BaseModel):
    job_id: str
    status: Literal["checking", "copying", "done", "failed"]
    game_id: str | None = None
    message: str
    can_retry: bool = True


class PickError(Exception):
    """Safe to show the coach."""

    def __init__(self, message: str, *, can_retry: bool = True):
        super().__init__(message)
        self.can_retry = can_retry


NO_GAMES = "No games found here. Check the path and try again."
FOLDER_UNREADABLE = "This folder could not be read. Check that Team Scouter is allowed to open it, then try again."
ROUNDS_UNREADABLE = "The game's round records could not be read."
ABILITIES_UNREADABLE = "The game's ability records could not be read."
FILE_MISSING = "A file listed for this game is missing from its folder."
INVENTED_SAMPLE = (
    "These are the invented sample games that come with Team Scouter, so they can't be added to your Library."
)
ALREADY_IN_LIBRARY = "This game is already in the Library."
UNFINISHED = "This game is marked as unfinished."
FINISHED_JOB_LIMIT = 128


def path_mode(path: Path, unreadable: str = FOLDER_UNREADABLE) -> int:
    try:
        return path.stat().st_mode
    except FileNotFoundError, NotADirectoryError:
        return 0
    except OSError:
        raise PickError(unreadable) from None


def local_file(root: Path, path: Path, unreadable: str = FOLDER_UNREADABLE) -> Path:
    resolved = path.resolve()
    if not resolved.is_relative_to(root) or not S_ISREG(path_mode(resolved, unreadable)):
        raise PickError(FILE_MISSING)
    return resolved


@dataclass
class Candidate:
    root: Path
    row: dict
    series: dict
    entry: Entry

    def check_files(self):
        if self.row["finished"].lower() != "true":
            raise PickError(UNFINISHED, can_retry=False)
        self.entry.feed = local_file(self.root, self.entry.feed, ROUNDS_UNREADABLE)
        if self.entry.supplement:
            self.entry.supplement = local_file(self.root, self.entry.supplement, ABILITIES_UNREADABLE)
            listed_file_version(self.entry.supplement, ABILITIES_UNREADABLE)

    def stage(self, directory: Path):
        (directory / "val").mkdir()
        (directory / "meta").mkdir()
        info = self.series.copy()
        for key, name, source in (
            ("file", "feed", self.entry.feed),
            ("ability_supplement", "casts", self.entry.supplement),
        ):
            if source:
                info[key] = f"val/{name}{source.suffix}"
                shutil.copyfile(source, directory / info[key])
        for name, row in (("meta/games.csv", self.row), ("val/series.csv", info)):
            with (directory / name).open("w", encoding="utf-8", newline="") as stream:
                writer = csv.DictWriter(stream, fieldnames=row.keys())
                writer.writeheader()
                writer.writerow(row)


def candidates(pick: GamePick) -> list[Candidate]:
    picked = Path(pick.path).expanduser()
    mode = path_mode(picked)
    if not mode:
        raise PickError("The selected file or folder could not be found.")
    try:
        path = picked.resolve()
    except OSError:
        raise PickError(FOLDER_UNREADABLE) from None
    if S_ISDIR(mode):
        root = path
    else:
        root = next((p for p in path.parents if S_ISREG(path_mode(p / "meta/games.csv"))), path.parent)
    if root == SAMPLE.resolve():
        raise PickError(INVENTED_SAMPLE)
    # Without a games index there is nothing here to add.
    if not path_mode(root / "meta/games.csv"):
        raise PickError(NO_GAMES)
    for name in ("meta/games.csv", "val/series.csv"):
        local_file(root, root / name)
    games = indexed_games(root, game_id=pick.game_id, feed=path if path != root else None)
    matches: dict[str, Candidate] = {}
    reason = NO_GAMES
    can_retry = True
    for item in games:
        if isinstance(item, UnreadableGame):
            # The index can't give this game's ID, score or details, so checking the same files again can't help.
            reason, can_retry = item.reason, False
        else:
            row, info, entry = item
            if entry.game.source == "invented":
                raise PickError(INVENTED_SAMPLE)
            matches[entry.game.id] = Candidate(root, row, info, entry)
    if not matches:
        raise PickError(reason, can_retry=can_retry)
    return list(matches.values())


def validate_rounds(entry: Entry, rounds: dict[int, RoundData]):
    if not rounds:
        raise PickError("The file contains no rounds for this game.", can_retry=False)
    if min(rounds) != 1 or max(rounds) != len(rounds):
        raise PickError("Round numbers must start at one and have no gaps.", can_retry=False)
    scores = [team.rounds_won for team in entry.game.teams]
    if all(score is not None for score in scores) and len(rounds) != sum(scores):
        raise PickError("The file is missing rounds from the recorded game score.", can_retry=False)
    wins = Counter(record.winner for record in rounds.values())
    for team in entry.game.teams:
        if team.rounds_won is not None and wins[team.id] != team.rounds_won:
            raise PickError("The round winners do not match the recorded team scores.", can_retry=False)
    for record in rounds.values():
        if not (record.ended_at or record.winner):
            raise PickError("The file is missing a round result.", can_retry=False)


def validate_timeline(record: RoundData, game_id: str) -> Timeline:
    timeline = record.timeline(game_id)
    # The tabs compare these times with one another, so they must all give a time zone or all leave it out.
    bounds = [
        datetime.fromisoformat(moment)
        for moment in (record.started_at, record.barriers_dropped_at, record.ended_at)
        if moment is not None
    ]
    moments = [
        *bounds,
        *(sample.at for sample in timeline.players or ()),
        *(event.at for event in timeline.events or ()),
    ]
    if len({moment.tzinfo is None for moment in moments}) > 1:
        raise ValueError("A round gives some times with a time zone and some without.")
    # The tabs measure a round from its start, barrier drop and end, so those must come in that order.
    if bounds != sorted(bounds):
        raise ValueError("A round's start, barrier drop and end are out of order.")
    return timeline


def validate_timelines(entry: Entry, rounds: dict[int, RoundData]):
    for record in rounds.values():
        validate_timeline(record, entry.game.id)


def read_playable_game(entry: Entry, *, check_rounds: bool = False) -> tuple[GameDetail, dict[int, RoundData]]:
    detail, rounds = read_game(entry, check_rounds=check_rounds)
    validate_timelines(entry, rounds)
    return detail, rounds


def validate_replay(entry: Entry):
    try:
        _, rounds = read_playable_game(entry, check_rounds=True)
        validate_rounds(entry, rounds)
    except InvalidRounds as exc:
        raise PickError(str(exc), can_retry=False) from None
    except READ_ERRORS as exc:
        reason, can_retry = unreadable_records(entry, exc)
        raise PickError(reason, can_retry=can_retry) from None


def unreadable_records(entry: Entry, exc: Exception) -> tuple[str, bool]:
    """Name the file that stopped the check, and whether reading it again may help.

    The ability file is named only when the rounds pass the same checks without it, and after an I/O error only when
    that error came from the ability file.
    """
    can_retry = isinstance(exc, OSError)
    if entry.supplement is None or (can_retry and not ability_file_failed(entry, exc)):
        return ROUNDS_UNREADABLE, can_retry
    try:
        rounds_only = replace(entry, supplement=None)
        _, rounds = read_playable_game(rounds_only, check_rounds=True)
        validate_rounds(rounds_only, rounds)
    except (PickError, *READ_ERRORS) as rounds_error:
        return ROUNDS_UNREADABLE, can_retry or isinstance(rounds_error, OSError)
    return ABILITIES_UNREADABLE, can_retry


def ability_file_failed(entry: Entry, exc: OSError) -> bool:
    """Whether an I/O error came from the ability file.

    An error that names a file is put on that file. One that names none is put on the ability file only while that
    file still can't be read on its own.
    """
    if isinstance(exc.filename, str | bytes | os.PathLike):
        return Path(os.fsdecode(exc.filename)) == Path(entry.supplement)
    return ability_read_error(entry) is not None


def ability_read_error(entry: Entry) -> Exception | None:
    try:
        supplement_casts(entry)
    except READ_ERRORS as exc:
        return exc
    return None


def folder_name(game_id: str) -> str:
    return "game-" + hashlib.sha256(game_id.encode()).hexdigest()


def read_added_game(folder: Path) -> tuple[Entry | UnreadableGame, bool]:
    reason = "The stored game details could not be read."
    retry_read = False
    try:
        stored = catalog(folder, added=True)
        for game_id, entry in stored.entries.items():
            if folder.name == folder_name(game_id):
                return entry, False
        for problem in stored.unreadable:
            if problem.id is not None and folder.name == folder_name(problem.id):
                return UnreadableGame(id=problem.id, added=True, reason=problem.reason), False
    except OSError:
        retry_read = True
    except CONTENT_READ_ERRORS:
        pass

    # The independent ID also identifies the copy when its match indexes are damaged.
    identity = folder / "game-id"
    try:
        if S_ISREG(identity.lstat().st_mode):
            game_id = identity.read_text(encoding="utf-8")
            if folder.name == folder_name(game_id):
                return UnreadableGame(id=game_id, added=True, reason=reason), retry_read
    except OSError:
        retry_read = True
    except UnicodeError:
        pass
    return UnreadableGame(id=None, added=True, reason=reason), retry_read


FileVersion = tuple[Path, Path, int, int, int, int, int]


def file_version(path: Path) -> FileVersion:
    resolved = path.resolve()
    if not S_ISREG(resolved.stat().st_mode):
        raise FileNotFoundError("Expected a regular file")
    # Access can change without changing the file's timestamps.
    with resolved.open("rb") as stream:
        info = os.fstat(stream.fileno())
        # The reader chooses how to parse the file from the original path's suffix.
        return path, resolved, info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def listed_file_version(path: Path, unreadable: str = ROUNDS_UNREADABLE) -> FileVersion:
    try:
        return file_version(path)
    except FileNotFoundError, NotADirectoryError:
        raise PickError(FILE_MISSING) from None
    except OSError, RuntimeError, ValueError:
        raise PickError(unreadable) from None


@dataclass(frozen=True)
class CopyVersion:
    # The catalog's index rows determine the game summary and which rounds to read from a shared feed.
    game_summary: str
    grid_id: str
    session: int
    feed: FileVersion
    supplement: FileVersion | None
    supplement_problem: str | None
    finished: bool
    entry: Entry = field(compare=False)


def copy_version(entry: Entry) -> CopyVersion:
    feed = listed_file_version(entry.feed)
    supplement = None
    problem = None
    if entry.supplement:
        if entry.game.added:
            try:
                supplement = listed_file_version(entry.supplement, ABILITIES_UNREADABLE)
            except PickError as exc:
                problem = str(exc)
        elif entry.supplement.is_file():
            # As on main, an original game opens without an ability file that can't be found or looked up.
            supplement = listed_file_version(entry.supplement, ABILITIES_UNREADABLE)
    return CopyVersion(
        entry.game.model_dump_json(), entry.grid_id, entry.session, feed, supplement, problem, entry.finished, entry
    )


class ReplayReadFallback(Exception):
    """Readable rounds from a read with an I/O failure. Keep this result out of the caches."""

    def __init__(self, detail: GameDetail, rounds: dict[int, RoundData]):
        self.replay = (detail, rounds)


@lru_cache(maxsize=1)
def read_version(version: CopyVersion):
    entry = version.entry
    if version.supplement is None and entry.supplement is not None:
        entry = replace(entry, supplement=None)

    if not entry.game.added:
        return read_game(entry)

    problem = version.supplement_problem
    retry_read = problem is not None
    if not entry.finished:
        problem = problem or UNFINISHED
    # A saved copy can miss the add checks and still be playable. Check its timelines either way.
    check_rounds = problem is None
    try:
        try:
            detail, rounds = read_playable_game(entry, check_rounds=check_rounds)
            if check_rounds:
                validate_rounds(entry, rounds)
        except InvalidRounds as exc:
            problem = str(exc)
            detail, rounds = read_playable_game(entry)
        except PickError as exc:
            problem = str(exc)
    except READ_ERRORS as exc:
        if entry.supplement is None or (isinstance(exc, OSError) and not ability_file_failed(entry, exc)):
            raise
        # Give Review the same playable rounds the picker checked, with the unusable ability records left out.
        detail, rounds = read_playable_game(replace(entry, supplement=None))
        retry_read = retry_read or isinstance(exc, OSError)
        # An unfinished copy keeps that reason: adding the game again fixes both.
        problem = problem or ABILITIES_UNREADABLE

    if problem:
        detail = detail.with_rounds_problem(problem)
    if retry_read:
        raise ReplayReadFallback(detail, rounds)
    return detail, rounds


@lru_cache(maxsize=4096)
def saved_copy_health(version: CopyVersion) -> tuple[str | None, str | None]:
    # Keep only the findings for the folder picker. Full replays have their own one-game cache.
    try:
        detail, rounds = read_version(version)
    except CONTENT_READ_ERRORS:
        return failed_records(version), None
    if not version.entry.game.added and rounds:
        return None, original_timeline_warning(version, rounds)
    return replay_health(detail, rounds)


def failed_records(version: CopyVersion) -> str:
    """Name the ability file only when the rounds and their timelines read without it."""
    if version.supplement is None:
        return ROUNDS_UNREADABLE
    try:
        read_playable_game(replace(version.entry, supplement=None))
    except CONTENT_READ_ERRORS:
        return ROUNDS_UNREADABLE
    return ABILITIES_UNREADABLE


def original_timeline_warning(version: CopyVersion, rounds: dict[int, RoundData]) -> str | None:
    # Review still opens the original's game details. Check the same timelines it will try to show.
    try:
        validate_timelines(version.entry, rounds)
    except CONTENT_READ_ERRORS:
        return failed_records(version)
    return None


def replay_health(detail: GameDetail, rounds: dict[int, RoundData]) -> tuple[str | None, str | None]:
    reason = detail.missing.get("rounds")
    return (None, reason) if rounds else (reason or ROUNDS_UNREADABLE, None)


def library_choice(listing: Catalog, game: Game) -> LibraryChoice:
    entry = listing.entries.get(game.id)
    warning = None
    if entry is None:
        problem = next((item.reason for item in listing.unreadable if item.id == game.id), None)
        if problem is None:
            problem = listing.unreadable_folders.get(folder_name(game.id))
    else:
        game = entry.game
        try:
            problem, warning = saved_copy_health(copy_version(entry))
        except ReplayReadFallback as fallback:
            problem, warning = replay_health(*fallback.replay)
        except OSError as exc:
            # A failed read from disk is put on the file that failed, as when checking a picked game.
            failed = entry.supplement is not None and ability_file_failed(entry, exc)
            problem = ABILITIES_UNREADABLE if failed else ROUNDS_UNREADABLE
        except PickError as exc:
            problem = str(exc)
    return LibraryChoice(
        game=game,
        already_in_library=entry is not None or problem is not None,
        library_copy_problem=problem,
        library_records_missing=warning,
    )


class Library:
    def __init__(self, original: Path, directory: Path):
        self.original = original.resolve()
        self.directory = directory.resolve()
        self.lock = RLock()
        self._originals: Catalog | None = None
        self._games: Catalog | None = None

    @cached_property
    def sample_games(self):
        return catalog(SAMPLE)

    def read_originals(self) -> Catalog:
        if self._originals is not None:
            return self._originals
        root = self.original
        try:
            mode = root.stat().st_mode
        except FileNotFoundError, NotADirectoryError:
            return self.sample_games
        if S_ISDIR(mode) and not any(root.iterdir()):
            return self.sample_games
        self._originals = catalog(root)
        return self._originals

    def check_location(self):
        directory = self.directory.resolve()
        if directory != self.directory:
            raise PickError("The folder for added games has moved. Check the Library location.")
        if directory.is_relative_to(SAMPLE.parents[1]):
            raise PickError("Choose a folder for added games outside the Team Scouter repository.")
        for protected in (self.original, SAMPLE):
            if directory.is_relative_to(protected) or protected.is_relative_to(directory):
                raise PickError("Choose a separate folder for added games.")

    def read_games(self) -> Catalog:
        originals = self.read_originals()
        games = Catalog(originals.entries.copy(), originals.unreadable.copy())
        retry_read = self._originals is None
        try:
            folders = sorted(self.directory.iterdir())
        except FileNotFoundError:
            # No game has been added yet. Any other error, such as a folder above it that can't be searched,
            # means the Library can't be read, not that it is empty.
            folders = []
            retry_read = True
        for folder in folders:
            if not re.fullmatch(r"game-[0-9a-f]{64}", folder.name):
                continue
            try:
                mode = folder.lstat().st_mode
            except FileNotFoundError:
                retry_read = True
                continue
            if not S_ISDIR(mode):
                continue
            stored, retry_folder = read_added_game(folder)
            retry_read = retry_read or retry_folder
            if isinstance(stored, UnreadableGame):
                if stored.id is None or not originals.contains(stored.id):
                    games.unreadable.append(stored)
                if stored.id is None:
                    # A pick can match the folder name even when the saved ID could not be read.
                    games.unreadable_folders[folder.name] = stored.reason
            elif not originals.contains(stored.game.id):
                games.entries[stored.game.id] = stored
        if not retry_read:
            self._games = games
        return games

    def catalog(self, *, refresh: bool = False) -> Catalog:
        with self.lock:
            try:
                self.check_location()
                if refresh:
                    self._games = None
                return self._games or self.read_games()
            except PickError as exc:
                raise HTTPException(503, str(exc)) from None
            except READ_ERRORS:
                raise HTTPException(503, "The Library folders could not be read.") from None

    def check(self, pick: GamePick, *, read_replay: bool) -> tuple[GameCheck, Candidate | None]:
        game = None
        duplicate = False
        copy_problem = None
        warning = None
        can_retry = True
        try:
            matches = candidates(pick)
            listing = self.catalog(refresh=read_replay)
            if len(matches) > 1:
                return GameCheck(
                    readable=False,
                    already_in_library=False,
                    choices=[library_choice(listing, match.entry.game) for match in matches],
                    message="Choose one game from this selection.",
                ), None
            candidate = matches[0]
            game = candidate.entry.game
            choice = library_choice(listing, game)
            game = choice.game
            duplicate = choice.already_in_library
            copy_problem = choice.library_copy_problem
            warning = choice.library_records_missing
            candidate.check_files()
            if read_replay or duplicate:
                validate_replay(candidate.entry)
            return GameCheck(
                readable=True,
                already_in_library=duplicate,
                library_copy_problem=copy_problem,
                library_records_missing=warning,
                game_id=game.id,
                game=game,
                message=ALREADY_IN_LIBRARY if duplicate else "This game is ready to add.",
            ), candidate
        except PickError as exc:
            reason = str(exc)
            can_retry = exc.can_retry
        except PermissionError:
            reason = FOLDER_UNREADABLE
        except READ_ERRORS as exc:
            reason = (
                "The game files could not be read. "
                "Pick the folder the game came in, as it came, or the game file inside it."
            )
            # As for the round records, reading the same files again can help only after an error reading the disk.
            can_retry = isinstance(exc, OSError)
        return GameCheck(
            readable=False,
            already_in_library=duplicate,
            library_copy_problem=copy_problem,
            library_records_missing=warning,
            game_id=game.id if game else None,
            game=game,
            message=reason,
            can_retry=can_retry,
        ), None

    def copy(self, candidate: Candidate):
        game_id = candidate.entry.game.id
        self.check_location()
        self.directory.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=self.directory, prefix=".adding-") as tmp:
            stage = Path(tmp) / "game"
            stage.mkdir()
            candidate.stage(stage)
            validate_replay(catalog(stage).entries[game_id])
            (stage / "game-id").write_text(game_id, encoding="utf-8")
            with self.lock:
                if self.catalog().contains(game_id):
                    return False
                stage.rename(self.directory / folder_name(game_id))
                self._games = None
                return True

    def remove(self, game_id: str):
        with self.lock:
            try:
                self.check_location()
                if self.read_originals().contains(game_id):
                    raise HTTPException(
                        409, "This game comes from the original collection. Only added games can be removed."
                    )
                # The game ID determines one direct child of our storage, even if its contents are unreadable.
                folder = self.directory / folder_name(game_id)
                if not folder.is_dir(follow_symlinks=False):
                    raise HTTPException(404, "Game not found.")
                with TemporaryDirectory(dir=self.directory, prefix=".removing-") as tmp:
                    folder.rename(Path(tmp) / "game")
                    self._games = None
            except PickError as exc:
                raise HTTPException(503, str(exc)) from None
            except READ_ERRORS:
                raise HTTPException(503, "The added game's files could not be removed.") from None


def library_router(library: Library) -> APIRouter:
    router = APIRouter(prefix="/library", tags=["Library"])
    jobs: dict[str, ImportJob] = {}
    finished_jobs: deque[str] = deque()
    jobs_lock = Lock()

    @router.post("/check", operation_id="checkLibraryGame")
    def check_game(pick: GamePick) -> GameCheck:
        return library.check(pick, read_replay=True)[0]

    def add(job_id: str, pick: GamePick):
        def update(status, message, game_id=None, *, can_retry=True):
            with jobs_lock:
                jobs[job_id] = ImportJob(
                    job_id=job_id, status=status, game_id=game_id, message=message, can_retry=can_retry
                )
                if status in ("done", "failed"):
                    finished_jobs.append(job_id)
                    if len(finished_jobs) > FINISHED_JOB_LIMIT:
                        del jobs[finished_jobs.popleft()]

        try:
            if pick.game_id is not None:
                listing = library.catalog(refresh=True)
                existing = listing.entries.get(pick.game_id)
                if existing is not None and existing.game.source == "invented":
                    raise PickError(INVENTED_SAMPLE)
                if listing.contains(pick.game_id) or folder_name(pick.game_id) in listing.unreadable_folders:
                    update("done", ALREADY_IN_LIBRARY, pick.game_id)
                    return
            check, candidate = library.check(pick, read_replay=False)
            if candidate is None:
                update("failed", check.message, check.game_id, can_retry=check.can_retry)
                return
            if check.already_in_library:
                update("done", check.message, check.game_id)
                return
            update("copying", "Copying the game to the Library.", check.game_id)
            copied = library.copy(candidate)
            update("done", "Game added." if copied else ALREADY_IN_LIBRARY, check.game_id)
        except PickError as exc:
            update("failed", str(exc), can_retry=exc.can_retry)
        except HTTPException as exc:
            update("failed", exc.detail)
        except READ_ERRORS:
            update("failed", "The game could not be copied. Check the game files and available disk space.")

    @router.post("/imports", operation_id="addLibraryGame", status_code=202)
    def start(pick: GamePick, background: BackgroundTasks) -> ImportJob:
        with jobs_lock:
            if pick.game_id is not None:
                for job in jobs.values():
                    if job.game_id == pick.game_id and job.status in ("checking", "copying"):
                        return job
            job = ImportJob(job_id=uuid4().hex, status="checking", game_id=pick.game_id, message="Checking the game.")
            jobs[job.job_id] = job
        background.add_task(add, job.job_id, pick)
        return job

    @router.get("/imports/{job_id}", operation_id="getLibraryImport", responses={404: {"model": ErrorResponse}})
    def progress(job_id: str) -> ImportJob:
        with jobs_lock:
            job = jobs.get(job_id)
        if job is None:
            raise HTTPException(404, "This add request could not be found.")
        return job

    @router.delete(
        "/games/{game_id}",
        operation_id="removeLibraryGame",
        status_code=204,
        responses={404: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
    )
    def remove_game(game_id: str) -> None:
        library.remove(game_id)

    return router
