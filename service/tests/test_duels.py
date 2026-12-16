"""Duels use only the bundled invented drill and variations of that drill."""

import json
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy

import pytest
from auth_helpers import signed_in_client
from test_library import ADDED, start
from test_library import pick as pick
from test_service import observation, write_feed
from test_service import starter as starter

from scouter import app as scouter_app
from scouter import library as scouter_library
from scouter.catalog import SAMPLE

GAME = "practice.1.ascent"
SECOND_GAME = "practice.2.ascent"
PATH = f"/games/{GAME}/stats/duels"
MULTI_PATH = "/stats/duels"


def get_stats(client, path=PATH, **kwargs):
    response = client.get(path, **kwargs)
    assert response.status_code == 200
    return response.json()


def event(envelope):
    return envelope["events"][0]


def find_event(envelopes, kind, *, last=False):
    matches = [index for index, envelope in enumerate(envelopes) if event(envelope)["type"] == kind]
    return matches[-1 if last else 0]


def add_second_game(root, envelopes, alternate):
    # A second invented feed session gives the copied drill a different game ID.
    index = root / "meta/games.csv"
    header, game = index.read_text().splitlines()
    index.write_text(f"{header}\n{game}\n{game.replace('ascent,1,', 'ascent,2,')}\n")
    write_feed(root, envelopes + alternate)


def test_duels_link_the_sample_kill_to_the_replay():
    client = signed_in_client(SAMPLE)
    stats = get_stats(client)
    (pair,) = stats["pairs"]
    (kill,) = client.get(f"/games/{GAME}/rounds/2").json()["events"]
    scope = {"games": [{"game_id": GAME, "round_numbers": [1, 2]}]}
    assert pair == {
        "player_ids": ["fern", "kite"],
        "fight_count": 1,
        "wins_by_player": {"fern": 1, "kite": 0},
        "fights": [
            {"game_id": GAME, "round_number": 2, **{key: kill[key] for key in ("at", "killer_id", "victim_id")}}
        ],
        "counted_over": scope,
        "missing": {},
    }
    assert stats["counted_over"] == scope
    assert stats["excluded_rounds"] == []
    assert stats["rosters"][0] == {
        "game_id": GAME,
        "team_id": "blue",
        "players": [{"player_id": "kite", "team_id": "blue", "name": "Kite", "agent": "Jett", "missing": {}}],
    }
    assert get_stats(client, MULTI_PATH, params={"game_id": GAME}) == stats


def test_rosters_include_a_never_met_pair_and_skip_same_team_kills(starter):
    root, envelopes = starter
    start = find_event(envelopes, "game-started-round")
    blue = event(envelopes[start])["seriesState"]["games"][0]["teams"][0]
    blue["players"].append({"id": "wren", "name": "Wren", "alive": True})
    index = find_event(envelopes, "player-completed-explodeBomb")
    kite = {"id": "kite", "type": "player"}
    wren = {"id": "wren", "type": "player"}
    envelopes[index:index] = [
        observation("2026-01-01T12:00:32Z", "player-teamkilled-player", actor=kite, target=wren),
        observation("2026-01-01T12:00:33Z", "player-selfkilled-player", actor=kite, target=kite),
    ]
    write_feed(root, envelopes)

    stats = get_stats(signed_in_client(root))
    played, missing = stats["pairs"]
    assert played["player_ids"] == ["fern", "kite"] and played["fight_count"] == 1
    # D-031: a teamkill and a self-kill are not fights and not unverifiable kills, so no list reports them.
    assert stats["excluded_kills"] == [] and stats["excluded_rounds"] == []
    assert len(played["fights"]) == 1 and played["fights"][0]["killer_id"] == "fern"
    assert missing == {
        "player_ids": ["fern", "wren"],
        "fight_count": None,
        "wins_by_player": None,
        "fights": [],
        "counted_over": {"games": [{"game_id": GAME, "round_numbers": [1]}]},
        "missing": {"fight_count": "never_met", "wins_by_player": "never_met"},
    }
    wren = stats["rosters"][0]["players"][1]
    assert wren["player_id"] == "wren" and wren["agent"] is None and "agent" in wren["missing"]


