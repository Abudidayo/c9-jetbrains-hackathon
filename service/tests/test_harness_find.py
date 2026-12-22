import errno
import json
from copy import deepcopy
from dataclasses import replace
from datetime import UTC, date, datetime

import pytest

from scouter.catalog import Catalog
from scouter.economy import economy
from scouter.feed import record_roster, records
from scouter.harness.results import Coverage, GameSet, RoundMention, RoundSet, Sample
from scouter.harness.runner import ToolRunner
from scouter.harness.source import CatalogGameSource, read_entry, sample_source
from scouter.harness.tool_list import ToolList
from scouter.library import ABILITIES_UNREADABLE, ROUNDS_UNREADABLE, UNFINISHED, library_choice
from scouter.models import Cast, Kill, Position, ReplayPlayer, RoundRef, Spike, UnreadableGame
from scouter.places import places_for_map
from scouter.utility import collect_utility_evidence

GAME_ID = "practice.1.ascent"


class EditedRound:
    """An invented round whose timeline is changed by `edit`, for cases the sample does not have."""

    def __init__(self, data, edit):
        self._data, self._edit = data, edit

    def __getattr__(self, name):
        return getattr(self._data, name)

    def timeline(self, game_id, **options):
        return self._edit(self._data.timeline(game_id, **options))


def variant_runner(detail, rounds, unreadable=()):
    source = sample_source()
    listing = Catalog(dict(source.entries), list(unreadable))
    return ToolRunner(CatalogGameSource(listing, lambda _: (detail, rounds)), GAME_ID, "blue")


@pytest.fixture
def runner():
    return ToolRunner(sample_source(), GAME_ID, "blue")


def test_find_tools_return_named_evidence(runner):
    coverage = runner.run("check_coverage", team="Cloud9")
    games = runner.run("find_games", team="blue", opponent="TEAM LIQUID", map="  ascent ", date_from="2026-01-01")
    rounds = runner.run("find_rounds", game_set=games.name, team="blue", side="defense", buy_level="eco")
    pistol = runner.run("find_rounds", game_set=games.name, team="blue", pistol=True)
    assert isinstance(coverage, Coverage)
    assert isinstance(games, GameSet)
    assert isinstance(rounds, RoundSet)
    assert (coverage.name, games.name, rounds.name, pistol.name) == ("V1", "G1", "R1", "R2")
    (game,) = games.games
    assert game.label.game_id == GAME_ID
    assert game.label.source == "invented"
    assert (game.label.team_one, game.label.team_two, game.label.map, game.label.date) == (
        "Cloud9",
        "Team Liquid",
        "Ascent",
        date(2026, 1, 1),
    )
    assert [(p.player_id, p.player_name, p.team_id, p.agent) for p in game.players] == [
        ("kite", "Kite", "blue", "Jett"),
        ("fern", "Fern", "red", "Sage"),
    ]
    assert games.sample.game_ids == [GAME_ID]
    assert games.sample.game_count == 1
    assert games.unavailable_games == []
    assert games.sample.rounds == game.rounds
    assert games.sample.round_count == 2
    assert rounds.definition == "Cloud9 on defense, eco rounds"
    both = runner.run("find_rounds", game_set=games.name, team="blue", side="attack", buy_level="pistol", pistol=True)
    assert both.definition == "Cloud9 on attack, pistol rounds"
    assert rounds.game_set == "G1"
    assert rounds.rounds == rounds.sample.rounds == [RoundRef(game_id=GAME_ID, round_number=2)]
    assert [r.round_number for r in pistol.rounds] == [1]
    mention = RoundMention(game_id=GAME_ID, round_number=2)
    assert mention.seconds is None and "seconds" in mention.missing


def test_game_order_and_sample_round_deduplication():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    entry = source.entries[GAME_ID]
    games = [
        detail.game,
        detail.game.model_copy(update={"id": "later", "started_at": datetime(2026, 2, 1, tzinfo=UTC)}),
        detail.game.model_copy(update={"id": "earlier", "started_at": datetime(2025, 12, 1, tzinfo=UTC)}),
        detail.game.model_copy(update={"id": "undated", "started_at": None}),
    ]
    listing = Catalog({game.id: replace(entry, game=game) for game in reversed(games)}, [])
    runner = ToolRunner(
        CatalogGameSource(listing, lambda e: (detail.model_copy(update={"game": e.game}), data)), GAME_ID, "blue"
    )
    result = runner.run("find_games")
    assert [row.label.game_id for row in result.games] == [GAME_ID, "later", "earlier", "undated"]
    assert result.sample.round_count == 8
    assert result.sample.game_count == 4
    assert (
        Sample(rounds=[*reversed(result.sample.rounds), result.sample.rounds[0]], game_ids=result.sample.game_ids)
        == result.sample
    )
    dated = runner.run("find_games", date_to="2026-01-01")
    assert [row.label.game_id for row in dated.games] == [GAME_ID, "earlier"]
    assert [(game.label.game_id, game.reason) for game in dated.unavailable_games] == [("undated", "date not recorded")]


@pytest.mark.parametrize("tool", ["find_games", "check_coverage"])
def test_find_tools_can_scope_to_one_game(tool):
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    entry = source.entries[GAME_ID]
    other = replace(entry, game=entry.game.model_copy(update={"id": "other-invented-ascent"}))
    broken = UnreadableGame(id="broken", reason="Invented read failure")
    listing = Catalog({GAME_ID: entry, other.game.id: other}, [broken])
    runner = ToolRunner(
        CatalogGameSource(listing, lambda e: (detail.model_copy(update={"game": e.game}), data)), GAME_ID, "blue"
    )
    filters = {"team": "blue"} if tool == "check_coverage" else {}
    result = runner.run(tool, game_id=GAME_ID, **filters)
    assert result.sample.game_ids == [GAME_ID]
    assert result.sample.round_count == 2
    assert result.unavailable_games == []
    assert runner.run(tool, game_id=GAME_ID, map="Bind", **filters).games == []
    unreadable = runner.run(tool, game_id=broken.id, **filters)
    assert unreadable.games == []
    assert [(g.label.game_id, g.reason) for g in unreadable.unavailable_games] == [(broken.id, broken.reason)]
    with pytest.raises(ValueError, match="The library has no game 'unknown'"):
        runner.run(tool, game_id="unknown", **filters)


@pytest.mark.parametrize("team", ["blue", "red"])
def test_buy_levels_agree_with_economy_for_both_teams(runner, team):
    detail, rounds = runner.source.read_game(GAME_ID)
    panel = economy(detail, team_id=team, rounds=rounds)
    games = runner.run("find_games")
    for kind in panel.kinds:
        result = runner.run("find_rounds", game_set=games.name, team=team, buy_level=kind)
        assert [r.round_number for r in result.rounds] == [buy.round_number for buy in panel.buys if buy.kind == kind]
    non_pistol = runner.run("find_rounds", game_set=games.name, team=team, pistol=False)
    assert [r.round_number for r in non_pistol.rounds] == [
        buy.round_number for buy in panel.buys if buy.kind != "pistol"
    ]


def test_missing_loadout_is_excluded_and_does_not_change_pistol_rule():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    variant = detail.model_copy(deep=True)
    for record in variant.rounds:
        next(team for team in record.teams if team.team_id == "blue").loadout_value = None
    runner = ToolRunner(
        CatalogGameSource(Catalog(dict(source.entries), []), lambda _: (variant, data)), GAME_ID, "blue"
    )
    games = runner.run("find_games")
    eco = runner.run("find_rounds", game_set=games.name, team="blue", buy_level="eco")
    assert eco.rounds == []
    assert [(r.round_number, r.reason) for r in eco.excluded_rounds] == [
        (1, "different buy level"),
        (2, "buy level not recorded"),
    ]
    pistol = runner.run("find_rounds", game_set=games.name, team="blue", pistol=True)
    assert [r.round_number for r in pistol.rounds] == [1]
    non_pistol = runner.run("find_rounds", game_set=games.name, team="blue", pistol=False)
    assert [r.round_number for r in non_pistol.rounds] == [2]
    assert [(r.round_number, r.reason) for r in non_pistol.excluded_rounds] == [(1, "pistol round")]
    coverage = runner.run("check_coverage", team="blue")
    assert (coverage.loadout_value.count, coverage.loadout_value.out_of) == (0, 2)


@pytest.mark.parametrize(("side", "recorded"), [("attack", "attacker"), ("defense", "defender")])
@pytest.mark.parametrize("team", ["blue", "red"])
def test_sides_agree_with_recorded_round_sides(runner, side, recorded, team):
    detail, _ = runner.source.read_game(GAME_ID)
    games = runner.run("find_games")
    filtered = runner.run("find_rounds", game_set=games.name, team=team, side=side)
    expected = [r.number for r in detail.rounds if any(t.team_id == team and t.side == recorded for t in r.teams)]
    assert [r.round_number for r in filtered.rounds] == expected
    coverage = runner.run("check_coverage", team=team, side=side)
    assert coverage.sample.rounds == filtered.rounds


def test_find_games_by_side_picks_games_and_find_rounds_picks_rounds(runner):
    games = runner.run("find_games", team="blue", side="defense")
    (game,) = games.games
    # A side picks the games; the game set keeps all their rounds, so a round set always says its own side.
    assert [r.round_number for r in game.rounds] == [r.round_number for r in games.sample.rounds] == [1, 2]
    rounds = runner.run("find_rounds", game_set=games.name, team="blue", side="defense")
    assert [r.round_number for r in rounds.rounds] == [2]
    assert rounds.definition.endswith("on defense")


@pytest.mark.parametrize(
    ("sides", "matches", "game_problems"),
    [
        ([None, None], False, ["side not recorded"]),
        (["attacker", "attacker"], False, []),
        ([None, "defender"], True, []),
    ],
)
def test_find_games_by_side_handles_missing_and_different_sides(sides, matches, game_problems):
    detail, data = sample_source().read_game(GAME_ID)
    detail = detail.model_copy(deep=True)  # The read is cached, so change a copy.
    for record, side in zip(detail.rounds, sides, strict=True):
        next(team for team in record.teams if team.team_id == "blue").side = side
    result = variant_runner(detail, data).run("find_games", team="blue", side="defense")
    assert [g.label.game_id for g in result.games] == ([GAME_ID] if matches else [])
    assert [(g.label.game_id, g.reason) for g in result.unavailable_games] == [
        (GAME_ID, reason) for reason in game_problems
    ]


def test_a_team_id_both_teams_share_is_ambiguous_in_every_find_tool():
    source = sample_source()
    entry = source.entries[GAME_ID]
    detail, data = source.read_game(GAME_ID)
    blue, red = entry.game.teams
    game = entry.game.model_copy(update={"teams": [blue, red.model_copy(update={"id": blue.id})]})
    variant = detail.model_copy(update={"game": game, "rounds": [r.summary(game, None) for r in data.values()]})
    listing = Catalog({GAME_ID: replace(entry, game=game)}, [])
    runner = ToolRunner(CatalogGameSource(listing, lambda _: (variant, data)), GAME_ID, "blue")
    for side in (None, "defense"):
        games = runner.run("find_games", team="blue", side=side)
        assert games.games == []
        assert [(g.label.game_id, g.reason) for g in games.unavailable_games] == [(GAME_ID, "team is ambiguous")]
    every_game = runner.run("find_games")
    rounds = runner.run("find_rounds", game_set=every_game.name, team="blue")
    assert {r.reason for r in rounds.excluded_rounds} == {"team is ambiguous"}
    coverage = runner.run("check_coverage", team="blue")
    assert [g.reason for g in coverage.unavailable_games] == ["team is ambiguous"]
    opponent = runner.run("find_games", opponent="blue")
    assert opponent.games == []
    assert [(g.label.game_id, g.reason) for g in opponent.unavailable_games] == [(GAME_ID, "opponent is ambiguous")]
    # The records place players by team id, so an agent can't rule out either team.
    for tool in ("find_games", "check_coverage"):
        sage = runner.run(tool, team="blue", agents=["Sage"])
        assert [(g.label.game_id, g.reason) for g in sage.unavailable_games] == [(GAME_ID, "team is ambiguous")]


def with_team_id_changed(feed, old, new):
    """The invented feed records with this team's id replaced in every report and result."""
    for envelope in feed:
        for event in envelope["events"]:
            for key in ("seriesState", "seriesStateDelta"):
                for game in event.get(key, {}).get("games", []):
                    results = [team for segment in game.get("segments", []) for team in segment.get("teams", [])]
                    for team in [*game.get("teams", []), *results]:
                        if team["id"] == old:
                            team["id"] = new
    return feed


