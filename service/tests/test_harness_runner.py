from dataclasses import replace
from threading import Event
from time import monotonic

import pytest

from scouter.catalog import Catalog
from scouter.harness import source
from scouter.harness.reference import MapAreas
from scouter.harness.runner import MAX_TOOL_CALLS, QUESTION_SECONDS, LimitReached, ToolRunner
from scouter.library import ReplayReadFallback
from scouter.places import PLACE_RADIUS, places_for_map

GAME_ID = "practice.1.ascent"


class Clock:
    now = 100.0

    def __call__(self):
        return self.now


def test_runner_refuses_unknown_tool_and_game_set():
    runner = ToolRunner(source.sample_source(), GAME_ID, "blue")
    with pytest.raises(ValueError, match="Unknown tool"):
        runner.run("read_game", game_id=GAME_ID)
    with pytest.raises(ValueError, match="Unknown game set"):
        runner.run("find_rounds", game_set="G99", team="blue")
    assert runner.results == ()
    assert runner.run("find_games").name == "G1"


def test_call_limit_carries_completed_results():
    runner = ToolRunner(source.sample_source(), GAME_ID, "blue", clock=Clock())
    results = tuple(runner.run("map_areas", map="Ascent") for _ in range(MAX_TOOL_CALLS))
    with pytest.raises(LimitReached, match="call limit") as error:
        runner.run("find_games")
    assert error.value.results == results


def test_time_limit_carries_completed_results_at_deadline():
    clock = Clock()
    runner = ToolRunner(source.sample_source(), GAME_ID, "blue", clock=clock)
    games = runner.run("find_games")
    clock.now += QUESTION_SECONDS
    with pytest.raises(LimitReached, match="ran out of time") as error:
        runner.run("map_areas", map="Ascent")
    assert error.value.results == (games,)


def test_time_limit_after_a_tool_keeps_its_result():
    times = iter([100.0, 100.0, 100.0, 100.0 + QUESTION_SECONDS])
    runner = ToolRunner(source.sample_source(), GAME_ID, "blue", clock=lambda: next(times))
    with pytest.raises(LimitReached, match="ran out of time") as error:
        runner.run("map_areas", map="Ascent")
    (areas,) = error.value.results
    assert isinstance(areas, MapAreas) and areas.names


def test_time_limit_during_a_read_keeps_only_completed_results():
    clock = Clock()
    sample = source.sample_source()

    def slow_read(entry):
        replay = sample.read_game(entry.game.id)
        clock.now += QUESTION_SECONDS
        return replay

    listing = Catalog(dict(sample.entries), [])
    runner = ToolRunner(source.CatalogGameSource(listing, slow_read), GAME_ID, "blue", clock=clock)
    areas = runner.run("map_areas", map="Ascent")
    with pytest.raises(LimitReached) as error:
        runner.run("find_games")
    assert error.value.results == runner.results == (areas,)


def test_time_limit_does_not_wait_for_a_blocked_read():
    sample = source.sample_source()
    release = Event()

    def blocked_read(entry):
        release.wait(5)
        return sample.read_game(entry.game.id)

    listing = Catalog(dict(sample.entries), [])
    runner = ToolRunner(source.CatalogGameSource(listing, blocked_read), GAME_ID, "blue", seconds=0.5)
    started = monotonic()
    try:
        with pytest.raises(LimitReached, match="ran out of time") as error:
            runner.run("find_games")
    finally:
        release.set()
    assert monotonic() - started < 3
    assert error.value.results == ()


def test_map_areas_names_and_nearest_fallback():
    runner = ToolRunner(source.sample_source(), GAME_ID, "blue")
    places = places_for_map("Ascent")
    all_places = runner.run("map_areas", map="Ascent")
    assert isinstance(all_places, MapAreas)
    assert all_places.names == list(dict.fromkeys(place.name for place in places))
    place = next(place for place in places if place.name == "B Main")
    box = {"x_min": place.x - 1, "y_min": place.y - 1, "x_max": place.x + 1, "y_max": place.y + 1}
    assert runner.run("map_areas", map="Ascent", box=box).names == ["B Main"]
    offset = (place.x + 1, place.y, place.x + 2, place.y + 1)
    assert not any(offset[0] <= p.x <= offset[2] and offset[1] <= p.y <= offset[3] for p in places)
    assert runner.run("map_areas", map="Ascent", box=offset).names == ["B Main"]
    far = max(p.x for p in places) + PLACE_RADIUS * 2
    elsewhere = runner.run("map_areas", map="Ascent", box=(far, 0, far + 1, 1))
    assert not elsewhere.names and "No named place is near" in elsewhere.reason
    unknown = runner.run("map_areas", map="Invented map")
    assert not unknown.names and "no recorded named places" in unknown.reason


def test_source_respects_catalog_and_reuses_validated_fallback(monkeypatch):
    sample = source.sample_source()
    with pytest.raises(KeyError):
        sample.read_game("not-in-the-library")

    entry = sample.entries[GAME_ID]
    detail, rounds = sample.read_game(GAME_ID)
    added_entry = replace(entry, game=entry.game.model_copy(update={"added": True}))

    def fallback(version):
        assert version.entry is added_entry
        raise ReplayReadFallback(detail, rounds)

    monkeypatch.setattr(source, "read_version", fallback)
    assert source.read_entry(added_entry) == (detail, rounds)
