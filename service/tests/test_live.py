"""The live connection at /live with several invented people (docs/LIVE_SHARING.md)."""

import asyncio
import json
from contextlib import ExitStack
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sharing_helpers import (
    ANALYST,
    ASSISTANT,
    COACH,
    GAME,
    LOCAL_PAGE,
    PASSWORD,
    browser,
    drawings,
    hosted_app,
    local_app,
)
from sharing_helpers import share_and_join as join
from starlette.websockets import WebSocketDisconnect

from scouter import live
from scouter.live import Close, Connection
from scouter.sharing import LivePerson

SPOT = {
    "tab": "Replay",
    "round_number": 3,
    "seconds": 12.5,
    "playing": True,
    "speed": 1,
    "evaluation": "closed",
}
CURSOR = {"over": "map", "x": 120.5, "y": -300}
# The test client's own host name isn't one the service knows.
LIVE = "ws://127.0.0.1/live"


OPEN = []


@pytest.fixture(params=["local", "hosted"])
def site(request, tmp_path):
    app = local_app(tmp_path) if request.param == "local" else hosted_app()
    with ExitStack() as stack:
        clients = [stack.enter_context(browser(app, email)) for email in (COACH, ASSISTANT, ANALYST)]
        stack.callback(close_all)
        yield app, *clients


def close_all():
    while OPEN:
        try:
            OPEN.pop().__exit__(None, None, None)
        except Exception:
            pass


def connect(client, room_id, origin=LOCAL_PAGE):
    ticket = client.post(f"/rooms/{room_id}/ticket").json()["ticket"]
    session = client.websocket_connect(LIVE, headers={"origin": origin})
    socket = session.__enter__()
    OPEN.append(session)
    socket.send_json({"type": "hello", "ticket": ticket})
    return socket


def next_of(socket, kind):
    """The next message of this kind, skipping others."""
    while True:
        message = socket.receive_json()
        if message["type"] == kind:
            return message


def closed_with(socket) -> int:
    with pytest.raises(WebSocketDisconnect) as closed:
        while True:
            socket.receive_json()
    return closed.value.code


