"""The local API over made-up extracts. No GRID data: every row here is invented in this file."""

from __future__ import annotations

from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from fastapi.testclient import TestClient

from motif_api.abilities import ability_category, ability_name
from motif_api.app import HOST, create_app
from motif_api.store import DataPaths, ScoutStore, round_type

ALPHA, BETA = "t-alpha", "t-beta"


def _write(folder: Path, rows: list[dict]) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    pq.write_table(pa.Table.from_pylist(rows), folder / "s1.parquet")


def _cast(event: str, round_seq: int, player: str, team: str, side: str, ability: str, **extra) -> dict:
    row = {
        "series_id": "s1",
        "game_id": "g1",
        "event_id": event,
        "t": 1000.0 + round_seq * 100 + int(event[1:]),
        "round_seq": round_seq,
        "round_attempt": 1,
        "d_t_since_freeze_end": 12.5,
        "reversed_event": False,
        "player_id": player,
        "team_id": team,
        "side": side,
        "ability_id": ability,
        "x": 100.0,
        "y": 200.0,
        "phase": "action",
    }
    return row | extra


@pytest.fixture
def derived(tmp_path: Path) -> Path:
    """Two teams, one valid game on Ascent (two rounds, round 2 replayed once) and one invalid series."""
    game = {
        "series_id": "s1",
        "game_id": "g1",
        "map": "Ascent",
        "patch": "11.08",
        "started_at": "2026-01-10T18:00:00.000Z",
        "series_valid": True,
        "team1_id": ALPHA,
        "team1_name": "Team Alpha",
        "team1_score": 13,
        "team1_won": True,
        "team2_id": BETA,
        "team2_name": "Team Beta",
        "team2_score": 9,
        "team2_won": False,
    }
    invalid = game | {"series_id": "s9", "game_id": "g9", "series_valid": False}
    _write(tmp_path / "extract/val/games", [game, invalid])

    def played(round_seq: int, final_attempt: int, alpha_won: bool) -> dict:
        return {
            "series_id": "s1",
            "game_id": "g1",
            "round_seq": round_seq,
            "final_attempt": final_attempt,
            "team1_id": ALPHA,
            "team1_side": "attacker",
            "team1_won": alpha_won,
            "team2_id": BETA,
            "team2_side": "defender",
            "team2_won": not alpha_won,
        }

    _write(tmp_path / "extract/val/rounds", [played(1, 1, True), played(2, 2, False)])

    casts = [
        _cast("e1", 1, "p-a1", ALPHA, "attacker", "dark-cover", phase="freeze", d_t_since_freeze_end=None),
        _cast("e2", 1, "p-a2", ALPHA, "attacker", "trapwire"),
        _cast("e3", 1, "p-b1", BETA, "defender", "turret"),
        # Round 2 was replayed: attempt 1 does not count, attempt 2 does.
        _cast("e4", 2, "p-a1", ALPHA, "attacker", "paranoia", round_attempt=1),
        _cast("e5", 2, "p-a1", ALPHA, "attacker", "flash-drive", round_attempt=2),
        _cast("e6", 2, "p-a2", ALPHA, "attacker", "trapwire", round_attempt=2, reversed_event=True),
    ]
    _write(tmp_path / "extract/val/abilities", casts)

    def player(player_id: str, team: str, name: str, agent: str) -> dict:
        return {
            "series_id": "s1",
            "game_id": "g1",
            "team_id": team,
            "player_id": player_id,
            "player_name": name,
            "character_name": agent,
        }

    _write(
        tmp_path / "extract/val/player_games",
        [
            player("p-a1", ALPHA, "alpha_one", "omen"),
            player("p-a2", ALPHA, "alpha_two", "cypher"),
            player("p-b1", BETA, "beta_one", "killjoy"),
        ],
    )

    def loadout(round_seq: int, attempt: int, player_id: str, value: int) -> dict:
        return {
            "series_id": "s1",
            "game_id": "g1",
            "round_seq": round_seq,
            "round_attempt": attempt,
            "team_id": ALPHA,
            "player_id": player_id,
            "loadout_value": value,
        }

    _write(
        tmp_path / "extract/val/loadouts",
        [
            loadout(1, 1, "p-a1", 800),
            loadout(1, 1, "p-a2", 800),
            loadout(2, 1, "p-a1", 500),
            loadout(2, 2, "p-a1", 12_000),
            loadout(2, 2, "p-a1", 12_000),  # the feed can repeat a player: counted once
            loadout(2, 2, "p-a2", 9_000),
        ],
    )

    _write(
        tmp_path / "supplement/val/casts",
        [
            {
                "series_id": "s1",
                "grid_event_id": "e2",
                "in_grid": True,
                "quality": "ok",
                "interp_pos_x": 111.0,
                "interp_pos_y": 222.0,
                "interp_view_x": 0.6,
                "interp_view_y": -0.8,
            },
            {
                "series_id": "s1",
                "grid_event_id": "e5",
                "in_grid": True,
                "quality": "gap_exceeded",
                "interp_pos_x": 999.0,
                "interp_pos_y": 999.0,
                "interp_view_x": 1.0,
                "interp_view_y": 0.0,
            },
        ],
    )
    return tmp_path