def test_an_agent_search_cannot_tell_whose_agents_are_whose_when_the_teams_share_an_id(monkeypatch):
    original = sample_source().entries[GAME_ID]
    use_feed(monkeypatch, with_team_id_changed(list(records(original.feed)), "red", "blue"))
    blue, red = original.game.teams
    # No score is recorded, so the game reads without a problem. A stage of its own keeps this invented game's reads
    # apart from the sample's in the read caches.
    teams = [blue.model_copy(update={"rounds_won": None}), red.model_copy(update={"id": "blue", "rounds_won": None})]
    game = original.game.model_copy(update={"teams": teams, "stage": "Invented: both teams' reports give blue"})
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: replace(original, game=game)}, [])), GAME_ID, "blue")
    # Kite played Jett and Fern played Sage, for different teams, and no player played Omen.
    for agents in (["Jett", "Sage"], ["Omen"]):
        for team in ({}, {"team": "blue"}):
            result = runner.run("find_games", agents=agents, **team)
            assert (result.games, [(g.label.game_id, g.reason) for g in result.unavailable_games]) == (
                [],
                [(GAME_ID, "team is ambiguous")],
            )


def test_a_team_id_is_matched_as_given_before_the_spaces_around_it_are_trimmed():
    source = sample_source()
    entry = source.entries[GAME_ID]
    detail, data = source.read_game(GAME_ID)
    blue, red = entry.game.teams
    academy = blue.model_copy(update={"id": " blue ", "name": "Invented Academy"})
    other = entry.game.model_copy(update={"id": "invented-academy-game", "teams": [academy, red]})
    listing = Catalog({GAME_ID: entry, other.id: replace(entry, game=other)}, [])
    runner = ToolRunner(CatalogGameSource(listing, lambda _: (detail, data)), GAME_ID, "blue")
    for selector, game_id in ((" blue ", other.id), ("blue", GAME_ID), ("  blue", GAME_ID)):
        assert [row.label.game_id for row in runner.run("find_games", team=selector).games] == [game_id]


@pytest.mark.parametrize("other_id", ["red", ""], ids=["another id", "no id"])
def test_a_definition_names_the_team_by_id_when_another_team_has_its_name(other_id):
    source = sample_source()
    entry = source.entries[GAME_ID]
    detail, data = source.read_game(GAME_ID)
    blue, red = entry.game.teams
    game = entry.game.model_copy(update={"teams": [blue, red.model_copy(update={"id": other_id, "name": blue.name})]})
    listing = Catalog({GAME_ID: replace(entry, game=game)}, [])
    runner = ToolRunner(CatalogGameSource(listing, lambda _: (detail, data)), GAME_ID, "blue")
    games = runner.run("find_games")
    # Asking for "Cloud9" would find the team without an id too, so the definition needs blue's id. That team has no id
    # to be asked for by.
    for team in ("blue", other_id) if other_id else ("blue",):
        rounds = runner.run("find_rounds", game_set=games.name, team=team, pistol=True)
        coverage = runner.run("check_coverage", team=team)
        assert (rounds.definition, coverage.definition) == (f"Cloud9 (id {team}), pistol rounds", f"Cloud9 (id {team})")


def test_find_games_by_side_requires_a_team(runner):
    with pytest.raises(ValueError, match="A side needs a team: say whose side it is."):
        runner.run("find_games", side="defense")


def test_find_games_by_side_reports_missing_round_records():
    detail, data = sample_source().read_game(GAME_ID)
    runner = variant_runner(detail.model_copy(update={"rounds": None}), data)
    result = runner.run("find_games", team="blue", side="defense")
    assert result.games == []
    assert [(g.label.game_id, g.reason) for g in result.unavailable_games] == [
        (GAME_ID, "No round records were available for this game.")
    ]


def test_round_winner_and_end_reason(runner):
    games = runner.run("find_games")
    opponent_win = runner.run(
        "find_rounds", game_set=games.name, team="blue", winner="opponent", end_reason="Elimination"
    )
    assert [r.round_number for r in opponent_win.rounds] == [2]
    team_win = runner.run("find_rounds", game_set=games.name, team="blue", winner="team", end_reason="explosion")
    assert [r.round_number for r in team_win.rounds] == [1]


@pytest.mark.parametrize(
    "place,end_reason,ended,reason",
    [
        ("A Tree", "explosion", True, None),
        ("B Site", "explosion", True, "different plant site"),
        (False, "elimination", True, "no plant"),
        (None, "explosion", True, "no position was recorded for the player who planted"),
        (False, "explosion", True, "spike plant not recorded"),
        (False, None, False, "round end not recorded"),
    ],
)
def test_round_filter_reads_the_plant_site(place, end_reason, ended, reason):
    detail, data = sample_source().read_game(GAME_ID)
    detail.rounds[0] = detail.rounds[0].model_copy(update={"end_reason": end_reason})
    info = replace(data[1], ended=ended)
    position = None
    if place:
        callout = next(callout for callout in places_for_map("Ascent") if callout.name == place)
        position = Position(x=callout.x, y=callout.y)
    events = (
        []
        if place is False
        else [
            Spike(
                action="player-completed-plantBomb",
                at=info.started_at,
                time_recorded=True,
                player_id="kite",
                actor_position=position,
            )
        ]
    )
    data = {**data, 1: EditedRound(info, lambda timeline: timeline.model_copy(update={"events": events}))}
    runner = variant_runner(detail, data)
    games = runner.run("find_games")
    filters = dict(game_set=games.name, team="blue", plant_site="A Site")
    result = runner.run("find_rounds", **filters)
    if reason is None:
        assert [ref.round_number for ref in result.rounds] == [1]
    else:
        assert result.rounds == []
        assert result.excluded_rounds[0].reason == reason
    if place is None:
        # A filter that rules the round out takes precedence over an unknown site.
        lost = runner.run("find_rounds", **filters, winner="opponent")
        assert lost.excluded_rounds[0].reason == "different winner"


def test_plant_site_filter_offers_only_the_open_maps_sites(runner):
    games = runner.run("find_games")
    with pytest.raises(ValueError, match=r"Choose a plant site on Ascent: A Site, B Site\."):
        runner.run("find_rounds", game_set=games.name, team="blue", plant_site="A Tree")
    tools = ToolList(games.games[0], "blue", {"blue": "Cloud9"})
    find_rounds = next(schema["function"] for schema in tools.schemas() if schema["function"]["name"] == "find_rounds")
    assert find_rounds["parameters"]["properties"]["plant_site"]["enum"] == ["A Site", "B Site"]
    assert tools.parse("find_rounds", '{"team":"Cloud9","plant_site":"B Site"}')["plant_site"] == "B Site"


@pytest.mark.parametrize(
    ("recorded", "asked", "reason"),
    [
        ("SpikeExploded", "explosion", None),
        ("BOMB_DETONATED", "Spike exploded", None),
        ("Elimination", "explosion", "different end reason"),
        ("Exploit", "exploit", None),
        ("Exploit", "explosion", "end reason not recognised"),
        (" ", "explosion", "end reason not recorded"),
    ],
)
def test_end_reasons_are_read_as_the_replay_reads_them(recorded, asked, reason):
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    variant = detail.model_copy(deep=True)
    variant.rounds[0].end_reason = recorded
    runner = variant_runner(variant, data)
    games = runner.run("find_games")
    result = runner.run("find_rounds", game_set=games.name, team="blue", end_reason=asked)
    assert {r.round_number: r.reason for r in result.excluded_rounds}.get(1) == reason
    assert (1 in [r.round_number for r in result.rounds]) == (reason is None)


def test_rounds_of_a_team_not_in_the_game_are_left_out(runner):
    games = runner.run("find_games")
    result = runner.run("find_rounds", game_set=games.name, team="Invented Team")
    assert result.rounds == [] and result.sample.game_count == 0
    assert {r.reason for r in result.excluded_rounds} == {"team not found in this game"}
    assert len(result.excluded_rounds) == games.sample.round_count


def test_unusable_round_times_keep_the_round():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    runner = variant_runner(detail, {**data, 2: replace(data[2], times_unusable=True)})
    games = runner.run("find_games")
    rounds = runner.run("find_rounds", game_set=games.name, team="blue", buy_level="eco")
    coverage = runner.run("check_coverage", team="blue")
    # Buy level reads the round's record, as Economy does, so the round still counts.
    expected = [buy.round_number for buy in economy(detail, team_id="blue", rounds=data).buys if buy.kind == "eco"]
    assert [r.round_number for r in rounds.rounds] == expected == [2]
    # Coverage says what the rounds record; the Count tools leave such rounds out where their panels do.
    rows = [coverage.kills, coverage.positions, coverage.loadout_value]
    assert [(row.count, row.out_of, row.left_out) for row in rows] == [(1, 2, []), (2, 2, []), (2, 2, [])]


def test_a_round_without_a_start_leaves_out_only_its_events():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    runner = variant_runner(detail, {**data, 2: replace(data[2], started_at=None)})
    coverage = runner.run("check_coverage", team="blue")
    assert (coverage.kills.count, coverage.kills.out_of) == (0, 1)
    assert [(r.round_number, r.reason) for r in coverage.kills.left_out] == [(2, "round start not recorded")]
    assert (coverage.ability_casts.count, coverage.ability_casts.out_of) == (1, 1)
    assert (coverage.positions.count, coverage.positions.out_of, coverage.positions.left_out) == (2, 2, [])
    assert (coverage.loadout_value.count, coverage.loadout_value.out_of) == (2, 2)


def test_a_round_whose_end_was_not_recorded_leaves_out_what_it_does_not_show():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    runner = variant_runner(detail, {**data, 2: replace(data[2], ended=False)})
    coverage = runner.run("check_coverage", team="blue")
    # Round 2's kill still counts. What the round does not show may have come after its records stop.
    assert (coverage.kills.count, coverage.kills.out_of, coverage.kills.left_out) == (1, 2, [])
    for row in (coverage.ability_casts, coverage.caster_positions, coverage.spike_plant):
        assert (row.count, row.out_of) == (1, 1)
        assert [(r.round_number, r.reason) for r in row.left_out] == [(2, "round end not recorded")]


def with_round_two_ended_early(feed):
    """The invented feed records with round 2's end also reported early, before the round's kill."""
    early = deepcopy(feed[-1])
    early["occurredAt"] = "2026-01-01T12:01:44Z"
    feed.insert(-2, early)
    return feed


def test_a_round_whose_end_was_reported_again_leaves_out_what_it_does_not_show(monkeypatch):
    original = sample_source().entries[GAME_ID]
    use_feed(monkeypatch, with_round_two_ended_early(list(records(original.feed))))
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    entry = replace(original, game=original.game.model_copy(update={"stage": "Invented: round 2's end reported again"}))
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    coverage = runner.run("check_coverage", team="blue")
    problem = "The file ends the same round more than once."
    assert [(g.label.game_id, g.reason) for g in coverage.unavailable_games] == [(GAME_ID, problem)]
    # The round keeps its first end, so the kill reported between its two ends may have belonged to it.
    assert (coverage.kills.count, coverage.kills.out_of) == (0, 1)
    assert [(r.round_number, r.reason) for r in coverage.kills.left_out] == [(2, "round end recorded more than once")]


def test_a_round_end_reported_again_and_then_undone_is_not_in_doubt(monkeypatch):
    original = sample_source().entries[GAME_ID]
    feed = with_round_two_ended_early(list(records(original.feed)))
    # Round 2's end is undone after its second report, which brings back the kill between them, and reported again.
    undo, end = deepcopy(feed[-1]), deepcopy(feed[-1])
    undo["occurredAt"], end["occurredAt"] = "2026-01-01T12:01:52Z", "2026-01-01T12:01:54Z"
    undo["events"][0]["type"] = "game-!ended-round"
    del undo["events"][0]["seriesState"]
    use_feed(monkeypatch, [*feed, undo, end])
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = "Invented: round 2's end reported again, then undone"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    _, rounds = read_entry(entry)
    assert (rounds[2].ended, rounds[2].ended_again) == (True, False)
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    kills = runner.run("check_coverage", team="blue").kills
    assert (kills.count, kills.out_of, kills.left_out) == (1, 2, [])