def test_people_see_each_other(site):
    app, coach, assistant, analyst = site
    room, _ = join(coach, assistant, ASSISTANT)
    invite = coach.post(f"/rooms/{room['id']}/members", json={"email": ANALYST, "role": "view"}).json()
    analyst.post("/invites/accept", json={"token": invite["link"].split("#")[1]})

    owner = connect(coach, room["id"])
    welcome = owner.receive_json()
    assert welcome["type"] == "welcome" and welcome["role"] == "owner" and welcome["people"] == []
    assert welcome["name"] == "Practice Coach"
    me = welcome["you"]

    editor = connect(assistant, room["id"])
    hello = editor.receive_json()
    assert hello["role"] == "edit"
    [there] = hello["people"]
    assert there == {
        "id": me,
        "name": "Practice Coach",
        "role": "owner",
        "colour": 0,
        "spot": None,
        "spot_age": None,
        "cursor": None,
        "typing": None,
    }
    came = next_of(owner, "person")["person"]
    assert came["name"] == "Practice Assistant" and came["role"] == "edit" and came["colour"] == 1

    editor.send_json({"type": "spot", "spot": SPOT})
    spot = next_of(owner, "spot")
    assert spot == {"type": "spot", "id": came["id"], "spot": {**SPOT, **spot["spot"]}, "spot_age": spot["spot_age"]}
    assert 0 <= spot["spot_age"] < 1000
    editor.send_json({"type": "cursor", "cursor": CURSOR})
    assert next_of(owner, "cursor") == {"type": "cursor", "id": came["id"], "cursor": CURSOR}
    # Over a block of the evaluation, where in it, and the older page's pixels for a page from before that.
    over_block = {"over": "panel", "x": 0.2, "y": 340, "item": {"key": "block:b1", "x": 0.2, "y": 0.5}}
    editor.send_json({"type": "cursor", "cursor": over_block})
    assert next_of(owner, "cursor")["cursor"] == over_block
    # Over a row of the panel, named with the letters of the list it is in.
    over_row = {"over": "panel", "x": 0.2, "y": 80, "item": {"key": "item:2:1k3x9qz", "x": 0.5, "y": 0.5}}
    editor.send_json({"type": "cursor", "cursor": over_row})
    assert next_of(owner, "cursor")["cursor"] == over_row
    editor.send_json({"type": "sketch", "drawing": {"id": "d1", "points": [1, 2]}})
    assert next_of(owner, "sketch")["drawing"] == {"id": "d1", "points": [1, 2]}
    editor.send_json({"type": "typing", "block": "b1"})
    assert next_of(owner, "typing") == {"type": "typing", "id": came["id"], "block": "b1"}
    editor.send_json({"type": "ping"})
    assert next_of(editor, "pong") == {"type": "pong"}

    # Someone who can only view has a cursor, but never draws or writes.
    viewer = connect(analyst, room["id"])
    viewed = viewer.receive_json()
    assert {person["name"] for person in viewed["people"]} == {"Practice Coach", "Practice Assistant"}
    assert next(p for p in viewed["people"] if p["name"] == "Practice Assistant")["spot"]["round_number"] == 3
    viewer_id = next_of(owner, "person")["person"]["id"]
    viewer.send_json({"type": "sketch", "drawing": {"id": "d2"}})
    viewer.send_json({"type": "typing", "block": "b2"})
    viewer.send_json({"type": "cursor", "cursor": None})
    assert next_of(owner, "cursor") == {"type": "cursor", "id": viewer_id, "cursor": None}

    viewer.close()
    assert next_of(owner, "left") == {"type": "left", "id": viewer_id}
    for socket in (owner, editor):
        socket.close()


def test_joining_and_changing_role_keep_the_age_of_the_playing_spot(site, monkeypatch):
    _, coach, assistant, _ = site
    room, _ = join(coach, assistant, ASSISTANT)
    now = 100
    monkeypatch.setattr(live, "time", SimpleNamespace(monotonic=lambda: now))
    editor = connect(assistant, room["id"])
    editor_id = editor.receive_json()["you"]
    editor.send_json({"type": "spot", "spot": SPOT})
    editor.send_json({"type": "ping"})
    next_of(editor, "pong")

    now += 5
    owner = connect(coach, room["id"])
    [person] = next_of(owner, "welcome")["people"]
    assert person["spot_age"] == 5000
    assert LivePerson.model_validate(person).spot_age == 5000
    now += 2
    coach.patch(f"/rooms/{room['id']}/members/{editor_id}", json={"role": "view"})
    assert next_of(owner, "person")["person"]["spot_age"] == 7000


def test_saves_tell_everyone(site, tmp_path):
    app, coach, assistant, _ = site
    room, _ = join(coach, assistant, ASSISTANT)
    owner, editor = connect(coach, room["id"]), connect(assistant, room["id"])
    me = owner.receive_json()["you"]
    editor_id = editor.receive_json()["you"]
    saved = assistant.put(f"/rooms/{room['id']}/drawings", json=drawings())
    work = next_of(owner, "work")
    assert work == {"type": "work", "kind": "drawings", "etag": saved.headers["etag"], "by": editor_id}
    assert next_of(editor, "work")["etag"] == saved.headers["etag"]
    older = coach.put(f"/work/games/{GAME}/drawings", json=drawings("older"))
    if older.status_code != 404:  # Only the coach's own service has the older route, and it is the same work.
        assert older.status_code == 204
        assert next_of(editor, "work") == {"type": "work", "kind": "drawings", "etag": older.headers["etag"], "by": me}
    owner.close()
    editor.close()


