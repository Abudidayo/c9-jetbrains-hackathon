"""Keep what the counts read out of a game, so the next count or question doesn't read it all again.

Everything here depends only on the game's records, never on a question. It is kept beside the read it came from and
goes when that read does, so a replaced game file, which is read again, is counted again too. What is returned is shared
by later questions: make a copy before changing it."""

import weakref
from collections import OrderedDict
from collections.abc import Callable, Hashable, Set
from dataclasses import dataclass, field
from threading import Lock

from ..duels import GameEvidence as DuelEvidence
from ..duels import collect_duel_evidence
from ..feed import RoundData
from ..heatmap import GameHeat, collect_heat_evidence
from ..models import GameDetail
from ..utility import GameEvidence as UtilityEvidence
from ..utility import collect_utility_evidence

# Duels and abilities are kept for each choice of rounds, and a coach can ask about many.
MAX_KEPT = 24


@dataclass
class _Read:
    detail: weakref.ref[GameDetail]
    rounds: tuple[RoundData, ...]
    found: OrderedDict[Hashable, object] = field(default_factory=OrderedDict)


_reads: dict[int, _Read] = {}
_lock = Lock()


def _forget(key: int, gone: weakref.ref) -> None:
    # Another read may have taken the same id by now. No lock, as this can run in the middle of any other line.
    if (read := _reads.get(key)) is not None and read.detail is gone:
        _reads.pop(key, None)


def _found(detail: GameDetail, rounds: dict[int, RoundData]) -> OrderedDict[Hashable, object]:
    key, now = id(detail), tuple(rounds.values())
    read = _reads.get(key)
    if (
        read is None
        or read.detail() is not detail
        or len(read.rounds) != len(now)
        or any(kept is not data for kept, data in zip(read.rounds, now, strict=True))
    ):
        read = _reads[key] = _Read(weakref.ref(detail, lambda gone: _forget(key, gone)), now)
    return read.found


def keep[T](detail: GameDetail, rounds: dict[int, RoundData], what: Hashable, work: Callable[[], T]) -> T:
    """What `work` finds in this read of a game, worked out once. It must not hold on to `detail`, or the read would
    never go. Work that stops, such as at the question's deadline, keeps nothing."""
    with _lock:
        found = _found(detail, rounds)
        if what in found:
            found.move_to_end(what)
            return found[what]
    result = work()
    with _lock:
        found[what] = result
        while len(found) > MAX_KEPT:
            found.popitem(last=False)
    return result


def heat_evidence(detail: GameDetail, rounds: dict[int, RoundData]) -> GameHeat:
    return keep(detail, rounds, "heat", lambda: collect_heat_evidence(detail, rounds))


def duel_evidence(
    detail: GameDetail, rounds: dict[int, RoundData], round_numbers: Set[int], check_time: Callable[[], None]
) -> DuelEvidence:
    numbers = frozenset(round_numbers)
    return keep(
        detail,
        rounds,
        ("duels", numbers),
        lambda: collect_duel_evidence(detail, rounds, round_numbers=numbers, check_time=check_time),
    )


def utility_evidence(
    detail: GameDetail, rounds: dict[int, RoundData], round_numbers: Set[int], check_time: Callable[[], None]
) -> UtilityEvidence:
    numbers = frozenset(round_numbers)
    return keep(
        detail,
        rounds,
        ("utility", numbers),
        lambda: collect_utility_evidence(detail, rounds, round_numbers=numbers, check_time=check_time),
    )