def test_self_kills_are_not_counted_as_kills():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)

    def self_kill(timeline):
        events = [
            event.model_copy(update={"label": "selfkill", "victim_id": event.killer_id})
            if isinstance(event, Kill)
            else event
            for event in timeline.events
        ]
        return timeline.model_copy(update={"events": events})

    coverage = variant_runner(detail, {**data, 2: EditedRound(data[2], self_kill)}).run("check_coverage", team="blue")
    assert (coverage.kills.count, coverage.kills.out_of) == (0, 2)


def test_a_kill_between_players_without_an_id_still_counts():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)

    def kill_without_ids(timeline):
        events = [
            event.model_copy(update={"killer_id": "", "victim_id": ""}) if isinstance(event, Kill) else event
            for event in timeline.events
        ]
        return timeline.model_copy(update={"events": events})

    runner = variant_runner(detail, {**data, 2: EditedRound(data[2], kill_without_ids)})
    coverage = runner.run("check_coverage", team="blue")
    # The feed records it as a kill. Two blank ids don't show the same player on both sides of it.
    assert (coverage.kills.count, coverage.kills.out_of) == (1, 2)


@pytest.mark.parametrize("team_id", ["blue", None])
def test_a_roster_player_without_positions_leaves_the_agents_unknown(team_id):
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    assert variant_runner(detail, data).run("find_games", team="blue", agents=["Omen"]).unavailable_games == []
    ghost = ReplayPlayer(player_id="ghost", name="Ghost", team_id=team_id)
    # As the reader does, every team a report gives the player is kept with the roster.
    roster_teams = {**data[1].roster_teams, "ghost": {team_id}} if team_id else data[1].roster_teams
    runner = variant_runner(
        detail, {**data, 1: replace(data[1], roster=[*data[1].roster, ghost], roster_teams=roster_teams)}
    )
    jett = runner.run("find_games", team="blue", agents=["Jett"])
    assert jett.sample.game_count == 1
    (player,) = [p for p in jett.games[0].players if p.player_id == "ghost"]
    assert (player.player_name, player.team_id, player.agent) == ("Ghost", team_id, None)
    omen = runner.run("find_games", team="blue", agents=["Omen"])
    assert omen.games == []
    assert [(g.label.game_id, g.reason) for g in omen.unavailable_games] == [(GAME_ID, "agents not recorded")]
    coverage = runner.run("check_coverage", team="blue", agents=["Omen"])
    assert [g.reason for g in coverage.unavailable_games] == ["agents not recorded"]


def test_a_player_whose_round_reports_give_no_name_is_named_by_the_roster():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)

    def without_names(timeline):
        return timeline.model_copy(update={"players": [p.model_copy(update={"name": None}) for p in timeline.players]})

    runner = variant_runner(detail, {number: EditedRound(record, without_names) for number, record in data.items()})
    players = runner.run("find_games").games[0].players
    assert [(p.player_id, p.player_name) for p in players] == [("kite", "Kite"), ("fern", "Fern")]


@pytest.mark.parametrize("in_rounds", [True, False], ids=["in the rounds", "by the roster alone"])
def test_a_player_the_records_put_on_two_teams_has_no_team_but_keeps_their_agent(in_rounds):
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    # The rounds put Fern on red. The roster's reports from outside the rounds put them on blue.
    roster = [p.model_copy(update={"team_id": "blue"}) if p.player_id == "fern" else p for p in data[1].roster]
    rounds = {
        number: replace(record, roster=roster, roster_teams={**record.roster_teams, "fern": {"red", "blue"}})
        for number, record in data.items()
    }
    if in_rounds:
        rounds[1] = replace(rounds[1], reported_teams={**data[1].reported_teams, "fern": {"blue", "red"}})
    runner = variant_runner(detail, rounds)
    games = runner.run("find_games")
    assert [(p.player_id, p.team_id, p.agent) for p in games.games[0].players] == [
        ("kite", "blue", "Jett"),
        ("fern", None, "Sage"),
    ]
    # Fern played Sage, so they can't be the Omen blue might have had; they could be blue's Sage.
    omen = runner.run("find_games", team="blue", agents=["Omen"])
    assert omen.games == [] and omen.unavailable_games == []
    for team in ("blue", "red"):
        sage = runner.run("find_games", team=team, agents=["Sage"])
        assert sage.games == []
        assert [(g.label.game_id, g.reason) for g in sage.unavailable_games] == [(GAME_ID, "agents not recorded")]


@pytest.mark.parametrize("blank", ["", " "])
def test_a_report_with_a_blank_team_leaves_the_player_on_their_team(blank):
    source = sample_source()
    detail, data = source.read_game(GAME_ID)

    def kite_without_a_team(timeline):
        players = [p.model_copy(update={"team_id": blank}) if p.player_id == "kite" else p for p in timeline.players]
        return timeline.model_copy(update={"players": players})

    # Round 2's report gives Kite no team. Round 1's puts them on blue.
    runner = variant_runner(detail, {**data, 2: EditedRound(data[2], kite_without_a_team)})
    jett = runner.run("find_games", team="blue", agents=["Jett"])
    assert ([row.label.game_id for row in jett.games], jett.unavailable_games) == ([GAME_ID], [])
    assert [(p.player_id, p.team_id, p.agent) for p in jett.games[0].players] == [
        ("kite", "blue", "Jett"),
        ("fern", "red", "Sage"),
    ]


def test_a_report_without_a_player_id_still_shows_its_team_played_its_agent():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)

    def with_an_unnamed_omen(timeline):
        update = {"player_id": "", "name": "Invented Unknown", "team_id": "blue", "agent": "Omen"}
        return timeline.model_copy(
            update={"players": [*timeline.players, timeline.players[0].model_copy(update=update)]}
        )

    runner = variant_runner(detail, {**data, 1: EditedRound(data[1], with_an_unnamed_omen)})
    omen = runner.run("find_games", team="blue", agents=["Omen"])
    assert [row.label.game_id for row in omen.games] == [GAME_ID]
    assert [(p.player_id, p.player_name, p.team_id, p.agent) for p in omen.games[0].players] == [
        ("kite", "Kite", "blue", "Jett"),
        ("fern", "Fern", "red", "Sage"),
        (None, "Invented Unknown", "blue", "Omen"),
    ]
    assert runner.run("find_games", team="red", agents=["Omen"]).games == []


def test_a_game_read_without_some_of_its_rounds_is_listed_when_a_side_or_agent_is_not_found():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    problem = "The file is missing rounds from the recorded game score."
    first = detail.model_copy(update={"rounds": [r for r in detail.rounds if r.number == 1]})
    runner = variant_runner(first.with_rounds_problem(problem), {1: data[1]})
    # Blue defended in round 2, which the read left out, and the players recorded only there can't be known.
    for question in (
        runner.run("find_games", team="blue", side="defense"),
        runner.run("find_games", team="blue", agents=["Omen"]),
        runner.run("check_coverage", team="blue", agents=["Omen"]),
    ):
        assert [(g.label.game_id, g.reason) for g in question.unavailable_games] == [(GAME_ID, problem)]
        assert question.sample.rounds == []
    attack = runner.run("find_games", team="blue", side="attack")
    assert [row.label.game_id for row in attack.games] == [GAME_ID]
    assert [row.rounds_problem for row in attack.games] == [problem]


def test_a_round_without_a_buy_phase_report_is_left_out_of_loadout_values():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    variant = detail.model_copy(deep=True)
    for record in variant.rounds:
        next(team for team in record.teams if team.team_id == "blue").loadout_value = None
    # Round 1 has no report from the end of its buy phase. Round 2's gives blue no loadout value.
    rounds = {
        1: replace(data[1], economy={}),
        2: replace(data[2], economy={**data[2].economy, "blue": {"money": 0, "loadoutValue": None}}),
    }
    row = variant_runner(variant, rounds).run("check_coverage", team="blue").loadout_value
    assert (row.count, row.out_of) == (0, 1)
    assert [(r.round_number, r.reason) for r in row.left_out] == [(1, "buy phase not recorded")]
    # A round with no records at all is left out too.
    row = variant_runner(variant, {2: rounds[2]}).run("check_coverage", team="blue").loadout_value
    assert (row.count, row.out_of) == (0, 1)
    assert [(r.round_number, r.reason) for r in row.left_out] == [(1, "round records not available")]


def first_round_only(feed):
    """The invented feed records up to the end of round 1, as if the recording stopped there."""
    kept = []
    for envelope in feed:
        kept.append(envelope)
        if any(event["type"] == "game-ended-round" for event in envelope["events"]):
            return kept
    raise AssertionError("The sample records no round end.")


def final_results(feed):
    """The round results in the invented feed's last report."""
    last = next(
        event for envelope in reversed(feed) for event in envelope["events"] if event["type"] == "game-ended-round"
    )
    return last["seriesState"]["games"][0]["segments"]


def round_one_twice(feed):
    """The invented feed records with a second result for round 1, with the sides swapped."""
    segments = final_results(feed)
    second = deepcopy(segments[0])
    for team in second["teams"]:
        team["side"] = "defender" if team["side"] == "attacker" else "attacker"
    segments.append(second)
    return feed


def with_a_second_result(feed, number, changes):
    """The invented feed records with a second result for the round, with these changes to each team's entry."""
    segments = final_results(feed)
    second = deepcopy(segments[number - 1])
    for team in second["teams"]:
        team.update(changes.get(team["id"], {}))
    segments.append(second)
    return feed


def use_feed(monkeypatch, feed):
    """Read these invented records in place of the sample game's feed."""
    path, real_records = sample_source().entries[GAME_ID].feed, records
    monkeypatch.setattr(
        "scouter.feed.records", lambda read: iter(deepcopy(feed)) if read == path else real_records(read)
    )


def with_a_cancelled_start(feed, undone=True):
    """The invented feed records with an earlier start of round 1 that was cancelled, or, when not `undone`, replaced by
    a new start without an undo. In it, Kite was on red, and blue had an invented player, Ghost, whom no other report
    has."""
    index, start = next(
        (index, envelope)
        for index, envelope in enumerate(feed)
        if envelope["events"][0]["type"] == "game-started-round"
    )
    cancelled, undo = deepcopy(start), deepcopy(start)
    blue_report, red_report = cancelled["events"][0]["seriesState"]["games"][0]["teams"]
    ghost = {**deepcopy(blue_report["players"][0]), "id": "invented-ghost", "name": "Ghost"}
    red_report["players"].append(blue_report["players"].pop())
    blue_report["players"].append(ghost)
    undo["events"][0]["type"] = "game-!started-round"
    del undo["events"][0]["seriesState"]
    cancelled["occurredAt"], undo["occurredAt"] = "2026-01-01T12:00:02Z", "2026-01-01T12:00:03Z"
    return [*feed[:index], cancelled, *([undo] if undone else []), *feed[index:]]


@pytest.mark.parametrize(
    ("undone", "problem"),
    [(True, None), (False, "The file starts the same round more than once.")],
    ids=["cancelled", "started again"],
)
def test_a_round_start_cancelled_or_started_again_takes_back_its_reports(monkeypatch, undone, problem):
    original = sample_source().entries[GAME_ID]
    use_feed(monkeypatch, with_a_cancelled_start(list(records(original.feed)), undone))
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = f"Invented: a start {'cancelled' if undone else 'started again'}"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    detail, rounds = read_entry(entry)
    assert (detail.missing.get("rounds"), rounds[1].roster_teams["kite"]) == (problem, {"blue"})
    assert sorted(player.player_id for player in rounds[1].roster) == ["fern", "kite"]
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    jett = runner.run("find_games", team="blue", agents=["Jett"])
    assert ([row.label.game_id for row in jett.games], jett.unavailable_games) == ([GAME_ID], [])
    assert [(p.player_id, p.team_id, p.agent) for p in jett.games[0].players] == [
        ("kite", "blue", "Jett"),
        ("fern", "red", "Sage"),
    ]
    # Ghost never played, so blue's only player played Jett and blue had no Omen. A read with a problem may have left
    # out rounds, so it can't say so.
    omen = runner.run("find_games", team="blue", agents=["Omen"])
    assert (omen.games, [g.reason for g in omen.unavailable_games]) == ([], [problem] if problem else [])


