"""Working on a game together on the coach's own service (docs/LIVE_SHARING.md). Invented people and work only."""

import json
import stat
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from invented_library import GAMES, write_library
from sharing_helpers import (
    ANALYST,
    ASSISTANT,
    COACH,
    GAME,
    LOCAL_PAGE,
    OTHER_GAME,
    STRANGER,
    People,
    browser,
    drawings,
    evaluation,
    local_app,
    payload_of,
    share_and_join,
    token_of,
)

from scouter.app import create_app
from scouter.auth0 import Identity
from scouter.guests import NOT_FOR_GUESTS
from scouter.rooms import MEMBERS_PER_ROOM, ROOM_MISSING, VIEW_ONLY, LocalRooms, RoomsFile
from scouter.signing import local_signer
from scouter.store import CONTENT_ITEMS, SNAPSHOT_DRAWINGS_LIMIT, TOO_MUCH_DRAWING, CoachStore, WorkDocument


@pytest.fixture
def site(tmp_path):
    app = local_app(tmp_path)
    return app, browser(app, COACH), browser(app, ASSISTANT)


def test_share_invite_and_accept(site, tmp_path):
    app, coach, assistant = site
    room = coach.post("/rooms", json={"game_id": GAME})
    assert room.status_code == 200
    room = room.json()
    assert room["role"] == "owner" and room["owner"] == "Practice Coach" and room["game_id"] == GAME
    assert [member["role"] for member in room["members"]] == ["owner"]
    # Sharing again gives the same room: one room for a game here.
    assert coach.post("/rooms", json={"game_id": GAME}).json()["id"] == room["id"]

    invite = coach.post(f"/rooms/{room['id']}/members", json={"email": f" {ASSISTANT} ", "role": "edit"}).json()
    assert invite["sent"] is False
    assert invite["link"].startswith(f"{LOCAL_PAGE}/invite#")
    assert invite["member"] == {**invite["member"], "email": ASSISTANT, "name": None, "role": "edit", "joined": False}
    token = token_of(invite["link"])
    # The coach's game IDs never leave the machine in a link.
    assert GAME not in json.dumps(payload_of(token))

    signed_out = browser(app)
    details = signed_out.post("/invites/open", json={"token": token})
    assert details.json() == {"email": ASSISTANT, "owner": "Practice Coach", "role": "edit", "joined": False}
    assert signed_out.post("/invites/accept", json={"token": token}).status_code == 401

    wrong = browser(app, ANALYST).post("/invites/accept", json={"token": token})
    assert wrong.status_code == 403 and "another email" in wrong.json()["detail"]

    accepted = browser(app, ASSISTANT.upper()).post("/invites/accept", json={"token": token})
    assert accepted.status_code == 200
    # The page lets someone who is already in straight into the game.
    assert signed_out.post("/invites/open", json={"token": token}).json()["joined"] is True
    joined = accepted.json()
    assert joined["role"] == "edit" and joined["members"] == [] and joined["owner"] == "Practice Coach"
    assert assistant.get("/rooms").json()[0]["id"] == room["id"]
    listed = coach.get("/rooms").json()[0]["members"]
    assert [(member["name"], member["joined"]) for member in listed] == [
        ("Practice Coach", True),
        ("Practice Assistant", True),
    ]
    # Rooms outlive a restart here.
    restarted = browser(local_app(tmp_path), COACH)
    assert restarted.get("/rooms").json()[0]["members"] == listed


