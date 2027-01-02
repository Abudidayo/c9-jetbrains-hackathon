import time
from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest
from test_harness_find import GAME_ID, EditedRound, variant_runner
from test_harness_runner import Clock

from scouter import economy as panel_economy
from scouter.catalog import Catalog
from scouter.duels import collect_duel_evidence, count_duels
from scouter.economy import RULE, economy
from scouter.harness import checker
from scouter.harness.checker import check_draft
from scouter.harness.draft import Claim, Draft
from scouter.harness.results import CountResult, CountRow, Sample
from scouter.harness.runner import MAX_TOOL_CALLS, QUESTION_SECONDS, LimitReached, ToolRunner
from scouter.harness.sentences import sentence
from scouter.harness.source import CatalogGameSource, sample_source
from scouter.models import Kill, RoundRef
from scouter.utility import seconds_since, shown

SECOND = "invented.2.ascent"


@pytest.fixture
def runner():
    return ToolRunner(sample_source(), GAME_ID, "blue")


def find_rounds(runner, **filters):
    games = runner.run("find_games")
    return runner.run("find_rounds", game_set=games.name, team="blue", **filters)


def by_buy(result):
    return {(row.team_id, row.buy_level): row for row in result.rows}


def judge(runner, result, text, rounds):
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=rounds)])
    verdict = check_draft(draft, runner.results, question="What happened?", open_game_id=GAME_ID, coach_team_id="blue")
    return {problem.rule for problem in verdict.problems}


def test_count_results_have_their_own_names_and_require_a_round_set(runner):
    selected = find_rounds(runner)
    assert (selected.team_id, selected.team_label) == ("blue", "Cloud9")
    for name in ("R99", selected.game_set, []):
        with pytest.raises(ValueError, match="Unknown round set"):
            runner.run("economy", round_set=name)
    economy_count = runner.run("economy", round_set=selected.name, team="blue")
    duels_count = runner.run("duels", round_set=selected.name, player="Kite")
    with pytest.raises(ValueError, match="Unknown round set"):
        runner.run("duels", round_set=economy_count.name)
    for result, name, tool, panel, filters in [
        (economy_count, "C1", "economy", "Economy", {"team": "blue"}),
        (duels_count, "C2", "duels", "Duels", {"player": "Kite", "against": None}),
    ]:
        assert isinstance(result, CountResult)
        assert (result.name, result.tool, result.opens_in, result.filters) == (name, tool, panel, filters)
        assert result.round_set == selected.name and selected.definition in result.definition
        assert result.sample == selected.sample
        assert [game.game_id for game in result.games] == [GAME_ID]
        assert result.by_game == result.by_opponent == result.excluded_rounds == []
        assert result.rows and all(isinstance(row, CountRow) for row in result.rows)
        assert all(row.sample.round_count == row.out_of for row in result.rows)


def test_economy_counts_one_team_and_agrees_with_panel_round_by_round(runner):
    selected = find_rounds(runner)
    detail, _ = sample_source().read_game(GAME_ID)
    panel = economy(detail)
    # The round set's team unless another is asked for.
    for team, team_id, name in ((None, "blue", "Cloud9"), ("Team Liquid", "red", "Team Liquid")):
        result = runner.run("economy", round_set=selected.name, team=team)
        assert result.filters == {"team": team or "blue"}
        assert name in result.definition
        assert set(by_buy(result)) == {(team_id, kind) for kind in panel.kinds}
        known = [buy for buy in panel.buys if buy.team_id == team_id and buy.kind is not None]
        for row in result.rows:
            expected = [buy for buy in known if buy.kind == row.buy_level]
            assert (row.label, row.names) == (f"{name}, {row.buy_level}", [name, row.buy_level])
            assert (row.count, row.out_of) == (len(expected), len(known))
            assert row.left_out == []
            assert [buy.model_dump(exclude={"game_id"}) for buy in row.buys] == [buy.model_dump() for buy in expected]
            assert [(ref.game_id, ref.round_number) for ref in row.rounds] == [
                (GAME_ID, buy.round_number) for buy in expected
            ]
    dump = result.model_dump()
    assert {"team_id", "buy_level", "buys"} <= dump["rows"][0].keys()
    assert dump["rule"]["min_half_buy_loadout"] == RULE.half_buy_from
    assert dump["rule"]["min_full_buy_loadout"] == RULE.full_buy_from


def test_economy_names_a_team_by_its_name_when_another_team_shares_it():
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    entry = source.entries[GAME_ID]
    blue, red = entry.game.teams
    # Invented: another game in the library has a different team also called Cloud9.
    other = entry.game.model_copy(update={"id": "invented.c9", "teams": [blue.model_copy(update={"id": "c9b"}), red]})
    listing = Catalog({GAME_ID: entry, "invented.c9": replace(entry, game=other)}, [])
    runner = ToolRunner(CatalogGameSource(listing, lambda _: (detail, data)), GAME_ID, "blue")
    runner.run("check_coverage", team="blue")
    result = runner.run("economy", round_set=find_rounds(runner).name)
    eco = by_buy(result)["blue", "eco"]
    assert (eco.label, eco.names) == ("Cloud9 (id blue), eco", ["Cloud9", "eco"])
    text = f"Cloud9 played an eco in {eco.count} of {eco.out_of} rounds, round 2, only a few rounds."
    assert judge(runner, result, text, eco.rounds) == set()


def test_economy_filters_team_and_counts_only_selected_rounds(runner):
    rounds = find_rounds(runner, buy_level="eco")
    result = runner.run("economy", round_set=rounds.name, team="  CLOUD9 ")
    assert result.sample == rounds.sample
    assert {row.team_id for row in result.rows} == {"blue"}
    assert [(row.buy_level, row.count, row.out_of) for row in result.rows] == [
        ("pistol", 0, 1),
        ("eco", 1, 1),
        ("half buy", 0, 1),
        ("full buy", 0, 1),
    ]
    assert [buy.round_number for row in result.rows for buy in row.buys] == [2]


def test_missing_loadout_leaves_out_the_team_but_keeps_the_pistol():
    detail, data = sample_source().read_game(GAME_ID)
    variant = detail.model_copy(deep=True)
    for record in variant.rounds:
        next(team for team in record.teams if team.team_id == "blue").loadout_value = None
    runner = variant_runner(variant, data)
    runner.run("check_coverage", team="blue")
    rounds = find_rounds(runner)
    result = runner.run("economy", round_set=rounds.name)
    # Cloud9 has no buy level in round 2, so the result leaves it out.
    assert [ref.round_number for ref in result.sample.rounds] == [1]
    assert [(loss.round_number, loss.reason) for loss in result.excluded_rounds] == [
        (2, "loadout value not recorded for the selected teams")
    ]
    assert all(row.out_of == 1 and row.left_out == [] for row in result.rows)
    pistol = by_buy(result)["blue", "pistol"]
    assert pistol.count == 1
    (buy,) = pistol.buys
    assert buy.round_number == 1 and buy.loadout_value is None and buy.missing["loadout_value"]
    liquid = runner.run("economy", round_set=rounds.name, team="red")
    red_eco = by_buy(liquid)["red", "eco"]
    assert (red_eco.count, red_eco.out_of, [ref.round_number for ref in red_eco.rounds]) == (1, 2, [2])
    # Team Liquid's result keeps round 2, and Cloud9's doesn't.
    text = "Team Liquid played an eco in 1 of 2 rounds, round 2, only a few rounds."
    assert judge(runner, liquid, text, red_eco.rounds) == set()
    assert 2 in judge(runner, result, "Cloud9 played an eco in round 2.", red_eco.rounds)

    selected = runner.run("find_rounds", game_set=rounds.game_set, team="blue", pistol=False)
    result = runner.run("economy", round_set=selected.name, team="blue")
    assert result.sample.round_count == 0
    assert (
        result.excluded_rounds[0].round_number == 2 and "loadout value not recorded" in result.excluded_rounds[0].reason
    )
    assert all(row.count is None and row.out_of == 0 and row.missing["count"] for row in result.rows)


def test_duels_agrees_with_panel_fights_wins_rosters_and_rounds(runner):
    selected = find_rounds(runner)
    detail, data = sample_source().read_game(GAME_ID)
    expected = count_duels([collect_duel_evidence(detail, data)])
    result = runner.run("duels", round_set=selected.name)
    assert [row.player_ids for row in result.rows] == [pair.player_ids for pair in expected.pairs]
    for row, pair in zip(result.rows, expected.pairs, strict=True):
        scope = [
            RoundRef(game_id=game.game_id, round_number=n)
            for game in pair.counted_over.games
            for n in game.round_numbers
        ]
        assert row.sample.rounds == scope
        assert (row.fight_count, row.wins_by_player) == (pair.fight_count, pair.wins_by_player)
        assert {(ref.game_id, ref.round_number) for ref in row.rounds} == {
            (fight.game_id, fight.round_number) for fight in pair.fights
        }
        assert row.count == len(row.rounds) and row.out_of == len(scope)
        roster = [player for team in expected.rosters for player in team.players if player.player_id in pair.player_ids]
        assert {(p.game_id, p.player_id, p.player_name, p.agent) for p in row.players} == {
            (GAME_ID, p.player_id, p.name, p.agent) for p in roster
        }
        for actual, fight in zip(row.fights, pair.fights, strict=True):
            assert (actual.game_id, actual.round_number, actual.killer_id, actual.victim_id) == (
                fight.game_id,
                fight.round_number,
                fight.killer_id,
                fight.victim_id,
            )
            assert actual.seconds == shown(seconds_since(data[fight.round_number].started_at, fight.at))
    assert result.model_dump()["rows"][0]["fights"]


def test_duels_counts_the_subset_and_returns_zero_for_a_pair_with_no_fights(runner):
    pistol = find_rounds(runner, pistol=True)
    (row,) = runner.run("duels", round_set=pistol.name, player="KITE", against=" fErN ").rows
    assert row.player_ids == ("fern", "kite")
    assert (row.count, row.out_of, row.fight_count, row.wins_by_player) == (0, 1, 0, {"fern": 0, "kite": 0})
    assert row.missing == {} and row.rounds == row.fights == row.left_out == []

    eco = runner.run("find_rounds", game_set=pistol.game_set, team="blue", buy_level="eco")
    (row,) = runner.run("duels", round_set=eco.name, against="Fern").rows
    assert (row.count, row.out_of, row.fight_count) == (1, 1, 1)
    assert [fight.round_number for fight in row.fights] == [2]


