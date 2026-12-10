import json
import shutil
from compression import zstd

import pytest
from auth_helpers import signed_in_client

from scouter.catalog import SAMPLE
from scouter.economy import FULL_BUY_FROM, HALF_BUY_FROM, buy_kind, economy
from scouter.models import GameDetail

ECONOMY = "/games/practice.1.ascent/stats/economy"


def feed_with(tmp_path, monkeypatch, *, round_two=2, loadout=None, unrecorded=None):
    """Repack the invented sample, optionally renumbering its second round, setting both teams' loadouts in it
    or leaving one team's loadout unrecorded."""
    root = shutil.copytree(SAMPLE, tmp_path / "invented-starter")
    path = root / "val/practice.json"
    envelopes = json.loads(path.read_bytes())
    path.unlink()
    index = root / "val/series.csv"
    index.write_text(index.read_text().replace("val/practice.json", "val/replay.jsonl.zst"))

    def edit(node):
        if isinstance(node, list):
            for item in node:
                edit(item)
        elif isinstance(node, dict):
            if node.get("sequenceNumber") == 2:
                node["sequenceNumber"] = round_two
            for value in node.values():
                edit(value)

    edit(envelopes)
    if loadout is not None:
        sequence = 0
        for envelope in envelopes:
            event = envelope["events"][0]
            sequence = (event.get("target") or {}).get("state", {}).get("sequenceNumber", sequence)
            if event["type"] in {"game-started-round", "round-ended-freezetime"} and sequence == round_two:
                for team in event["seriesState"]["games"][0]["teams"]:
                    team["loadoutValue"] = loadout
                    if team["id"] == unrecorded:
                        del team["loadoutValue"]
    with zstd.open(root / "val/replay.jsonl.zst", "wt") as stream:
        for envelope in envelopes:
            stream.write(json.dumps(envelope) + "\n")
    monkeypatch.setenv("STL_DATA_DIR", str(root))
    return signed_in_client()


@pytest.fixture
def client(tmp_path):
    return signed_in_client(tmp_path / "no-local-data")


def rows(response):
    assert response.status_code == 200
    return [(b["round_number"], b["team_id"], b["loadout_value"], b["kind"]) for b in response.json()["buys"]]


def test_pistol_round_is_named_by_its_number(client):
    body = client.get(ECONOMY).json()
    assert body["game_id"] == "practice.1.ascent"
    assert [(b["round_number"], b["team_id"], b["kind"]) for b in body["buys"] if b["kind"] == "pistol"] == [
        (1, "blue", "pistol"),
        (1, "red", "pistol"),
    ]
    first = body["buys"][0]
    assert first == {
        "round_number": 1,
        "team_id": "blue",
        "side": "attacker",
        "credits": 0,
        "loadout_value": 800,
        "kind": "pistol",
        "missing": {},
    }


def test_second_half_pistol_round_is_round_thirteen_only(tmp_path, monkeypatch):
    client = feed_with(tmp_path, monkeypatch, round_two=13, loadout=800)
    assert rows(client.get(ECONOMY, params={"kind": "pistol"})) == [
        (1, "blue", 800, "pistol"),
        (1, "red", 650, "pistol"),
        (13, "blue", 800, "pistol"),
        (13, "red", 800, "pistol"),
    ]
    assert [buy_kind(number, 800) for number in (12, 14, 25)] == ["eco", "eco", "eco"]


def test_pistol_round_is_named_by_its_number_whatever_the_loadout():
    assert [buy_kind(1, None), buy_kind(13, None), buy_kind(1, 20_000), buy_kind(13, FULL_BUY_FROM)] == ["pistol"] * 4


def test_pistol_round_without_a_loadout_value_is_still_a_pistol_round(tmp_path, monkeypatch):
    client = feed_with(tmp_path, monkeypatch, round_two=13, loadout=800, unrecorded="blue")
    blue = next(b for b in client.get(ECONOMY).json()["buys"] if (b["round_number"], b["team_id"]) == (13, "blue"))
    assert (blue["loadout_value"], blue["kind"]) == (None, "pistol")
    assert set(blue["missing"]) == {"loadout_value"}


