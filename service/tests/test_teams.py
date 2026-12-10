"""My team counts and saved choices, using invented reports and the invented practice game."""

import json
import shutil
from dataclasses import dataclass, replace
from dataclasses import field as dataclass_field
from datetime import UTC, datetime, timedelta
from pathlib import Path

from auth_helpers import signed_in_client
from fastapi import HTTPException
from fastapi.testclient import TestClient

from scouter.agents import AGENT_NAMES
from scouter.app import create_app
from scouter.catalog import SAMPLE, catalog
from scouter.models import Kill, PlayerSample, Timeline
from scouter.teams import (
    LibraryTeam,
    PlayerGame,
    filter_games,
    game_players,
    player_summary,
    summarize_team,
    team_games,
)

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
    assert (overview.recent.undated_games, overview.recent.total_games) == (1, 13)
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
        (LibraryTeam(id="", name=red.name), "win"),
        (LibraryTeam(id=red.id, name=red.name), "draw"),
    ]
    overview = summarize_team(LibraryTeam(id=blue.id, name=blue.name), matches, lambda entry: {})
    record = overview.record
    assert (record.wins, record.losses, record.draws, record.scored_games) == (1, 0, 1, 2)
    assert [(team.id, team.name, team.games) for team in overview.opponents] == [
        ("", red.name, 1),
        (red.id, red.name, 1),
    ]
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


AT = datetime(2030, 1, 1, tzinfo=UTC)


@dataclass
class InventedRound:
    samples: list[PlayerSample]
    events: list[Kill] | None = dataclass_field(default_factory=list)
    ended_at: datetime | None = AT

    def timeline(self, game_id):
        return Timeline(game_id=game_id, round_number=1, players=self.samples, events=self.events)


def seen(player_id, team_id, second, *, alive=True, agent="Omen"):
    return PlayerSample(
        at=AT + timedelta(seconds=second),
        player_id=player_id,
        team_id=team_id,
        name=player_id.title(),
        agent=agent,
        position=None,
        alive=alive,
        abilities=None,
    )


def kill(killer_id, victim_id, second):
    return Kill(at=AT + timedelta(seconds=second), killer_id=killer_id, victim_id=victim_id)


def test_a_round_with_a_death_but_no_kill_event_is_left_out_of_kd():
    rounds = [
        # Lark kills Kite, and the kill was recorded.
        InventedRound(
            [seen("kite", "blue", 0), seen("lark", "red", 0), seen("kite", "blue", 5, alive=False)],
            [kill("lark", "kite", 5)],
        ),
        # Lark is seen dying, but the kill event is missing, so nobody's kills are known for this round.
        InventedRound([seen("kite", "blue", 0), seen("lark", "red", 0), seen("lark", "red", 5, alive=False)]),
        # Kite still shows as dead from the last round until the respawn, then kills Lark.
        InventedRound(
            [
                seen("kite", "blue", 0, alive=False),
                seen("kite", "blue", 1),
                seen("lark", "red", 1),
                seen("lark", "red", 5, alive=False),
            ],
            [kill("kite", "lark", 5)],
        ),
    ]
    players = game_players("example-kd", rounds)
    assert [(p.kills, p.deaths, p.rounds) for p in (players["kite"], players["lark"])] == [(1, 1, 2), (1, 1, 2)]
    kd = player_summary("kite", [players["kite"]]).kd
    assert (kd.ratio, kd.games, kd.rounds) == (1.0, 1, 2)


def test_a_round_where_someone_is_only_ever_seen_dead_needs_their_kill_event():
    # Kite's kill of Lark is missing and Lark is never seen alive, then Wren kills Kite.
    missing_kill = InventedRound(
        [
            seen("kite", "blue", 0),
            seen("wren", "red", 0),
            seen("lark", "red", 3, alive=False),
            seen("kite", "blue", 6, alive=False),
        ],
        [kill("wren", "kite", 6)],
    )
    kite = game_players("example-kd", [missing_kill])["kite"]
    assert (kite.kills, kite.deaths, kite.rounds) == (0, 0, 0)
    assert player_summary("kite", [kite]).kd is None

    # With Lark's kill event the same round counts.
    complete = replace(missing_kill, events=[kill("kite", "lark", 3), kill("wren", "kite", 6)])
    kite = game_players("example-kd", [complete])["kite"]
    assert (kite.kills, kite.deaths, kite.rounds) == (1, 1, 1)


def test_an_agent_recorded_by_name_or_by_riot_id_counts_as_one_agent():
    def game(agent):
        return game_players("example-agents", [InventedRound([seen("kite", "blue", 0, agent=agent)], None)])["kite"]

    recorded = ["Omen", "8E253930-4C05-31DD-1B6C-968525494517", " kay/o ", "KAYO", "Invented agent"]
    summary = player_summary("kite", [game(agent) for agent in recorded])
    assert [(agent.agent, agent.games) for agent in summary.agents] == [
        ("KAY/O", 2),
        ("Omen", 2),
        ("Invented agent", 1),
    ]
    assert summary.main_agent == "KAY/O"


def test_agent_names_match_the_web_app():
    metadata = json.loads((Path(__file__).resolve().parents[2] / "web/src/map/data/map-metadata.json").read_text())
    assert {agent["id"]: agent["name"] for agent in metadata["agents"]} == AGENT_NAMES


def test_a_game_with_unreadable_rounds_still_counts_for_the_record_and_cards(tmp_path):
    games = tmp_path / "games"
    shutil.copytree(SAMPLE, games)
    feed = games / "val/practice.json"
    feed.write_text(feed.read_text().replace('"x": 20', '"x": "not a number"', 1))

    team = signed_in_client(games, tmp_path / "work").get("/teams/blue", params={"source": "local"})
    assert team.status_code == 200
    overview = team.json()
    assert overview["record"] == {"wins": 0, "losses": 0, "draws": 1, "scored_games": 1, "missing": {}}
    assert [item["game"]["id"] for item in overview["game_list"]["games"]] == [PRACTICE_ID]
    assert (overview["players"], overview["games_with_players"]) == (None, 0)


def test_an_opponent_recorded_without_an_id_keeps_its_name_in_recent_form_and_the_filter(tmp_path):
    games = tmp_path / "games"
    shutil.copytree(SAMPLE, games)
    index = games / "meta/games.csv"
    index.write_text(index.read_text().replace(",red,Team Liquid,", ",,Team Liquid,", 1))
    api = signed_in_client(games, tmp_path / "work")
    local = {"source": "local"}

    overview = api.get("/teams/blue", params=local).json()
    (recent,) = overview["recent"]["games"]
    assert recent["opponent"] == {"id": "", "name": "Team Liquid", "missing": {}}
    assert [(team["id"], team["name"], team["games"]) for team in overview["opponents"]] == [("", "Team Liquid", 1)]

    def matching(**query):
        return api.get("/teams/blue/games", params=local | query).json()["matching_games"]

    assert matching(opponent_name="Team Liquid") == 1
    assert matching(opponent_name="Invented other name") == 0
    assert matching(opponent="red") == 0
    assert matching(opponent="red", opponent_name="Team Liquid") == 0