def test_duels_counts_fights_and_rounds_separately_and_ignores_teamkills_and_selfkills():
    detail, data = sample_source().read_game(GAME_ID)

    def extra_events(timeline):
        kill = next(event for event in timeline.events if isinstance(event, Kill))
        second = kill.model_copy(
            update={"at": kill.at + timedelta(seconds=1), "killer_id": kill.victim_id, "victim_id": kill.killer_id}
        )
        teamkill = kill.model_copy(update={"label": "teamkill"})
        selfkill = kill.model_copy(update={"label": "selfkill"})
        same_player = kill.model_copy(update={"victim_id": kill.killer_id})
        return timeline.model_copy(update={"events": [*timeline.events, second, teamkill, selfkill, same_player]})

    runner = variant_runner(detail, {**data, 2: EditedRound(data[2], extra_events)})
    selected = find_rounds(runner)
    result = runner.run("duels", round_set=selected.name)
    (row,) = result.rows
    assert (row.count, row.out_of, row.fight_count, row.wins_by_player) == (1, 2, 2, {"fern": 1, "kite": 1})
    assert [ref.round_number for ref in row.rounds] == [2]
    assert result.excluded_kills == []


@pytest.mark.parametrize(
    ("edit", "reason"),
    [
        (lambda data: replace(data, times_unusable=True), "round times could not be used"),
        (lambda data: replace(data, started_at=None), "round timeline not recorded"),
        (
            lambda data: EditedRound(data, lambda timeline: timeline.model_copy(update={"events": [], "players": []})),
            "no opposing players were recorded in this round",
        ),
    ],
)
def test_duels_reports_rounds_its_panel_leaves_out(edit, reason):
    detail, data = sample_source().read_game(GAME_ID)
    runner = variant_runner(detail, {**data, 2: edit(data[2])})
    selected = find_rounds(runner)
    result = runner.run("duels", round_set=selected.name, player="kite", against="fern")
    assert [ref.round_number for ref in result.sample.rounds] == [1]
    assert [(loss.round_number, loss.reason) for loss in result.excluded_rounds] == [(2, reason)]
    (row,) = result.rows
    assert (row.count, row.out_of) == (0, 1)


def test_duels_keeps_rounds_the_panel_can_count_and_names_the_pair_specific_loss():
    detail, data = sample_source().read_game(GAME_ID)

    def other_opponent(timeline):
        players = [
            sample.model_copy(update={"player_id": "robin", "name": "Robin"}) if sample.player_id == "fern" else sample
            for sample in timeline.players
        ]
        return timeline.model_copy(update={"players": players})

    runner = variant_runner(detail, {**data, 1: EditedRound(data[1], other_opponent)})
    selected = find_rounds(runner)
    result = runner.run("duels", round_set=selected.name, player="Kite", against="Fern")
    assert result.sample == selected.sample
    (row,) = result.rows
    assert (row.count, row.out_of) == (1, 1)
    assert [(r.round_number, r.reason) for r in row.left_out] == [
        (1, "the records do not put both players on opposing teams in this round")
    ]


@pytest.mark.parametrize(
    ("unknown", "reason"),
    [(True, "a player's team was not recorded"), (False, "the records put a player on more than one team")],
)
def test_duels_reports_unassigned_kills_using_game_wide_membership(unknown, reason):
    detail, data = sample_source().read_game(GAME_ID)
    if unknown:

        def edit(timeline):
            return timeline.model_copy(
                update={
                    "events": [
                        event.model_copy(update={"killer_id": "unrecorded"}) if isinstance(event, Kill) else event
                        for event in timeline.events
                    ]
                }
            )

        data = {**data, 2: EditedRound(data[2], edit)}
    else:
        reported = {**data[1].reported_teams, "fern": {"blue", "red"}}
        data = {**data, 1: replace(data[1], reported_teams=reported)}
    runner = variant_runner(detail, data)
    selected = find_rounds(runner, buy_level="eco")
    result = runner.run("duels", round_set=selected.name)
    (kill,) = result.excluded_kills
    assert (kill.game_id, kill.round_number, kill.killer_id, kill.victim_id, kill.reason) == (
        GAME_ID,
        2,
        "unrecorded" if unknown else "fern",
        "kite",
        reason,
    )
    assert all(row.fight_count != 1 for row in result.rows)


def blank_kill(*, killer=False, victim=False, beside_fight=False):
    """Round 2's kill, Fern's of Kite, without its killer's ID, its victim's, or both. Beside the fight, it can come as
    a second kill as well."""

    def edit(timeline):
        events = []
        for event in timeline.events:
            if isinstance(event, Kill):
                blank = event.model_copy(
                    update={
                        "at": event.at + timedelta(seconds=1),
                        "killer_id": "" if killer else event.killer_id,
                        "victim_id": "" if victim else event.victim_id,
                    }
                )
                events.extend([event, blank] if beside_fight else [blank])
            else:
                events.append(event)
        return timeline.model_copy(update={"events": events})

    return edit


@pytest.mark.parametrize(
    "edit",
    [
        blank_kill(victim=True),
        blank_kill(killer=True),
        blank_kill(killer=True, victim=True),
        blank_kill(victim=True, beside_fight=True),
    ],
    ids=["no_victim_id", "no_killer_id", "no_ids", "beside_a_fight"],
)
def test_duels_leaves_a_round_out_for_a_pair_whose_fight_a_kill_without_a_player_may_be(edit):
    # Invented: a kill in round 2 doesn't say who one of its players was, so it may have been Fern's fight with Kite.
    # How often they fought there can't be said, even beside a fight they had.
    detail, data = sample_source().read_game(GAME_ID)
    runner = variant_runner(detail, {**data, 2: EditedRound(data[2], edit)})
    result = runner.run("duels", round_set=find_rounds(runner).name, player="Kite", against="Fern")
    assert [ref.round_number for ref in result.sample.rounds] == [1, 2]
    assert [kill.reason for kill in result.excluded_kills] == ["the kill does not say who one of its players was"]
    (row,) = result.rows
    assert (row.count, row.out_of, row.fight_count, row.wins_by_player, row.fights) == (
        0,
        1,
        0,
        {"fern": 0, "kite": 0},
        [],
    )
    assert [(ref.round_number, ref.reason) for ref in row.left_out] == [
        (2, "a kill in this round does not say who one of its players was, so it may have been their fight")
    ]


def test_a_player_with_a_blank_id_is_no_one_in_any_game():
    # Invented: Kite's ID is blank in both games, and the player goes by Lark in the first and by Wren in the second.
    # Neither can be told from the other, so Fern's kills of them are no pair's fights.
    detail, data = sample_source().read_game(GAME_ID)
    second = detail.model_copy(update={"game": detail.game.model_copy(update={"id": SECOND})})

    def blanked(name):
        def player(sample):
            return sample.model_copy(update={"player_id": "", "name": name}) if sample.player_id == "kite" else sample

        def edit(timeline):
            events = [
                event.model_copy(update={"victim_id": ""}) if isinstance(event, Kill) else event
                for event in timeline.events
            ]
            players, roster = [player(p) for p in timeline.players], [player(p) for p in timeline.roster]
            return timeline.model_copy(update={"players": players, "roster": roster, "events": events})

        return {
            number: EditedRound(
                replace(
                    record, reported_teams={key.replace("kite", ""): ids for key, ids in record.reported_teams.items()}
                ),
                edit,
            )
            for number, record in data.items()
        }

    stats = count_duels(
        [collect_duel_evidence(detail, blanked("Lark")), collect_duel_evidence(second, blanked("Wren"))]
    )
    assert stats.pairs == []
    assert [player.name for roster in stats.rosters for player in roster.players] == ["Fern", "Fern"]
    assert [(kill.game_id, kill.killer_id, kill.victim_id, kill.reason) for kill in stats.excluded_kills] == [
        (GAME_ID, "fern", "", "unknown_team"),
        (SECOND, "fern", "", "unknown_team"),
    ]

    runner = variant_runner(detail, blanked("Lark"))
    selected = find_rounds(runner)
    with pytest.raises(ValueError, match="No player matches 'Lark'"):
        runner.run("duels", round_set=selected.name, against="Lark")
    result = runner.run("duels", round_set=selected.name)
    assert result.rows == []
    assert [(kill.victim_id, kill.reason) for kill in result.excluded_kills] == [
        ("", "the kill does not say who one of its players was")
    ]


def test_duels_refuses_unknown_ambiguous_and_duplicate_player_filters(runner):
    selected = find_rounds(runner)
    with pytest.raises(ValueError, match="No player matches 'unknown'"):
        runner.run("duels", round_set=selected.name, against="unknown")
    with pytest.raises(ValueError, match="two different players"):
        runner.run("duels", round_set=selected.name, player="Kite", against="KITE")

    detail, data = sample_source().read_game(GAME_ID)

    def same_names(timeline):
        players = [sample.model_copy(update={"name": "Same"}) for sample in timeline.players]
        return timeline.model_copy(update={"players": players})

    variant = variant_runner(detail, {number: EditedRound(record, same_names) for number, record in data.items()})
    selected = find_rounds(variant)
    with pytest.raises(ValueError, match="More than one player matches"):
        variant.run("duels", round_set=selected.name, player="SAME")


