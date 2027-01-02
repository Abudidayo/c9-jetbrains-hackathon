"""The live connection at /live with several invented people (docs/LIVE_SHARING.md)."""

import asyncio
import json
from contextlib import ExitStack

import pytest
from sharing_helpers import ANALYST, ASSISTANT, COACH, GAME, LOCAL_PAGE, browser, drawings, hosted_app, local_app
from sharing_helpers import share_and_join as join
from starlette.websockets import WebSocketDisconnect

from scouter import live
from scouter.live import Close, Connection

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
        "cursor": None,
        "typing": None,
    }
    came = next_of(owner, "person")["person"]
    assert came["name"] == "Practice Assistant" and came["role"] == "edit" and came["colour"] == 1

    editor.send_json({"type": "spot", "spot": SPOT})
    spot = next_of(owner, "spot")
    assert spot == {"type": "spot", "id": came["id"], "spot": {**SPOT, **spot["spot"]}}
    editor.send_json({"type": "cursor", "cursor": CURSOR})
    assert next_of(owner, "cursor") == {"type": "cursor", "id": came["id"], "cursor": CURSOR}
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