def test_counts_both_directions_across_distinct_games_and_filters_pairs(starter):
    root, envelopes = starter
    alternate = deepcopy(envelopes)
    kill_index = find_event(alternate, "player-killed-player")
    kill = event(alternate[kill_index])
    kill["actor"], kill["target"] = kill["target"], kill["actor"]
    del kill["seriesState"]
    blue = event(alternate[find_event(alternate, "game-started-round")])["seriesState"]["games"][0]["teams"][0]
    blue["players"].append({"id": "wren", "name": "Wren", "alive": True})
    add_second_game(root, envelopes, alternate)

    client = signed_in_client(root)
    query = [("game_id", GAME), ("game_id", SECOND_GAME), ("game_id", GAME)]
    unfiltered = get_stats(client, MULTI_PATH, params=query)
    assert [p["player_ids"] for p in unfiltered["pairs"]] == [["fern", "kite"], ["fern", "wren"]]
    filtered = get_stats(client, MULTI_PATH, params=[*query, ("player_id", "kite"), ("player_id", "fern")])
    assert filtered["rosters"] == unfiltered["rosters"]
    (pair,) = filtered["pairs"]
    assert pair["fight_count"] == 2
    assert pair["wins_by_player"] == {"fern": 1, "kite": 1}
    assert [(f["game_id"], f["round_number"], f["killer_id"], f["victim_id"]) for f in pair["fights"]] == [
        (GAME, 2, "fern", "kite"),
        (SECOND_GAME, 2, "kite", "fern"),
    ]
    assert (
        filtered["counted_over"]
        == pair["counted_over"]
        == {"games": [{"game_id": game_id, "round_numbers": [1, 2]} for game_id in [GAME, SECOND_GAME]]}
    )
    assert get_stats(client, MULTI_PATH, params=[*query, ("player_id", "wren")])["pairs"] == [unfiltered["pairs"][1]]
    assert get_stats(client, f"/games/{SECOND_GAME}/stats/duels")["pairs"][0]["wins_by_player"] == {
        "fern": 0,
        "kite": 1,
    }
    assert client.get(MULTI_PATH).status_code == 422
    assert client.get(MULTI_PATH, params=[*query, ("game_id", "unknown")]).status_code == 404


def test_combines_player_ids_and_keeps_display_names_per_game(starter):
    root, envelopes = starter
    alternate = deepcopy(envelopes)
    for envelope in alternate:
        game_state = event(envelope).get("seriesState", {}).get("games", [])
        for team in game_state[0].get("teams", []) if game_state else []:
            for player in team.get("players", []):
                if player["id"] == "kite" and "name" in player:
                    player["name"] = "Kite Prime"
    add_second_game(root, envelopes, alternate)

    client = signed_in_client(root)
    stats = get_stats(client, MULTI_PATH, params={"game_id": [GAME, SECOND_GAME], "player_id": "kite"})
    (pair,) = stats["pairs"]
    assert pair["player_ids"] == ["fern", "kite"] and pair["fight_count"] == 2
    assert [
        (roster["game_id"], player["name"])
        for roster in stats["rosters"]
        for player in roster["players"]
        if player["player_id"] == "kite"
    ] == [(GAME, "Kite"), (SECOND_GAME, "Kite Prime")]


def test_reversal_and_round_rollback_remove_fights_and_abandoned_players(starter):
    root, envelopes = starter
    start = find_event(envelopes, "game-started-round", last=True)
    kill_index = find_event(envelopes, "player-killed-player")
    abandoned = deepcopy(envelopes[start : kill_index + 1])
    for envelope, seconds in zip(abandoned, ["05", "10", "20"], strict=True):
        envelope["occurredAt"] = f"2026-01-01T12:01:{seconds}Z"
    blue = event(abandoned[0])["seriesState"]["games"][0]["teams"][0]
    blue["players"].append({"id": "abandoned-wren", "name": "Wren", "alive": True})
    rollback = deepcopy(event(abandoned[0]))
    rollback["type"] = "game-!started-round"
    abandoned.append({"occurredAt": "2026-01-01T12:01:25Z", "events": [rollback]})
    kill = event(envelopes[kill_index])
    reverse = observation("2026-01-01T12:01:45.2Z", "player-!killed-player", actor=kill["actor"], target=kill["target"])
    write_feed(
        root,
        envelopes[:start] + abandoned + envelopes[start : kill_index + 1] + [reverse] + envelopes[kill_index + 1 :],
    )

    stats = get_stats(signed_in_client(root))
    (pair,) = stats["pairs"]
    assert pair["player_ids"] == ["fern", "kite"]
    assert pair["fights"] == [] and pair["missing"]["fight_count"] == "never_met"
    assert stats["counted_over"] == pair["counted_over"] == {"games": [{"game_id": GAME, "round_numbers": [1, 2]}]}
    assert stats["excluded_rounds"] == []