def test_room_work_is_the_games_saved_work(site):
    _, coach, assistant = site
    room, _ = share_and_join(coach, assistant, ASSISTANT)
    first = coach.put(f"/work/games/{GAME}/evaluation", json=evaluation("First."), headers={"If-None-Match": "*"})
    assert first.status_code == 204
    read = assistant.get(f"/rooms/{room['id']}/evaluation")
    assert read.headers["etag"] == first.headers["etag"]
    assert read.json()["content"]["blocks"][0]["text"] == "First."

    saved = assistant.put(
        f"/rooms/{room['id']}/evaluation", json=evaluation("Second."), headers={"If-Match": read.headers["etag"]}
    )
    assert saved.status_code == 204
    again = coach.get(f"/work/games/{GAME}/evaluation")
    assert again.headers["etag"] == saved.headers["etag"]
    assert again.json()["content"]["blocks"][0]["text"] == "Second."

    assert assistant.get(f"/rooms/{room['id']}/drawings").status_code == 404
    drawn = coach.put(f"/work/games/{GAME}/drawings", json=drawings(), headers={"If-None-Match": "*"})
    assert drawn.status_code == 204 and drawn.headers["etag"]
    assert assistant.get(f"/rooms/{room['id']}/drawings").headers["etag"] == drawn.headers["etag"]


def test_two_people_saving_at_once(site):
    _, coach, assistant = site
    room, _ = share_and_join(coach, assistant, ASSISTANT)
    tag = coach.put(f"/rooms/{room['id']}/drawings", json=drawings("start")).headers["etag"]

    def save(client, label):
        return client.put(f"/rooms/{room['id']}/drawings", json=drawings(label), headers={"If-Match": tag})

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(save, (coach, assistant), ("coach", "assistant")))
    assert sorted(result.status_code for result in results) == [204, 412]
    refused = next(result for result in results if result.status_code == 412)
    assert refused.json() == {"detail": "The saved drawings changed before this save."}
    # The older route and the room route share the check.
    assert coach.put(f"/work/games/{GAME}/drawings", json=drawings(), headers={"If-Match": tag}).status_code == 412


def test_can_view_reads_but_never_saves(site):
    _, coach, assistant = site
    room, _ = share_and_join(coach, assistant, ASSISTANT, role="view")
    coach.put(f"/work/games/{GAME}/evaluation", json=evaluation())
    coach.put(f"/work/games/{GAME}/drawings", json=drawings())
    for path in (f"/rooms/{room['id']}/evaluation", f"/work/games/{GAME}/evaluation"):
        assert assistant.get(path).status_code == 200, path
        response = assistant.put(path, json=evaluation("Changed."))
        assert (response.status_code, response.json()) == (403, {"detail": VIEW_ONLY}), path
    for path in (f"/rooms/{room['id']}/drawings", f"/work/games/{GAME}/drawings"):
        assert assistant.get(path).status_code == 200, path
        assert assistant.put(path, json=drawings("changed")).status_code == 403, path
    assert coach.get(f"/work/games/{GAME}/evaluation").json()["content"]["blocks"][0]["text"] == "Invented notes."
    # A viewer manages nothing.
    member_id = coach.get("/rooms").json()[0]["members"][1]["id"]
    for method, path, body in (
        ("POST", f"/rooms/{room['id']}/members", {"email": ANALYST, "role": "view"}),
        ("PATCH", f"/rooms/{room['id']}/members/{member_id}", {"role": "edit"}),
        ("DELETE", f"/rooms/{room['id']}/members/{member_id}", None),
    ):
        response = assistant.request(method, path, json=body)
        assert response.status_code == 403, (method, path)

    # Made an editor, they save at once.
    coach.patch(f"/rooms/{room['id']}/members/{member_id}", json={"role": "edit"})
    assert assistant.put(f"/work/games/{GAME}/drawings", json=drawings("changed")).status_code == 204