def two_game_runner(
    *,
    new_opponent,
    new_players=False,
    missing_loadout=False,
    no_timelines=False,
    no_roster=False,
    unknown_opponent=False,
    second_names=None,
    kite_name=None,
    second_numbers=None,
):
    """The invented game and an invented copy of it, against the same team, another team, or other players. The copy
    can lack Cloud9's loadout values, the timelines of its rounds or its roster, record its opponent with neither an
    ID nor a name, give its two teams other names, Cloud9's first, or give its rounds other numbers. Kite can go by
    another name in both games."""
    numbers = second_numbers or {}
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    entry = source.entries[GAME_ID]
    blue, red = detail.game.teams
    if unknown_opponent:
        opponent = red.model_copy(update={"id": "", "name": None})
    elif new_opponent:
        opponent = red.model_copy(update={"id": "orange", "name": "Invented opponent"})
    else:
        opponent = red
    teams = [blue, opponent]
    if second_names is not None:
        teams = [team.model_copy(update={"name": name}) for team, name in zip(teams, second_names, strict=True)]
    game = detail.game.model_copy(
        update={"id": SECOND, "started_at": datetime(2026, 10, 30, tzinfo=UTC), "teams": teams}
    )

    def copied(team):
        if team.team_id == red.id:
            return team.model_copy(update={"team_id": opponent.id})
        return team.model_copy(update={"loadout_value": None}) if missing_loadout else team

    variant = detail.model_copy(
        update={
            "game": game,
            "rounds": [
                record.model_copy(
                    update={
                        "number": numbers.get(record.number, record.number),
                        "teams": [copied(t) for t in record.teams],
                    }
                )
                for record in detail.rounds
            ],
        }
    )

    red_ids = {p.player_id for record in data.values() for p in record.timeline(GAME_ID).players if p.team_id == red.id}
    new_id = {player_id: f"{player_id}-2" if new_players else player_id for player_id in red_ids}

    def named(player):
        return player.model_copy(update={"name": kite_name}) if player.player_id == "kite" else player

    def renamed(timeline):
        if kite_name is None:
            return timeline
        return timeline.model_copy(
            update={
                "players": [named(p) for p in timeline.players or []],
                "roster": [named(p) for p in timeline.roster],
            }
        )

    def mapped_players(timeline):
        timeline = renamed(timeline)
        players = [
            p.model_copy(update={"team_id": opponent.id, "player_id": new_id[p.player_id]})
            if p.team_id == red.id
            else p
            for p in timeline.players
        ]
        events = timeline.events
        if events is not None:
            events = [
                event.model_copy(
                    update={
                        "killer_id": new_id.get(event.killer_id, event.killer_id),
                        "victim_id": new_id.get(event.victim_id, event.victim_id),
                    }
                )
                if isinstance(event, Kill)
                else event
                for event in events
            ]
        if no_roster:
            return timeline.model_copy(update={"players": None, "roster": [], "events": events})
        return timeline.model_copy(update={"players": players, "events": events})

    variant_data = {
        numbers.get(number, number): EditedRound(
            replace(
                record,
                reported_teams={
                    new_id.get(id_, id_): {opponent.id if team == red.id else team for team in ids}
                    for id_, ids in record.reported_teams.items()
                },
                started_at=None if no_timelines else record.started_at,
            ),
            mapped_players,
        )
        for number, record in data.items()
    }
    first_data = data if kite_name is None else {n: EditedRound(record, renamed) for n, record in data.items()}
    listing = Catalog({GAME_ID: entry, SECOND: replace(entry, game=game)}, [])
    return ToolRunner(
        CatalogGameSource(listing, lambda e: (detail, first_data) if e.game.id == GAME_ID else (variant, variant_data)),
        GAME_ID,
        "blue",
    )


@pytest.mark.parametrize("new_opponent", [False, True], ids=["same_opponent", "two_opponents"])
def test_count_splits_per_game_and_opponent_and_preserves_game_on_references(new_opponent):
    runner = two_game_runner(new_opponent=new_opponent)
    selected = find_rounds(runner)

    for tool, filters, pick in [
        ("economy", {"team": "CLOUD9"}, lambda r: r.buy_level == "eco"),
        ("duels", {"player": "Fern", "against": "Kite"}, lambda r: True),
    ]:
        result = runner.run(tool, round_set=selected.name, **filters)
        (overall,) = [row for row in result.rows if pick(row)]
        assert (overall.count, overall.out_of) == (2, 4)
        assert overall.sample.game_ids == [GAME_ID, SECOND]
        assert [(ref.game_id, ref.round_number) for ref in overall.rounds] == [(GAME_ID, 2), (SECOND, 2)]
        assert result.sample == selected.sample
        assert [split.game.game_id for split in result.by_game] == [GAME_ID, SECOND]
        for split in result.by_game:
            (row,) = [row for row in split.rows if pick(row)]
            assert (row.count, row.out_of) == (1, 2)
            assert row.sample.game_ids == [split.game.game_id]
            assert [ref.game_id for ref in row.rounds] == [split.game.game_id]
        assert result.games_without_opponent == []
        dumped = result.model_dump()
        evidence_field = "buys" if tool == "economy" else "fights"
        assert evidence_field in dumped["by_game"][0]["rows"][0]
        if new_opponent:
            assert [(split.opponent, split.game_ids) for split in result.by_opponent] == [
                ("Team Liquid", [GAME_ID]),
                ("Invented opponent", [SECOND]),
            ]
            for split in result.by_opponent:
                (row,) = [row for row in split.rows if pick(row)]
                assert (row.count, row.out_of, row.sample.game_ids) == (1, 2, split.game_ids)
        else:
            (split,) = result.by_opponent
            assert (split.opponent, split.game_ids) == ("Team Liquid", [GAME_ID, SECOND])
            assert split.rows == result.rows


def test_count_splits_every_game_of_the_round_set_even_one_with_nothing_counted():
    # Invented: the second game has neither Cloud9's loadout values nor round timelines nor a roster, so neither tool
    # counts a round in it. The round set still spans both games.
    runner = two_game_runner(new_opponent=True, missing_loadout=True, no_timelines=True, no_roster=True)
    selected = find_rounds(runner, pistol=False)
    assert selected.sample.game_ids == [GAME_ID, SECOND]
    for tool, filters in [("economy", {"team": "Cloud9"}), ("duels", {"player": "Kite", "against": "Fern"})]:
        result = runner.run(tool, round_set=selected.name, **filters)
        assert result.sample.game_ids == [GAME_ID]
        assert [(ref.game_id, ref.round_number) for ref in result.excluded_rounds] == [(SECOND, 2)]
        assert [split.game.game_id for split in result.by_game] == [GAME_ID, SECOND]
        first, second = result.by_game
        assert [(row.names, row.count, row.out_of) for row in first.rows] == [
            (row.names, row.count, row.out_of) for row in result.rows
        ]
        # The players keep their names in a game without a roster.
        assert [row.names for row in second.rows] == [row.names for row in result.rows]
        assert all(row.count is None and row.out_of == 0 and row.missing["count"] for row in second.rows)
        assert [(split.opponent, split.game_ids) for split in result.by_opponent] == [
            ("Team Liquid", [GAME_ID]),
            ("Invented opponent", [SECOND]),
        ]


def test_count_lists_the_games_that_no_opponent_split_has():
    # Invented: the second game records Cloud9's opponent with neither an ID nor a name.
    runner = two_game_runner(new_opponent=True, unknown_opponent=True)
    selected = find_rounds(runner, pistol=False)
    assert selected.sample.game_ids == [GAME_ID, SECOND]
    for tool, filters in [("economy", {"team": "Cloud9"}), ("duels", {"player": "Fern", "against": "Kite"})]:
        result = runner.run(tool, round_set=selected.name, **filters)
        assert [split.game.game_id for split in result.by_game] == [GAME_ID, SECOND]
        assert [(split.opponent, split.game_ids) for split in result.by_opponent] == [("Team Liquid", [GAME_ID])]
        assert [(game.label.game_id, game.reason) for game in result.games_without_opponent] == [
            (SECOND, "the opponent has neither an ID nor a name")
        ]


def test_a_count_of_no_team_says_why_it_has_no_opponent():
    # Invented: no team called Invented Missing Team played either game.
    runner = two_game_runner(new_opponent=True)
    result = runner.run("economy", round_set=find_rounds(runner).name, team="Invented Missing Team")
    assert result.rows == []
    assert result.by_opponent == []
    assert [(game.label.game_id, game.reason) for game in result.games_without_opponent] == [
        (GAME_ID, "the result counts no team, so it has no opponent"),
        (SECOND, "the result counts no team, so it has no opponent"),
    ]


def test_economy_splits_by_the_counted_teams_opponents():
    runner = two_game_runner(new_opponent=False)
    result = runner.run("economy", round_set=find_rounds(runner).name, team="Team Liquid")
    assert {row.team_id for row in result.rows} == {"red"}
    (split,) = result.by_opponent
    assert (split.opponent, split.game_ids) == ("Cloud9", [GAME_ID, SECOND])


@pytest.mark.parametrize(
    ("text", "both_games", "passes"),
    [
        ("Cloud9 played an eco in 2 of 2 rounds across 2 games against Team Liquid, only a few rounds.", True, False),
        (
            "Cloud9 played an eco in 2 of 2 rounds across 2 games against Team Liquid and Invented opponent, only a "
            "few rounds.",
            True,
            True,
        ),
        (
            "Cloud9 played an eco in 2 of 2 rounds across 2 games against Team Liquid & Invented opponent, only a few "
            "rounds.",
            True,
            True,
        ),
        ("Cloud9 played an eco in 1 of 1 rounds against Team Liquid, only a few rounds.", False, True),
        ("Cloud9 played an eco in round 2 against Team Liquid.", True, False),
    ],
)
def test_a_claim_against_a_team_is_about_games_against_it(text, both_games, passes):
    # Invented: Cloud9 played an eco on defense in round 2 of both games, the first against Team Liquid and the second
    # against another team.
    runner = two_game_runner(new_opponent=True)
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="defender", buy_level="eco")
    result = runner.run("economy", round_set=selected.name, team="Cloud9")
    eco = by_buy(result)["blue", "eco"]
    assert [(ref.game_id, ref.round_number) for ref in eco.rounds] == [(GAME_ID, 2), (SECOND, 2)]
    rounds = eco.rounds if both_games else eco.rounds[:1]
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=rounds)])
    verdict = check_draft(
        draft, runner.results, question="What did they buy?", open_game_id=GAME_ID, coach_team_id="blue"
    )
    if passes:
        assert verdict.passed, verdict.problems
    else:
        assert [(problem.rule, problem.reason.split(", but")[0]) for problem in verdict.problems] == [
            (15, "The claim is about games against Team Liquid")
        ]


ROUND_5_NOT_LIQUID = "'round 5' isn't a round of the games against Team Liquid"
ROUND_2_NOT_OTHER = "'round 2' isn't a round of the games against Invented opponent"


