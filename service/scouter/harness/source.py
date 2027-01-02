"""The catalog and corrected replay a question can read."""

from collections.abc import Callable, Mapping, Sequence
from dataclasses import replace
from functools import lru_cache
from typing import Protocol

from ..catalog import SAMPLE, Catalog, Entry, catalog
from ..feed import InvalidRounds, RoundData
from ..library import (
    UNFINISHED,
    CopyVersion,
    PickError,
    ReplayReadFallback,
    copy_version,
    read_playable_game,
    read_version,
    validate_rounds,
)
from ..models import GameDetail, UnreadableGame

type GameReplay = tuple[GameDetail, dict[int, RoundData]]
type EntryReader = Callable[[Entry], GameReplay]


class GameSource(Protocol):
    @property
    def entries(self) -> Mapping[str, Entry]: ...

    @property
    def unreadable(self) -> Sequence[UnreadableGame]: ...

    def read_game(self, game_id: str) -> GameReplay: ...


def read_entry(entry: Entry) -> GameReplay:
    version = copy_version(entry)
    if not entry.game.added:
        return read_original(version)
    # Added copies, including the fallback, have passed the timeline checks in the replay reader.
    try:
        return read_version(version)
    except ReplayReadFallback as fallback:
        return fallback.replay


# Two, so that a look at another game, such as for an agent we played there, doesn't drop the open one.
@lru_cache(maxsize=2)
def read_original(version: CopyVersion) -> GameReplay:
    """An original game read through the Library's add checks, as the replay reader reads an added copy, so a game that
    is unfinished, misses rounds or records a round's result twice says so. A game that fails the checks on its rounds
    is read again without them, as an added copy is, and keeps the rounds it has. The ability file is read as Review
    reads it."""
    entry = version.entry
    if version.supplement is None and entry.supplement is not None:
        entry = replace(entry, supplement=None)
    if not entry.finished:
        detail, rounds = read_playable_game(entry)
        return detail.with_rounds_problem(UNFINISHED), rounds
    try:
        detail, rounds = read_playable_game(entry, check_rounds=True)
        validate_rounds(entry, rounds)
    except InvalidRounds as exc:
        detail, rounds = read_playable_game(entry)
        return detail.with_rounds_problem(str(exc)), rounds
    except PickError as exc:
        return detail.with_rounds_problem(str(exc)), rounds
    return detail, rounds


class CatalogGameSource:
    def __init__(self, listing: Catalog, reader: EntryReader = read_entry):
        self._listing = listing
        self._reader = reader

    @property
    def entries(self) -> Mapping[str, Entry]:
        return self._listing.entries

    @property
    def unreadable(self) -> Sequence[UnreadableGame]:
        return self._listing.unreadable

    def read_game(self, game_id: str) -> GameReplay:
        return self._reader(self.entries[game_id])


def sample_source() -> CatalogGameSource:
    return CatalogGameSource(catalog(SAMPLE))