def test_owner_rules(site):
    app, coach, assistant = site
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    own = coach.post(f"/rooms/{room['id']}/members", json={"email": COACH.upper(), "role": "edit"})
    assert (own.status_code, own.json()) == (422, {"detail": "That's your own email."})
    owner_id = room["members"][0]["id"]
    assert coach.delete(f"/rooms/{room['id']}/members/{owner_id}").status_code == 422
    assert coach.patch(f"/rooms/{room['id']}/members/{owner_id}", json={"role": "view"}).status_code == 422
    assert coach.post(f"/rooms/{room['id']}/members", json={"email": "not an email", "role": "edit"}).status_code == 422
    assert coach.post(f"/rooms/{room['id']}/members", json={"email": ANALYST, "role": "owner"}).status_code == 422
    for number in range(MEMBERS_PER_ROOM):
        assert (
            coach.post(
                f"/rooms/{room['id']}/members", json={"email": f"person{number}@example.test", "role": "view"}
            ).status_code
            == 200
        )
    full = coach.post(f"/rooms/{room['id']}/members", json={"email": ANALYST, "role": "view"})
    assert full.status_code == 422 and "20" in full.json()["detail"]
    # Inviting someone already there sends their invite again with the new role.
    again = coach.post(f"/rooms/{room['id']}/members", json={"email": "PERSON0@example.test", "role": "edit"}).json()
    assert again["member"]["role"] == "edit" and again["member"]["email"] == "person0@example.test"
    assert coach.post("/rooms", json={"game_id": "no-such-game"}).status_code == 404


def test_an_invite_sent_again_keeps_the_access_someone_has(site):
    _, coach, _ = site
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    members = f"/rooms/{room['id']}/members"
    # Someone new gets the role given.
    first = coach.post(members, json={"email": ASSISTANT, "role": "edit", "keep": True}).json()["member"]
    assert first["role"] == "edit"
    coach.patch(f"{members}/{first['id']}", json={"role": "view"})
    # Another tab of the owner's that missed the change sends the invite again, or asks for its link.
    for send in (True, False):
        body = {"email": ASSISTANT, "role": "edit", "keep": True, "send": send}
        assert coach.post(members, json=body).json()["member"] == {**first, "role": "view"}


def test_a_removed_member_loses_everything(site):
    app, coach, assistant = site
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    invite = coach.post(f"/rooms/{room['id']}/members", json={"email": ASSISTANT, "role": "edit"}).json()
    token = token_of(invite["link"])
    joined = assistant.post("/invites/accept", json={"token": token}).json()
    coach.put(f"/work/games/{GAME}/evaluation", json=evaluation())

    after = coach.delete(f"/rooms/{room['id']}/members/{invite['member']['id']}")
    assert [member["email"] for member in after.json()["members"]] == [COACH]

    assert assistant.get("/rooms").json() == []
    for method, path in (
        ("GET", f"/rooms/{room['id']}/evaluation"),
        ("PUT", f"/rooms/{room['id']}/evaluation"),
        ("POST", f"/rooms/{room['id']}/ticket"),
    ):
        response = assistant.request(method, path, json=evaluation() if method == "PUT" else None)
        assert (response.status_code, response.json()) == (404, {"detail": ROOM_MISSING}), path
    for method, path in (("GET", f"/work/games/{GAME}/evaluation"), ("PUT", f"/work/games/{GAME}/evaluation")):
        response = assistant.request(method, path, json=evaluation("Taken over.") if method == "PUT" else None)
        assert (response.status_code, response.json()) == (403, {"detail": NOT_FOR_GUESTS}), path
    assert assistant.post("/invites/open", json={"token": token}).status_code == 404
    assert assistant.post("/invites/accept", json={"token": token}).status_code == 404
    assert assistant.post("/rooms/restore", json={"grant": joined["grant"]}).status_code == 403


def test_someone_invited_reaches_only_their_game(site):
    _, coach, assistant = site
    share_and_join(coach, assistant, ASSISTANT)
    other = "showmatch.1.ascent"
    coach.put(f"/work/games/{other}/evaluation", json=evaluation("Private."))
    assert assistant.get(f"/work/games/{other}/evaluation").status_code == 403
    assert assistant.put(f"/work/games/{other}/drawings", json=drawings()).status_code == 403
    assert assistant.put("/work/my-team", json={"team_id": "blue"}).status_code == 403
    assert assistant.delete(f"/work/games/{GAME}").status_code == 403
    refused = assistant.post("/rooms", json={"game_id": other})
    assert (refused.status_code, refused.json()) == (403, {"detail": "Only the coach can share a game here."})
    # Someone else signed in here who wasn't invited is the coach, as before.
    analyst = browser(coach.app, ANALYST)
    assert analyst.get(f"/work/games/{other}/evaluation").status_code == 200
    assert analyst.post("/rooms", json={"game_id": GAME}).status_code == 403