@pytest.mark.parametrize(
    ("tool", "text", "turned_down"),
    [
        (
            "economy",
            "Cloud9 played an eco in round 2 against Team Liquid. Cloud9 played an eco in round 5 against Invented "
            "opponent.",
            [],
        ),
        ("economy", "Cloud9 played an eco in rounds 2 and 5 against Team Liquid and Invented opponent.", []),
        (
            "economy",
            "Cloud9 played an eco in round 5 against Team Liquid. Cloud9 played an eco in round 2 against Invented "
            "opponent.",
            [ROUND_5_NOT_LIQUID, ROUND_2_NOT_OTHER],
        ),
        # A sentence about buys names another team only at its end, so these are about fights.
        ("duels", "Fern and Kite fought in round 2 against Team Liquid and in round 5 against Invented opponent.", []),
        (
            "duels",
            "Fern and Kite fought in round 5 against Team Liquid and in round 2 against Invented opponent.",
            [ROUND_5_NOT_LIQUID, ROUND_2_NOT_OTHER],
        ),
        (
            "duels",
            "Against Team Liquid, Fern and Kite fought in round 2, and against Invented opponent in round 5.",
            [],
        ),
        (
            "duels",
            "Against Team Liquid, Fern and Kite fought in round 5, and against Invented opponent in round 2.",
            [ROUND_5_NOT_LIQUID, ROUND_2_NOT_OTHER],
        ),
        # "vs." ends no sentence.
        (
            "duels",
            "Fern and Kite fought in round 2 vs. Team Liquid. Fern and Kite fought in round 5 vs. Invented opponent.",
            [],
        ),
        (
            "duels",
            "Fern and Kite fought in round 5 vs. Team Liquid. Fern and Kite fought in round 2 vs. Invented opponent.",
            [ROUND_5_NOT_LIQUID, ROUND_2_NOT_OTHER],
        ),
        ("duels", "Fern and Kite fought in rounds 2 and 5 against Team Liquid as well as Invented opponent.", []),
    ],
)
def test_a_round_named_next_to_an_opponent_is_a_round_of_a_game_against_it(tool, text, turned_down):
    # Invented: on defense, Cloud9 played an eco and Fern and Kite fought in round 2 against Team Liquid, and in round
    # 5 of a second game against another team.
    runner = two_game_runner(new_opponent=True, second_numbers={2: 5})
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="defender", buy_level="eco")
    if tool == "economy":
        result = runner.run("economy", round_set=selected.name, team="Cloud9")
        row = by_buy(result)["blue", "eco"]
    else:
        result = runner.run("duels", round_set=selected.name, player="Kite", against="Fern")
        (row,) = result.rows
    assert [(ref.game_id, ref.round_number) for ref in row.rounds] == [(GAME_ID, 2), (SECOND, 5)]
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
    verdict = check_draft(draft, runner.results, question="What happened?", open_game_id=GAME_ID, coach_team_id="blue")
    assert [(problem.rule, problem.reason.split(" (")[0]) for problem in verdict.problems] == [
        (15, reason) for reason in turned_down
    ]


@pytest.mark.parametrize(
    ("text", "problems"),
    [
        (
            "Fern and Kite fought in 1 of 1 rounds, only a few rounds, against Team Liquid, including round 2, then "
            "in 1 of 1 rounds, only a few rounds, against Invented opponent.",
            [],
        ),
        (
            "Fern and Kite fought in 1 of 1 rounds, only a few rounds, against Team Liquid, including round 5, then "
            "in 1 of 1 rounds, only a few rounds, against Invented opponent.",
            [(1, "Replace 'round 5' with a supported round number from the cited result.")],
        ),
    ],
)
def test_a_round_named_next_to_opponents_goes_with_the_count_of_their_games(text, problems):
    # Invented: Fern and Kite fought in round 2 against Team Liquid, and in round 5 of a second game against another
    # team. Each round is nearer the second count, but the first is over the game against Team Liquid.
    runner = two_game_runner(new_opponent=True, second_numbers={2: 5})
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="defender", buy_level="eco")
    result = runner.run("duels", round_set=selected.name, player="Kite", against="Fern")
    (row,) = result.rows
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
    verdict = check_draft(draft, runner.results, question="What happened?", open_game_id=GAME_ID, coach_team_id="blue")
    assert [(problem.rule, problem.reason) for problem in verdict.problems] == problems


@pytest.mark.parametrize(
    ("text", "turned_down"),
    [
        ("Fern and Kite fought in rounds 2 and 5 against Team Liquid (id red) and Team Liquid (id orange).", []),
        ("Fern and Kite fought in rounds 2 and 5 against Team Liquid (id red) as well as Team Liquid (id orange).", []),
        (
            "Fern and Kite fought in round 5 against Team Liquid (id red) and in round 2 against Team Liquid (id "
            "orange).",
            [
                "'round 5' isn't a round of the games against Team Liquid (id red)",
                "'round 2' isn't a round of the games against Team Liquid (id orange)",
            ],
        ),
    ],
)
def test_a_list_of_opponents_named_with_their_ids_goes_together(text, turned_down):
    # Invented: Fern and Kite fought in round 2 against Team Liquid (id red), and in round 5 of a second game against
    # another team called Team Liquid (id orange).
    runner = two_game_runner(new_opponent=True, second_names=("Cloud9", "Team Liquid"), second_numbers={2: 5})
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="defender", buy_level="eco")
    result = runner.run("duels", round_set=selected.name, player="Kite", against="Fern")
    (row,) = result.rows
    assert [split.opponent for split in result.by_opponent] == ["Team Liquid (id red)", "Team Liquid (id orange)"]
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
    verdict = check_draft(draft, runner.results, question="What happened?", open_game_id=GAME_ID, coach_team_id="blue")
    assert [(problem.rule, problem.reason.split(" (Cloud9 vs")[0]) for problem in verdict.problems] == [
        (15, reason) for reason in turned_down
    ]


@pytest.mark.parametrize(
    ("new_opponent", "second_names", "passes"),
    [
        # The second game records Team Liquid by its id under another name.
        (False, ("Cloud9", "Invented Liquid Alias"), True),
        (False, ("Cloud9", "TEAM LIQUID"), True),
        # The second game records Cloud9 under Team Liquid's name, against another team.
        (True, ("Team Liquid", "Invented opponent"), False),
    ],
)
def test_a_counts_opponents_are_its_splits_by_opponent(new_opponent, second_names, passes):
    runner = two_game_runner(new_opponent=new_opponent, second_names=second_names)
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="defender", buy_level="eco")
    result = runner.run("economy", round_set=selected.name, team="blue")
    eco = by_buy(result)["blue", "eco"]
    assert [(ref.game_id, ref.round_number) for ref in eco.rounds] == [(GAME_ID, 2), (SECOND, 2)]
    text = "Cloud9 played an eco in 2 of 2 rounds across 2 games against Team Liquid, only a few rounds."
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=eco.rounds)])
    verdict = check_draft(
        draft, runner.results, question="What did they buy?", open_game_id=GAME_ID, coach_team_id="blue"
    )
    if passes:
        assert verdict.passed, verdict.problems
    else:
        assert [(problem.rule, problem.reason.split(", but")[0]) for problem in verdict.problems] == [
            (15, "The claim is about games against Team Liquid")
        ]


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        ("Fern and Kite fought in 2 of 2 rounds across 2 games against just Team Liquid, only a few rounds.", False),
        ("Fern and Kite fought in 2 of 2 rounds across 2 games against: Team Liquid, only a few rounds.", False),
        ("Fern and Kite fought in 2 of 2 rounds across 2 games against (Team Liquid), only a few rounds.", False),
        ("Fern and Kite fought in 2 of 2 rounds across 2 games facing only Team Liquid, only a few rounds.", False),
        (
            "In games against only Team Liquid, Fern and Kite fought in 2 of 2 rounds across 2 games, only a few "
            "rounds.",
            False,
        ),
        (
            "Fern and Kite fought in 2 of 2 rounds across 2 games against just Team Liquid and Invented opponent, only "
            "a few rounds.",
            True,
        ),
    ],
)
def test_a_team_a_claim_on_a_count_names_is_an_opponent_however_it_is_put(text, passes):
    # Invented: Fern and Kite fought in round 2 of both games, the first against Team Liquid and the second against
    # another team.
    runner = two_game_runner(new_opponent=True)
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="defender", buy_level="eco")
    result = runner.run("duels", round_set=selected.name, player="Fern", against="Kite")
    (row,) = result.rows
    assert [(ref.game_id, ref.round_number) for ref in row.rounds] == [(GAME_ID, 2), (SECOND, 2)]
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
    verdict = check_draft(draft, runner.results, question="Who fought?", open_game_id=GAME_ID, coach_team_id="blue")
    if passes:
        assert verdict.passed, verdict.problems
    else:
        assert [(problem.rule, problem.reason.split(", but")[0]) for problem in verdict.problems] == [
            (15, "The claim is about games against Team Liquid")
        ]