def with_a_change_against_its_full_report(feed):
    """The invented feed records with an event whose report of the full state puts Kite on blue, while its list of
    changes puts them on red."""
    event = next(
        envelope["events"][0] for envelope in feed if envelope["events"][0]["type"] == "round-ended-freezetime"
    )
    assert event["includesFullState"]
    game_id = event["seriesState"]["games"][0]["id"]
    event["seriesStateDelta"] = {"games": [{"id": game_id, "teams": [{"id": "red", "players": [{"id": "kite"}]}]}]}
    return feed


def test_a_report_of_the_full_state_gives_its_players_the_team_it_reports(monkeypatch):
    original = sample_source().entries[GAME_ID]
    use_feed(monkeypatch, with_a_change_against_its_full_report(list(records(original.feed))))
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    entry = replace(original, game=original.game.model_copy(update={"stage": "Invented: a change against its report"}))
    _, rounds = read_entry(entry)
    # As in the round's own records, the full report's team counts, not the change's.
    assert (rounds[1].reported_teams["kite"], rounds[1].roster_teams["kite"]) == ({"blue"}, {"blue"})
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    jett = runner.run("find_games", team="blue", agents=["Jett"])
    assert ([row.label.game_id for row in jett.games], jett.unavailable_games) == ([GAME_ID], [])


def with_kite_on_a_team_without_an_id_in_the_last_full_report(feed):
    """The invented feed records with a last report of the full state that puts Kite on a team without an id, while
    its list of changes puts them on red."""
    last = next(
        event for envelope in reversed(feed) for event in envelope["events"] if event["type"] == "game-ended-round"
    )
    assert last["includesFullState"]
    game = last["seriesState"]["games"][0]
    game["teams"] = [{"id": "", "players": [{"id": "kite", "name": "Kite", "character": {"name": "Jett"}}]}]
    last["seriesStateDelta"] = {"games": [{"id": game["id"], "teams": [{"id": "red", "players": [{"id": "kite"}]}]}]}
    return feed


def test_a_team_the_full_report_replaced_does_not_count_from_the_roster(monkeypatch):
    original = sample_source().entries[GAME_ID]
    use_feed(monkeypatch, with_kite_on_a_team_without_an_id_in_the_last_full_report(list(records(original.feed))))
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = "Invented: Kite on a team without an id in the last full report"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    detail, rounds = read_entry(entry)
    # The roster keeps the change's team, as the full report gives none to replace it, but the full report's own
    # event doesn't count the change.
    kite = next(player for player in rounds[2].roster if player.player_id == "kite")
    assert (detail.missing.get("rounds"), kite.team_id, rounds[2].roster_teams["kite"]) == (None, "red", {"blue"})
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    players = runner.run("find_games").games[0].players
    assert [(p.player_id, p.team_id, p.agent) for p in players] == [("kite", "blue", "Jett"), ("fern", "red", "Sage")]


def with_a_player_without_an_id_whose_change_is_against_the_full_report(feed):
    """The invented feed records with an event whose report of the full state has a blue player without an id, an
    invented Omen, while its list of changes puts a player without an id on red."""
    event = next(
        envelope["events"][0] for envelope in feed if envelope["events"][0]["type"] == "round-ended-freezetime"
    )
    assert event["includesFullState"]
    game = event["seriesState"]["games"][0]
    blue = next(team for team in game["teams"] if team["id"] == "blue")
    unknown = {**deepcopy(blue["players"][0]), "id": "", "name": "Invented Omen", "character": {"name": "Omen"}}
    blue["players"].append(unknown)
    event["seriesStateDelta"] = {"games": [{"id": game["id"], "teams": [{"id": "red", "players": [{"id": ""}]}]}]}
    return feed


def test_a_report_of_the_full_state_gives_a_player_without_an_id_the_team_it_reports(monkeypatch):
    original = sample_source().entries[GAME_ID]
    use_feed(
        monkeypatch, with_a_player_without_an_id_whose_change_is_against_the_full_report(list(records(original.feed)))
    )
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = "Invented: a player without an id whose change is against the full report"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    _, rounds = read_entry(entry)
    assert (rounds[1].reported_teams[""], rounds[1].roster_teams[""]) == ({"blue"}, {"blue"})
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    players = runner.run("find_games").games[0].players
    assert [(p.team_id, p.agent) for p in players if p.player_id is None] == [("blue", "Omen")]


@pytest.mark.parametrize(("team_id", "rows"), [(None, []), ("blue", [("blue", None)])], ids=["no team", "a team"])
def test_an_action_by_a_player_without_an_id_adds_one_only_on_a_team_it_gives(monkeypatch, team_id, rows):
    original = sample_source().entries[GAME_ID]
    feed = list(records(original.feed))
    cast = next(envelope["events"][0] for envelope in feed if envelope["events"][0]["type"] == "player-used-ability")
    cast["actor"]["id"] = ""
    if team_id:
        cast["actor"]["state"]["teamId"] = team_id
    use_feed(monkeypatch, feed)
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = f"Invented: an action by a player without an id, on {team_id}"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    # The team reports list the player who cast, Kite, with their id.
    players = runner.run("find_games").games[0].players
    assert [(p.team_id, p.agent) for p in players if p.player_id is None] == rows


@pytest.mark.parametrize(
    ("player_id", "team_id", "rows"),
    [("missing", "blue", [("blue", None)]), (None, "blue", [("blue", None)]), (None, None, [])],
    ids=["no id, on a team", "a null id, on a team", "a null id, no team"],
)
def test_a_plant_by_a_player_whose_id_is_missing_adds_one_only_on_a_team_it_gives(
    monkeypatch, player_id, team_id, rows
):
    original = sample_source().entries[GAME_ID]
    feed = list(records(original.feed))
    plant = next(e["events"][0] for e in feed if e["events"][0]["type"] == "player-completed-plantBomb")
    if player_id == "missing":
        del plant["actor"]["id"]
    else:
        plant["actor"]["id"] = player_id
    if team_id:
        plant["actor"].setdefault("state", {})["teamId"] = team_id
    use_feed(monkeypatch, feed)
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = f"Invented: a plant by a player with id {player_id}, on {team_id}"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    players = runner.run("find_games").games[0].players
    assert [(p.team_id, p.agent) for p in players if p.player_id is None] == rows
    # A player without an id on blue may have played Omen, so a search for it can't rule the game out.
    omen = runner.run("find_games", team="blue", agents=["Omen"])
    assert [game.reason for game in omen.unavailable_games] == (["agents not recorded"] if rows else [])


def with_two_players_without_an_id(feed):
    """The invented feed records with two players without an id in one report: an Omen on blue and a Viper on red."""
    event = next(
        envelope["events"][0] for envelope in feed if envelope["events"][0]["type"] == "round-ended-freezetime"
    )
    for report, name, agent in zip(
        event["seriesState"]["games"][0]["teams"], ("Invented Omen", "Invented Viper"), ("Omen", "Viper"), strict=True
    ):
        report["players"].append(
            {**deepcopy(report["players"][0]), "id": "", "name": name, "character": {"name": agent}}
        )
    return feed


def test_players_without_an_id_leave_an_agent_search_unsure(monkeypatch):
    original = sample_source().entries[GAME_ID]
    use_feed(monkeypatch, with_two_players_without_an_id(list(records(original.feed))))
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    entry = replace(original, game=original.game.model_copy(update={"stage": "Invented: two players without an id"}))
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    # In each event the reader keeps one report for each player id, so the Viper's report hid the Omen's. The roster
    # still shows a blue player without an id, with the agent missing.
    players = runner.run("find_games").games[0].players
    assert [(p.team_id, p.agent) for p in players if p.player_id is None] == [("red", "Viper"), ("blue", None)]
    viper = runner.run("find_games", team="red", agents=["Viper"])
    assert [row.label.game_id for row in viper.games] == [GAME_ID]
    omen = runner.run("find_games", team="blue", agents=["Omen"])
    assert (omen.games, [(g.label.game_id, g.reason) for g in omen.unavailable_games]) == (
        [],
        [(GAME_ID, "agents not recorded")],
    )


def with_kite_twice_in_one_report(feed):
    """The invented feed records with a report that lists Kite twice, once as an invented Omen."""
    event = next(
        envelope["events"][0] for envelope in feed if envelope["events"][0]["type"] == "round-ended-freezetime"
    )
    blue = next(team for team in event["seriesState"]["games"][0]["teams"] if team["id"] == "blue")
    blue["players"].insert(0, {**deepcopy(blue["players"][0]), "name": "Invented Omen", "character": {"name": "Omen"}})
    return feed


def test_every_agent_a_report_gives_a_player_counts(monkeypatch):
    original = sample_source().entries[GAME_ID]
    use_feed(monkeypatch, with_kite_twice_in_one_report(list(records(original.feed))))
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    entry = replace(original, game=original.game.model_copy(update={"stage": "Invented: Kite twice in one report"}))
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    # In each event the reader keeps one report for each player id, so Kite's Jett report hid the Omen one.
    players = runner.run("find_games").games[0].players
    assert [(p.player_id, p.team_id, p.agent) for p in players] == [
        ("kite", "blue", "Jett"),
        ("kite", "blue", "Omen"),
        ("fern", "red", "Sage"),
    ]
    for tool in ("find_games", "check_coverage"):
        omen = runner.run(tool, team="blue", agents=["Omen"])
        assert ([ref.round_number for ref in omen.sample.rounds], omen.unavailable_games) == ([1, 2], [])


def with_an_omen_only_at_round_one_start_before_the_clock(feed, player_id="nova"):
    """The invented feed records with an invented blue Omen reported only at the start of round 1, which, like the
    events before it, has no time."""
    start = next(index for index, envelope in enumerate(feed) if envelope["events"][0]["type"] == "game-started-round")
    blue = next(team for team in feed[start]["events"][0]["seriesState"]["games"][0]["teams"] if team["id"] == "blue")
    blue["players"].append(
        {**deepcopy(blue["players"][0]), "id": player_id, "name": "Nova", "character": {"name": "Omen"}}
    )
    for envelope in feed[: start + 1]:
        del envelope["occurredAt"]
    return feed


@pytest.mark.parametrize(
    ("player_id", "row", "found"),
    [
        ("nova", ("nova", "blue", "Omen"), True),
        # As for a report another report hid, the rounds don't keep it, so the agent of a player without an id is
        # missing.
        ("", (None, "blue", None), False),
        # The reader skips a report whose player id it can't read, and still reads the game.
        ({"invented": "id"}, (None, "blue", None), False),
    ],
    ids=["an id", "a blank id", "an id that is not text"],
)
def test_a_report_before_the_feed_clock_starts_gives_the_agents_of_players_with_an_id(
    monkeypatch, player_id, row, found
):
    original = sample_source().entries[GAME_ID]
    feed = with_an_omen_only_at_round_one_start_before_the_clock(list(records(original.feed)), player_id)
    use_feed(monkeypatch, feed)
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = f"Invented: an Omen with {player_id!r} only at round 1's start, before the clock"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    games = runner.run("find_games")
    assert [ref.round_number for ref in games.sample.rounds] == [1, 2]
    assert row in [(p.player_id, p.team_id, p.agent) for p in games.games[0].players]
    for tool in ("find_games", "check_coverage"):
        omen = runner.run(tool, team="blue", agents=["Omen"])
        unavailable = [(g.label.game_id, g.reason) for g in omen.unavailable_games]
        assert ([ref.round_number for ref in omen.sample.rounds], unavailable) == (
            ([1, 2], []) if found else ([], [(GAME_ID, "agents not recorded")])
        )


def with_a_report_outside_the_rounds(feed, team_id, player, between_rounds=False):
    """The invented feed records with a report of a player on this team before the first round, or between the rounds
    in an invented event of its own."""
    game_id = next(
        envelope["events"][0] for envelope in feed if envelope["events"][0]["type"] == "round-ended-freezetime"
    )["seriesState"]["games"][0]["id"]
    if between_rounds:
        end = next(index for index, envelope in enumerate(feed) if envelope["events"][0]["type"] == "game-ended-round")
        update = {
            "occurredAt": "2026-01-01T12:01:10Z",
            "events": [{"id": "invented-update", "type": "invented-update"}],
        }
        feed.insert(end + 1, update)
        event = update["events"][0]
    else:
        event = next(
            envelope["events"][0] for envelope in feed if envelope["events"][0]["type"] == "series-started-game"
        )
    event["seriesStateDelta"] = {"games": [{"id": game_id, "teams": [{"id": team_id, "players": [player]}]}]}
    return feed