def test_a_result_without_a_timeline_is_excluded_from_the_scope(starter):
    root, envelopes = starter
    first = find_event(envelopes, "game-started-round")
    second = find_event(envelopes, "game-started-round", last=True)
    write_feed(root, envelopes[:first] + envelopes[second:])

    stats = get_stats(signed_in_client(root))
    assert stats["excluded_rounds"] == [{"game_id": GAME, "round_number": 1, "reason": "no_timeline"}]
    assert (
        stats["counted_over"]
        == stats["pairs"][0]["counted_over"]
        == {"games": [{"game_id": GAME, "round_numbers": [2]}]}
    )


def test_players_seen_in_separate_rounds_have_no_shared_evidence(starter):
    root, envelopes = starter
    first = find_event(envelopes, "game-started-round")
    second = find_event(envelopes, "game-started-round", last=True)
    for index, envelope in enumerate(envelopes):
        for game in event(envelope).get("seriesState", {}).get("games", []):
            for team in game.get("teams", []):
                if team["id"] == ("blue" if index < second else "red"):
                    team.pop("players", None)
    first_end = find_event(envelopes, "game-ended-round")
    del envelopes[find_event(envelopes, "player-killed-player")]
    write_feed(root, envelopes[: first + 1] + envelopes[first_end:])

    stats = get_stats(signed_in_client(root))
    (pair,) = stats["pairs"]
    assert pair["player_ids"] == ["fern", "kite"]
    assert pair["fight_count"] is None and pair["wins_by_player"] is None and pair["fights"] == []
    assert pair["missing"] == {"fight_count": "no_evidence", "wins_by_player": "no_evidence"}
    assert pair["counted_over"] == {"games": []}
    assert stats["counted_over"] == {"games": [{"game_id": GAME, "round_numbers": []}]}
    assert stats["excluded_rounds"] == [
        {"game_id": GAME, "round_number": number, "reason": "no_opposing_players"} for number in [1, 2]
    ]


@pytest.mark.parametrize("membership", ["known", "ambiguous", "unknown"])
def test_classifies_a_replay_kill_without_a_round_sample(starter, membership):
    root, envelopes = starter
    second = find_event(envelopes, "game-started-round", last=True)
    for envelope in envelopes[second if membership != "unknown" else 0 :]:
        for game in event(envelope).get("seriesState", {}).get("games", []):
            for team in game.get("teams", []):
                if team["id"] == "red":
                    team.pop("players", None)
    if membership == "ambiguous":
        freeze = find_event(envelopes, "round-ended-freezetime")
        blue, red = event(envelopes[freeze])["seriesState"]["games"][0]["teams"]
        blue["players"].extend(red.pop("players"))
    write_feed(root, envelopes)

    client = signed_in_client(root)
    replay = client.get(f"/games/{GAME}/rounds/2").json()
    (kill,) = replay["events"]
    assert kill["killer_id"] == "fern"
    assert all(player["player_id"] != "fern" for player in replay["players"])
    stats = get_stats(client)
    fight = {"game_id": GAME, "round_number": 2, **{key: kill[key] for key in ("at", "killer_id", "victim_id")}}
    if membership == "known":
        fern = next(p for p in replay["roster"] if p["player_id"] == "fern")
        assert (fern["name"], fern["team_id"]) == ("Fern", "red")
        (pair,) = stats["pairs"]
        assert pair["fight_count"] == 1 and pair["fights"] == [fight]
        assert pair["counted_over"] == stats["counted_over"] == {"games": [{"game_id": GAME, "round_numbers": [1, 2]}]}
        assert stats["excluded_rounds"] == stats["excluded_kills"] == []
    else:
        assert stats["pairs"] == []
        assert stats["excluded_kills"] == [{**fight, "reason": f"{membership}_team"}]


def without_team_members(envelopes):
    # Removes the red roster from every observation, so fern has no known team but still kills kite in round 2.
    for envelope in envelopes:
        for game in event(envelope).get("seriesState", {}).get("games", []):
            for team in game.get("teams", []):
                if team["id"] == "red":
                    team.pop("players", None)