@pytest.fixture
def client(derived: Path) -> TestClient:
    return TestClient(create_app(ScoutStore(DataPaths(derived=derived))))


def test_teams_lists_valid_games_only(client: TestClient) -> None:
    teams = client.get("/api/v1/scout/teams").json()["teams"]
    assert [team["name"] for team in teams] == ["Team Alpha", "Team Beta"]
    assert teams[0] == {"id": ALPHA, "name": "Team Alpha", "games": 1, "maps": [{"map": "ascent", "games": 1}]}


def test_utility_serves_the_teams_casts_of_final_attempts(client: TestClient) -> None:
    data = client.get("/api/v1/scout/utility", params={"team_id": ALPHA, "map": "Ascent"}).json()
    assert data["team"] == {"id": ALPHA, "name": "Team Alpha"}
    assert data["map"] == "ascent"
    assert data["position_kind"] == "caster"
    assert data["unavailable"] == ["landing_position"]
    # Not the opponent's turret, not the replayed attempt's paranoia, not the reversed event.
    assert [cast["ability"] for cast in data["casts"]] == ["dark-cover", "trapwire", "flash-drive"]


def test_cast_position_and_facing_prefer_a_good_supplement_row(client: TestClient) -> None:
    casts = client.get("/api/v1/scout/utility", params={"team_id": ALPHA, "map": "ascent"}).json()["casts"]
    smoke, trap, flash = casts
    assert smoke | {"t_ms": None} == smoke and smoke["phase"] == "buy"
    assert (trap["x"], trap["y"], trap["view_x"], trap["view_y"]) == (111.0, 222.0, 0.6, -0.8)
    assert trap["position_source"] == "supplement" and trap["t_ms"] == 12_500 and trap["agent"] == "cypher"
    # A supplement row that is not "ok" is ignored: feed position, no facing.
    assert (flash["x"], flash["y"], flash["view_x"]) == (100.0, 200.0, None)
    assert flash["position_source"] == "feed"


def test_rounds_carry_side_result_and_round_type(client: TestClient) -> None:
    data = client.get("/api/v1/scout/utility", params={"team_id": ALPHA, "map": "ascent"}).json()
    assert data["rounds"] == [
        {"game_id": "g1", "round": 1, "side": "attack", "won": True, "team_loadout": 1600, "round_type": "pistol"},
        # Final attempt only, each player once: 12,000 + 9,000.
        {"game_id": "g1", "round": 2, "side": "attack", "won": False, "team_loadout": 21_000, "round_type": "full_buy"},
    ]
    assert data["games"][0]["opponent"] == {"id": BETA, "name": "Team Beta"}
    assert (data["games"][0]["score"], data["games"][0]["opponent_score"], data["games"][0]["won"]) == (13, 9, True)


def test_players_and_abilities_describe_what_was_cast(client: TestClient) -> None:
    data = client.get("/api/v1/scout/utility", params={"team_id": ALPHA, "map": "ascent"}).json()
    assert [(player["name"], player["agents"]) for player in data["players"]] == [
        ("alpha_one", ["omen"]),
        ("alpha_two", ["cypher"]),
    ]
    # Placeables first, as the brief orders them.
    assert [(a["id"], a["category"]) for a in data["abilities"]] == [
        ("trapwire", "placeable"),
        ("dark-cover", "smoke"),
        ("flash-drive", "flash"),
    ]
    assert data["abilities"][2]["name"] == "FLASH/drive"


def test_unknown_team_or_map_is_a_404(client: TestClient) -> None:
    response = client.get("/api/v1/scout/utility", params={"team_id": ALPHA, "map": "bind"})
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "no_games"


def test_missing_extracts_are_reported_not_raised(tmp_path: Path) -> None:
    client = TestClient(create_app(ScoutStore(DataPaths(derived=tmp_path))))
    assert client.get("/api/v1/health").json()["status"] == "no_data"
    response = client.get("/api/v1/scout/teams")
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "data_unavailable"


def test_without_a_supplement_casts_keep_the_feed_position(derived: Path) -> None:
    for file in (derived / "supplement/val/casts").glob("*.parquet"):
        file.unlink()
    data = ScoutStore(DataPaths(derived=derived)).utility(ALPHA, "ascent")
    assert data is not None
    assert {cast["position_source"] for cast in data["casts"]} == {"feed"}
    assert all(cast["view_x"] is None for cast in data["casts"])


def test_round_type_thresholds() -> None:
    assert round_type(1, 30_000) == "pistol"
    assert round_type(13, None) == "pistol"
    assert round_type(5, None) == "unknown"
    assert [round_type(5, value) for value in (0, 9_999, 10_000, 19_999, 20_000)] == [
        "eco",
        "eco",
        "half_buy",
        "half_buy",
        "full_buy",
    ]


def test_ability_names_and_categories() -> None:
    assert ability_name("dark-cover") == "Dark Cover"
    assert ability_name("zero-point") == "ZERO/point"
    assert ability_category("alarmbot") == "placeable"
    assert ability_category("an-ability-from-a-future-patch") == "other"


def test_the_server_only_listens_on_loopback() -> None:
    assert HOST == "127.0.0.1"