def test_following_only_someone_in_the_game(site):
    _, coach, assistant, _ = site
    room, _ = join(coach, assistant, ASSISTANT)
    owner, editor = connect(coach, room["id"]), connect(assistant, room["id"])
    me = owner.receive_json()["you"]
    editor_id = editor.receive_json()["you"]
    next_of(owner, "person")
    for following in ("someone-else", editor_id):  # Not in the game, or themselves: dropped.
        editor.send_json({"type": "spot", "spot": {**SPOT, "following": following}})
    editor.send_json({"type": "cursor", "cursor": CURSOR})
    assert owner.receive_json() == {"type": "cursor", "id": editor_id, "cursor": CURSOR}
    editor.send_json({"type": "spot", "spot": {**SPOT, "following": me}})
    assert next_of(owner, "spot")["spot"]["following"] == me
    editor.send_json({"type": "spot", "spot": {**SPOT, "following": None}})
    assert next_of(owner, "spot")["spot"]["following"] is None


def test_a_role_change_counts_at_once(site):
    _, coach, assistant, _ = site
    room, _ = join(coach, assistant, ASSISTANT)
    owner, editor = connect(coach, room["id"]), connect(assistant, room["id"])
    owner.receive_json()
    editor_id = editor.receive_json()["you"]
    next_of(owner, "person")
    editor.send_json({"type": "typing", "block": "b1"})
    next_of(owner, "typing")

    coach.patch(f"/rooms/{room['id']}/members/{editor_id}", json={"role": "view"})
    assert next_of(editor, "role") == {"type": "role", "role": "view"}
    assert next_of(owner, "typing") == {"type": "typing", "id": editor_id, "block": None}
    assert next_of(owner, "person")["person"]["role"] == "view"
    editor.send_json({"type": "sketch", "drawing": {"id": "dropped"}})
    editor.send_json({"type": "cursor", "cursor": CURSOR})
    assert next_of(owner, "cursor")["cursor"] == CURSOR  # The sketch before it never came.

    coach.patch(f"/rooms/{room['id']}/members/{editor_id}", json={"role": "edit"})
    assert next_of(editor, "role") == {"type": "role", "role": "edit"}
    editor.send_json({"type": "sketch", "drawing": {"id": "kept"}})
    assert next_of(owner, "sketch")["drawing"] == {"id": "kept"}
    owner.close()
    editor.close()


def test_taken_out_means_out(site):
    _, coach, assistant, _ = site
    room, _ = join(coach, assistant, ASSISTANT)
    owner, editor = connect(coach, room["id"]), connect(assistant, room["id"])
    owner.receive_json()
    editor_id = editor.receive_json()["you"]
    spare = assistant.post(f"/rooms/{room['id']}/ticket").json()["ticket"]

    coach.delete(f"/rooms/{room['id']}/members/{editor_id}")
    assert next_of(editor, "closed") == {"type": "closed"}
    assert closed_with(editor) == Close.REMOVED
    assert next_of(owner, "left") == {"type": "left", "id": editor_id}
    # A ticket from before doesn't open the door again.
    with assistant.websocket_connect(LIVE) as again:
        again.send_json({"type": "hello", "ticket": spare})
        assert closed_with(again) == Close.TICKET
    owner.close()


def test_one_person_in_two_tabs(site):
    _, coach, assistant, _ = site
    room, _ = join(coach, assistant, ASSISTANT)
    owner = connect(coach, room["id"])
    owner.receive_json()
    first, second = connect(assistant, room["id"]), connect(assistant, room["id"])
    first_welcome, second_welcome = first.receive_json(), second.receive_json()
    assert first_welcome["you"] == second_welcome["you"]
    # The second tab sees only the owner: it is the same person as the first.
    assert [person["name"] for person in second_welcome["people"]] == ["Practice Coach"]
    came = next_of(owner, "person")
    second.send_json({"type": "cursor", "cursor": CURSOR})
    # One `person` for both tabs: the next thing the owner hears is the cursor.
    assert owner.receive_json() == {"type": "cursor", "id": came["person"]["id"], "cursor": CURSOR}
    # The tab used last has gone: its cursor goes, the person stays.
    second.close()
    assert next_of(owner, "cursor") == {"type": "cursor", "id": came["person"]["id"], "cursor": None}
    first.send_json({"type": "spot", "spot": SPOT})
    assert next_of(owner, "spot")["id"] == came["person"]["id"]
    first.close()
    assert next_of(owner, "left") == {"type": "left", "id": came["person"]["id"]}
    owner.close()