@pytest.mark.parametrize(
    ("player", "team_id", "between_rounds", "row"),
    [
        ({"id": "", "name": "Invented Unknown"}, "blue", False, ("blue", None)),
        ({"name": "Invented Unknown"}, "blue", False, ("blue", None)),
        ({"id": None, "name": "Invented Unknown"}, "blue", False, ("blue", None)),
        ({"id": "", "name": "Invented Unknown"}, "", False, (None, None)),
        ({"name": "Invented Unknown"}, "blue", True, ("blue", None)),
    ],
    ids=["a blank id", "no id", "a null id", "a blank id and team", "no id, between the rounds"],
)
def test_a_player_without_an_id_outside_the_rounds_leaves_an_agent_search_unsure(
    monkeypatch, player, team_id, between_rounds, row
):
    original = sample_source().entries[GAME_ID]
    use_feed(
        monkeypatch, with_a_report_outside_the_rounds(list(records(original.feed)), team_id, player, between_rounds)
    )
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = f"Invented: {player} on {team_id!r} outside the rounds{', between them' if between_rounds else ''}"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    players = runner.run("find_games").games[0].players
    assert [(p.team_id, p.agent) for p in players if p.player_id is None] == [row]
    # Blue's only named player played Jett, but the player without an id may have played Omen.
    for tool in ("find_games", "check_coverage"):
        omen = runner.run(tool, team="blue", agents=["Omen"])
        assert (omen.sample.rounds, [(g.label.game_id, g.reason) for g in omen.unavailable_games]) == (
            [],
            [(GAME_ID, "agents not recorded")],
        )


def test_a_filter_that_rules_a_game_out_wins_over_one_that_cannot_be_checked():
    source = sample_source()
    entry = source.entries[GAME_ID]
    detail, data = source.read_game(GAME_ID)
    # Blue attacked in every round, and the roster lists a blue player with no recorded agent.
    attacked = detail.model_copy(deep=True)
    for record in attacked.rounds:
        next(team for team in record.teams if team.team_id == "blue").side = "attacker"
    ghost = ReplayPlayer(player_id="ghost", name="Ghost", team_id="blue")
    roster_teams = {**data[1].roster_teams, "ghost": {"blue"}}
    runner = variant_runner(
        attacked, {**data, 1: replace(data[1], roster=[*data[1].roster, ghost], roster_teams=roster_teams)}
    )
    for tool in ("find_games", "check_coverage"):
        unsure = runner.run(tool, team="blue", agents=["Omen"])
        assert [g.reason for g in unsure.unavailable_games] == ["agents not recorded"]
        # Blue never defended, so the game is ruled out, whatever the Ghost played.
        defense = runner.run(tool, team="blue", side="defense", agents=["Omen"])
        assert (defense.sample.rounds, defense.unavailable_games) == ([], [])
    # The opponent has no name, but blue's only player played Jett, so blue had no Omen.
    blue, red = entry.game.teams
    unnamed = entry.game.model_copy(update={"teams": [blue, red.model_copy(update={"name": None})]})
    listing = Catalog({GAME_ID: replace(entry, game=unnamed)}, [])
    runner = ToolRunner(CatalogGameSource(listing, lambda _: (detail, data)), GAME_ID, "blue")
    against = runner.run("find_games", team="blue", opponent="Team Liquid")
    assert [g.reason for g in against.unavailable_games] == ["opponent not recorded"]
    omen = runner.run("find_games", team="blue", opponent="Team Liquid", agents=["Omen"])
    assert (omen.games, omen.unavailable_games) == ([], [])


@pytest.mark.parametrize(
    ("edit", "finished", "problem", "kept"),
    [
        (first_round_only, False, UNFINISHED, [1]),
        (first_round_only, True, "The file is missing rounds from the recorded game score.", [1]),
        (round_one_twice, True, "The file contains two results for the same round.", [1, 2]),
    ],
    ids=["unfinished", "missing rounds", "a round's result twice"],
)
def test_an_original_game_goes_through_the_add_checks_an_added_copy_does(monkeypatch, edit, finished, problem, kept):
    original = sample_source().entries[GAME_ID]
    use_feed(monkeypatch, edit(list(records(original.feed))))
    for added in (False, True):
        # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
        update = {"added": added, "stage": f"Invented: {problem}"}
        if not finished:
            update["teams"] = [team.model_copy(update={"rounds_won": None}) for team in original.game.teams]
        entry = replace(original, game=original.game.model_copy(update=update), finished=finished)
        detail, rounds = read_entry(entry)
        # The game keeps the rounds it has, with the reason.
        assert (detail.missing.get("rounds"), sorted(rounds)) == (problem, kept)
        runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
        coverage = runner.run("check_coverage", team="blue")
        assert [(g.label.game_id, g.reason) for g in coverage.unavailable_games] == [(GAME_ID, problem)]


@pytest.mark.parametrize(
    ("case", "changes", "left_out"),
    [
        (
            "both sides",
            {"blue": {"side": "defender"}, "red": {"side": "attacker"}},
            {"blue attacked": "side not recorded", "red defended": "side not recorded"},
        ),
        ("one team's side", {"red": {"side": "attacker"}}, {"red defended": "side not recorded"}),
        (
            "two winners",
            {"blue": {"won": False, "winType": None}, "red": {"won": True, "winType": "elimination"}},
            {"blue won": "winner not recorded", "explosion": "end reason not recorded"},
        ),
        (
            "no winner",
            {"blue": {"won": False, "winType": None}},
            {"blue won": "winner not recorded", "explosion": "end reason not recorded"},
        ),
        ("two endings", {"blue": {"winType": "elimination"}}, {"explosion": "end reason not recorded"}),
        ("one ending in other words", {"blue": {"winType": "SpikeExploded"}}, {}),
    ],
    ids=[
        "both sides",
        "one team's side",
        "two winners",
        "no winner",
        "two endings",
        "one ending in other words",
    ],
)
def test_a_round_given_two_results_keeps_only_what_they_agree_on(monkeypatch, case, changes, left_out):
    original = sample_source().entries[GAME_ID]
    use_feed(monkeypatch, with_a_second_result(list(records(original.feed)), 1, changes))
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    entry = replace(original, game=original.game.model_copy(update={"stage": f"Invented: round 1 twice, {case}"}))
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    games = runner.run("find_games")
    found = {}
    for name, team, options in (
        ("blue attacked", "blue", {"side": "attack"}),
        ("red defended", "red", {"side": "defense"}),
        ("blue won", "blue", {"winner": "team"}),
        ("explosion", "blue", {"end_reason": "explosion"}),
    ):
        result = runner.run("find_rounds", game_set=games.name, team=team, **options)
        assert [g.reason for g in result.unavailable_games] == ["The file contains two results for the same round."]
        excluded = {r.round_number: r.reason for r in result.excluded_rounds}
        if 1 in excluded:
            found[name] = excluded[1]
        else:
            assert 1 in [r.round_number for r in result.rounds]
    assert found == left_out


@pytest.mark.parametrize("ending_last", [False, True], ids=["the ending first", "the ending last"])
def test_a_round_keeps_the_end_reason_one_of_its_results_gives_whichever_comes_last(monkeypatch, ending_last):
    original = sample_source().entries[GAME_ID]
    feed = list(records(original.feed))
    segments = final_results(feed)
    # A second result for round 1 names the same winner, but not how the round was won.
    without = deepcopy(segments[0])
    for team in without["teams"]:
        team["winType"] = None
    segments.insert(0 if ending_last else 1, without)
    use_feed(monkeypatch, feed)
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = f"Invented: round 1 twice, {'the ending last' if ending_last else 'the ending first'}"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    explosion = runner.run("find_rounds", game_set=runner.run("find_games").name, team="blue", end_reason="explosion")
    assert [g.reason for g in explosion.unavailable_games] == ["The file contains two results for the same round."]
    assert [r.round_number for r in explosion.rounds] == [1]


def with_round_two_started_again(feed, ended):
    """The invented feed records with round 2 started again after its end. When `ended`, the new attempt ends too, with
    a new report of the results."""
    last = {envelope["events"][0]["type"]: envelope for envelope in feed}
    start = deepcopy(last["game-started-round"])
    start["occurredAt"] = "2026-01-01T12:01:50Z"
    feed.append(start)
    if ended:
        end = deepcopy(last["game-ended-round"])
        end["occurredAt"] = "2026-01-01T12:02:30Z"
        feed.append(end)
    return feed


@pytest.mark.parametrize(
    ("ended", "first_start", "left_out"),
    [
        (False, True, {"red won": "winner not recorded", "elimination": "end reason not recorded"}),
        (True, True, {}),
        (False, False, {"red won": "winner not recorded", "elimination": "end reason not recorded"}),
    ],
    ids=["not ended", "ended with a new report", "not ended, with no earlier start recorded"],
)
def test_a_round_started_again_keeps_only_a_result_reported_after_the_new_start(
    monkeypatch, ended, first_start, left_out
):
    original = sample_source().entries[GAME_ID]
    feed = with_round_two_started_again(list(records(original.feed)), ended)
    if not first_start:
        # The file misses round 2's first start, so its result comes before the only start recorded.
        starts = [index for index, envelope in enumerate(feed) if envelope["events"][0]["type"] == "game-started-round"]
        del feed[starts[1]]
    use_feed(monkeypatch, feed)
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = f"Invented: round 2 started again, {'ended' if ended else 'not ended'}, first start {first_start}"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    # The Replay still shows the result its report gave round 2, as before.
    detail, _ = read_entry(entry)
    assert (detail.rounds[1].winner_team_id, detail.rounds[1].end_reason) == ("red", "elimination")
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    games = runner.run("find_games")
    found = {}
    for name, options in (("red won", {"winner": "opponent"}), ("elimination", {"end_reason": "elimination"})):
        result = runner.run("find_rounds", game_set=games.name, team="blue", **options)
        excluded = {r.round_number: r.reason for r in result.excluded_rounds}
        if 2 in excluded:
            found[name] = excluded[2]
        else:
            assert 2 in [r.round_number for r in result.rounds]
    # Without a report after the new start, the result given is for the attempt that start replaced.
    assert found == left_out


@pytest.mark.parametrize(
    ("sides", "in_changes", "left_out"),
    [
        ({}, False, {"attack": "side not recorded", "defense": "side not recorded"}),
        ({"blue": "attacker", "red": "defender"}, False, {"defense": "different side"}),
        ({"blue": "attacker", "red": "defender"}, True, {"defense": "different side"}),
    ],
    ids=["no side", "its own sides", "its own sides in a list of changes"],
)
def test_a_round_started_again_has_only_the_sides_the_new_attempt_reports(monkeypatch, sides, in_changes, left_out):
    original = sample_source().entries[GAME_ID]
    feed = with_round_two_started_again(list(records(original.feed)), ended=False)
    start = feed[-1]["events"][0]
    game = start["seriesState"]["games"][0]
    for team in game["teams"]:
        team.pop("side")
        if team["id"] in sides and not in_changes:
            team["side"] = sides[team["id"]]
    if in_changes:
        changes = [{"id": team_id, "side": side} for team_id, side in sides.items()]
        start["seriesStateDelta"] = {"games": [{"id": game["id"], "teams": changes}]}
    use_feed(monkeypatch, feed)
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = f"Invented: round 2 started again with {sides or 'no side'}{' in its changes' if in_changes else ''}"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    # The Replay still shows the sides the final report gave round 2, as before.
    detail, _ = read_entry(entry)
    assert [team.side for team in detail.rounds[1].teams] == ["defender", "attacker"]
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    games = runner.run("find_games")
    found = {}
    for side in ("attack", "defense"):
        result = runner.run("find_rounds", game_set=games.name, team="blue", side=side)
        excluded = {r.round_number: r.reason for r in result.excluded_rounds}
        if 2 in excluded:
            found[side] = excluded[2]
        else:
            assert 2 in [r.round_number for r in result.rounds]
    # The final report's sides are for the attempt the new start replaced.
    assert found == left_out


