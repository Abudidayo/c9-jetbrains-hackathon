"""The catalog and corrected replay a question can read."""

from collections.abc import Callable, Mapping, Sequence
from typing import Protocol

from ..catalog import SAMPLE, Catalog, Entry, catalog
from ..feed import RoundData
from ..library import ReplayReadFallback, copy_version, read_version, validate_timelines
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
    try:
        detail, rounds = read_version(copy_version(entry))
    except ReplayReadFallback as fallback:
        detail, rounds = fallback.replay
    # Added copies, including the fallback, have passed the timeline checks in the replay reader.
    if not entry.game.added:
        validate_timelines(entry, rounds)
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