def test_the_door(site, monkeypatch):
    app, coach, assistant, _ = site
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    ticket = coach.post(f"/rooms/{room['id']}/ticket").json()["ticket"]
    # Nothing before hello, and hello only with a ticket that works.
    for first in ({"type": "ping"}, {"type": "hello", "ticket": "invented"}, {"type": "hello"}):
        with coach.websocket_connect(LIVE) as socket:
            socket.send_json(first)
            assert closed_with(socket) == Close.TICKET
    with coach.websocket_connect(LIVE) as socket:
        socket.send_json({"type": "hello", "ticket": ticket})
        assert socket.receive_json()["type"] == "welcome"
    with coach.websocket_connect(LIVE) as socket:
        socket.send_json({"type": "hello", "ticket": ticket})
        assert closed_with(socket) == Close.TICKET
    # Someone who isn't in the room gets no ticket.
    assert assistant.post(f"/rooms/{room['id']}/ticket").status_code == 404
    # An expired ticket.
    monkeypatch.setattr(live, "TICKET_SECONDS", -1)
    old = coach.post(f"/rooms/{room['id']}/ticket").json()["ticket"]
    with coach.websocket_connect(LIVE) as socket:
        socket.send_json({"type": "hello", "ticket": old})
        assert closed_with(socket) == Close.TICKET
    # Another site's page.
    with pytest.raises(WebSocketDisconnect):
        with coach.websocket_connect(LIVE, headers={"origin": "https://elsewhere.example.test"}) as socket:
            socket.receive_json()


def test_limits_on_the_connection(site, monkeypatch):
    _, coach, _, _ = site
    room = coach.post("/rooms", json={"game_id": GAME}).json()

    socket = connect(coach, room["id"])
    socket.receive_json()
    socket.send_json({"type": "sketch", "drawing": {"points": "x" * 150_000}})
    socket.send_json({"type": "ping"})
    assert next_of(socket, "pong")
    socket.send_json({"type": "sketch", "drawing": {"points": "x" * 210_000}})
    assert closed_with(socket) == Close.TOO_BIG

    socket = connect(coach, room["id"])
    socket.receive_json()
    socket.send_json({"type": "typing", "block": None, "extra": "x" * 70_000})
    assert closed_with(socket) == Close.UNREADABLE

    socket = connect(coach, room["id"])
    socket.receive_json()
    socket.send_text(json.dumps({"type": "cursor", "cursor": {**CURSOR, "x": 1}}) + " " * 70_000)
    assert closed_with(socket) == Close.TOO_BIG

    socket = connect(coach, room["id"])
    socket.receive_json()
    for _ in range(200):
        socket.send_json({"type": "cursor", "cursor": CURSOR})
    assert closed_with(socket) == Close.TOO_FAST

    socket = connect(coach, room["id"])
    socket.receive_json()
    socket.send_json({"type": "cursor", "cursor": {**CURSOR, "item": {"key": "row 2", "x": 0, "y": 0}}})
    assert closed_with(socket) == Close.UNREADABLE

    socket = connect(coach, room["id"])
    socket.receive_json()
    socket.send_bytes(b"binary")
    assert closed_with(socket) == Close.UNREADABLE

    monkeypatch.setattr(live, "QUIET_SECONDS", 0.2)
    socket = connect(coach, room["id"])
    socket.receive_json()
    assert closed_with(socket) == Close.QUIET