def test_a_side_given_only_in_a_list_of_changes_counts(monkeypatch):
    original = sample_source().entries[GAME_ID]
    feed = list(records(original.feed))
    # No report of the state gives a side, and no result does. Round 2's start gives the sides in its list of changes.
    for envelope in feed:
        for event in envelope["events"]:
            for game in (event.get("seriesState") or {}).get("games") or []:
                results = [team for segment in game.get("segments") or [] for team in segment["teams"]]
                for team in [*(game.get("teams") or []), *results]:
                    team.pop("side", None)
    start = [e["events"][0] for e in feed if e["events"][0]["type"] == "game-started-round"][1]
    changes = [{"id": "blue", "side": "defender"}, {"id": "red", "side": "attacker"}]
    start["seriesStateDelta"] = {"games": [{"id": start["seriesState"]["games"][0]["id"], "teams": changes}]}
    use_feed(monkeypatch, feed)
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = "Invented: round 2's sides given only in a list of changes"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    # The Replay shows those sides too.
    detail, _ = read_entry(entry)
    assert [[team.side for team in round_.teams] for round_ in detail.rounds] == [
        [None, None],
        ["defender", "attacker"],
    ]
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    games = runner.run("find_games")
    found = {}
    for side in ("attack", "defense"):
        result = runner.run("find_rounds", game_set=games.name, team="blue", side=side)
        found[side] = (
            [r.round_number for r in result.rounds],
            {r.round_number: r.reason for r in result.excluded_rounds},
        )
    assert found == {
        "attack": ([], {1: "side not recorded", 2: "different side"}),
        "defense": ([2], {1: "side not recorded"}),
    }


def test_a_side_a_list_of_changes_gives_that_cannot_be_read_changes_nothing(monkeypatch):
    original = sample_source().entries[GAME_ID]
    feed = list(records(original.feed))
    # No result gives round 1's sides, so its start's report does: blue attacked. Then the plant's list of changes gives
    # blue a side that is neither attacker nor defender.
    for envelope in feed:
        if envelope["events"][0]["type"] == "game-ended-round":
            for segment in envelope["events"][0]["seriesState"]["games"][0]["segments"]:
                if segment["sequenceNumber"] == 1:
                    for team in segment["teams"]:
                        team.pop("side", None)
    start = next(e["events"][0] for e in feed if e["events"][0]["type"] == "game-started-round")
    plant = next(e["events"][0] for e in feed if e["events"][0]["type"] == "player-completed-plantBomb")
    changes = [{"id": "blue", "side": "unspecified"}]
    plant["seriesStateDelta"] = {"games": [{"id": start["seriesState"]["games"][0]["id"], "teams": changes}]}
    use_feed(monkeypatch, feed)
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = "Invented: a side that can't be read in round 1's list of changes"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    # Review and Utility still read blue's side as attacker.
    detail, rounds = read_entry(entry)
    assert [team.side for team in detail.rounds[0].teams] == ["attacker", "defender"]
    utility = collect_utility_evidence(detail, rounds)
    assert not [r for r in utility.excluded_rounds if r.round_number == 1 and r.reason == "no_side"]
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    games = runner.run("find_games")
    result = runner.run("find_rounds", game_set=games.name, team="blue", side="attack")
    assert 1 in [r.round_number for r in result.rounds]


@pytest.mark.parametrize(
    ("first_start", "result_before", "undone"),
    [(True, True, False), (False, True, False), (True, False, False), (True, False, True)],
    ids=[
        "after its first start",
        "with no earlier start recorded",
        "first given after the new start",
        "first given after an undo of the first start",
    ],
)
def test_a_report_before_the_end_of_a_round_started_again_does_not_bring_back_its_result(
    monkeypatch, first_start, result_before, undone
):
    original = sample_source().entries[GAME_ID]
    feed = with_round_two_started_again(list(records(original.feed)), ended=False)
    if not first_start:
        starts = [index for index, envelope in enumerate(feed) if envelope["events"][0]["type"] == "game-started-round"]
        del feed[starts[1]]
    # In the new attempt blue attacks. Its buy phase ends with a report of the full state that still gives the result
    # of the attempt it replaced, in which blue defended and red won by elimination.
    last = {envelope["events"][0]["type"]: envelope for envelope in feed}
    buy_phase = deepcopy(last["round-ended-freezetime"])
    buy_phase["occurredAt"] = "2026-01-01T12:02:00Z"
    results = deepcopy(last["game-ended-round"]["events"][0]["seriesState"]["games"][0]["segments"])
    buy_phase["events"][0]["seriesState"]["games"][0]["segments"] = results
    if not result_before:
        # The attempt it replaced ended without a report of the results, so no report gave its result before.
        del last["game-ended-round"]["events"][0]["seriesState"]["games"][0]["segments"]
    if undone:
        # Before the new start, an undo takes back the first start, after that attempt's end.
        undo = deepcopy(feed[-1])
        undo["occurredAt"] = "2026-01-01T12:01:48Z"
        undo["events"][0]["type"] = "game-!started-round"
        del undo["events"][0]["seriesState"]
        feed.insert(-1, undo)
    for envelope in (feed[-1], buy_phase):
        for team in envelope["events"][0]["seriesState"]["games"][0]["teams"]:
            team["side"] = {"blue": "attacker", "red": "defender"}[team["id"]]
    use_feed(monkeypatch, [*feed, buy_phase])
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = (
        f"Invented: a report repeats round 2's result after it started again, first start {first_start}, "
        f"result before {result_before}, first start undone {undone}"
    )
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    games = runner.run("find_games")
    found = {}
    for name, options in (
        ("red won", {"winner": "opponent"}),
        ("elimination", {"end_reason": "elimination"}),
        ("blue attacked", {"side": "attack"}),
        ("blue defended", {"side": "defense"}),
    ):
        result = runner.run("find_rounds", game_set=games.name, team="blue", **options)
        excluded = {r.round_number: r.reason for r in result.excluded_rounds}
        if 2 in excluded:
            found[name] = excluded[2]
        else:
            assert 2 in [r.round_number for r in result.rounds]
    assert found == {
        "red won": "winner not recorded",
        "elimination": "end reason not recorded",
        "blue defended": "different side",
    }


def test_a_round_started_again_shows_no_plant_from_the_attempt_it_replaced(monkeypatch):
    original = sample_source().entries[GAME_ID]
    # Round 2's second result says the spike was defused. Then the round is started again, and the new attempt has no
    # end.
    feed = with_a_second_result(list(records(original.feed)), 2, {"red": {"winType": "defusal"}})
    use_feed(monkeypatch, with_round_two_started_again(feed, ended=False))
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    stage = "Invented: round 2 started again after two results"
    entry = replace(original, game=original.game.model_copy(update={"stage": stage}))
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    row = runner.run("check_coverage", team="blue").spike_plant
    assert [(r.round_number, r.reason) for r in row.left_out] == [(2, "round end not recorded")]


def test_any_result_the_final_report_gives_a_round_can_show_its_plant(monkeypatch):
    original = sample_source().entries[GAME_ID]
    # Round 2 has no spike events. Its second result says the spike was defused, its first that red eliminated blue.
    use_feed(monkeypatch, with_a_second_result(list(records(original.feed)), 2, {"red": {"winType": "defusal"}}))
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    entry = replace(original, game=original.game.model_copy(update={"stage": "Invented: round 2 ended twice"}))
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    row = runner.run("check_coverage", team="blue").spike_plant
    assert (row.count, row.out_of, [(r.round_number, r.reason) for r in row.left_out]) == (
        1,
        1,
        [(2, "spike plant not recorded")],
    )


@pytest.mark.parametrize(
    ("spike_action", "end_reason", "left_out"),
    [
        ("player-completed-explodeBomb", "explosion", True),
        ("player-completed-beginDefuseBomb", "Elimination", True),
        (None, "explosion", True),
        (None, "SpikeDefused", True),
        (None, "Elimination", False),
        (None, "Exploit", False),
    ],
    ids=[
        "explosion recorded",
        "defuse begun",
        "explosion as the end reason",
        "defuse as the end reason",
        "no sign of a plant",
        "an end reason that is not the spike's",
    ],
)
def test_a_spike_planted_without_a_recorded_plant_is_left_out_of_plants(spike_action, end_reason, left_out):
    source = sample_source()
    detail, data = source.read_game(GAME_ID)

    def without_plant(timeline):
        # The plant is dropped. The explosion is recorded as the action given, or dropped too.
        events = []
        for event in timeline.events:
            if not isinstance(event, Spike):
                events.append(event)
            elif spike_action and event.action.lower() == "player-completed-explodebomb":
                events.append(event.model_copy(update={"action": spike_action}))
        return timeline.model_copy(update={"events": events})

    variant = detail.model_copy(deep=True)
    variant.rounds[0].end_reason = end_reason
    runner = variant_runner(variant, {**data, 1: EditedRound(data[1], without_plant)})
    row = runner.run("check_coverage", team="blue").spike_plant
    expected = [(1, "spike plant not recorded")] if left_out else []
    assert (row.count, row.out_of, [(r.round_number, r.reason) for r in row.left_out]) == (
        0,
        2 - len(expected),
        expected,
    )


@pytest.mark.parametrize(
    ("third_team", "row", "left_out"),
    [(True, (0, 2), []), (False, (0, 1), [(1, "caster's team unknown")])],
    ids=["a player on neither team", "a player without a recorded team"],
)
def test_casts_count_only_for_players_on_the_game_teams(third_team, row, left_out):
    source = sample_source()
    detail, data = source.read_game(GAME_ID)

    def cast_by_someone_else(timeline):
        events = [
            event.model_copy(update={"player_id": "invented-observer"}) if isinstance(event, Cast) else event
            for event in timeline.events
        ]
        players = timeline.players
        if third_team:
            update = {"player_id": "invented-observer", "team_id": "invented-third-team"}
            players = [*players, players[0].model_copy(update=update)]
        return timeline.model_copy(update={"events": events, "players": players})

    runner = variant_runner(detail, {**data, 1: EditedRound(data[1], cast_by_someone_else)})
    coverage = runner.run("check_coverage", team="blue")
    for found in (coverage.ability_casts, coverage.caster_positions):
        assert ((found.count, found.out_of), [(r.round_number, r.reason) for r in found.left_out]) == (row, left_out)
    # The observer is not counted as a player either.
    assert (coverage.positions.count, coverage.positions.out_of, coverage.positions.left_out) == (2, 2, [])


def test_a_cast_by_a_player_on_a_team_the_game_gives_no_id_is_left_out():
    source = sample_source()
    entry = source.entries[GAME_ID]
    detail, data = source.read_game(GAME_ID)
    blue, red = entry.game.teams
    # The game gives red no id, so Fern, whom the records put on red, may be on one of the game's teams.
    game = entry.game.model_copy(update={"teams": [blue, red.model_copy(update={"id": ""})]})

    def cast_by_fern(timeline):
        events = [
            event.model_copy(update={"player_id": "fern"}) if isinstance(event, Cast) else event
            for event in timeline.events
        ]
        return timeline.model_copy(update={"events": events})

    replay = (detail.model_copy(update={"game": game}), {**data, 1: EditedRound(data[1], cast_by_fern)})
    listing = Catalog({GAME_ID: replace(entry, game=game)}, [])
    coverage = ToolRunner(CatalogGameSource(listing, lambda _: replay), GAME_ID, "blue").run(
        "check_coverage", team="blue"
    )
    for found in (coverage.ability_casts, coverage.caster_positions):
        assert ((found.count, found.out_of), [(r.round_number, r.reason) for r in found.left_out]) == (
            (0, 1),
            [(1, "caster's team unknown")],
        )


@pytest.mark.parametrize(
    ("teams", "hidden", "outside", "row", "left_out"),
    [
        (["blue"], None, None, (1, 2), []),
        (["blue", "red"], None, None, (0, 1), [(1, "caster's team unknown")]),
        (["blue"], "red", None, (0, 1), [(1, "caster's team unknown")]),
        (["blue"], None, "red", (1, 2), []),
    ],
    ids=["one team", "two teams", "a report hidden by another", "a report outside the rounds"],
)
def test_a_cast_without_a_player_id_is_placed_by_the_reports_without_one(teams, hidden, outside, row, left_out):
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    round_one = data[1]
    if hidden:
        # A report without an id on this team came in the same event as another and was hidden by it, as in Utility.
        round_one = replace(round_one, reported_teams={**round_one.reported_teams, "": {*teams, hidden}})
    if outside:
        # A report without an id on this team came outside the rounds, such as before the first round. Utility doesn't
        # place a cast by it.
        round_one = replace(round_one, roster_teams={**round_one.roster_teams, "": {outside}})

    def cast_by_an_unnamed_player(timeline):
        events = [
            event.model_copy(update={"player_id": ""}) if isinstance(event, Cast) else event
            for event in timeline.events
        ]
        unnamed = [
            timeline.players[0].model_copy(update={"player_id": "", "name": "Invented Unknown", "team_id": team_id})
            for team_id in teams
        ]
        return timeline.model_copy(update={"events": events, "players": [*timeline.players, *unnamed]})

    runner = variant_runner(detail, {**data, 1: EditedRound(round_one, cast_by_an_unnamed_player)})
    found = runner.run("check_coverage", team="blue").ability_casts
    assert ((found.count, found.out_of), [(r.round_number, r.reason) for r in found.left_out]) == (row, left_out)


