import json
import shutil
from compression import zstd

import pytest
from auth_helpers import signed_in_client

from scouter.ability_rules import ultimate_points_needed as rule_points
from scouter.catalog import SAMPLE
from scouter.economy import buy_kind, economy, ultimate_points_needed
from scouter.feed import GUNS_UNLISTED, NOTHING_LISTED, RoundData, player_loadouts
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
    player = first.pop("players")[0]
    assert (player["name"], player["agent"], player["guns"]) == ("Kite", "Jett", ["Classic"])
    assert player["abilities"] == [{"id": "cloudburst", "charges": 2, "missing": {}}]
    # The drill records no ultimate points, so they are unknown, never 0. The points the ultimate needs come from the
    # rules for the drill's invented patch, as the drill never shows a ready ultimate (D-061).
    assert set(player["missing"]) == {"armor", "loadout_value", "credits", "ultimate_points", "ultimate_ready"}
    assert player["ultimate_points"] is player["ultimate_ready"] is None
    assert player["ultimate_points_needed"] == 8
    assert first == {
        "round_number": 1,
        "team_id": "blue",
        "side": "attacker",
        "credits": 0,
        "loadout_value": 800,
        "kind": "pistol",
        "missing": {},
    }


def test_loadouts_keep_the_main_gun_and_sidearm_and_distinguish_zero_from_missing():
    player = {
        "id": "quill",
        "inventory": {"items": [{"id": "ghost"}, {"id": "operator", "quantity": 0}, {"name": "Vandal"}]},
        "currentArmor": 30,
        "money": 0,
        "loadoutValue": 4250,
        "abilities": [{"id": "flash", "charges": 0}],
    }
    blue = {"id": "blue", "players": [player, {"id": "jay", "money": False}]}
    quill, jay = player_loadouts([blue])["blue"]
    assert quill.guns == ["Vandal", "Ghost"]
    assert (quill.armor, quill.credits, quill.loadout_value) == (30, 0, 4250)
    assert quill.abilities[0].charges == 0
    assert jay.guns is jay.credits is jay.armor is jay.abilities is None
    # A duplicate player cannot safely be credited to either team.
    assert player_loadouts([blue, {"id": "red", "players": [player]}]) == {"blue": [jay]}


def test_loadouts_tell_an_empty_record_from_a_missing_one():
    # Invented: Wren's abilities were recorded and hold nothing; Moth has neither inventory nor abilities recorded.
    wren = {"id": "wren", "inventory": {"items": [{"id": "classic"}]}, "abilities": []}
    blue = {"id": "blue", "players": [wren, {"id": "moth"}]}
    recorded, missing = player_loadouts([blue])["blue"]
    assert (recorded.guns, recorded.abilities) == (["Classic"], [])
    assert "guns" not in recorded.missing and "abilities" not in recorded.missing
    assert missing.guns is missing.abilities is None
    assert missing.missing["guns"] == "The player's inventory was not recorded."
    assert missing.missing["abilities"] == "The player's ability inventory was not recorded."


@pytest.mark.parametrize(
    "items,reason",
    [
        ([], NOTHING_LISTED),
        ([{"id": "classic", "name": "Classic", "quantity": 0}], NOTHING_LISTED),
        ([{"id": "heavyshield", "name": "heavyShield"}], GUNS_UNLISTED),
        ([{"id": "lightshield", "name": "lightShield"}, {"id": "spike", "name": "Spike"}], GUNS_UNLISTED),
        ([{"id": "melee", "name": "Melee"}], GUNS_UNLISTED),
        ([{"name": "Regen Shield"}], GUNS_UNLISTED),
    ],
)
def test_an_inventory_without_a_gun_leaves_the_gun_unknown_never_none(items, reason):
    wren = {
        "id": "wren",
        "name": "Wren",
        "character": {"name": "Sage"},
        "inventory": {"items": items},
        "currentArmor": 0,
        "money": 800,
        "loadoutValue": 0,
        "abilities": [],
    }
    (loadout,) = player_loadouts([{"id": "blue", "players": [wren]}])["blue"]
    assert loadout.guns is None
    assert loadout.missing["guns"] == reason
    # The armor is its own field in the report, so a recorded 0 stays a recorded 0.
    assert loadout.armor == 0
    assert loadout.model_dump()["missing"]["guns"] == reason