@pytest.mark.parametrize(
    ("second_names", "text", "turned_down"),
    [
        # A list of opponents goes with the count nearest its first team.
        (
            None,
            "Fern and Kite fought in 2 of 2 rounds across 2 games against Team Liquid and Invented opponent, and in 1 "
            "of 1 rounds against Invented opponent, only a few rounds.",
            None,
        ),
        (
            None,
            "Fern and Kite fought in 2 of 2 rounds across 2 games against Team Liquid and Invented opponent, and in 1 "
            "of 1 rounds against Team Liquid, only a few rounds.",
            None,
        ),
        # The second game's opponent goes by Team Liquid too, under another id. The id the result adds says which.
        (
            ("Cloud9", "Team Liquid"),
            "Fern and Kite fought in 2 of 2 rounds across 2 games against Team Liquid, only a few rounds.",
            None,
        ),
        (
            ("Cloud9", "Team Liquid"),
            "Fern and Kite fought in 2 of 2 rounds across 2 games against Team Liquid (id red) and Team Liquid (id "
            "orange), only a few rounds.",
            None,
        ),
        (
            ("Cloud9", "Team Liquid"),
            "Fern and Kite fought in 2 of 2 rounds across 2 games against Team Liquid (id red), only a few rounds.",
            "Team Liquid (id red)",
        ),
        # The second game records Cloud9 as Liquid: a name it played under is its own, not an opponent's.
        (
            ("Liquid", "Invented opponent"),
            "In Cloud9's games, also listed under Liquid, Fern and Kite fought in 2 of 2 rounds across 2 games, only a "
            "few rounds.",
            None,
        ),
        (
            ("Liquid", "Invented opponent"),
            "Fern and Kite fought in 2 of 2 rounds across 2 games against Team Liquid and Liquid, only a few rounds.",
            "Team Liquid",
        ),
    ],
)
def test_a_counts_opponents_are_read_by_list_by_id_and_by_the_counted_teams_names(second_names, text, turned_down):
    # Invented: Fern and Kite fought in round 2 of both games, the first against Team Liquid and the second against
    # another team.
    runner = two_game_runner(new_opponent=True, second_names=second_names)
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="defender", buy_level="eco")
    result = runner.run("duels", round_set=selected.name, player="Fern", against="Kite")
    (row,) = result.rows
    assert [(ref.game_id, ref.round_number) for ref in row.rounds] == [(GAME_ID, 2), (SECOND, 2)]
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
    verdict = check_draft(draft, runner.results, question="Who fought?", open_game_id=GAME_ID, coach_team_id="blue")
    if turned_down is None:
        assert verdict.passed, verdict.problems
    else:
        assert [(problem.rule, problem.reason.split(", but")[0]) for problem in verdict.problems] == [
            (15, f"The claim is about games against {turned_down}")
        ]


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        ("Fern and Team Liquid fought in 2 of 2 rounds across 2 games, only a few rounds.", True),
        (
            "Fern and Team Liquid fought in 2 of 2 rounds across 2 games against Team Liquid and Invented opponent, "
            "only a few rounds.",
            True,
        ),
        # After "against", the name is the team's.
        (
            "Fern and Team Liquid fought in 2 of 2 rounds across 2 games against Team Liquid, only a few rounds.",
            False,
        ),
    ],
)
def test_a_player_called_by_an_opponents_name_is_the_opponent_after_against(text, passes):
    # Invented: Kite is called Team Liquid, and fought Fern in round 2 of both games, the first against the team
    # Team Liquid and the second against another team.
    runner = two_game_runner(new_opponent=True, kite_name="Team Liquid")
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="defender", buy_level="eco")
    result = runner.run("duels", round_set=selected.name, player="Fern", against="Team Liquid")
    (row,) = result.rows
    assert (row.names, [(ref.game_id, ref.round_number) for ref in row.rounds]) == (
        ["Fern", "Team Liquid"],
        [(GAME_ID, 2), (SECOND, 2)],
    )
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
    verdict = check_draft(draft, runner.results, question="Who fought?", open_game_id=GAME_ID, coach_team_id="blue")
    if passes:
        assert verdict.passed, verdict.problems
    else:
        assert [(problem.rule, problem.reason.split(", but")[0]) for problem in verdict.problems] == [
            (15, "The claim is about games against Team Liquid")
        ]


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        # "An eco" is a buy level, not the team called eco, so the second game is not against Team Liquid.
        ("Cloud9 played an eco in 2 of 2 rounds across 2 games against Team Liquid, only a few rounds.", False),
        ("Cloud9 played an eco in 2 of 2 rounds across 2 games against Team Liquid and eco, only a few rounds.", True),
    ],
)
def test_a_team_called_by_a_buy_level_is_no_team_where_it_is_a_buy_level(text, passes):
    # Invented: Cloud9 played an eco on defense in round 2 of both games, the first against Team Liquid and the second
    # against a team called eco.
    runner = two_game_runner(new_opponent=True, second_names=("Cloud9", "eco"))
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="defender", buy_level="eco")
    result = runner.run("economy", round_set=selected.name, team="blue")
    eco = by_buy(result)["blue", "eco"]
    assert [(ref.game_id, ref.round_number) for ref in eco.rounds] == [(GAME_ID, 2), (SECOND, 2)]
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=eco.rounds)])
    verdict = check_draft(
        draft, runner.results, question="What did they buy?", open_game_id=GAME_ID, coach_team_id="blue"
    )
    if passes:
        assert verdict.passed, verdict.problems
    else:
        assert [(problem.rule, problem.reason.split(", but")[0]) for problem in verdict.problems] == [
            (15, "The claim is about games against Team Liquid")
        ]


def test_duels_leaves_out_no_round_of_a_game_the_pair_did_not_play():
    runner = two_game_runner(new_opponent=True, new_players=True)
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner)
    result = runner.run("duels", round_set=selected.name)
    assert {game_id for row in result.rows for game_id in row.sample.game_ids} == {GAME_ID, SECOND}
    for row in result.rows:
        assert len(row.sample.game_ids) == 1
        assert row.left_out == []
    row = next(row for row in result.rows if row.count and row.sample.game_ids == [GAME_ID])
    text = f"In this game, {row.label} fought in {row.count} of {row.out_of} rounds, only a few rounds."
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
    verdict = check_draft(
        draft, runner.results, question="Who won the fights?", open_game_id=GAME_ID, coach_team_id="blue"
    )
    assert verdict.passed, verdict.problems


def with_sky(timeline):
    """An invented third player on Kite's team."""
    kite = next(player for player in timeline.players if player.player_id == "kite")
    sky = kite.model_copy(update={"player_id": "sky", "name": "Sky", "agent": "Sova"})
    return timeline.model_copy(update={"players": [*timeline.players, sky]})


def test_checker_holds_a_claim_to_the_count_of_the_row_it_names():
    detail, data = sample_source().read_game(GAME_ID)
    runner = variant_runner(detail, {number: EditedRound(record, with_sky) for number, record in data.items()})
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner)

    duels = runner.run("duels", round_set=selected.name)
    pairs = {tuple(row.names): row for row in duels.rows}
    fought, apart = pairs["Fern", "Kite"], pairs["Fern", "Sky"]
    assert (fought.count, fought.out_of, apart.count, apart.out_of) == (1, 2, 0, 2)
    assert (
        judge(runner, duels, "Fern and Kite fought in 1 of 2 rounds, round 2, only a few rounds.", fought.rounds)
        == set()
    )
    # 0 of 2 is Fern against Sky's count, not Fern against Kite's.
    assert judge(
        runner, duels, "Fern and Kite fought in 0 of 2 rounds, round 2, only a few rounds.", fought.rounds
    ) == {1}

    economy = runner.run("economy", round_set=selected.name, team="Cloud9")
    eco = next(row for row in economy.rows if row.names == ["Cloud9", "eco"])
    assert (eco.count, eco.out_of) == (1, 2)
    # The round set holds every buy level, so "eco" here says what was counted.
    assert (
        judge(runner, economy, "Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.", eco.rounds)
        == set()
    )
    # 0 of 2 is the half buy and full buy count.
    assert judge(runner, economy, "Cloud9 played an eco in 0 of 2 rounds, round 2, only a few rounds.", eco.rounds) == {
        1
    }


def test_duels_over_a_round_set_with_no_rounds_counts_nothing(runner):
    empty = find_rounds(runner, buy_level="full buy")
    assert empty.sample.round_count == 0
    for filters in ({}, {"player": "Kite"}, {"player": "Kite", "against": "Fern"}):
        result = runner.run("duels", round_set=empty.name, **filters)
        assert result.rows == [] and result.sample.round_count == 0


def test_checker_accepts_a_count_from_the_real_result_and_refuses_an_invented_count(runner):
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, buy_level="eco")
    result = runner.run("economy", round_set=selected.name)
    row = by_buy(result)["blue", "eco"]

    def judge(text):
        draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
        return check_draft(
            draft,
            runner.results,
            question="How many eco rounds did Cloud9 play?",
            open_game_id=GAME_ID,
            coach_team_id="blue",
        )

    assert judge("Cloud9 played an eco in 1 of 1 eco rounds, round 2, only a few rounds.").passed
    rejected = judge("Cloud9 played an eco in 91 of 1 eco rounds, round 2, only a few rounds.")
    assert {problem.rule for problem in rejected.problems} == {1}


def test_each_economy_row_gives_the_loadout_values_of_its_buy_level(runner):
    result = runner.run("economy", round_set=find_rounds(runner).name)
    assert {row.buy_level: (row.min_loadout_value, row.max_loadout_value) for row in result.rows} == {
        "pistol": (None, None),
        "eco": (None, RULE.half_buy_from - 1),
        "half buy": (RULE.half_buy_from, RULE.full_buy_from - 1),
        "full buy": (RULE.full_buy_from, None),
    }
    assert {"min_loadout_value", "max_loadout_value"} <= by_buy(result)["blue", "pistol"].missing.keys()


@pytest.mark.parametrize(
    ("threshold", "passes"),
    [
        ("less than 10,000", True),
        ("at most 9,999", True),
        ("no more than 9,999", True),
        # The lowest loadout values of a full buy and of a half buy, which the result also gives.
        ("17,500 or more", False),
        ("at least 10,000", False),
        ("less than or equal to 9,999", True),
        # 10,000 is the lowest loadout value of a half buy.
        ("equal to or less than 10,000", False),
    ],
)
def test_a_claim_gives_the_threshold_of_the_row_it_names(runner, threshold, passes):
    runner.run("check_coverage", team="blue")
    result = runner.run("economy", round_set=find_rounds(runner).name)
    eco = by_buy(result)["blue", "eco"]
    text = f"Cloud9 played an eco, with a loadout value of {threshold}, in 1 of 2 rounds, round 2, only a few rounds."
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=eco.rounds)])
    verdict = check_draft(
        draft, runner.results, question="What was their buy?", open_game_id=GAME_ID, coach_team_id="blue"
    )
    assert verdict.passed == passes, verdict.problems
    if not passes:
        assert [problem.rule for problem in verdict.problems] == [1]
        assert verdict.problems[0].reason.startswith(f"'{threshold}' isn't a threshold of Cloud9, eco, which this")


@pytest.mark.parametrize(
    ("tool", "text", "word"),
    [
        ("duels", "Fern won round 2 against Kite.", "won"),
        ("duels", "Kite won against Fern in round 2.", "won"),
        ("duels", "Fern got the better of Kite in round 2.", "got the better of"),
        ("duels", "Fern picked off Kite in round 2.", "picked off"),
        ("duels", "Fern took the duel against Kite in round 2.", "took the duel"),
        ("duels", "Fern and Kite fought in 1 of 2 rounds, round 2, only a few rounds.", None),
        ("economy", "Cloud9 played an eco and won in 1 of 2 rounds, round 2, only a few rounds.", "won"),
        ("economy", "Cloud9 played an eco in round 2 and lost it.", "lost"),
        ("economy", "After losing the pistol round, Cloud9 played an eco in round 2.", "losing"),
        ("economy", "Cloud9 took round 2 on an eco.", "took round"),
        ("economy", "Cloud9 converted their eco in round 2.", "converted"),
        ("economy", "After the pistol round, Cloud9 played an eco in round 2.", None),
        # "Took an eco" says what they bought.
        ("economy", "Cloud9 took an eco in 1 of 2 rounds, round 2, only a few rounds.", None),
    ],
)
def test_economy_and_duels_turn_down_unsupported_results(runner, tool, text, word):
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner)
    if tool == "duels":
        result = runner.run("duels", round_set=selected.name, player="Kite", against="Fern")
        (row,) = result.rows
    else:
        result = runner.run("economy", round_set=selected.name, team="Cloud9")
        row = by_buy(result)["blue", "eco"]
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
    verdict = check_draft(
        draft, runner.results, question="Who won the fights?", open_game_id=GAME_ID, coach_team_id="blue"
    )
    if word is None:
        assert verdict.passed, verdict.problems
    else:
        assert [(problem.rule, problem.reason.split(".")[0]) for problem in verdict.problems] == [
            (1, f"Remove '{word}'")
        ]