def with_kite_on_red_before_the_first_round(feed):
    """The invented feed records with a report, before the first round, that puts Kite on red."""
    return with_a_report_outside_the_rounds(feed, "red", {"id": "kite", "name": "Kite"})


def with_a_cast_without_a_player_id_and_a_player_whose_id_is_a_space(feed):
    """The invented feed records with Kite's cast, and Kite's report in its event, without a player id, and with a
    report of an invented red player whose id is a space."""
    cast = next(envelope["events"][0] for envelope in feed if envelope["events"][0]["type"] == "player-used-ability")
    cast["actor"]["id"] = ""
    (blue,) = cast["seriesState"]["games"][0]["teams"]
    assert (blue["id"], blue["players"][0]["id"]) == ("blue", "kite")
    blue["players"][0]["id"] = ""
    event = next(
        envelope["events"][0] for envelope in feed if envelope["events"][0]["type"] == "round-ended-freezetime"
    )
    red = next(team for team in event["seriesState"]["games"][0]["teams"] if team["id"] == "red")
    red["players"].append({**deepcopy(red["players"][0]), "id": " ", "name": "Invented Space"})
    return feed


@pytest.mark.parametrize(
    ("edit", "caster"),
    [
        (with_kite_on_red_before_the_first_round, "kite"),
        (with_a_cast_without_a_player_id_and_a_player_whose_id_is_a_space, ""),
    ],
    ids=["a team only a report outside the rounds gives", "a blank id beside an id that is a space"],
)
def test_a_cast_counts_on_the_team_utility_places_it_on(monkeypatch, edit, caster):
    original = sample_source().entries[GAME_ID]
    use_feed(monkeypatch, edit(list(records(original.feed))))
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    entry = replace(original, game=original.game.model_copy(update={"stage": f"Invented: {edit.__name__}"}))
    detail, rounds = read_entry(entry)
    # Utility places a caster by their exact id, on the one team the rounds' reports give them.
    assert [(use.player_id, use.team_id) for use in collect_utility_evidence(detail, rounds).uses] == [(caster, "blue")]
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    coverage = runner.run("check_coverage", team="blue")
    for row in (coverage.ability_casts, coverage.caster_positions):
        assert ((row.count, row.out_of), row.left_out) == ((1, 2), [])


def test_a_cast_counts_on_a_game_team_whose_id_is_blank_as_utility_places_it(monkeypatch):
    original = sample_source().entries[GAME_ID]
    use_feed(monkeypatch, with_team_id_changed(list(records(original.feed)), "blue", ""))
    blue, red = original.game.teams
    # A stage of its own keeps this invented game's reads apart from the sample's in the read caches.
    teams = [blue.model_copy(update={"id": ""}), red]
    entry = replace(original, game=original.game.model_copy(update={"teams": teams, "stage": "Invented: no blue id"}))
    detail, rounds = read_entry(entry)
    # Utility places Kite by the exact team id the reports give, blank as it is, on the game's team without an id.
    assert [(use.player_id, use.team_id) for use in collect_utility_evidence(detail, rounds).uses] == [("kite", "")]
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: entry}, [])), GAME_ID, "blue")
    coverage = runner.run("check_coverage", team="red")
    assert coverage.unavailable_games == []
    for row in (coverage.ability_casts, coverage.caster_positions):
        assert ((row.count, row.out_of), row.left_out) == ((1, 2), [])


@pytest.mark.parametrize(
    ("listed", "changed"), [({"id": ""}, {}), ({"id": None}, {"id": ""})], ids=["a blank id", "a null id"]
)
def test_a_full_report_outside_the_rounds_replaces_a_change_without_a_player_id(listed, changed):
    roster, roster_teams = {}, {}
    full = [{"id": "blue", "players": [{**listed, "name": "Invented Listed"}]}]
    change = [{"id": "red", "players": [{**changed, "name": "Invented Change"}]}]
    record_roster(roster, {"type": "series-started-game", "includesFullState": True}, full, change, roster_teams)
    # As in a round's own records, the full report's team counts, not the change's.
    assert (roster, roster_teams) == ({}, {"": {"blue"}})


def test_a_roster_player_the_reports_put_on_two_teams_has_no_team():
    roster, roster_teams = {}, {}
    for team_id in ("red", "blue"):
        teams = [{"id": team_id, "players": [{"id": "moss", "name": "Moss"}]}]
        record_roster(roster, {"type": "series-started-game"}, teams, [], roster_teams)
    # The roster keeps the last team reported, so every team reported is kept beside it.
    assert (roster["moss"].team_id, roster_teams) == ("blue", {"moss": {"red", "blue"}})
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    rounds = {
        number: replace(
            record, roster=[*record.roster, roster["moss"]], roster_teams={**record.roster_teams, **roster_teams}
        )
        for number, record in data.items()
    }
    runner = variant_runner(detail, rounds)
    players = runner.run("find_games").games[0].players
    assert [(p.player_id, p.team_id, p.agent) for p in players if p.player_id == "moss"] == [("moss", None, None)]
    # Moss could be on red, with an agent the records don't give.
    omen = runner.run("find_games", team="red", agents=["Omen"])
    assert omen.games == []
    assert [(g.label.game_id, g.reason) for g in omen.unavailable_games] == [(GAME_ID, "agents not recorded")]


def test_a_team_without_an_id_is_not_recorded_when_asked_for_by_name():
    source = sample_source()
    entry = source.entries[GAME_ID]
    detail, data = source.read_game(GAME_ID)
    blue, red = entry.game.teams
    # Without an id, a team under another name may still be Cloud9, from before a rename.
    renamed = entry.game.model_copy(update={"teams": [blue.model_copy(update={"id": " ", "name": "Old name"}), red]})
    listing = Catalog({GAME_ID: replace(entry, game=renamed)}, [])
    runner = ToolRunner(CatalogGameSource(listing, lambda _: (detail, data)), GAME_ID, "blue")
    for question in (runner.run("find_games", team="Cloud9"), runner.run("check_coverage", team="Cloud9")):
        assert question.sample.rounds == []
        assert [(g.label.game_id, g.reason) for g in question.unavailable_games] == [(GAME_ID, "team not recorded")]


def test_a_name_two_of_a_games_teams_go_by_is_ambiguous_there():
    source = sample_source()
    entry = source.entries[GAME_ID]
    detail, data = source.read_game(GAME_ID)
    blue, red = entry.game.teams
    # The opponent goes by Cloud9 too, and has no id, so either team may be the Cloud9 asked for.
    game = entry.game.model_copy(update={"teams": [blue, red.model_copy(update={"id": "", "name": blue.name})]})
    listing = Catalog({GAME_ID: replace(entry, game=game)}, [])
    variant = detail.model_copy(update={"game": game})
    runner = ToolRunner(CatalogGameSource(listing, lambda _: (variant, data)), GAME_ID, "blue")
    for question in (
        runner.run("find_games", team="Cloud9"),
        runner.run("check_coverage", team="Cloud9"),
        # Blue as the opponent doesn't tell which team is the Cloud9 asked for, as blue may be that Cloud9.
        runner.run("find_games", team="Cloud9", opponent="blue"),
    ):
        assert question.sample.rounds == []
        assert [(g.label.game_id, g.reason) for g in question.unavailable_games] == [(GAME_ID, "team is ambiguous")]
    rounds = runner.run("find_rounds", game_set=runner.run("find_games").name, team="Cloud9", side="defense")
    assert (rounds.rounds, {r.reason for r in rounds.excluded_rounds}) == ([], {"team is ambiguous"})
    opponent = runner.run("find_games", opponent="Cloud9")
    assert [(g.label.game_id, g.reason) for g in opponent.unavailable_games] == [(GAME_ID, "opponent is ambiguous")]


def test_round_sets_keep_the_games_their_game_set_could_not_check():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    broken = UnreadableGame(id="broken", reason="Invented read failure")
    runner = variant_runner(detail, data, unreadable=[broken])
    for game_id in (None, broken.id):
        games = runner.run("find_games", game_id=game_id)
        rounds = runner.run("find_rounds", game_set=games.name, team="blue")
        assert [(g.label.game_id, g.reason) for g in rounds.unavailable_games] == [(broken.id, broken.reason)]


def test_a_round_set_leaves_out_a_round_its_game_no_longer_has(tmp_path):
    original = sample_source().entries[GAME_ID]
    feed = list(records(original.feed))
    path = tmp_path / "invented-ascent.json"
    path.write_text(json.dumps(feed))
    runner = ToolRunner(CatalogGameSource(Catalog({GAME_ID: replace(original, feed=path)}, [])), GAME_ID, "blue")
    games = runner.run("find_games")
    assert [r.round_number for r in games.sample.rounds] == [1, 2]
    # The game's file changes before the round set is made: it now stops after round 1.
    ends = [index for index, envelope in enumerate(feed) if envelope["events"][0]["type"] == "game-ended-round"]
    path.write_text(json.dumps(feed[: ends[0] + 1]))
    rounds = runner.run("find_rounds", game_set=games.name, team="blue")
    problem = "The file is missing rounds from the recorded game score."
    assert [r.round_number for r in rounds.rounds] == [1]
    assert [(r.round_number, r.reason) for r in rounds.excluded_rounds] == [(2, problem)]
    assert [(g.label.game_id, g.reason) for g in rounds.unavailable_games] == [(GAME_ID, problem)]


def off_the_game_teams(timeline):
    players = [player.model_copy(update={"team_id": "invented-third-team"}) for player in timeline.players]
    return timeline.model_copy(update={"players": players})


@pytest.mark.parametrize(
    "edit",
    [lambda timeline: timeline.model_copy(update={"players": None}), off_the_game_teams],
    ids=["no players", "players on neither team"],
)
def test_a_round_without_any_player_is_left_out_of_positions(edit):
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    nobody = EditedRound(data[2], edit)
    coverage = variant_runner(detail, {**data, 2: nobody}).run("check_coverage", team="blue")
    assert (coverage.positions.count, coverage.positions.out_of) == (1, 1)
    assert [(r.round_number, r.reason) for r in coverage.positions.left_out] == [
        (2, "no player was recorded in this round")
    ]


def test_casts_without_a_position_are_left_out_when_the_ability_file_may_not_have_been_read(tmp_path):
    source = sample_source()
    entry = source.entries[GAME_ID]
    detail, data = source.read_game(GAME_ID)

    def without_positions(timeline):
        events = [
            event.model_copy(update={"cast_position": None}) if isinstance(event, Cast) else event
            for event in timeline.events or []
        ]
        return timeline.model_copy(update={"events": events if timeline.events is not None else None})

    rounds = {**data, 1: EditedRound(data[1], without_positions)}
    problem = "The game's ability records could not be read."
    missing = tmp_path / "invented-casts.json"
    corrupt = tmp_path / "invented-corrupt-casts.json"
    corrupt.write_text("Invented: not ability records")
    added = entry.game.model_copy(update={"added": True})
    for game, read_problem, casts_file, left_out in (
        # An added copy's read with a problem may have left the ability file out.
        (added, problem, entry.supplement, [(1, problem)]),
        # It leaves the file out only when the file can't be read, whatever problem it found first.
        (added, UNFINISHED, corrupt, [(1, problem)]),
        (added, UNFINISHED, entry.supplement, []),
        (added, "The file is missing rounds from the recorded game score.", entry.supplement, []),
        # An original game reads its ability file whatever is wrong with its rounds.
        (entry.game, "The file is missing rounds from the recorded game score.", entry.supplement, []),
        # A game opens without an ability file missing from its folder.
        (entry.game, None, missing, [(1, problem)]),
        # Most caster positions were never recorded for a game the library lists no ability file for.
        (entry.game, None, None, [(1, "ability records not available")]),
        (entry.game, None, entry.supplement, []),
    ):
        read = detail.with_rounds_problem(read_problem) if read_problem else detail
        listing = Catalog({GAME_ID: replace(entry, game=game, supplement=casts_file)}, [])
        runner = ToolRunner(CatalogGameSource(listing, lambda _, read=read: (read, rounds)), GAME_ID, "blue")
        row = runner.run("check_coverage", team="blue").caster_positions
        assert row.count == 0
        assert row.out_of == 2 - len(left_out)
        assert [(r.round_number, r.reason) for r in row.left_out] == left_out