@pytest.mark.parametrize("item", [{"id": "weapon_1234"}, {"name": "Invented Blaster"}, {"name": "Constructor"}])
@pytest.mark.parametrize("known", [[], [{"id": "ghost"}]])
def test_an_unidentified_item_could_hide_a_gun_but_is_not_displayed_as_one(item, known):
    player = {"id": "wren", "inventory": {"items": [item, *known]}}
    (loadout,) = player_loadouts([{"id": "blue", "players": [player]}])["blue"]
    assert loadout.guns is None
    assert "could not be identified" in loadout.missing["guns"]
    assert loadout.known_guns == (["Ghost"] if known else [])
    assert next(iter(item.values())) not in loadout.model_dump_json()


def test_known_gear_and_items_not_held_do_not_hide_a_gun():
    items = [{"name": "Regen Shield"}, {"id": "weapon_1234", "quantity": 0}, {"quantity": 0}, {"id": "ghost"}]
    (loadout,) = player_loadouts([{"id": "blue", "players": [{"id": "wren", "inventory": {"items": items}}]}])["blue"]
    assert loadout.guns == ["Ghost"]
    assert "guns" not in loadout.missing


@pytest.mark.parametrize(
    "unreadable",
    [
        {"quantity": False},
        {"id": "vandal", "quantity": False},
        {"quantity": 1},
        {"id": 7},
        {"id": " "},
        "operator",
        None,
    ],
)
@pytest.mark.parametrize("readable", [[], [{"id": "ghost"}]])
def test_an_unreadable_item_leaves_the_inventory_incomplete(unreadable, readable):
    quill = {"id": "quill", "inventory": {"items": [*readable, unreadable]}}
    (loadout,) = player_loadouts([{"id": "blue", "players": [quill]}])["blue"]
    assert loadout.guns is None
    assert "could not be identified" in loadout.model_dump()["missing"]["guns"]
    # The counts still know the gun that can be read. The API doesn't give it.
    assert loadout.known_guns == (["Ghost"] if readable else [])
    assert "known_guns" not in loadout.model_dump()


@pytest.mark.parametrize("unreadable", [{"charges": 2}, {"id": 7, "charges": 2}, "flash", None])
def test_an_ability_inventory_with_an_entry_that_cannot_be_read_is_not_recorded_rather_than_empty(unreadable):
    # Invented: the buy-phase record lists a charge but no ability it belongs to, so what Wren holds is unknown.
    wren = {"id": "wren", "abilities": [unreadable]}
    kite = {"id": "kite", "abilities": [{"id": "flash", "charges": 1}, unreadable]}
    loadouts = player_loadouts([{"id": "blue", "players": [wren, kite]}])["blue"]
    for loadout in loadouts:
        assert loadout.abilities is None
        assert loadout.missing["abilities"] == "The player's ability inventory was not recorded."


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
    assert [buy_kind(1, None), buy_kind(13, None), buy_kind(1, 20_000), buy_kind(13, 17_500)] == ["pistol"] * 4


def test_pistol_round_without_a_loadout_value_is_still_a_pistol_round(tmp_path, monkeypatch):
    client = feed_with(tmp_path, monkeypatch, round_two=13, loadout=800, unrecorded="blue")
    blue = next(b for b in client.get(ECONOMY).json()["buys"] if (b["round_number"], b["team_id"]) == (13, "blue"))
    assert (blue["loadout_value"], blue["kind"]) == (None, "pistol")
    assert set(blue["missing"]) == {"loadout_value"}