def test_questions_to_little_homie_are_private(site, tmp_path):
    _, coach, assistant = site
    mine = {"schema_version": 1, "updated_at": "2027-01-02T12:00:00Z", "content": ["The coach's own question"]}
    assert coach.put(f"/work/games/{GAME}/questions", json=mine).status_code == 204
    before = (CoachStore(tmp_path).game_dir(GAME) / "questions.json").read_bytes()
    share_and_join(coach, assistant, ASSISTANT)

    assert assistant.get(f"/work/games/{GAME}/questions").status_code == 404
    theirs = {**mine, "content": ["The assistant's question"]}
    assert assistant.put(f"/work/games/{GAME}/questions", json=theirs).status_code == 204
    assert assistant.get(f"/work/games/{GAME}/questions").json()["content"] == ["The assistant's question"]
    assert coach.get(f"/work/games/{GAME}/questions").json()["content"] == ["The coach's own question"]
    assert (CoachStore(tmp_path).game_dir(GAME) / "questions.json").read_bytes() == before
    # Taken out of the game, they reach its questions no more, and nobody else reads theirs.
    room = coach.get("/rooms").json()[0]
    coach.delete(f"/rooms/{room['id']}/members/{room['members'][1]['id']}")
    assert assistant.get(f"/work/games/{GAME}/questions").status_code == 403
    assert coach.get(f"/work/games/{GAME}/questions").json()["content"] == ["The coach's own question"]


def test_little_homie_never_says_who_else_is_asking():
    from scouter.ask_turns import BUSY_ELSEWHERE, STILL_ANSWERING, AskTurns

    turns = AskTurns()
    with turns.turn(COACH):
        with pytest.raises(Exception) as same:
            with turns.turn(COACH.upper()):
                pass
        with pytest.raises(Exception) as other:
            with turns.turn(ASSISTANT):
                pass
    assert same.value.detail == STILL_ANSWERING
    assert other.value.detail == BUSY_ELSEWHERE
    assert COACH not in BUSY_ELSEWHERE and "question" not in BUSY_ELSEWHERE