def test_a_requested_pair_is_returned_even_when_its_kill_cannot_be_assigned(starter):
    root, envelopes = starter
    without_team_members(envelopes)
    write_feed(root, envelopes)

    client = signed_in_client(root)
    (excluded,) = get_stats(client)["excluded_kills"]
    assert excluded["reason"] == "unknown_team" and {excluded["killer_id"], excluded["victim_id"]} == {"fern", "kite"}

    for players in (["fern", "kite"], ["kite", "fern"]):
        stats = get_stats(client, MULTI_PATH, params={"game_id": GAME, "player_id": players})
        assert stats["excluded_kills"] == [excluded]
        assert stats["pairs"] == [
            {
                "player_ids": ["fern", "kite"],
                "fight_count": None,
                "wins_by_player": None,
                "fights": [],
                "counted_over": {"games": []},
                "missing": {"fight_count": "no_evidence", "wins_by_player": "no_evidence"},
            }
        ]


def test_a_requested_pair_that_never_appears_is_missing_not_dropped_or_zero():
    stats = get_stats(signed_in_client(SAMPLE), MULTI_PATH, params={"game_id": GAME, "player_id": ["nobody", "kite"]})
    (pair,) = stats["pairs"]
    assert pair["player_ids"] == ["kite", "nobody"]
    assert pair["fight_count"] is None and pair["wins_by_player"] is None
    assert pair["missing"] == {"fight_count": "no_evidence", "wins_by_player": "no_evidence"}


def test_one_player_filter_and_game_route_report_unassigned_kills_instead_of_dropping_them(starter):
    root, envelopes = starter
    without_team_members(envelopes)
    write_feed(root, envelopes)

    client = signed_in_client(root)
    (excluded,) = get_stats(client)["excluded_kills"]
    for path, params in [(PATH, {}), (MULTI_PATH, {"game_id": GAME, "player_id": "kite"})]:
        stats = get_stats(client, path, params=params)
        assert stats["pairs"] == [] and stats["excluded_kills"] == [excluded]


@pytest.mark.parametrize("roster", ["unknown_victim", "opposing_teams"])
def test_a_kill_the_feed_labels_a_teamkill_is_never_a_fight_or_an_excluded_kill(starter, roster):
    root, envelopes = starter
    if roster == "unknown_victim":
        without_team_members(envelopes)
    # The feed's own label wins over the roster: fern and kite are opponents here, and still this is no fight.
    event(envelopes[find_event(envelopes, "player-killed-player")])["type"] = "player-teamkilled-player"
    write_feed(root, envelopes)

    client = signed_in_client(root)
    replay = client.get(f"/games/{GAME}/rounds/2").json()
    assert [(e["killer_id"], e["victim_id"]) for e in replay["events"]] == [("fern", "kite")]
    stats = get_stats(client)
    assert stats["excluded_kills"] == []
    assert all(pair["fight_count"] is None and pair["fights"] == [] for pair in stats["pairs"])


def test_a_selfkill_label_between_two_players_is_not_a_fight(starter):
    root, envelopes = starter
    event(envelopes[find_event(envelopes, "player-killed-player")])["type"] = "player-selfkilled-player"
    write_feed(root, envelopes)

    stats = get_stats(signed_in_client(root))
    assert stats["excluded_kills"] == []
    assert all(pair["fight_count"] is None and pair["fights"] == [] for pair in stats["pairs"])


@pytest.mark.parametrize(
    "players",
    [[None], ["kite"], [3], [{"name": "No id"}], {"id": "kite"}, 3, "kite"],
    ids=["null", "string", "number", "missing_id", "object", "scalar", "text"],
)
def test_malformed_player_observations_return_feed_error(starter, players):
    root, envelopes = starter
    first = event(envelopes[find_event(envelopes, "game-started-round")])
    first["seriesState"]["games"][0]["teams"][0]["players"] = players
    write_feed(root, envelopes)

    client = signed_in_client(root)
    for path, params in [
        (f"/games/{GAME}", {}),
        (PATH, {}),
        (MULTI_PATH, {"game_id": GAME}),
        (f"/games/{GAME}/rounds/1", {}),
    ]:
        response = client.get(path, params=params)
        assert response.status_code == 503, path
        assert response.json() == {"detail": "The local match feed could not be read."}


def test_unreadable_player_observation_returns_feed_error(starter):
    root, envelopes = starter
    first = event(envelopes[find_event(envelopes, "game-started-round")])
    first["seriesState"]["games"][0]["teams"][0]["players"][0]["name"] = {"invalid": "invented value"}
    write_feed(root, envelopes)

    client = signed_in_client(root)
    assert client.get(f"/games/{GAME}").status_code == 200
    for path, params in [(PATH, {}), (MULTI_PATH, {"game_id": GAME}), (f"/games/{GAME}/rounds/1", {})]:
        response = client.get(path, params=params)
        assert response.status_code == 503
        assert response.json() == {"detail": "The local match feed could not be read."}