def test_eco_round(client):
    assert rows(client.get(ECONOMY, params={"kind": "eco"})) == [(2, "blue", 800, "eco"), (2, "red", 650, "eco")]


def test_half_buy_round(tmp_path, monkeypatch):
    client = feed_with(tmp_path, monkeypatch, loadout=10_000)
    assert rows(client.get(ECONOMY, params={"kind": "half buy"})) == [
        (2, "blue", 10_000, "half buy"),
        (2, "red", 10_000, "half buy"),
    ]


def test_full_buy_round(tmp_path, monkeypatch):
    client = feed_with(tmp_path, monkeypatch, loadout=17_500)
    assert rows(client.get(ECONOMY, params={"kind": "full buy"})) == [
        (2, "blue", 17_500, "full buy"),
        (2, "red", 17_500, "full buy"),
    ]


def test_the_edges_of_each_kind():
    assert [buy_kind(2, value) for value in (0, 9_999, 10_000, 17_499, 17_500)] == [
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
    body = economy(detail, {"eco"}, rounds={})
    assert body.buys is None
    assert set(body.missing) == {"buys"}


def test_states_the_rule_and_what_was_counted_and_never_names_a_winner(client):
    body = client.get(ECONOMY).json()
    assert body["rule"]["pistol_rounds"] == [1, 13]
    assert (body["rule"]["full_buy_from"], body["rule"]["half_buy_from"]) == (17_500, 10_000)
    assert "end of the buy phase" in body["counted_over"]
    assert all("winner_team_id" not in buy for buy in body["buys"])
    text = json.dumps(body)
    assert "winner" not in text and "won" not in text


def test_unknown_game_team_and_kind(client):
    assert client.get("/games/unknown/stats/economy").status_code == 404
    assert client.get(ECONOMY, params={"team_id": "nobody"}).status_code == 404
    assert client.get(ECONOMY, params={"kind": "force"}).status_code == 422


def test_loadouts_read_ultimate_points_and_whether_the_ultimate_is_ready():
    # Invented: Kite's Blade Storm is ready with 8 points; Bang's ultimate entry has no ready flag; Moth's agent is
    # unknown, so none of its abilities can be told for the ultimate.
    kite = {
        "id": "kite",
        "character": {"name": "Jett"},
        "ultimatePoints": 8,
        "abilities": [
            {"id": "cloudburst", "charges": 2, "ready": True},
            {"id": "blade-storm", "charges": 1, "ready": True},
        ],
    }
    bang = {"id": "bang", "character": {"name": "Omen"}, "ultimatePoints": 3, "abilities": [{"id": "from-the-shadows"}]}
    moth = {"id": "moth", "ultimatePoints": -1, "abilities": [{"id": "blade-storm", "ready": False}]}
    kite_loadout, bang_loadout, moth_loadout = player_loadouts([{"id": "blue", "players": [kite, bang, moth]}])["blue"]
    assert (kite_loadout.ultimate_points, kite_loadout.ultimate_ready) == (8, True)
    assert (bang_loadout.ultimate_points, bang_loadout.ultimate_ready) == (3, None)
    assert moth_loadout.ultimate_points is moth_loadout.ultimate_ready is None
    assert moth_loadout.missing["ultimate_points"] == "The player's ultimate points were not recorded."


def _rounds_with(*readings):
    """Invented rounds, one per reading of (player, agent, points, ready)."""
    rounds = {}
    for number, (player_id, agent, points, ready) in enumerate(readings, start=1):
        record = RoundData(number)
        player = {"id": player_id, "character": {"name": agent}}
        loadout = player_loadouts([{"id": "blue", "players": [player]}])["blue"][0]
        record.economy = {
            "blue": {"players": [loadout.model_copy(update={"ultimate_points": points, "ultimate_ready": ready})]}
        }
        rounds[number] = record
    return rounds


def test_the_points_an_ultimate_needs_are_read_from_the_same_game_and_never_guessed():
    # Invented readings at barrier drop.
    rounds = _rounds_with(
        ("kite", "Jett", 3, False),
        ("kite", "Jett", 8, True),
        ("kite", "Jett", 8, True),
        # Bang's ultimate was never ready, so the points it needs were not seen.
        ("bang", "Omen", 6, False),
        # Wren's readings disagree, so they say nothing.
        ("wren", "Sage", 7, True),
        ("wren", "Sage", 8, True),
        # Moth held as many points while not ready as when ready, which can't be a full ultimate.
        ("moth", "Sova", 8, True),
        ("moth", "Sova", 8, False),
        # Unknown readings are left out, not counted as 0.
        ("jay", "Raze", None, True),
    )
    needed = ultimate_points_needed(rounds)
    assert needed == {("kite", "Jett"): 8, ("wren", "Sage"): None, ("moth", "Sova"): None}
    wren = rounds[5].economy["blue"]["players"][0].with_ultimate_requirement(needed)
    assert wren.ultimate_points_needed is None
    assert "disagree" in wren.missing["ultimate_points_needed"]


def test_the_rules_for_the_patch_give_the_points_only_when_the_game_does_not():
    # Invented readings at barrier drop. The rules file is public game knowledge (D-061).
    rounds = _rounds_with(("kite", "Jett", 5, True), ("bang", "Omen", 4, False), ("wren", "Sage", 7, True))
    rounds[4] = _rounds_with(("wren", "Sage", 8, True))[1]
    needed = ultimate_points_needed(rounds)
    kite, bang, wren = (rounds[n].economy["blue"]["players"][0] for n in (1, 2, 3))
    # What the game shows wins over the rules, even where they differ.
    assert kite.with_ultimate_requirement(needed, "13.04").ultimate_points_needed == 5
    # Never seen ready, or seen at points that disagree: the rules for the patch fill it in.
    assert bang.with_ultimate_requirement(needed, "13.04").ultimate_points_needed == rule_points("Omen", "13.04") == 7
    filled = wren.with_ultimate_requirement(needed, "13.04")
    assert filled.ultimate_points_needed == rule_points("Sage", "13.04") is not None
    assert "ultimate_points_needed" not in filled.missing
    # Without a patch the rules can't say, so it stays unknown with the reason, never 0.
    unknown = bang.with_ultimate_requirement(needed, None)
    assert unknown.ultimate_points_needed is None
    assert unknown.missing["ultimate_points_needed"].startswith("No ready ultimate with a recorded point total")


def test_a_ready_reading_alone_is_enough_without_an_earlier_building_round():
    rounds = _rounds_with(("kite", "Jett", 8, True), ("wren", "Sage", 7, True))
    assert ultimate_points_needed(rounds) == {("kite", "Jett"): 8, ("wren", "Sage"): 7}


def test_the_economy_gives_each_player_the_points_their_ultimate_needs(tmp_path):
    client = signed_in_client(tmp_path / "no-local-data")
    buys = client.get("/games/showmatch.1.ascent/stats/economy").json()["buys"]
    players = [player for buy in buys for player in buy["players"]]
    ready = [player for player in players if player["ultimate_ready"]]
    # The invented full match has ultimates that were ready at barrier drop, each with as many points as it needs.
    assert ready and all(player["ultimate_points"] == player["ultimate_points_needed"] for player in ready)
    seen = {(player["player_id"], player["agent"]) for player in ready}
    unseen = [player for player in players if (player["player_id"], player["agent"]) not in seen]
    # An ultimate never ready at barrier drop in the game takes the points from the rules for the match's invented
    # patch (D-061).
    assert unseen and all(
        player["ultimate_points_needed"] == rule_points(player["agent"], "13.04") is not None for player in unseen
    )