def test_after_the_pistol_round_is_not_a_pistol_round(runner):
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, pistol=True)
    result = runner.run("economy", round_set=selected.name, team="Cloud9")
    pistol = by_buy(result)["blue", "pistol"]

    def problems(text):
        draft = Draft(claims=[Claim(text=text, result=result.name, rounds=pistol.rounds)])
        verdict = check_draft(
            draft, runner.results, question="What did they buy?", open_game_id=GAME_ID, coach_team_id="blue"
        )
        return [(problem.rule, problem.reason) for problem in verdict.problems]

    assert problems("Cloud9 played a pistol round in 1 of 1 rounds, only a few rounds.") == []
    assert problems("After the pistol round, Cloud9 played a pistol round in 1 of 1 rounds, only a few rounds.") == [
        (14, f"Say the rounds as the round set does ({selected.definition}), not 'After the pistol round'.")
    ]


@pytest.fixture
def duel_claim_evidence():
    # Invented: Fern won twice in round 2 and Kite won once in round 1.
    detail, data = sample_source().read_game(GAME_ID)
    original = next(event for event in data[2].timeline(GAME_ID).events if isinstance(event, Kill))

    def repeat(timeline):
        again = original.model_copy(update={"at": original.at + timedelta(seconds=1)})
        return timeline.model_copy(update={"events": [*timeline.events, again]})

    def reverse(timeline):
        at = next(event.at for event in timeline.events if event.at is not None)
        reply = original.model_copy(update={"at": at, "killer_id": "kite", "victim_id": "fern"})
        return timeline.model_copy(update={"events": [*timeline.events, reply]})

    runner = variant_runner(detail, {1: EditedRound(data[1], reverse), 2: EditedRound(data[2], repeat)})
    runner.run("check_coverage", team="blue")
    result = runner.run("duels", round_set=find_rounds(runner).name, player="Kite", against="Fern")
    (row,) = result.rows
    assert (row.count, row.out_of, row.fight_count, row.wins_by_player) == (2, 2, 3, {"fern": 2, "kite": 1})
    return runner.results, result, row


@pytest.mark.parametrize(
    ("text", "reason"),
    [
        ("Fern won 2 of 3 fights against Kite over 2 rounds", None),
        ("Fern won two out of three duels against Kite over 2 rounds", None),
        ("Fern won 2 fights against Kite over 2 rounds", None),
        ("Fern killed Kite 2 times over 2 rounds", None),
        ("Fern killed Kite in 2 of 3 fights over 2 rounds", None),
        ("Fern took down Kite in 2 of 3 duels over 2 rounds", None),
        ("Fern outdueled Kite in 2 of 3 fights over 2 rounds", None),
        ("Fern outduelled Kite in 2 of 3 fights over 2 rounds", None),
        ("Fern beat Kite in 2 of 3 duels over 2 rounds", None),
        ("Kite lost 2 of 3 fights to Fern over 2 rounds", None),
        ("Kite died to Fern 2 times over 2 rounds", None),
        ("Kite was killed by Fern 2 times over 2 rounds", None),
        ("Fern killed Kite, 2 kills over 2 rounds", None),
        ("Fern and Kite fought 3 times over 2 rounds", None),
        ("Fern and Kite had 3 fights over 2 rounds", None),
        ("Fern and Kite fought in 3 of 3 fights over 2 rounds", None),
        ("Fern and Kite fought in 2 of 2 rounds", None),
        ("Fern and Kite had 2 fights", "pair's fight total"),
        ("Fern and Kite fought in 2 of 3 fights", "pair's fight total"),
        ("Fern won a fight against Kite in round 1", "round where Fern won a fight"),
        ("Kite was killed by Fern in rounds 1 and 2", "round where Fern won a fight"),
        ("Fern won 2 of 3 fights against Kite, including round 1", "round where Fern won a fight"),
        ("Fern and Kite won 2 of 3 fights", "Say who won and against whom"),
        ("Fern won 2 of 3 fights to Kite", "Say who won and against whom"),
        ("Fern beat Kite. They fought in 2 of 2 rounds", "Fern's fight count"),
        ("Fern won 1 of 3 fights against Kite", "Fern's wins and the fight total"),
        ("Fern won 2 of 2 fights against Kite", "Fern's wins and the fight total"),
        ("Fern killed Kite 3 times", "Fern's wins and the fight total"),
        ("Fern won a fight against Kite in 2 of 2 rounds", "Give fights"),
        ("Fern killed Kite in 2 of 2 rounds", "Give fights"),
        ("Fern killed Kite in 2 rounds out of 3 fights", "Give fights"),
        ("Fern won 2 of 3 fights against Kite and won the round", "Remove 'won'"),
        ("Fern won 2 of 3 fights against Kite at B Main", "come from count_kills"),
        # After the result come only its counts, rounds and times: anything else may be won too.
        ("Fern won 2 of 3 fights against Kite and the round", "Say who won and against whom"),
        ("Fern won 2 of 3 fights against Kite and round 2", "Say who won and against whom"),
        ("Fern won 2 of 3 fights against Kite and Wren", "Say who won and against whom"),
        ("Fern won 2 of 3 fights against Kite, Wren", "Say who won and against whom"),
        ("Fern won 2 of 3 fights against Kite/Wren", "Say who won and against whom"),
        ("Fern won 2 of 3 fights against Kite, including the round", "Say who won and against whom"),
        ("Fern killed Kite 2 times, and Wren too", "Say who won and against whom"),
        ("Fern won a fight against Kite in rounds 1 and 2", "round where Fern won a fight"),
        # A claim with a fight result says nothing else, in any sentence.
        ("Fern beat Kite 2 times; rounds 1 and 2", "Say only the fight result"),
        ("Fern beat Kite 2 times. Round 1", "Say only the fight result"),
        ("Fern beat Kite 2 times. Round 2", "Say only the fight result"),
        ("Fern beat Kite 2 times; in 2 of 2 rounds", "Say only the fight result"),
        ("Fern killed Kite 2 times. At 0:09", "Say only the fight result"),
        ("Fern won 2 of 3 fights against Kite. And the round", "Say only the fight result"),
        ("Round 1. Fern beat Kite 2 times", "Say only the fight result"),
        # The open game, a round named as a word or in brackets.
        ("Fern won 2 of 3 fights against Kite over 2 rounds in this game", None),
        ("Kite died to Fern 2 times over 2 rounds, including the second round", None),
        ("Kite died to Fern 2 times over 2 rounds, including the first round", "round where Fern won a fight"),
        # A fight count says the rounds it was counted over, and a round named with it is one of them.
        ("Fern won 2 of 3 fights against Kite", "such as 'over 2 rounds'"),
        ("Fern and Kite had 3 fights", "such as 'over 2 rounds'"),
        ("Fern won 2 of 3 fights against Kite over 12 rounds", "with 'over 2 rounds', the rounds counted"),
        # "In 2 rounds" could be the rounds the wins were in: Fern's were all in one.
        ("Fern killed Kite 2 times in 2 rounds", "Give fights instead of '2'"),
        ("Fern won 2 of 3 fights against Kite in 2 rounds", "Give fights instead of '2'"),
        ("Fern won 2 of 3 fights against Kite during 2 rounds", "Say who won and against whom"),
        ("Fern won 2 of 3 fights against Kite over 2 rounds in round 2", "Say 'including round 2'"),
        ("Fern killed Kite 2 times over 2 rounds in round 2", "Say 'including round 2'"),
        ("Fern and Kite had 3 fights over 2 rounds in round 2", "Say 'including round 2'"),
        ("Fern and Kite fought over 2 rounds", "says how often"),
        # A count after a round is a count: the pair fought 3 times.
        ("Fern and Kite fought in round 2, 1 fight in total", "the pair's fight total"),
        # A clock time without a winner names a fight the row gives at that time, not how long they fought.
        ("Fern and Kite fought for 15 seconds in round 2", "It says how long"),
        ("Fern and Kite fought for over 15 seconds in round 2", "It says how long"),
        ("Fern and Kite fought for up to 15 seconds in round 2", "It says how long"),
        ("Fern and Kite fought for approximately 15 seconds in round 2", "It says how long"),
        ("Fern and Kite fought in round 2, a 15 second fight", "It says how long"),
        ("Fern and Kite fought in round 2, 15 seconds long", "It says how long"),
        ("Fern and Kite fought lasting a full 15 seconds in round 2", "It says how long"),
        ("Fern and Kite fought 15 seconds into round 2", None),
        # A list of rounds after "including" is all included.
        ("Fern won 2 of 3 fights against Kite over 2 rounds, including round 2 and round 1", "round where Fern won"),
        ("Kite and Fern fought 3 times over 2 rounds, including round 1 and round 2", None),
        ("Fern and Kite fought at 0:15 in round 2", None),
        ("Fern and Kite fought at 0:09 in round 2", "a time the cited result gives"),
        # How a fight was won is a cause, with or without a comma.
        ("Fern killed Kite 2 times over 2 rounds, by baiting him", "words of cause"),
        # A time isn't tied to the winner.
        ("Fern killed Kite 2 times, at 0:09", "Give fights instead of '0:09'"),
    ],
)
def test_duels_claims_use_fights_for_wins_and_rounds_for_round_counts(duel_claim_evidence, text, reason):
    results, result, row = duel_claim_evidence
    draft = Draft(claims=[Claim(text=f"{text}, only a few rounds.", result=result.name, rounds=row.rounds)])
    verdict = check_draft(draft, results, question="Who won the fights?", open_game_id=GAME_ID, coach_team_id="blue")
    if reason is None:
        assert verdict.passed, verdict.problems
    else:
        rule = 3 if "rounds" in reason or "how often" in reason else 5 if "cause" in reason else 1
        assert any(problem.rule == rule and reason in problem.reason for problem in verdict.problems), verdict.problems