def test_a_slow_reader_holds_nobody_up():
    async def check():
        conn = Connection(None, asyncio.get_running_loop(), "room", "member", "sub")
        for number in range(1_000):
            conn._enqueue(("cursor", "someone"), f"cursor {number}")
            conn._enqueue(("spot", "someone"), f"spot {number}")
        assert list(conn.pending.values()) == ["cursor 999", "spot 999"]
        assert conn.closing is None
        for number in range(live.QUEUE_LENGTH):
            conn._enqueue(None, f"work {number}")
        assert conn.closing == Close.SLOW and not conn.pending
        conn._enqueue(None, "after")
        assert not conn.pending

    asyncio.run(check())


def test_nothing_private_goes_out(site):
    _, coach, assistant, _ = site
    room, _ = join(coach, assistant, ASSISTANT)
    owner, editor = connect(coach, room["id"]), connect(assistant, room["id"])
    heard = [owner.receive_json(), editor.receive_json(), next_of(owner, "person")]
    editor.send_json({"type": "spot", "spot": SPOT})
    heard.append(next_of(owner, "spot"))
    assistant.put(f"/rooms/{room['id']}/drawings", json=drawings())
    heard += [next_of(owner, "work"), next_of(editor, "work")]
    text = json.dumps(heard)
    assert "@" not in text  # No email address, of anyone.
    assert "invented|" not in text  # No account ID.
    owner.close()
    editor.close()


def test_the_person_is_where_their_other_tab_is_once_the_last_used_one_closes(site):
    _, coach, assistant, _ = site
    room, _ = join(coach, assistant, ASSISTANT)
    owner = connect(coach, room["id"])
    owner.receive_json()
    first, second = connect(assistant, room["id"]), connect(assistant, room["id"])
    first.send_json({"type": "spot", "spot": SPOT})
    assert next_of(owner, "spot")["spot"]["round_number"] == 3
    second.send_json({"type": "spot", "spot": {**SPOT, "round_number": 9}})
    assert next_of(owner, "spot")["spot"]["round_number"] == 9
    second.close()
    assert next_of(owner, "spot")["spot"]["round_number"] == 3


def test_the_tab_gone_back_to_says_how_old_its_spot_is(site, monkeypatch):
    """Playing on the first screen, then a round on the second, which closes: a page following them runs the first
    screen's clock on from when it was sent, not from now, so it isn't left seconds behind."""
    _, coach, assistant, _ = site
    room, _ = join(coach, assistant, ASSISTANT)
    now = 100
    monkeypatch.setattr(live, "time", SimpleNamespace(monotonic=lambda: now))
    owner = connect(coach, room["id"])
    owner.receive_json()
    first, second = connect(assistant, room["id"]), connect(assistant, room["id"])
    first.send_json({"type": "spot", "spot": SPOT})
    assert next_of(owner, "spot")["spot_age"] == 0
    now += 5
    second.send_json({"type": "spot", "spot": {**SPOT, "round_number": 9}})
    assert next_of(owner, "spot")["spot_age"] == 0
    now += 2
    second.close()
    back = next_of(owner, "spot")
    assert back["spot"]["round_number"] == 3 and back["spot_age"] == 7000
    now += 1
    second = connect(assistant, room["id"])
    second.send_json({"type": "spot", "spot": {**SPOT, "round_number": 9}})
    next_of(owner, "spot")
    # Moving the pointer on the first screen again: back where it is, with the same age.
    first.send_json({"type": "cursor", "cursor": CURSOR})
    back = next_of(owner, "spot")
    assert back["spot"]["round_number"] == 3 and back["spot_age"] == 8000


