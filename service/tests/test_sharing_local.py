"""Working on a game together on the coach's own service (docs/LIVE_SHARING.md). Invented people and work only."""

import json
import stat
from concurrent.futures import ThreadPoolExecutor

import pytest
from sharing_helpers import (
    ANALYST,
    ASSISTANT,
    COACH,
    GAME,
    LOCAL_PAGE,
    STRANGER,
    browser,
    drawings,
    evaluation,
    local_app,
    payload_of,
    share_and_join,
    token_of,
)

from scouter.rooms import MEMBERS_PER_ROOM, NO_ACCESS, ROOM_MISSING, VIEW_ONLY
from scouter.signing import local_signer
from scouter.store import SNAPSHOT_DRAWINGS_LIMIT, TOO_MUCH_DRAWING, CoachStore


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
        assert (response.status_code, response.json()) == (403, {"detail": NO_ACCESS}), path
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
    # Still theirs alone after they are taken out of the game.
    room = coach.get("/rooms").json()[0]
    coach.delete(f"/rooms/{room['id']}/members/{room['members'][1]['id']}")
    assert assistant.get(f"/work/games/{GAME}/questions").json()["content"] == ["The assistant's question"]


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