@pytest.mark.parametrize(
    ("text", "linked", "reason"),
    [
        ("Fern won a fight against Kite in round 2", [2], None),
        ("Kite lost a fight to Fern in round 2", [2], None),
        ("Kite died to Fern in round 2", [2], None),
        ("Fern beat Kite (round 2)", [2], None),
        # Without a fight count, every linked round is one where the winner won: Kite won round 1's fight.
        ("Fern won a fight against Kite in round 2", [1], "Replace the reference to round 1"),
        ("Fern won a fight against Kite in round 2", [1, 2], "Replace the reference to round 1"),
        # A fight count is over all the pair's rounds, so it may link to round 1 too, as long as one link is won.
        ("Fern won 2 of 3 fights against Kite over 2 rounds", [1, 2], None),
        ("Fern won 2 of 3 fights against Kite over 2 rounds", [1], "Add a reference to a round where Fern won"),
    ],
)
def test_duels_result_links_to_a_round_the_winner_won(duel_claim_evidence, text, linked, reason):
    results, result, row = duel_claim_evidence
    rounds = [ref for ref in row.rounds if ref.round_number in linked]
    draft = Draft(claims=[Claim(text=f"{text}, only a few rounds.", result=result.name, rounds=rounds)])
    verdict = check_draft(draft, results, question="Who won the fights?", open_game_id=GAME_ID, coach_team_id="blue")
    if reason is None:
        assert verdict.passed, verdict.problems
    else:
        assert any(problem.rule == 2 and reason in problem.reason for problem in verdict.problems), verdict.problems


def test_a_long_list_of_rounds_is_checked_quickly(duel_claim_evidence):
    results, result, row = duel_claim_evidence
    text = (
        "Fern won a fight against Kite in rounds 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 and 12 on Ascent, only a few rounds."
    )
    started = time.perf_counter()
    verdict = check_draft(
        Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)]),
        results,
        question="Who won the fights?",
        open_game_id=GAME_ID,
        coach_team_id="blue",
    )
    assert not verdict.passed
    assert time.perf_counter() - started < 2


@pytest.mark.parametrize(
    ("text", "words"),
    [
        ("Fern and Kite fought in 2 of 2 rounds at B Site", "'B Site'"),
        ("Fern killed Kite 2 times on B Site", "'B Site'"),
        ("Fern and Kite fought in 2 of 2 rounds before the plant", "'before the plant'"),
        ("Fern killed Kite 2 times after the plant", "'after the plant'"),
        ("Fern killed Kite 2 times early in the round", "'early'"),
        ("Fern and Kite fought in 2 of 2 rounds with Operators", "'Operators'"),
        ("Fern killed Kite 2 times using a Vandal", "'Vandal'"),
        ("Fern killed Kite 2 times with the spike down", "'spike'"),
        ("Fern killed Kite 2 times while holding A", "'holding'"),
    ],
)
def test_duels_claims_do_not_say_where_when_or_with_what(duel_claim_evidence, text, words):
    # Duels counts fights over whole rounds: no place, part of the round, weapon, spike or what the players did.
    results, result, row = duel_claim_evidence
    draft = Draft(claims=[Claim(text=f"{text}, only a few rounds.", result=result.name, rounds=row.rounds)])
    verdict = check_draft(draft, results, question="Who won the fights?", open_game_id=GAME_ID, coach_team_id="blue")
    assert any(
        problem.rule == 1 and problem.reason.startswith(f"Remove {words}. The cited result counts fights between")
        for problem in verdict.problems
    ), verdict.problems


@pytest.mark.parametrize(
    ("text", "unbacked"),
    [
        ("Fern won most fights against Kite, 2 of 3 fights over 4 rounds", None),
        ("Kite lost most fights to Fern, 2 of 3 fights over 4 rounds", None),
        ("Fern often beat Kite 2 times over 4 rounds", None),
        ("Kite won most fights against Fern, 1 of 3 fights over 4 rounds", "most"),
        ("Fern won every fight against Kite, 2 of 3 fights over 4 rounds", "every"),
        ("Fern won all fights against Kite, 2 of 3 fights over 4 rounds", "all"),
        ("Fern never beat Kite, 2 of 3 fights over 4 rounds", "never"),
        # Without a winner a fight count is all of the pair's fights, which backs no count word.
        ("Fern and Kite always fought, 3 times over 4 rounds", "always"),
        ("Fern and Kite usually fought, 3 times over 4 rounds", "usually"),
        ("Fern and Kite often fought, 3 fights over 4 rounds", "often"),
    ],
)
def test_duel_count_words_use_wins_out_of_fights(duel_claim_evidence, text, unbacked):
    results, result, row = duel_claim_evidence
    # Extend the invented sample with two rounds without a fight, so habit words can be used.
    sample = Sample(rounds=[RoundRef(game_id=GAME_ID, round_number=number) for number in range(1, 5)], game_ids=[])
    result = result.model_copy(
        update={"sample": sample, "rows": [row.model_copy(update={"out_of": 4, "sample": sample})]}
    )
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
    verdict = check_draft(
        draft, (*results[:-1], result), question="Who won the fights?", open_game_id=GAME_ID, coach_team_id="blue"
    )
    if unbacked is None:
        assert verdict.passed, verdict.problems
    else:
        assert [(p.rule, p.reason.split("' needs")[0]) for p in verdict.problems] == [(1, f"'{unbacked}")]


@pytest.mark.parametrize(
    ("text", "rounds"),
    [
        ("in round 2, 1 fight in total", "round 2"),
        ("in round 2, 5 of 12 rounds", "round 2"),
        ("in rounds 1, 2 and 3 of the game", "rounds 1, 2 and 3"),
        ("in rounds 1 and 2", "rounds 1 and 2"),
        # After "and" or "or" a number is a round, which the round check reads.
        ("in rounds 1 and 2 of 24", "rounds 1 and 2"),
        ("in rounds 1 or 2 out of 24", "rounds 1 or 2"),
        ("in rounds 1 & 2 of 24", "rounds 1 & 2"),
        ("in rounds 1, and 2 of 24", "rounds 1, and 2"),
    ],
)
def test_a_list_of_rounds_stops_before_a_count(text, rounds):
    assert checker.ROUND.search(text)[0] == rounds


@pytest.mark.parametrize(
    "text",
    [
        "Fern won every fight against Kite, 1 of 1 fights over 4 rounds",
        "Fern won all fights against Kite, 1 of 1 fights over 4 rounds",
        "Kite won none of the fights against Fern, 0 of 1 fights over 4 rounds",
        "Kite never beat Fern, 0 of 1 fights over 4 rounds",
    ],
)
def test_duel_count_words_support_all_and_zero_wins(runner, text):
    runner.run("check_coverage", team="blue")
    result = runner.run("duels", round_set=find_rounds(runner).name, player="Kite", against="Fern")
    (row,) = result.rows
    assert (row.fight_count, row.wins_by_player) == (1, {"fern": 1, "kite": 0})
    sample = Sample(rounds=[RoundRef(game_id=GAME_ID, round_number=number) for number in range(1, 5)], game_ids=[])
    result = result.model_copy(
        update={"sample": sample, "rows": [row.model_copy(update={"out_of": 4, "sample": sample})]}
    )
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
    verdict = check_draft(
        draft,
        (*runner.results[:-1], result),
        question="Who won the fights?",
        open_game_id=GAME_ID,
        coach_team_id="blue",
    )
    assert verdict.passed, verdict.problems


@pytest.mark.parametrize("missing", ["fight_count", "wins_by_player"])
@pytest.mark.parametrize("text", ["Fern won 2 of 3 fights against Kite", "Fern and Kite fought 3 times"])
def test_missing_duel_totals_do_not_back_fight_counts(duel_claim_evidence, missing, text):
    results, result, row = duel_claim_evidence
    result = result.model_copy(update={"rows": [row.model_copy(update={missing: None})]})
    draft = Draft(claims=[Claim(text=f"{text}, only a few rounds.", result=result.name, rounds=row.rounds)])
    verdict = check_draft(
        draft, (*results[:-1], result), question="Who won the fights?", open_game_id=GAME_ID, coach_team_id="blue"
    )
    assert any(problem.rule == 1 and "from the cited row" in problem.reason for problem in verdict.problems)


@pytest.mark.parametrize(
    ("buy_level", "text", "words"),
    [
        (None, "Team Liquid played an eco in round 2 while Cloud9 bought rifles.", ["bought", "rifles"]),
        ("eco", "Team Liquid played an eco in round 2 while Cloud9 bought rifles.", ["bought", "rifles"]),
        ("eco", "Team Liquid played an eco in round 2 while Cloud9 spent little.", ["spent"]),
        # A word about buys is read as a buy level is: "Cloud9's", "by Cloud9" and "against Cloud9 (...)" say it is
        # Cloud9's, and so does "faced" after the counted team.
        ("eco", "Team Liquid played an eco in round 2 against Cloud9's rifles.", ["rifles"]),
        ("eco", "Team Liquid played an eco in round 2 against Cloud9 (rifles).", ["rifles"]),
        ("eco", "Team Liquid played an eco in round 2, against Cloud9's expensive loadout.", ["loadout"]),
        ("eco", "Team Liquid played an eco in round 2, with rifles bought by Cloud9.", ["bought"]),
        ("eco", "Team Liquid played an eco in round 2 after a rifle buy by Cloud9.", ["buy"]),
        ("eco", "Team Liquid played an eco in round 2 and faced rifles.", ["rifles"]),
        # The rifles Cloud9 faced are Team Liquid's.
        ("eco", "Team Liquid played an eco in round 2 against Cloud9, who faced rifles.", []),
        # The round set's own buy level for its team says which rounds the claim is about.
        ("eco", "Team Liquid played an eco in round 2 while Cloud9 was on an eco.", []),
        (
            "eco",
            "Team Liquid played an eco in 1 of 1 rounds when Cloud9 was on an eco, round 2, only a few rounds.",
            [],
        ),
        # "Buy phase" says nothing bought, and "eco buy" no more than the eco.
        ("eco", "Team Liquid played an eco in round 2 during Cloud9's buy phase.", []),
        ("eco", "Team Liquid played an eco in round 2 against Cloud9's eco buy.", []),
        # "Buy level" can say what Cloud9 bought, so it is turned down even where it gives the round set's own level.
        ("eco", "Team Liquid played an eco in round 2. Cloud9's buy level was lower than Team Liquid's.", ["buy"]),
        ("eco", "Team Liquid played an eco in round 2. Cloud9 had the higher buy level.", ["buy"]),
        ("eco", "Team Liquid played an eco in round 2. Cloud9's buy level was eco.", ["buy"]),
    ],
)
def test_a_claim_on_one_teams_buys_does_not_say_what_the_round_set_team_bought(runner, buy_level, text, words):
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, buy_level=buy_level) if buy_level else find_rounds(runner)
    result = runner.run("economy", round_set=selected.name, team="Team Liquid")
    eco = by_buy(result)["red", "eco"]
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=eco.rounds)])
    verdict = check_draft(
        draft, runner.results, question="What did they buy?", open_game_id=GAME_ID, coach_team_id="blue"
    )
    assert [(problem.rule, problem.reason) for problem in verdict.problems] == [
        (1, f"Remove '{word}', which says what Cloud9 bought: the cited result doesn't count Cloud9's buys.")
        for word in words
    ]