def test_taking_something_away_is_no_use_of_a_tab(site):
    """A line left idle on the first screen, or the pointer leaving it, takes away only what that screen showed and
    never brings the person back to it."""
    _, coach, assistant, _ = site
    room, _ = join(coach, assistant, ASSISTANT)
    owner = connect(coach, room["id"])
    owner.receive_json()
    first, second = connect(assistant, room["id"]), connect(assistant, room["id"])
    first.send_json({"type": "spot", "spot": SPOT})
    first.send_json({"type": "typing", "block": "b1"})
    first.send_json({"type": "sketch", "drawing": {"id": "d1"}})
    person = next_of(owner, "sketch")["id"]
    second.send_json({"type": "spot", "spot": {**SPOT, "round_number": 9}})
    assert next_of(owner, "spot")["spot"]["round_number"] == 9
    second.send_json({"type": "cursor", "cursor": CURSOR})
    assert owner.receive_json()["cursor"] == CURSOR

    first.send_json({"type": "typing", "block": None})
    first.send_json({"type": "cursor", "cursor": None})
    first.send_json({"type": "sketch", "drawing": None})
    # Its own line and drawing go; the second screen's pointer stays, and the person stays on round 9.
    assert owner.receive_json() == {"type": "typing", "id": person, "block": None}
    assert owner.receive_json() == {"type": "sketch", "id": person, "drawing": None}
    second.send_json({"type": "typing", "block": "b2"})
    assert owner.receive_json() == {"type": "typing", "id": person, "block": "b2"}
    # The first screen can't take away the line the second one writes in.
    first.send_json({"type": "typing", "block": None})
    second.send_json({"type": "ping"})
    next_of(second, "pong")
    second.send_json({"type": "cursor", "cursor": {**CURSOR, "x": 1}})
    assert owner.receive_json()["cursor"] == {**CURSOR, "x": 1}

    # What a tab that closes showed goes with it, also when it was not the one used last.
    first.send_json({"type": "typing", "block": "b3"})
    assert next_of(owner, "spot")["spot"]["round_number"] == 3
    second.send_json({"type": "cursor", "cursor": CURSOR})
    assert next_of(owner, "spot")["spot"]["round_number"] == 9
    first.close()
    assert next_of(owner, "typing") == {"type": "typing", "id": person, "block": None}


def test_the_person_is_where_the_device_they_use_now_is(site):
    """A laptop on round 1 and a phone on round 8: moving the pointer or drawing on the laptop puts the person back on
    round 1 for everyone, before the pointer or the drawing, so it never shows on round 8."""
    _, coach, assistant, _ = site
    room, _ = join(coach, assistant, ASSISTANT)
    owner = connect(coach, room["id"])
    owner.receive_json()
    laptop, phone = connect(assistant, room["id"]), connect(assistant, room["id"])
    laptop.send_json({"type": "spot", "spot": {**SPOT, "round_number": 1}})
    assert next_of(owner, "spot")["spot"]["round_number"] == 1
    phone.send_json({"type": "spot", "spot": {**SPOT, "round_number": 8}})
    phone.send_json({"type": "cursor", "cursor": CURSOR})
    assert next_of(owner, "spot")["spot"]["round_number"] == 8
    assert next_of(owner, "cursor")["cursor"] == CURSOR

    laptop.send_json({"type": "sketch", "drawing": {"id": "d1", "points": [1, 2]}})
    # Each message is checked as it comes: a wrong one fails at once rather than waiting for the next.
    first = owner.receive_json()
    assert first["type"] == "spot" and first["spot"]["round_number"] == 1
    # The phone's pointer is not on round 1, so it goes.
    assert owner.receive_json() == {"type": "cursor", "id": first["id"], "cursor": None}
    assert owner.receive_json() == {"type": "sketch", "id": first["id"], "drawing": {"id": "d1", "points": [1, 2]}}
    laptop.send_json({"type": "cursor", "cursor": CURSOR})
    assert owner.receive_json() == {"type": "cursor", "id": first["id"], "cursor": CURSOR}
    # Back on the phone: round 8 again, first.
    phone.send_json({"type": "typing", "block": "b1"})
    back = owner.receive_json()
    assert back["type"] == "spot" and back["spot"]["round_number"] == 8
    assert owner.receive_json()["cursor"] is None
    assert owner.receive_json() == {"type": "typing", "id": first["id"], "block": "b1"}