def test_reuses_per_game_evidence_and_combines_outside_the_library_lock(starter, monkeypatch, tmp_path):
    root, envelopes = starter
    add_second_game(root, envelopes, deepcopy(envelopes))
    library = scouter_app.Library(root, tmp_path / "library")
    monkeypatch.setattr(scouter_app, "Library", lambda *_args: library)
    read_ids = []
    # Saved and original games are read through the Library's replay reader.
    read_game = scouter_library.read_game
    count_duels = scouter_app.count_duels

    def library_lock_is_free():
        if not library.lock.acquire(blocking=False):
            return False
        library.lock.release()
        return True

    def combine_unlocked(*args):
        with ThreadPoolExecutor(max_workers=1) as pool:
            assert pool.submit(library_lock_is_free).result()
        return count_duels(*args)

    def tracked_read(entry, **options):
        read_ids.append(entry.game.id)
        return read_game(entry, **options)

    monkeypatch.setattr(scouter_library, "read_game", tracked_read)
    monkeypatch.setattr(scouter_app, "count_duels", combine_unlocked)
    client = signed_in_client(root)
    first = get_stats(client, MULTI_PATH, params={"game_id": [GAME, SECOND_GAME]})
    second = get_stats(client, MULTI_PATH, params={"game_id": [SECOND_GAME, GAME], "player_id": "kite"})
    assert get_stats(client)["pairs"][0]["fight_count"] == 1
    assert first["pairs"][0]["fight_count"] == second["pairs"][0]["fight_count"] == 2
    assert [fight["game_id"] for fight in second["pairs"][0]["fights"]] == [SECOND_GAME, GAME]
    assert read_ids == [GAME, SECOND_GAME]


def test_removing_and_reimporting_a_game_invalidates_duel_evidence(pick, tmp_path):
    client = signed_in_client(SAMPLE, library_dir=tmp_path / "added-games")
    assert start(client, pick)["status"] == "done"
    params = {"game_id": [GAME, ADDED]}
    assert get_stats(client, MULTI_PATH, params=params)["pairs"][0]["fight_count"] == 2
    assert client.delete(f"/library/games/{ADDED}").status_code == 204
    assert client.get(MULTI_PATH, params=params).status_code == 404

    feed = pick / "val/practice.json"
    envelopes = json.loads(feed.read_text())
    del envelopes[find_event(envelopes, "player-killed-player")]
    feed.write_text(json.dumps(envelopes))
    assert start(client, pick)["status"] == "done"
    (pair,) = get_stats(client, MULTI_PATH, params=params)["pairs"]
    assert [fight["game_id"] for fight in pair["fights"]] == [GAME]
    assert pair["fight_count"] == 1


def test_duplicate_player_filters_return_422():
    client = signed_in_client(SAMPLE)
    response = client.get(MULTI_PATH, params={"game_id": GAME, "player_id": ["kite", "kite"]})
    assert response.status_code == 422
    (error,) = response.json()["detail"]
    assert error["loc"] == ["query", "player_id"]


@pytest.mark.parametrize("blank", ["", "  "])
def test_a_blank_player_filter_returns_422(blank):
    # A blank player ID names no player, so it is never one of a pair.
    client = signed_in_client(SAMPLE)
    response = client.get(MULTI_PATH, params={"game_id": GAME, "player_id": [blank, "kite"]})
    assert response.status_code == 422
    (error,) = response.json()["detail"]
    assert error["loc"] == ["query", "player_id"]


def test_a_player_on_both_teams_in_one_snapshot_is_ambiguous(starter):
    root, envelopes = starter
    # Fern appears in one snapshot only, the start of round 2, listed for blue and for red. She kills Kite there.
    for envelope in envelopes:
        for game in event(envelope).get("seriesState", {}).get("games", []):
            for team in game.get("teams", []):
                if team["id"] == "red":
                    team.pop("players", None)
    second = find_event(envelopes, "game-started-round", last=True)
    fern = {"id": "fern", "name": "Fern", "character": {"name": "Sage"}}
    for team in event(envelopes[second])["seriesState"]["games"][0]["teams"]:
        team.setdefault("players", []).append(deepcopy(fern))
    write_feed(root, envelopes)

    stats = get_stats(signed_in_client(root))
    assert stats["pairs"] == []
    assert [(k["killer_id"], k["victim_id"], k["reason"]) for k in stats["excluded_kills"]] == [
        ("fern", "kite", "ambiguous_team")
    ]