def test_a_team_the_records_cannot_name_is_reported():
    source = sample_source()
    entry = source.entries[GAME_ID]
    blue, red = entry.game.teams
    game = entry.game.model_copy(update={"teams": [blue, red.model_copy(update={"name": None})]})
    listing = Catalog({GAME_ID: replace(entry, game=game)}, [])
    runner = ToolRunner(CatalogGameSource(listing, lambda e: source.read_game(e.game.id)), GAME_ID, "blue")
    games = runner.run("find_games", team="blue", opponent="Team Liquid")
    assert games.games == []
    assert [(g.label.game_id, g.reason) for g in games.unavailable_games] == [(GAME_ID, "opponent not recorded")]
    assert runner.run("find_games", team="blue", opponent="red").sample.game_count == 1
    every_game = runner.run("find_games")
    rounds = runner.run("find_rounds", game_set=every_game.name, team="Team Liquid")
    assert rounds.rounds == [] and {r.reason for r in rounds.excluded_rounds} == {"team not recorded"}
    coverage = runner.run("check_coverage", team="Team Liquid")
    assert [g.reason for g in coverage.unavailable_games] == ["team not recorded"]
    # The team that may be Team Liquid played no Omen, so the game is ruled out.
    omen = runner.run("check_coverage", team="Team Liquid", agents=["Omen"])
    assert (omen.sample.round_count, omen.unavailable_games) == (0, [])
    sage = runner.run("check_coverage", team="Team Liquid", agents=["Sage"])
    assert [g.reason for g in sage.unavailable_games] == ["team not recorded"]


def test_agents_filter_keeps_an_unsure_opponent_pairing():
    source = sample_source()
    entry = source.entries[GAME_ID]
    blue, red = entry.game.teams
    game = entry.game.model_copy(update={"teams": [blue, red.model_copy(update={"name": None})]})
    listing = Catalog({GAME_ID: replace(entry, game=game)}, [])
    runner = ToolRunner(CatalogGameSource(listing, lambda e: source.read_game(e.game.id)), GAME_ID, "blue")
    jett = runner.run("find_games", opponent="Cloud9", agents=["Jett"])
    assert jett.games == []
    assert [(g.label.game_id, g.reason) for g in jett.unavailable_games] == [(GAME_ID, "opponent not recorded")]
    omen = runner.run("find_games", opponent="Cloud9", agents=["Omen"])
    assert omen.games == [] and omen.unavailable_games == []


def test_a_matching_name_with_blank_team_id_is_reported():
    source = sample_source()
    entry = source.entries[GAME_ID]
    blue, red = entry.game.teams
    game = entry.game.model_copy(update={"teams": [blue.model_copy(update={"id": " "}), red]})
    listing = Catalog({GAME_ID: replace(entry, game=game)}, [])
    runner = ToolRunner(CatalogGameSource(listing, lambda e: source.read_game(e.game.id)), GAME_ID, "blue")
    for tool in ("find_games", "check_coverage"):
        result = runner.run(tool, team="Cloud9")
        assert result.games == [] and result.sample.rounds == []
        assert [(g.label.game_id, g.reason) for g in result.unavailable_games] == [(GAME_ID, "team not recorded")]
    games = runner.run("find_games")
    rounds = runner.run("find_rounds", game_set=games.name, team="Cloud9")
    assert rounds.rounds == []
    assert [(r.round_number, r.reason) for r in rounds.excluded_rounds] == [
        (1, "team not recorded"),
        (2, "team not recorded"),
    ]


def test_unreadable_library_games_are_listed():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    broken = UnreadableGame(id="broken", reason="Invented: the game's files could not be read.")
    runner = variant_runner(detail, data, [broken])
    games = runner.run("find_games", team="blue")
    assert [row.label.game_id for row in games.games] == [GAME_ID]
    assert [(g.label.game_id, g.reason) for g in games.unavailable_games] == [("broken", broken.reason)]
    assert games.unavailable_games[0].label.source is None and "source" in games.unavailable_games[0].label.missing
    coverage = runner.run("check_coverage", team="blue")
    assert [(g.label.game_id, g.reason) for g in coverage.unavailable_games] == [("broken", broken.reason)]


def test_unreadable_round_records_keep_the_game_label_and_reason():
    source = sample_source()

    def unreadable(_entry):
        raise OSError("Invented read failure")

    runner = ToolRunner(CatalogGameSource(Catalog(dict(source.entries), []), unreadable), GAME_ID, "blue")
    games = runner.run("find_games")
    (game,) = games.games
    assert game.label.game_id == GAME_ID
    assert game.players is None and game.rounds is None
    assert game.missing["rounds"] == "The game's round records could not be read."
    assert games.sample.game_count == 0
    rounds = runner.run("find_rounds", game_set=games.name, team="blue")
    coverage = runner.run("check_coverage", team="blue")
    assert rounds.unavailable_games == coverage.unavailable_games
    assert rounds.unavailable_games[0].reason == game.missing["rounds"]
    assert coverage.sample.game_count == 0 and coverage.games == []
    assert coverage.kills.count is None
    with_agent = runner.run("find_games", agents=["Jett"])
    assert with_agent.games == []
    assert [(g.label.game_id, g.reason) for g in with_agent.unavailable_games] == [(GAME_ID, game.missing["rounds"])]
    with_side = runner.run("find_games", team="blue", side="defense")
    assert with_side.games == [] and with_side.unavailable_games == rounds.unavailable_games
    agent_coverage = runner.run("check_coverage", team="blue", agents=["Jett"])
    assert [g.reason for g in agent_coverage.unavailable_games] == [game.missing["rounds"]]


def test_an_unreadable_game_gives_the_reason_the_library_gives(tmp_path):
    original = sample_source().entries[GAME_ID]
    corrupt = tmp_path / "invented-corrupt-casts.json"
    corrupt.write_text("Invented: not ability records")
    entry = replace(original, supplement=corrupt)
    listing = Catalog({GAME_ID: entry}, [])
    # The rounds read without the ability file, so the fault is put on that file.
    assert library_choice(listing, entry.game).library_copy_problem == ABILITIES_UNREADABLE
    coverage = ToolRunner(CatalogGameSource(listing), GAME_ID, "blue").run("check_coverage", team="blue")
    assert [g.reason for g in coverage.unavailable_games] == [ABILITIES_UNREADABLE]

    def failed_read(path):
        def read(_entry):
            raise OSError(errno.EIO, "Invented read failure", str(path))

        return read

    # A failed read from disk is put on the file that failed.
    for path, reason in ((original.supplement, ABILITIES_UNREADABLE), (original.feed, ROUNDS_UNREADABLE)):
        listing = Catalog({GAME_ID: original}, [])
        runner = ToolRunner(CatalogGameSource(listing, failed_read(path)), GAME_ID, "blue")
        assert [g.reason for g in runner.run("check_coverage", team="blue").unavailable_games] == [reason]


def test_games_whose_agents_are_not_recorded_are_reported():
    source = sample_source()
    detail, _ = source.read_game(GAME_ID)
    runner = ToolRunner(CatalogGameSource(Catalog(dict(source.entries), []), lambda _: (detail, {})), GAME_ID, "blue")
    games = runner.run("find_games", team="blue", agents=["Jett"])
    assert games.games == []
    assert [(g.label.game_id, g.reason) for g in games.unavailable_games] == [(GAME_ID, "agents not recorded")]
    coverage = runner.run("check_coverage", team="blue", agents=["Jett"])
    assert [g.reason for g in coverage.unavailable_games] == ["agents not recorded"]
    assert coverage.sample.round_count == 0


def test_games_without_a_recorded_map_are_reported():
    source = sample_source()
    entry = source.entries[GAME_ID]
    unmapped = Catalog({GAME_ID: replace(entry, game=entry.game.model_copy(update={"map": None}))}, [])
    runner = ToolRunner(CatalogGameSource(unmapped, lambda e: source.read_game(e.game.id)), GAME_ID, "blue")
    games = runner.run("find_games", map="Ascent")
    assert games.games == []
    assert [(g.label.game_id, g.reason) for g in games.unavailable_games] == [(GAME_ID, "map not recorded")]
    coverage = runner.run("check_coverage", team="blue", map="Ascent")
    assert [g.reason for g in coverage.unavailable_games] == ["map not recorded"]
    # Blue played no Omen, so the game is ruled out whatever its map.
    omen = runner.run("check_coverage", team="blue", map="Ascent", agents=["Omen"])
    assert (omen.sample.round_count, omen.unavailable_games) == (0, [])
    jett = runner.run("check_coverage", team="blue", map="Ascent", agents=["Jett"])
    assert [g.reason for g in jett.unavailable_games] == ["map not recorded"]


def test_a_side_the_team_never_played_rules_out_a_game_whose_map_is_not_recorded():
    source = sample_source()
    entry = source.entries[GAME_ID]
    detail, data = source.read_game(GAME_ID)
    # Blue attacked in every round.
    attacked = detail.model_copy(deep=True)
    for record in attacked.rounds:
        next(team for team in record.teams if team.team_id == "blue").side = "attacker"
    unmapped = Catalog({GAME_ID: replace(entry, game=entry.game.model_copy(update={"map": None}))}, [])
    runner = ToolRunner(CatalogGameSource(unmapped, lambda _: (attacked, data)), GAME_ID, "blue")
    defense = runner.run("check_coverage", team="blue", map="Ascent", side="defense")
    assert (defense.sample.round_count, defense.unavailable_games) == (0, [])
    attack = runner.run("check_coverage", team="blue", map="Ascent", side="attack")
    assert [g.reason for g in attack.unavailable_games] == ["map not recorded"]
    assert runner.run("find_games").sample.game_count == 1


def test_a_name_two_teams_share_is_refused():
    source = sample_source()
    entry = source.entries[GAME_ID]
    detail, data = source.read_game(GAME_ID)
    teams = [team.model_copy(update={"id": f"{team.id}-2"}) for team in entry.game.teams]
    other = replace(entry, game=entry.game.model_copy(update={"id": "other", "teams": teams}))
    listing = Catalog({GAME_ID: entry, "other": other}, [])
    runner = ToolRunner(
        CatalogGameSource(listing, lambda e: (detail.model_copy(update={"game": e.game}), data)), GAME_ID, "blue"
    )
    with pytest.raises(ValueError, match="More than one team is called 'Cloud9'"):
        runner.run("find_games", team="Cloud9")
    assert [row.label.game_id for row in runner.run("find_games", team="blue-2").games] == ["other"]


def test_coverage_counts_and_capabilities(runner):
    result = runner.run(
        "check_coverage", team="Cloud9", map=" ascent ", agents=["add6443a-41bd-e414-f6ad-e58d267f4e95"]
    )
    assert (result.sample.game_count, result.sample.round_count) == (1, 2)
    rows = [
        result.kills,
        result.ability_casts,
        result.positions,
        result.caster_positions,
        result.loadout_value,
        result.spike_plant,
    ]
    assert [(row.count, row.out_of, [r.round_number for r in row.rounds]) for row in rows] == [
        (1, 2, [2]),
        (1, 2, [1]),
        (2, 2, [1, 2]),
        (1, 2, [1]),
        (2, 2, [1, 2]),
        (1, 2, [1]),
    ]
    assert all(row.left_out == [] for row in rows)
    assert result.does_not_have == [
        "Continuous movement",
        "Where an ability landed",
        "Who could see whom, sound, or comms",
        "Tournament names, map picks and bans",
        "Video",
    ]
    empty = runner.run("check_coverage", team="blue", agents=["Jett", "Sage"])
    assert (empty.sample.game_count, empty.sample.round_count) == (0, 0)
    assert (empty.kills.count, empty.kills.out_of) == (None, 0)
    assert "count" in empty.kills.missing
    assert runner.run("find_games", agents=["Jett", "Sage"]).games == []
    assert runner.run("find_games", team="red", agents=["Jett"]).games == []
    assert runner.run("find_games", team="red", agents=["sage"]).sample.game_count == 1