def test_every_tab_of_the_owner_keeps_the_share_list_and_only_the_owner(site):
    """Two windows of the owner: what one changes in the list reaches the other, and only the owner is told."""
    _, coach, assistant, analyst = site
    room, _ = join(coach, assistant, ASSISTANT)
    first, second = connect(coach, room["id"]), connect(coach, room["id"])
    for window in (first, second):
        assert window.receive_json()["type"] == "welcome"
        listed = window.receive_json()
        assert listed["type"] == "members"
        assert [(member["email"], member["role"], member["joined"]) for member in listed["members"]] == [
            (COACH, "owner", True),
            (ASSISTANT, "edit", True),
        ]
    editor = connect(assistant, room["id"])
    editor_id = editor.receive_json()["you"]

    def roles(window):
        return {member["email"]: (member["role"], member["joined"]) for member in next_of(window, "members")["members"]}

    coach.patch(f"/rooms/{room['id']}/members/{editor_id}", json={"role": "view"})
    assert roles(first)[ASSISTANT] == roles(second)[ASSISTANT] == ("view", True)
    invite = coach.post(f"/rooms/{room['id']}/members", json={"email": ANALYST, "role": "edit"}).json()
    assert roles(first)[ANALYST] == roles(second)[ANALYST] == ("edit", False)
    analyst.post("/invites/accept", json={"token": invite["link"].split("#")[1]})
    assert roles(first)[ANALYST] == roles(second)[ANALYST] == ("edit", True)
    coach.delete(f"/rooms/{room['id']}/members/{invite['member']['id']}")
    assert ANALYST not in roles(first) and ANALYST not in roles(second)

    # The editor heard the role change, but never the list.
    editor.send_json({"type": "ping"})
    heard = []
    while (message := editor.receive_json())["type"] != "pong":
        heard.append(message["type"])
    assert "members" not in heard and "role" in heard


def test_the_tab_left_alone_longest_is_the_one_closed(site):
    _, coach, _, _ = site
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    tabs = [connect(coach, room["id"]) for _ in range(live.TABS_PER_PERSON)]
    for tab in tabs:
        assert tab.receive_json()["type"] == "welcome"
    # The first one opened is the one in use.
    tabs[0].send_json({"type": "spot", "spot": SPOT})
    tabs[0].send_json({"type": "ping"})
    assert next_of(tabs[0], "pong")
    newest = connect(coach, room["id"])
    assert newest.receive_json()["type"] == "welcome"
    assert closed_with(tabs[1]) == Close.REPLACED
    tabs[0].send_json({"type": "ping"})
    assert next_of(tabs[0], "pong")


def test_one_person_keeps_at_most_four_tabs(site):
    _, coach, _, _ = site
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    tabs = [connect(coach, room["id"]) for _ in range(live.TABS_PER_PERSON)]
    for tab in tabs:
        assert tab.receive_json()["type"] == "welcome"
    newest = connect(coach, room["id"])
    assert newest.receive_json()["type"] == "welcome"
    # The oldest tab is closed; the others carry on.
    assert closed_with(tabs[0]) == Close.REPLACED
    tabs[1].send_json({"type": "ping"})
    assert next_of(tabs[1], "pong")
    newest.send_json({"type": "ping"})
    assert next_of(newest, "pong")


