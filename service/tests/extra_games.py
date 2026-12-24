"""The invented games behind the extra questions of `time_little_homie.py`: the full match, a library of games, and the
full match with records missing or damaged in ways the review rounds asked about. No match data is read."""

from collections.abc import Callable
from dataclasses import replace
from functools import cache
from pathlib import Path
from tempfile import TemporaryDirectory

from invented_library import OPEN, write_library
from test_harness_find import EditedRound

from scouter.catalog import Catalog, catalog, sample_catalog
from scouter.harness.source import CatalogGameSource, read_entry
from scouter.models import Kill
from scouter.round_clock import round_clock

MATCH = "showmatch.1.ascent"
# Every game is read once, except for the questions that time how the app reads them.
read_once = cache(read_entry)


@cache
def _library() -> tuple[TemporaryDirectory, Catalog]:
    folder = TemporaryDirectory(prefix="invented-library-")
    return folder, catalog(write_library(Path(folder.name)))


def damaged(change: Callable) -> CatalogGameSource:
    """The full match, with its record changed by `change(detail, rounds)`."""

    @cache
    def changed():
        detail, rounds = CatalogGameSource(sample_catalog(), read_once).read_game(MATCH)
        return change(detail, dict(rounds))

    return CatalogGameSource(sample_catalog(), lambda entry: changed() if entry.game.id == MATCH else read_once(entry))


def _first_kill(info, player: str, **update):
    """The round with the weapon of the player's first kill changed."""

    def edit(timeline):
        events = list(timeline.events)
        at = next(i for i, event in enumerate(events) if isinstance(event, Kill) and event.killer_id == player)
        events[at] = events[at].model_copy(update=update)
        return timeline.model_copy(update={"events": events})

    return EditedRound(info, edit)


def operator_kills(detail, rounds):
    """On attack, Kite and Quill each get an Operator kill, and one of Marlo's kills has no weapon recorded."""
    operator = {"weapon": "Operator", "weapon_unknown": None}
    unknown = {"weapon": None, "weapon_unknown": "a kill did not record its weapon"}
    for number, player, update in ((6, "kite", operator), (3, "quill", operator), (4, "marlo", unknown)):
        rounds[number] = _first_kill(rounds[number], player, **update)
    return detail, rounds


def operator_held(detail, rounds):
    """Kite has an Operator in round 6, and what Marlo carried in round 8 was not recorded."""
    for number, player, guns in ((6, "kite", ["Operator"]), (8, "marlo", None)):
        info = rounds[number]
        team = info.economy["blue"]
        update = {"guns": guns, "known_guns": guns or []}
        players = [item.model_copy(update=update) if item.player_id == player else item for item in team["players"]]
        rounds[number] = replace(info, economy=info.economy | {"blue": team | {"players": players}})
    return detail, rounds


def times_unusable(detail, rounds):
    """The times of round 7 can't be used, so its buy is left out of what the model is told."""
    summaries = list(detail.rounds)
    record = summaries[6]
    events = rounds[7].timeline(MATCH, every_player=True).events
    clock = round_clock(record.started_at, None, record.ended_at, events, times_unusable=True)
    summaries[6] = record.model_copy(update={"clock": clock})
    rounds[7] = replace(rounds[7], times_unusable=True)
    return detail.model_copy(update={"rounds": summaries}), rounds


@cache
def game(name: str) -> tuple[CatalogGameSource, str, str]:
    """The source, the open game and the coach's team that a question's `game` stands for."""
    match name:
        case "sample":
            return CatalogGameSource(sample_catalog(), read_once), MATCH, "blue"
        case "sample-sentinels":
            return CatalogGameSource(sample_catalog(), read_once), MATCH, "sentinels"
        case "library":
            return CatalogGameSource(_library()[1], read_once), OPEN, "100-thieves"
        case "library-app":
            return CatalogGameSource(_library()[1]), OPEN, "100-thieves"
        case "damaged-kills":
            return damaged(operator_kills), MATCH, "blue"
        case "damaged-held":
            return damaged(operator_held), MATCH, "blue"
        case "damaged-times":
            return damaged(times_unusable), MATCH, "blue"
    raise ValueError(f"No invented game is called {name!r}.")