def test_eco_round(client):
    assert rows(client.get(ECONOMY, params={"kind": "eco"})) == [(2, "blue", 800, "eco"), (2, "red", 650, "eco")]


def test_half_buy_round(tmp_path, monkeypatch):
    client = feed_with(tmp_path, monkeypatch, loadout=HALF_BUY_FROM)
    assert rows(client.get(ECONOMY, params={"kind": "half buy"})) == [
        (2, "blue", HALF_BUY_FROM, "half buy"),
        (2, "red", HALF_BUY_FROM, "half buy"),
    ]


def test_full_buy_round(tmp_path, monkeypatch):
    client = feed_with(tmp_path, monkeypatch, loadout=FULL_BUY_FROM)
    assert rows(client.get(ECONOMY, params={"kind": "full buy"})) == [
        (2, "blue", FULL_BUY_FROM, "full buy"),
        (2, "red", FULL_BUY_FROM, "full buy"),
    ]


def test_the_edges_of_each_kind():
    assert [
        buy_kind(2, value) for value in (0, HALF_BUY_FROM - 1, HALF_BUY_FROM, FULL_BUY_FROM - 1, FULL_BUY_FROM)
    ] == [
        "eco",
        "eco",
        "half buy",
        "half buy",
        "full buy",
    ]


def test_missing_loadout_value_is_missing_not_eco_or_zero(tmp_path, monkeypatch):
    client = feed_with(tmp_path, monkeypatch, loadout=800, unrecorded="blue")
    body = client.get(ECONOMY).json()
    blue = next(b for b in body["buys"] if (b["round_number"], b["team_id"]) == (2, "blue"))
    assert blue["loadout_value"] is None and blue["kind"] is None
    assert set(blue["missing"]) == {"loadout_value", "kind"}
    assert rows(client.get(ECONOMY, params={"kind": "eco"})) == [(2, "red", 800, "eco")]


def test_filters_by_team_and_combine_kinds(client):
    assert rows(client.get(ECONOMY, params={"team_id": "red"})) == [(1, "red", 650, "pistol"), (2, "red", 650, "eco")]
    assert rows(client.get(ECONOMY, params=[("kind", "pistol"), ("kind", "eco"), ("team_id", "blue")])) == [
        (1, "blue", 800, "pistol"),
        (2, "blue", 800, "eco"),
    ]
    assert rows(client.get(ECONOMY, params={"kind": "full buy"})) == []


def test_says_what_the_list_was_limited_to(client):
    every = client.get(ECONOMY).json()
    assert (every["kinds"], every["team_ids"]) == (["pistol", "full buy", "half buy", "eco"], ["blue", "red"])
    limited = client.get(ECONOMY, params={"kind": "eco", "team_id": "blue"}).json()
    assert (limited["kinds"], limited["team_ids"]) == (["eco"], ["blue"])


def test_game_without_round_records_has_missing_buys_not_an_empty_list(client):
    detail = GameDetail.model_validate(client.get("/games/practice.1.ascent").json()).model_copy(
        update={"rounds": None}
    )
    body = economy(detail, {"eco"})
    assert body.buys is None
    assert set(body.missing) == {"buys"}


def test_states_the_rule_and_what_was_counted_and_never_names_a_winner(client):
    body = client.get(ECONOMY).json()
    assert body["rule"]["pistol_rounds"] == [1, 13]
    assert (body["rule"]["full_buy_from"], body["rule"]["half_buy_from"]) == (FULL_BUY_FROM, HALF_BUY_FROM)
    assert "end of the buy phase" in body["counted_over"]
    assert all("winner_team_id" not in buy for buy in body["buys"])
    text = json.dumps(body)
    assert "winner" not in text and "won" not in text


def test_unknown_game_team_and_kind(client):
    assert client.get("/games/unknown/stats/economy").status_code == 404
    assert client.get(ECONOMY, params={"team_id": "nobody"}).status_code == 404
    assert client.get(ECONOMY, params={"kind": "force"}).status_code == 422