def test_connections_waiting_to_say_hello_are_limited(site, monkeypatch):
    _, coach, _, _ = site
    monkeypatch.setattr(live, "WAITING_PER_ADDRESS", 2)
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    waiting = []
    for _ in range(2):
        session = coach.websocket_connect(LIVE)
        waiting.append(session.__enter__())
        OPEN.append(session)
    # A third from the same computer, before the others said hello, isn't let in.
    with pytest.raises(WebSocketDisconnect) as refused:
        with coach.websocket_connect(LIVE):
            pass
    assert refused.value.code == Close.FULL
    # Once one has said hello, another may wait.
    ticket = coach.post(f"/rooms/{room['id']}/ticket").json()["ticket"]
    waiting[0].send_json({"type": "hello", "ticket": ticket})
    assert waiting[0].receive_json()["type"] == "welcome"
    late = connect(coach, room["id"])
    assert late.receive_json()["type"] == "welcome"


def test_one_computer_never_takes_every_connection(site, monkeypatch):
    _, coach, assistant, _ = site
    monkeypatch.setattr(live, "CONNECTIONS_PER_ADDRESS", 2)
    room, _ = join(coach, assistant, ASSISTANT)
    first, second = connect(coach, room["id"]), connect(assistant, room["id"])
    assert first.receive_json()["type"] == "welcome" and second.receive_json()["type"] == "welcome"
    with pytest.raises(WebSocketDisconnect) as refused:
        with coach.websocket_connect(LIVE):
            pass
    assert refused.value.code == Close.FULL
    elsewhere = TestClient(
        coach.app, base_url=str(coach.base_url), headers=dict(coach.headers), client=("203.0.113.9", 1)
    )
    with elsewhere.websocket_connect(LIVE) as socket:
        socket.send_json({"type": "hello", "ticket": coach.post(f"/rooms/{room['id']}/ticket").json()["ticket"]})
        assert socket.receive_json()["type"] == "welcome"


def test_the_service_keeps_a_bounded_number_of_connections(site, monkeypatch):
    _, coach, assistant, _ = site
    monkeypatch.setattr(live, "MOST_CONNECTIONS", 2)
    room, _ = join(coach, assistant, ASSISTANT)
    first, second = connect(coach, room["id"]), connect(assistant, room["id"])
    assert first.receive_json()["type"] == "welcome" and second.receive_json()["type"] == "welcome"
    with pytest.raises(WebSocketDisconnect) as refused:
        with coach.websocket_connect(LIVE):
            pass
    assert refused.value.code == Close.FULL
    second.close()
    next_of(first, "left")
    again = connect(assistant, room["id"])
    assert again.receive_json()["type"] == "welcome"


SITE = "https://scouter.example.test"


def test_the_hosted_site_takes_only_its_own_pages(monkeypatch):
    monkeypatch.setenv("SCOUTER_PUBLIC_URL", SITE)
    app = hosted_app()
    with browser(app, COACH, origin=SITE) as coach:
        room = coach.post("/rooms", json={"game_id": GAME}).json()
        for origin in (LOCAL_PAGE, "http://localhost:5173", "https://elsewhere.example.test"):
            with pytest.raises(WebSocketDisconnect) as refused:
                with coach.websocket_connect(LIVE, headers={"origin": origin}) as socket:
                    socket.receive_json()
            assert refused.value.code == Close.ORIGIN, origin
        socket = connect(coach, room["id"], origin=SITE)
        assert socket.receive_json()["type"] == "welcome"
        socket.close()
        close_all()
    # On Render, without a web address of its own set, no page is taken, not even one on localhost.
    monkeypatch.delenv("SCOUTER_PUBLIC_URL")
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "scouter-api.example.test")
    on_render = hosted_app()
    with TestClient(on_render, base_url="https://scouter-api.example.test") as client:
        client.post("/auth/sign-in", json={"email": COACH, "password": PASSWORD})
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect("wss://scouter-api.example.test/live", headers={"origin": LOCAL_PAGE}) as ws:
                ws.receive_json()
    # The coach's own service takes pages on the coach's computer, as before.
    assert live.allowed_origin("http://localhost:5173", frozenset(), local_pages=True)
    assert live.allowed_origin(None, frozenset(), local_pages=False)
