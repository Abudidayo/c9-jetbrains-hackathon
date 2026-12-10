"""My team counts and saved choices, using invented reports and the invented practice game."""

from dataclasses import replace
from datetime import UTC, datetime

from auth_helpers import signed_in_client
from fastapi import HTTPException
from fastapi.testclient import TestClient

from scouter.app import create_app
from scouter.catalog import SAMPLE, catalog
from scouter.teams import LibraryTeam, PlayerGame, filter_games, summarize_team, team_games

SOURCE = {"source": "invented"}
PRACTICE_ID = "practice.1.ascent"


def test_hosted_teams_only_read_the_invented_sample():
    api = TestClient(create_app(hosted=True), base_url="http://127.0.0.1")
    assert api.get("/teams", params={"source": "local"}).json() == {"teams": []}
    teams = api.get("/teams", params=SOURCE).json()["teams"]
    assert [(team["id"], team["name"]) for team in teams] == [("blue", "Cloud9"), ("red", "Team Liquid")]
    assert api.get("/work/my-team").status_code == 404

    team = api.get("/teams/blue", params=SOURCE).json()
    assert team["record"] == {"wins": 0, "losses": 0, "draws": 1, "scored_games": 1, "missing": {}}
    (recent,) = team["recent"]["games"]
    assert (recent["game_id"], recent["outcome"]) == (PRACTICE_ID, "draw")
    assert team["games_with_players"] == 1
    (player,) = team["players"]
    assert (player["name"], player["main_agent"]) == ("Kite", "Jett")
    assert player["agents"] == [{"agent": "Jett", "games": 1}]
    assert player["kd"] == {"ratio": 0.0, "games": 1, "rounds": 2, "missing": {}}

    other = api.get("/teams/red", params=SOURCE).json()["players"][0]
    assert other["kd"]["ratio"] is None
    assert other["kd"]["missing"]["ratio"]
    assert api.get("/teams/blue/games", params=SOURCE | {"result": "win"}).json() == {
        "games": [],
        "matching_games": 0,
        "total_games": 1,
    }


def test_saved_choice_drives_the_overview_after_restart(tmp_path):
    first = signed_in_client(SAMPLE, tmp_path / "work")
    assert first.get("/work/my-team").status_code == 404
    assert first.put("/work/my-team", json={"team_id": "blue"}).status_code == 204

    for selected in ("blue", "red"):
        restarted = signed_in_client(SAMPLE, tmp_path / "work")
        assert restarted.get("/work/my-team").json() == {"team_id": selected}
        overview = restarted.get(f"/teams/{selected}", params=SOURCE).json()
        assert overview["team"]["id"] == selected
        assert overview["game_list"]["games"][0]["game"]["id"] == PRACTICE_ID
        assert restarted.put("/work/my-team", json={"team_id": "red"}).status_code == 204


def test_empty_team_reports_no_matches_or_observations():
    api = signed_in_client(SAMPLE)
    empty = api.get("/teams/invented-removed-team", params=SOURCE).json()
    assert empty["team"]["name"] is None
    assert empty["team"]["missing"]["name"]
    assert empty["game_list"] == {"games": [], "matching_games": 0, "total_games": 0}
    for field in ("wins", "losses", "draws"):
        assert empty["record"][field] is None
        assert empty["record"]["missing"][field]
    assert empty["recent"]["games"] is None
    assert empty["recent"]["missing"]["games"]
    assert empty["players"] is None
    assert empty["missing"]["players"]


def make_matches():
    sample = catalog(SAMPLE).entries[PRACTICE_ID]
    blue, red = sample.game.teams
    entries = []
    for day in range(1, 14):
        date = datetime(2030, 1, day, tzinfo=UTC) if day != 13 else None
        red_score = 5 if day % 2 else 13
        blue_score = 13 if day % 2 else 5
        if day == 11:
            blue_score = None
        game = sample.game.model_copy(
            update={
                "id": f"example-{day:02}",
                "started_at": date,
                "map": "Ascent" if day < 10 else "Haven",
                "teams": [
                    blue.model_copy(update={"rounds_won": blue_score}),
                    red.model_copy(update={"rounds_won": red_score}),
                ],
            }
        )
        entries.append(replace(sample, game=game))
    return team_games(entries, "blue")