def test_room_saves_keep_the_evaluation_rules(site):
    _, coach, assistant = site
    room, _ = share_and_join(coach, assistant, ASSISTANT)
    line = [{"x": index, "y": index} for index in range(SNAPSHOT_DRAWINGS_LIMIT // 10)]
    snapshot = {
        "id": "s1",
        "kind": "snapshot",
        "title": "Invented",
        "note": "",
        "note_by_little_homie": False,
        "view": {"kind": "replay_map", "round_number": 1, "seconds": 0, "region": None, "drawings": [line]},
    }
    response = assistant.put(f"/rooms/{room['id']}/evaluation", json=evaluation(blocks=[snapshot]))
    assert (response.status_code, response.json()) == (422, {"detail": TOO_MUCH_DRAWING})
    long = assistant.put(f"/rooms/{room['id']}/evaluation", json=evaluation("x" * 20_001))
    assert long.status_code == 422


def test_tokens_of_one_kind_never_pass_as_another(site, tmp_path):
    _, coach, assistant = site
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    invite = coach.post(f"/rooms/{room['id']}/members", json={"email": ASSISTANT, "role": "edit"}).json()
    token = token_of(invite["link"])
    # A grant where an invite goes, and an invite where a grant goes.
    assert assistant.post("/invites/open", json={"token": room["grant"]}).status_code == 404
    assert assistant.post("/invites/accept", json={"token": room["grant"]}).status_code == 404
    assert assistant.post("/rooms/restore", json={"grant": token}).status_code == 403
    # Changed by one character, or expired.
    body, mac = token.split(".")
    tampered = f"{body}.{mac[:-2]}{'A' if mac[-2] != 'A' else 'B'}{mac[-1]}"
    assert assistant.post("/invites/open", json={"token": tampered}).status_code == 404
    forged_body = body[:-2] + ("A" if body[-2] != "A" else "B") + body[-1]
    assert assistant.post("/invites/open", json={"token": f"{forged_body}.{mac}"}).status_code == 404
    expired = local_signer(tmp_path).sign("invite", payload_of(token), -1)
    assert assistant.post("/invites/open", json={"token": expired}).status_code == 404
    fresh = local_signer(tmp_path).sign("invite", payload_of(token), 60)
    assert assistant.post("/invites/open", json={"token": fresh}).status_code == 200
    for junk in ("", "x", "a.b.c", "." * 10, "é.é"):
        assert assistant.post("/invites/open", json={"token": junk}).status_code in (404, 422), junk
    # A validation error never repeats the token it was given.
    response = assistant.post("/invites/accept", json={"token": token, "extra": token})
    assert response.status_code == 422 and token not in response.text


def test_the_secret_is_the_coachs_alone(site, tmp_path):
    _, coach, _ = site
    coach.post("/rooms", json={"game_id": GAME})
    secret = tmp_path / "secret.key"
    assert stat.S_IMODE(secret.stat().st_mode) == 0o600
    assert len(secret.read_text()) == 64
    # The same secret after a restart, so invites sent before still open.
    assert local_signer(tmp_path).sign("invite", {"a": 1}, 60, now=0) == local_signer(tmp_path).sign(
        "invite", {"a": 1}, 60, now=0
    )


def test_a_stranger_learns_nothing(site):
    app, coach, _ = site
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    stranger = browser(app, STRANGER)
    missing = stranger.get("/rooms/no-such-room/evaluation")
    for method, path in (
        ("GET", f"/rooms/{room['id']}/evaluation"),
        ("GET", f"/rooms/{room['id']}/drawings"),
        ("POST", f"/rooms/{room['id']}/ticket"),
        ("POST", f"/rooms/{room['id']}/members"),
        ("DELETE", f"/rooms/{room['id']}/members/{room['members'][0]['id']}"),
    ):
        body = {"email": STRANGER, "role": "edit"} if path.endswith("/members") else None
        response = stranger.request(method, path, json=body)
        assert (response.status_code, response.json()) == (404, missing.json()), path
    assert stranger.get("/rooms").json() == []


def invite_only(coach, email: str, role: str = "view", game: str = GAME) -> dict:
    room = coach.post("/rooms", json={"game_id": game}).json()
    return coach.post(f"/rooms/{room['id']}/members", json={"email": email, "role": role}).json()


def test_someone_invited_is_a_guest_before_accepting(site):
    _, coach, assistant = site
    coach.put(f"/work/games/{GAME}/questions", json=drawings("The coach's question"))
    coach.put(f"/work/games/{GAME}/evaluation", json=evaluation("The coach's work."))
    invite_only(coach, ASSISTANT)
    # Signed in with the invited email, not accepted yet: nothing of the coach's.
    for method, path in (
        ("GET", f"/work/games/{GAME}/questions"),
        ("GET", f"/work/games/{GAME}/evaluation"),
        ("GET", f"/games/{GAME}"),
        ("DELETE", f"/work/games/{GAME}"),
        ("PUT", "/work/my-team"),
    ):
        response = assistant.request(method, path, json={"team_id": "blue"} if method == "PUT" else None)
        assert (response.status_code, response.json()) == (403, {"detail": NOT_FOR_GUESTS}), path
    assert assistant.get("/games").json()["games"] == []
    assert assistant.post("/rooms", json={"game_id": OTHER_GAME}).status_code == 403
    assert coach.get(f"/work/games/{GAME}/evaluation").status_code == 200
    # The app is told, so it offers a guest no team of their own and no adding games.
    assert assistant.get("/auth/session").json()["guest"] is True
    assert coach.get("/auth/session").json()["guest"] is False


class TwoLogins(People):
    """The assistant has a second login, with the same email in capitals and an account ID of its own."""

    def sign_in(self, email, password):
        if password != "second login":
            return super().sign_in(email, password)
        return Identity(sub="invented|second login", name="Second login", email=email.upper())


def test_a_second_account_with_the_invited_email_is_a_guest_too(tmp_path):
    app = local_app(tmp_path, auth0=TwoLogins())
    coach, assistant = browser(app, COACH), browser(app, ASSISTANT)
    share_and_join(coach, assistant, ASSISTANT, role="view")
    second = browser(app)
    assert second.post("/auth/sign-in", json={"email": ASSISTANT, "password": "second login"}).status_code == 200
    assert second.get(f"/work/games/{OTHER_GAME}/evaluation").status_code == 403
    assert second.put(f"/work/games/{OTHER_GAME}/questions", json=drawings()).status_code == 403
    assert second.put("/work/my-team", json={"team_id": "blue"}).status_code == 403
    assert second.post("/rooms", json={"game_id": OTHER_GAME}).status_code == 403
    # It hasn't joined the game itself, so it sees none.
    assert second.get("/games").json()["games"] == []


@pytest.fixture(scope="module")
def two_games(tmp_path_factory):
    """Two invented games on the coach's computer, so a guest of one has another they may not reach."""
    return write_library(tmp_path_factory.mktemp("library"), GAMES[:2])


def two_game_site(two_games, tmp_path, **options):
    app = create_app(two_games, tmp_path / "work", auth0=People(), **options)
    coach, assistant = browser(app, COACH), browser(app, ASSISTANT)
    room = coach.post("/rooms", json={"game_id": SHARED}).json()
    invite = coach.post(f"/rooms/{room['id']}/members", json={"email": ASSISTANT, "role": "view"}).json()
    assert assistant.post("/invites/accept", json={"token": token_of(invite["link"])}).status_code == 200
    return app, coach, assistant


SHARED, NOT_SHARED = "ex2-open.1.ascent", "ex2-thieves.1.ascent"


def test_a_guest_reaches_only_their_games_everywhere(two_games, tmp_path):
    _, coach, assistant = two_game_site(two_games, tmp_path)
    listed = assistant.get("/games").json()
    assert [game["id"] for game in listed["games"]] == [SHARED] and listed["unreadable"] == []
    assert assistant.get("/work/evaluation-statuses").json() == {SHARED: "Not started"}
    library = assistant.post("/library/games", json={"source": "invented"}).json()
    assert [row["game"]["id"] for row in library["games"]] == [SHARED] and library["total_games"] == 1
    assert assistant.get(f"/games/{SHARED}").status_code == 200
    assert assistant.get(f"/games/{SHARED}/rounds/1").status_code == 200
    assert assistant.get(f"/games/{SHARED}/stats/economy").status_code == 200
    assert assistant.get("/stats/duels", params={"game_id": [SHARED]}).status_code == 200
    assert assistant.get("/work/my-team").status_code == 404
    for method, path, params in (
        ("GET", f"/games/{NOT_SHARED}", None),
        ("GET", f"/games/{NOT_SHARED}/rounds/1", None),
        ("GET", f"/games/{NOT_SHARED}/stats/economy", None),
        ("GET", f"/games/{NOT_SHARED}/stats/heatmap", None),
        ("GET", "/stats/duels", {"game_id": [SHARED, NOT_SHARED]}),
        ("GET", "/stats/heatmap", {"game_id": [NOT_SHARED]}),
        ("GET", "/teams", None),
        ("GET", "/teams/overview", None),
        ("POST", "/library/check", None),
        ("POST", "/library/imports", None),
        ("DELETE", f"/library/games/{SHARED}", None),
        ("POST", f"/games/{NOT_SHARED}/ask", None),
        ("POST", f"/games/{NOT_SHARED}/snapshot-note", None),
        ("GET", f"/work/games/{NOT_SHARED}/questions", None),
        ("PUT", f"/work/games/{NOT_SHARED}/questions", None),
        ("GET", "/openapi.json", None),
        ("GET", "/no-such-route", None),
    ):
        response = assistant.request(method, path, params=params, json={})
        assert (response.status_code, response.json()) == (403, {"detail": NOT_FOR_GUESTS}), path
    # The coach, as ever, reaches everything.
    assert len(coach.get("/games").json()["games"]) == 2
    assert coach.get(f"/games/{NOT_SHARED}").status_code == 200
    assert len(coach.post("/library/games", json={"source": "invented"}).json()["games"]) == 2


def test_a_guest_gets_the_lineups_of_their_games_only(two_games, tmp_path):
    _, coach, assistant = two_game_site(two_games, tmp_path)
    teams = [team["id"] for team in coach.get(f"/games/{SHARED}").json()["game"]["teams"]]
    for team in teams:
        query = {"team_id": team, "source": "invented", "map_name": "Ascent"}
        # Asked first, so nothing the coach read is there yet; asked again after the coach has read every game.
        first = assistant.get("/teams/lineups", params=query)
        everything = coach.get("/teams/lineups", params=query)
        again = assistant.get("/teams/lineups", params=query)
        assert everything.status_code == 200 and set(everything.json()) == {SHARED, NOT_SHARED}
        for theirs in (first, again):
            assert theirs.status_code == 200
            assert theirs.json() == {SHARED: everything.json()[SHARED]}
            # Nothing of the other game: not its ID, nor a header that changes with it.
            assert NOT_SHARED not in theirs.text and "etag" not in theirs.headers
        assert first.content == again.content
    # A map only their other games are on, or a team only in those, gets the same as one with no games at all.
    for query in (
        {"team_id": teams[0], "source": "invented", "map_name": "Haven"},
        {"team_id": "no-such-team", "source": "invented", "map_name": "Ascent"},
    ):
        assert assistant.get("/teams/lineups", params=query).json() == {}
    # The rest of the team pages stay the coach's.
    assert assistant.get("/teams/overview", params={"team_id": teams[0], "source": "invented"}).status_code == 403
    assert assistant.get("/teams/lineups/more").status_code == 403


def test_little_homie_looks_only_across_a_guests_games(two_games, tmp_path, monkeypatch):
    seen: list[set[str]] = []

    def answer(asked, model, source, game_id, team_id, clock):
        seen.append(set(source.entries))
        return {"status": "no_answer", "message": "Invented."}

    monkeypatch.setattr("scouter.app.answer_question", answer)
    _, coach, assistant = two_game_site(two_games, tmp_path, model=object())
    team = coach.get(f"/games/{SHARED}").json()["game"]["teams"][0]["id"]
    assert assistant.post(f"/games/{SHARED}/ask", json={"question": "Invented?", "team_id": team}).status_code == 200
    assert coach.post(f"/games/{SHARED}/ask", json={"question": "Invented?", "team_id": team}).status_code == 200
    assert seen == [{SHARED}, {SHARED, NOT_SHARED}]


def test_the_owner_of_a_shared_game_is_never_a_guest(two_games, tmp_path):
    app = create_app(two_games, tmp_path / "work", auth0=People())
    coach, assistant = browser(app, COACH), browser(app, ASSISTANT)
    # The assistant shares a game of their own first, then is invited to the coach's.
    assert assistant.post("/rooms", json={"game_id": NOT_SHARED}).json()["role"] == "owner"
    invite_only(coach, ASSISTANT, game=SHARED)
    assert assistant.get(f"/games/{SHARED}").status_code == 200
    assert len(assistant.get("/games").json()["games"]) == 2


def test_rooms_are_written_after_the_lock_is_let_go(tmp_path):
    store = CoachStore(tmp_path)
    rooms = LocalRooms(store, lambda game_id: True)
    coach = Identity(sub="invented|coach", name="Coach", email=COACH)
    record, owner = rooms.share(coach, GAME)
    writing, go_on = threading.Event(), threading.Event()
    save = store.save

    def slow_save(path, document, **options):
        if path == rooms.path:
            writing.set()
            go_on.wait(5)
        return save(path, document, **options)

    store.save = slow_save
    inviting = threading.Thread(target=rooms.invite, args=(record.id, coach, ASSISTANT, "edit"))
    inviting.start()
    assert writing.wait(5)
    # While the disk is slow, the live connection still reads the rooms at once.
    started = time.monotonic()
    assert rooms.role_of(record.id, owner.id, coach.sub) == ("owner", "Coach")
    assert time.monotonic() - started < 1
    go_on.set()
    inviting.join(5)
    assert [member.email for member in store.read(rooms.path, RoomsFile).rooms[0].members] == [ASSISTANT]


def test_the_newest_rooms_stay_on_disk(tmp_path):
    store = CoachStore(tmp_path)
    rooms = LocalRooms(store, lambda game_id: True)
    coach = Identity(sub="invented|coach", name="Coach", email=COACH)
    record, _ = rooms.share(coach, GAME)
    save = store.save
    calls = iter(range(1_000))

    def uneven_save(path, document, **options):
        # Writes finish in another order than they started.
        time.sleep(0.02 if next(calls) % 2 else 0)
        return save(path, document, **options)

    store.save = uneven_save
    emails = [f"person{number}@example.test" for number in range(12)]
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda email: rooms.invite(record.id, coach, email, "view"), emails))
    on_disk = store.read(rooms.path, RoomsFile).rooms[0].members
    assert sorted(member.email for member in on_disk) == sorted(emails)
    assert LocalRooms(store, lambda game_id: True).for_person(coach)[0][0].members == on_disk