@pytest.mark.parametrize(
    ("text", "turned_down"),
    [
        ("Team Liquid played an eco in 1 of 1 rounds, only a few rounds.", False),
        ("Cloud9 and Team Liquid played an eco in 1 of 1 rounds, only a few rounds.", True),
        ("Both Cloud9 and Team Liquid played an eco in 1 of 1 rounds, only a few rounds.", True),
        ("Cloud9 & Team Liquid both played an eco in 1 of 1 rounds, only a few rounds.", True),
        ("In 1 of 1 rounds, Team Liquid and Cloud9 played an eco, only a few rounds.", True),
        # With the id a Count result may add to a team's name.
        ("Cloud9 (id blue) and Team Liquid played an eco in 1 of 1 rounds, only a few rounds.", True),
    ],
)
def test_a_buy_word_and_a_count_after_a_list_of_teams_are_about_each_team(text, turned_down):
    # Invented: in round 2, Cloud9 made a half buy and Team Liquid played an eco.
    detail, data = sample_source().read_game(GAME_ID)
    variant = detail.model_copy(deep=True)
    second = next(record for record in variant.rounds if record.number == 2)
    next(team for team in second.teams if team.team_id == "blue").loadout_value = RULE.half_buy_from
    runner = variant_runner(variant, data)
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, pistol=False)
    result = runner.run("economy", round_set=selected.name, team="Team Liquid")
    eco = by_buy(result)["red", "eco"]
    assert (eco.count, eco.out_of) == (1, 1)
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=eco.rounds)])
    verdict = check_draft(
        draft, runner.results, question="What did they buy?", open_game_id=GAME_ID, coach_team_id="blue"
    )
    reasons = ["Remove 'eco', which says what Cloud9 bought", "'1 of 1 rounds' is about Cloud9"] if turned_down else []
    assert [problem.rule for problem in verdict.problems] == [1] * len(reasons)
    for problem, reason in zip(verdict.problems, reasons, strict=True):
        assert problem.reason.startswith(reason)


def kite_called(name):
    """The invented game with Kite called by another name."""
    detail, data = sample_source().read_game(GAME_ID)

    def renamed(timeline):
        def rename(player):
            return player.model_copy(update={"name": name}) if player.player_id == "kite" else player

        return timeline.model_copy(
            update={
                "players": [rename(p) for p in timeline.players or []],
                "roster": [rename(p) for p in timeline.roster],
            }
        )

    return variant_runner(detail, {number: EditedRound(record, renamed) for number, record in data.items()})


@pytest.mark.parametrize("agent", ["Jett", "Sage"])
def test_duels_tell_apart_two_players_who_share_a_name(agent):
    # Invented: Kite is also called Fern, and plays Jett or, like Fern, Sage.
    detail, data = sample_source().read_game(GAME_ID)

    def edited(timeline):
        def edit(player):
            return player.model_copy(update={"name": "Fern", "agent": agent}) if player.player_id == "kite" else player

        return timeline.model_copy(
            update={"players": [edit(p) for p in timeline.players or []], "roster": [edit(p) for p in timeline.roster]}
        )

    runner = variant_runner(detail, {number: EditedRound(record, edited) for number, record in data.items()})
    runner.run("check_coverage", team="blue")
    rounds = find_rounds(runner)
    result = runner.run("duels", round_set=rounds.name)
    (row,) = result.rows
    if agent == "Sage":
        assert row.names == [] and sentence(row, result, rounds) is None
        return
    assert row.names == ["Fern (Sage)", "Fern (Jett)"]
    text = f"{sentence(row, result, rounds)}."
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
    verdict = check_draft(draft, runner.results, question="Who fought?", open_game_id=GAME_ID, coach_team_id="blue")
    assert not verdict.problems, (text, verdict.problems)


@pytest.mark.parametrize(
    ("name", "text", "rules"),
    [
        ("eco", "Fern and eco fought in round 2.", set()),
        ("eco", "eco and Fern fought in 1 of 2 rounds, round 2, only a few rounds.", set()),
        ("pistol", "Fern and pistol fought in round 2.", set()),
        # Where the claim uses the name as a buy level, it is one, and names no player. The duels count no buy level.
        ("eco", "Fern and eco fought in round 2 on an eco.", {14}),
        ("eco", "Fern played an eco in round 2.", {1, 14}),
        ("eco", "On an eco, Fern fought in round 2.", {1, 14}),
        ("full buy", "Fern fought a full buy in round 2.", {1, 14}),
        ("pistol", "Fern played a pistol round in round 2.", {1, 14}),
    ],
)
def test_a_player_called_by_a_buy_level_is_a_player(name, text, rules):
    # Invented: Kite is called by a buy level.
    runner = kite_called(name)
    runner.run("check_coverage", team="blue")
    result = runner.run("duels", round_set=find_rounds(runner).name, player=name, against="Fern")
    (row,) = result.rows
    assert (row.names, row.count, row.out_of) == (["Fern", name], 1, 2)
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
    verdict = check_draft(draft, runner.results, question="Who fought?", open_game_id=GAME_ID, coach_team_id="blue")
    assert {problem.rule for problem in verdict.problems} == rules, verdict.problems


@pytest.mark.parametrize(
    ("name", "text"), [("won", "Cloud9 won round 2 on an eco."), ("not", "Cloud9 did not play an eco in round 2.")]
)
def test_a_name_that_is_a_word_for_what_happened_is_read_as_the_word(name, text):
    # Invented: Kite is called "won" or "not".
    runner = kite_called(name)
    runner.run("check_coverage", team="blue")
    result = runner.run("economy", round_set=find_rounds(runner).name, team="Cloud9")
    assert name in {player.player_name for game in runner.results[1].games for player in game.players}
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=by_buy(result)["blue", "eco"].rounds)])
    verdict = check_draft(
        draft, runner.results, question="What did they buy?", open_game_id=GAME_ID, coach_team_id="blue"
    )
    assert [(problem.rule, problem.reason.split(" and say")[0].split(".")[0]) for problem in verdict.problems] == [
        (1, f"Remove '{name}'")
    ]


@pytest.mark.parametrize("value", ["17500", "17,500", "17.5k"])
def test_checker_reads_the_full_buy_threshold_in_any_spelling(value):
    detail, data = sample_source().read_game(GAME_ID)
    variant = detail.model_copy(deep=True)
    next(team for team in variant.rounds[1].teams if team.team_id == "blue").loadout_value = RULE.full_buy_from
    runner = variant_runner(variant, data)
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, buy_level="full buy")
    result = runner.run("economy", round_set=selected.name, team="Cloud9")
    row = by_buy(result)["blue", "full buy"]
    text = (
        f"Cloud9 had a full buy, with a loadout value of {value} or more, "
        "in 1 of 1 full buy rounds, round 2, only a few rounds."
    )
    draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds)])
    verdict = check_draft(
        draft, runner.results, question="What was their buy?", open_game_id=GAME_ID, coach_team_id="blue"
    )
    assert verdict.passed, verdict.problems


def test_count_tool_spends_a_call_from_the_question_budget():
    runner = ToolRunner(sample_source(), GAME_ID, "blue", clock=Clock())
    selected = find_rounds(runner)
    result = runner.run("economy", round_set=selected.name)
    for _ in range(MAX_TOOL_CALLS - 3):
        runner.run("map_areas", map="Ascent")
    with pytest.raises(LimitReached, match="tool call limit") as error:
        runner.run("duels", round_set=selected.name)
    assert error.value.results == runner.results and result in runner.results


def test_duels_stops_at_the_deadline_between_round_reads():
    clock = Clock()
    source = sample_source()
    detail, data = source.read_game(GAME_ID)
    visited = []
    counting = False

    def slow_round(timeline):
        if counting:
            visited.append(timeline.round_number)
            clock.now += QUESTION_SECONDS
        return timeline

    edited = {number: EditedRound(round_, slow_round) for number, round_ in data.items()}
    runner = ToolRunner(
        CatalogGameSource(Catalog(dict(source.entries), []), lambda _: (detail, edited)), GAME_ID, "blue", clock=clock
    )
    selected = find_rounds(runner)
    completed = runner.results
    counting = True
    with pytest.raises(LimitReached, match="ran out of time") as error:
        runner.run("duels", round_set=selected.name)
    assert error.value.results == runner.results == completed
    assert visited == [1]


def test_economy_stops_at_the_deadline_between_rounds(monkeypatch):
    clock = Clock()
    runner = ToolRunner(sample_source(), GAME_ID, "blue", clock=clock)
    selected = find_rounds(runner)
    completed = runner.results
    visited = []
    buy_kind = panel_economy.buy_kind

    def slow_buy_kind(number, value):
        visited.append(number)
        clock.now += QUESTION_SECONDS
        return buy_kind(number, value)

    monkeypatch.setattr(panel_economy, "buy_kind", slow_buy_kind)
    with pytest.raises(LimitReached, match="ran out of time") as error:
        runner.run("economy", round_set=selected.name, team="blue")
    assert error.value.results == runner.results == completed
    assert visited == [1]