def test_record_and_form_keep_missing_scores_and_undated_games_distinct():
    matches = make_matches()

    def read_players(entry):
        if entry.game.id == "example-12":
            return {"practice": PlayerGame("blue", "Practice", {"Jett", "Omen"}, 7, 2, 4)}
        if entry.game.id == "example-10":
            return {"practice": PlayerGame("blue", "Older name", {"Omen"}, 3, 3, 6)}
        if entry.game.id == "example-09":
            return {"practice": PlayerGame("blue")}
        raise HTTPException(503, "Invented missing feed")

    overview = summarize_team(LibraryTeam(id="blue", name="Invented Blue"), matches, read_players)
    record = overview.record
    assert (record.wins, record.losses, record.draws, record.scored_games) == (6, 6, 0, 12)
    assert overview.recent.shown_games == 10
    assert overview.recent.dated_games == 12
    assert [game.game_id for game in overview.recent.games] == [f"example-{day:02}" for day in range(3, 13)]
    unknown = overview.recent.games[-2]
    assert unknown.outcome is None
    assert unknown.missing["outcome"]
    assert overview.games_with_players == 3
    (player,) = overview.players
    assert (player.name, player.main_agent) == ("Practice", "Omen")
    assert [(agent.agent, agent.games) for agent in player.agents] == [("Omen", 2), ("Jett", 1)]
    assert (player.games_with_agent, player.observed_games) == (2, 3)
    assert (player.kd.ratio, player.kd.games, player.kd.rounds) == (2.0, 2, 10)
    assert overview.opponents[0].games == 13


def test_a_known_score_counts_when_the_opponent_id_is_blank_and_draws_can_be_filtered():
    sample = catalog(SAMPLE).entries[PRACTICE_ID]
    blue, red = sample.game.teams

    def game(game_id, blue_score, red_score, red_id):
        teams = [
            blue.model_copy(update={"rounds_won": blue_score}),
            red.model_copy(update={"id": red_id, "rounds_won": red_score}),
        ]
        return replace(sample, game=sample.game.model_copy(update={"id": game_id, "teams": teams}))

    matches = team_games([game("example-win", 13, 8, ""), game("example-draw", 12, 12, red.id)], blue.id)
    assert [(match.opponent, match.outcome) for match in matches] == [
        (None, "win"),
        (LibraryTeam(id=red.id, name=red.name), "draw"),
    ]
    overview = summarize_team(LibraryTeam(id=blue.id, name=blue.name), matches, lambda entry: {})
    record = overview.record
    assert (record.wins, record.losses, record.draws, record.scored_games) == (1, 0, 1, 2)
    assert [(team.id, team.games) for team in overview.opponents] == [(red.id, 1)]
    draws = filter_games(matches, None, None, "draw", "newest")
    assert [item.game.id for item in draws.games] == ["example-draw"]
    assert (draws.matching_games, draws.total_games) == (1, 2)


def test_filters_combine_with_incomplete_scores_and_sort_undated_games_last():
    matches = make_matches()
    selected = filter_games(matches, "red", "Haven", "loss", "oldest")
    assert [item.game.id for item in selected.games] == ["example-10", "example-12"]
    assert (selected.matching_games, selected.total_games) == (2, 13)
    assert filter_games(matches, "invented-missing", None, "all", "oldest").games == []
    for order, first in (("newest", "example-12"), ("oldest", "example-01")):
        cards = filter_games(matches, None, None, "all", order).games
        assert cards[0].game.id == first
        assert cards[-1].game.id == "example-13"