def test_a_save_on_its_way_when_someone_is_taken_out_is_refused(site, tmp_path):
    app, coach, assistant = site
    room, _ = share_and_join(coach, assistant, ASSISTANT)
    member_id = coach.get("/rooms").json()[0]["members"][1]["id"]
    store = CoachStore(tmp_path)
    path = store.game_dir(GAME) / "drawings.json"
    original = CoachStore.save

    def removed_meanwhile(self, target, document, **options):
        if target == path and options.get("allowed") is not None:
            coach.delete(f"/rooms/{room['id']}/members/{member_id}")
        return original(self, target, document, **options)

    CoachStore.save = removed_meanwhile
    try:
        late = assistant.put(f"/rooms/{room['id']}/drawings", json=drawings("late"))
        assert (late.status_code, late.json()) == (404, {"detail": ROOM_MISSING})
        assert not path.exists()
        # The older route checks again as well.
        share_and_join(coach, assistant, ASSISTANT)
        member_id = coach.get("/rooms").json()[0]["members"][1]["id"]
        late = assistant.put(f"/work/games/{GAME}/drawings", json=drawings("late"))
        assert late.status_code == 403 and not path.exists()
    finally:
        CoachStore.save = original


def test_saved_work_over_todays_value_limit_still_opens(site, tmp_path):
    _, coach, _ = site
    path = CoachStore(tmp_path).game_dir(GAME) / "drawings.json"
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps({**drawings(), "content": [0] * (CONTENT_ITEMS + 5)}))
    assert len(coach.get(f"/work/games/{GAME}/drawings").json()["content"]) == CONTENT_ITEMS + 5
    assert (
        coach.put(f"/work/games/{GAME}/drawings", json={**drawings(), "content": [0] * (CONTENT_ITEMS + 5)}).status_code
        == 422
    )
    assert WorkDocument.model_validate({**drawings(), "content": [0] * (CONTENT_ITEMS - 1)})
