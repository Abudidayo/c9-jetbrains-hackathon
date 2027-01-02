"""The live connection at `/live`: who is in a shared game, where, and what changed (docs/LIVE_SHARING.md).

The HTTP sign-in gate doesn't cover WebSockets, so this checks a one-time ticket first and then each message's right
itself, against the room as it is at that moment. The HTTP routes run in threads and each WebSocket in an event loop:
the hub's state is behind a plain lock that is never held across an `await`, and messages reach a connection only
through its own loop (`call_soon_threadsafe`). Each connection has a bounded queue of its own, where the newest spot,
cursor, sketch and typing of each person replace the older ones, so a slow reader never holds up the others.

One process, one worker: the rooms, tickets and connections are in its memory.
"""

import asyncio
import hashlib
import json
import logging
import re
import secrets
import time
from collections import OrderedDict
from collections.abc import Hashable, Iterator
from dataclasses import dataclass, field
from itertools import count
from threading import Lock

from fastapi import FastAPI, WebSocket
from pydantic import ValidationError
from starlette.websockets import WebSocketState

from .limits import Slots, client_ip
from .rooms import Rooms
from .sharing import FromPage, Hello, MyCursor, MySketch, MySpot, MyTyping, Ping, Role, WorkKind

logger = logging.getLogger("uvicorn.error")
TICKET_SECONDS = 30
HELLO_SECONDS = 10
# The page pings every 25 seconds, but a browser runs the timers of a tab out of sight only once a minute, so this
# leaves room for a late one. A connection that is gone is noticed sooner, by the WebSocket's own pings.
QUIET_SECONDS = 150
MESSAGE_BYTES = 64 * 1024
SKETCH_BYTES = 200 * 1024
# Messages waiting for one connection that no newer one replaces. Past this it is too slow, and it is closed; the page
# connects again and starts from a fresh `welcome`.
QUEUE_LENGTH = 256
# Allowed each second, from docs/LIVE_SHARING.md or what a page needs. A connection sending twice that for long is
# dropped: each kind has a bucket that fills at twice its rate and holds three seconds' worth.
RATES = {"cursor": 20, "sketch": 15, "spot": 10, "typing": 10, "ping": 1}
COLOURS = 8
# Tabs one person may have connected to one game. A new one closes the oldest.
TABS_PER_PERSON = 4
# Connections the service keeps in all, from one address, and from one address that haven't said hello yet.
MOST_CONNECTIONS = 400
CONNECTIONS_PER_ADDRESS = 40
WAITING_PER_ADDRESS = 10
# Not a close code: the page closed the connection, so nothing more is sent.
GONE = 0
LOCAL_ORIGIN = re.compile(r"https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?")


class Close:
    """Close codes the page may see. 4000 and up are the app's own."""

    TICKET = 4401  # No ticket, or one that is used, expired or not for this person any more. Get a new one.
    REMOVED = 4403  # Taken out of the game. Don't connect again.
    QUIET = 4408  # Nothing for two and a half minutes.
    SLOW = 4409  # Fell too far behind.
    TOO_BIG = 1009
    TOO_FAST = 4429
    UNREADABLE = 1003
    ORIGIN = 4403
    REPLACED = 4410  # The same person opened the game in more tabs; this, their oldest, was closed.
    FULL = 1013  # Too many connections. Try again later.


class Tickets:
    """Each ticket lets one connection open, once, within half a minute. Only their hashes are kept."""

    def __init__(self):
        self._lock = Lock()
        self._open: dict[str, tuple[str, str, str, float]] = {}

    def issue(self, room_id: str, member_id: str, sub: str) -> str:
        ticket = secrets.token_urlsafe(32)
        now = time.monotonic()
        with self._lock:
            self._open = {key: value for key, value in self._open.items() if value[3] > now}
            self._open[hashlib.sha256(ticket.encode()).hexdigest()] = (room_id, member_id, sub, now + TICKET_SECONDS)
        return ticket

    def take(self, ticket: str) -> tuple[str, str, str] | None:
        with self._lock:
            found = self._open.pop(hashlib.sha256(ticket.encode()).hexdigest(), None)
        if found is None or found[3] <= time.monotonic():
            return None
        return found[:3]


@dataclass(eq=False)
class Connection:
    websocket: WebSocket
    loop: asyncio.AbstractEventLoop
    room_id: str
    member_id: str
    sub: str
    pending: OrderedDict[Hashable, str] = field(default_factory=OrderedDict)
    wake: asyncio.Event = field(default_factory=asyncio.Event)
    closing: int | None = None
    # Where this tab is, for when it becomes the one its person used last.
    spot: dict | None = None
    spot_at: float = 0  # zero-ok: a clock reading, set with each spot and read only once there is one
    buckets: dict[str, tuple[float, float]] = field(default_factory=dict)
    _numbers: Iterator[int] = field(default_factory=count)

    def deliver(self, key: Hashable | None, text: str) -> None:
        """From any thread. `key` names what a newer message replaces; None keeps every one."""
        self._call(self._enqueue, key, text)

    def finish(self, code: int) -> None:
        self._call(self._finish, code)

    def _call(self, *call) -> None:
        try:
            self.loop.call_soon_threadsafe(*call)
        except RuntimeError:
            pass  # Its loop has stopped, and the connection with it.

    def _enqueue(self, key: Hashable | None, text: str) -> None:
        if self.closing is not None:
            return
        if key is None:
            key = next(self._numbers)
        elif key in self.pending:
            self.pending[key] = text
            return
        self.pending[key] = text
        if len(self.pending) > QUEUE_LENGTH:
            self.pending.clear()
            self._finish(Close.SLOW)
        self.wake.set()

    def _finish(self, code: int) -> None:
        if self.closing is None:
            self.closing = code
        self.wake.set()

    def allowed(self, kind: str) -> bool:
        rate = RATES[kind] * 2
        now = time.monotonic()
        level, then = self.buckets.get(kind, (rate * 1.5, now))
        level = min(rate * 1.5, level + (now - then) * rate)
        if level < 1:
            return False
        self.buckets[kind] = (level - 1, now)
        return True

    async def write(self) -> None:
        """Sends what is waiting, in order, and closes when asked. Stops quietly when the page has gone."""
        try:
            while True:
                await self.wake.wait()
                self.wake.clear()
                while self.pending and self.closing != GONE:
                    _, text = self.pending.popitem(last=False)
                    await self.websocket.send_text(text)
                if self.closing == GONE:
                    return
                if self.closing is not None:
                    await self.websocket.close(self.closing)
                    return
        except Exception:
            return


@dataclass
class Person:
    id: str
    name: str
    role: Role
    colour: int
    spot: dict | None = None
    spot_at: float = 0  # zero-ok: a clock reading, set with each spot and read only once there is one
    cursor: dict | None = None
    typing: str | None = None
    last: Connection | None = None
    # The tab each of the cursor, typing and sketch came from, so a tab that takes its own away never takes another's.
    shown_by: dict[str, Connection] = field(default_factory=dict)

    def public(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "role": self.role,
            "colour": self.colour,
            "spot": self.spot,
            "spot_age": round((time.monotonic() - self.spot_at) * 1000) if self.spot is not None else None,
            "cursor": self.cursor,
            "typing": self.typing,
        }


@dataclass
class RoomLive:
    people: dict[str, Person] = field(default_factory=dict)
    connections: dict[str, list[Connection]] = field(default_factory=dict)
    colours: dict[str, int] = field(default_factory=dict)


def text(message: dict) -> str:
    return json.dumps(message, separators=(",", ":"), ensure_ascii=False)


class Hub:
    """Everyone connected, by room. Safe to call from any thread (rooms.Listeners)."""

    def __init__(self):
        self._lock = Lock()
        self._rooms: dict[str, RoomLive] = {}

    def present(self) -> set[str]:
        with self._lock:
            return set(self._rooms)

    def _others(self, room: RoomLive, member_id: str):
        return [conn for other, conns in room.connections.items() if other != member_id for conn in conns]

    def _everyone(self, room: RoomLive):
        return [conn for conns in room.connections.values() for conn in conns]

    def join(self, conn: Connection, role: Role, name: str) -> None:
        with self._lock:
            room = self._rooms.setdefault(conn.room_id, RoomLive())
            person = room.people.get(conn.member_id)
            if person is None:
                taken = {other.colour for other in room.people.values()}
                colour = room.colours.get(conn.member_id)
                if colour is None or colour in taken:
                    free = [number for number in range(COLOURS) if number not in taken]
                    colour = free[0] if free else len(room.colours) % COLOURS
                room.colours[conn.member_id] = colour
                person = room.people[conn.member_id] = Person(conn.member_id, name, role, colour)
                for other in self._others(room, conn.member_id):
                    other.deliver(None, text({"type": "person", "person": person.public()}))
            conns = room.connections.setdefault(conn.member_id, [])
            while len(conns) >= TABS_PER_PERSON:
                oldest = conns.pop(0)
                if person.last is oldest:
                    person.last = None
                self._take_away(room, person, oldest)
                oldest.finish(Close.REPLACED)
            conns.append(conn)
            people = [other.public() for other in room.people.values() if other.id != conn.member_id]
            you = {"you": conn.member_id, "name": person.name, "role": person.role}
            conn.deliver(None, text({"type": "welcome", **you, "people": people}))

    def leave(self, conn: Connection) -> None:
        with self._lock:
            room = self._rooms.get(conn.room_id)
            conns = room.connections.get(conn.member_id, []) if room else []
            if conn not in conns:
                return
            conns.remove(conn)
            person = room.people.get(conn.member_id)
            if not conns:
                del room.connections[conn.member_id]
                room.people.pop(conn.member_id, None)
                for other in self._others(room, conn.member_id):
                    other.deliver(None, text({"type": "left", "id": conn.member_id}))
                if not room.people:
                    del self._rooms[conn.room_id]
            elif person is not None:
                if person.last is conn:
                    # The tab used last has gone: the person is where the tab they used before it is.
                    person.last = conns[-1]
                    if conns[-1].spot is not None:
                        self._update(room, person, "spot", conns[-1].spot)
                self._take_away(room, person, conn)

    def _take_away(self, room: RoomLive, person: Person, conn: Connection) -> None:
        """What a tab that has gone pointed at, was writing in or drawing goes with it."""
        for kind in [kind for kind, by in person.shown_by.items() if by is conn]:
            if kind == "sketch":
                self._sketch(room, person, None)
            else:
                self._update(room, person, kind, None)

    def _send_others(self, room: RoomLive, member_id: str, key: Hashable, message: dict) -> None:
        line = text({**message, "id": member_id})
        for other in self._others(room, member_id):
            other.deliver(key, line)

    def _update(self, room: RoomLive, person: Person, kind: str, value, by: Connection | None = None) -> None:
        setattr(person, kind, value)
        message = {"type": kind, {"cursor": "cursor", "typing": "block", "spot": "spot"}[kind]: value}
        if kind == "spot":
            if person.last is not None:
                # Switching back to an older tab keeps the time its spot first arrived, and says how long ago that
                # was, so a page following the person runs its clock on from then and not from now.
                person.spot_at = person.last.spot_at
            message["spot_age"] = round((time.monotonic() - person.spot_at) * 1000)
        else:
            self._shown(person, kind, value, by)
        self._send_others(room, person.id, (kind, person.id), message)

    def _sketch(self, room: RoomLive, person: Person, drawing, by: Connection | None = None) -> None:
        self._shown(person, "sketch", drawing, by)
        self._send_others(room, person.id, ("sketch", person.id), {"type": "sketch", "drawing": drawing})

    @staticmethod
    def _shown(person: Person, kind: str, value, by: Connection | None) -> None:
        if value is None or by is None:
            person.shown_by.pop(kind, None)
        else:
            person.shown_by[kind] = by

    def said(self, conn: Connection, kind: str, value) -> None:
        with self._lock:
            room = self._rooms.get(conn.room_id)
            person = room.people.get(conn.member_id) if room else None
            if person is None:
                return
            if value is None and kind != "spot":
                # Taking a pointer, a line or a drawing away is no use of a tab: a window the pointer left, or a line
                # no longer written in, says so by itself. It takes away only what that same tab showed.
                if person.shown_by.get(kind, conn) is conn:
                    self._said(room, person, conn, kind, None)
                return
            switched = person.last is not None and person.last is not conn
            person.last = conn
            # The one used last is at the end, so the first is the one to close when there are too many.
            conns = room.connections[conn.member_id]
            if conns[-1] is not conn:
                conns.remove(conn)
                conns.append(conn)
            if kind == "spot":
                conn.spot = value
                conn.spot_at = time.monotonic()
            if switched:
                # The person moved to another tab or device: they are where it is, before what it says, so a pointer
                # or a drawing from it never shows where the other one was. The other one's pointer goes with it.
                if kind != "spot" and conn.spot is not None and conn.spot != person.spot:
                    self._update(room, person, "spot", conn.spot)
                if kind != "cursor" and person.cursor is not None:
                    self._update(room, person, "cursor", None)
            self._said(room, person, conn, kind, value)

    def _said(self, room: RoomLive, person: Person, conn: Connection, kind: str, value) -> None:
        if kind == "sketch":
            self._sketch(room, person, value, conn)
        else:
            self._update(room, person, kind, value, conn)

    # From the HTTP routes.

    def work_changed(self, room_id: str, kind: WorkKind, etag: str, by: str) -> None:
        line = text({"type": "work", "kind": kind, "etag": etag, "by": by})
        with self._lock:
            room = self._rooms.get(room_id)
            for conn in self._everyone(room) if room else []:
                conn.deliver(None, line)

    def role_changed(self, room_id: str, member_id: str, role: Role) -> None:
        with self._lock:
            room = self._rooms.get(room_id)
            person = room.people.get(member_id) if room else None
            if person is None:
                return
            person.role = role
            for conn in room.connections.get(member_id, []):
                conn.deliver(None, text({"type": "role", "role": role}))
            if role == "view":
                self._update(room, person, "typing", None)
                self._sketch(room, person, None)
            for other in self._others(room, member_id):
                other.deliver(None, text({"type": "person", "person": person.public()}))

    def members_changed(self, room_id: str, owner_id: str, members: list[dict]) -> None:
        line = text({"type": "members", "members": members})
        with self._lock:
            room = self._rooms.get(room_id)
            for conn in room.connections.get(owner_id, []) if room else []:
                conn.deliver(("members",), line)

    def removed(self, room_id: str, member_id: str) -> None:
        with self._lock:
            room = self._rooms.get(room_id)
            conns = room.connections.get(member_id, []) if room else []
            for conn in conns:
                conn.deliver(None, text({"type": "closed"}))
                conn.finish(Close.REMOVED)


def allowed_origin(origin: str | None, own: frozenset[str], local_pages: bool) -> bool:
    """A browser always sends its page's address. Without one the ticket alone is the proof, as for any other client.
    Pages on this computer are allowed only where the web app itself runs on this computer."""
    if origin is None:
        return True
    return origin in own or (local_pages and bool(LOCAL_ORIGIN.fullmatch(origin)))


def install_live(
    app: FastAPI, rooms: Rooms, hub: Hub, tickets: Tickets, own: frozenset[str], *, local_pages: bool
) -> None:
    connections, waiting = Slots(), Slots()

    @app.websocket("/live")
    async def live(websocket: WebSocket):
        if not allowed_origin(websocket.headers.get("origin"), own, local_pages):
            await websocket.close(Close.ORIGIN)
            return
        address = client_ip(websocket)
        if not connections.take(address, most=MOST_CONNECTIONS, each=CONNECTIONS_PER_ADDRESS):
            await websocket.close(Close.FULL)
            return
        try:
            if not waiting.take(address, most=MOST_CONNECTIONS, each=WAITING_PER_ADDRESS):
                await websocket.close(Close.FULL)
                return
            try:
                await websocket.accept()
                conn = await hello(websocket)
            finally:
                waiting.free(address)
            if conn is not None:
                await run(websocket, conn)
        finally:
            connections.free(address)

    async def run(websocket: WebSocket, conn: Connection) -> None:
        writer = asyncio.create_task(conn.write())
        reader = asyncio.create_task(listen(websocket, conn))
        try:
            # Either side can end it: the page, or the service closing the connection (taken out, too slow).
            await asyncio.wait({reader, writer}, return_when=asyncio.FIRST_COMPLETED)
            if not writer.done():
                if conn.closing is None:
                    conn._finish(GONE)
                try:
                    await asyncio.wait_for(writer, 2)
                except TimeoutError:
                    writer.cancel()
        finally:
            reader.cancel()
            hub.leave(conn)
            rooms.touch(conn.room_id)

    async def receive(websocket: WebSocket, seconds: float) -> str | int:
        """The next text message, or the code to close with."""
        try:
            message = await asyncio.wait_for(websocket.receive(), seconds)
        except TimeoutError:
            return Close.QUIET
        if message["type"] == "websocket.disconnect":
            return GONE
        if message.get("text") is None:
            return Close.UNREADABLE
        return message["text"]

    async def shut(websocket: WebSocket, code: int) -> None:
        if websocket.application_state == WebSocketState.CONNECTED and code != GONE:
            try:
                await websocket.close(code)
            except RuntimeError:
                pass

    async def hello(websocket: WebSocket) -> Connection | None:
        given = await receive(websocket, HELLO_SECONDS)
        if isinstance(given, int):
            await shut(websocket, Close.TICKET if given == Close.QUIET else given)
            return None
        try:
            message = FromPage.model_validate_json(given[:MESSAGE_BYTES]).root
        except ValidationError:
            message = None
        found = tickets.take(message.ticket) if isinstance(message, Hello) else None
        place = rooms.role_of(*found) if found else None
        if found is None or place is None:
            await shut(websocket, Close.TICKET)
            return None
        room_id, member_id, sub = found
        conn = Connection(websocket, asyncio.get_running_loop(), room_id, member_id, sub)
        role, name = place
        hub.join(conn, role, name)
        # The owner's Share list, as it may have changed while this tab was not connected.
        if role == "owner":
            rooms.give_members(
                room_id, lambda members: conn.deliver(("members",), text({"type": "members", "members": members}))
            )
        rooms.touch(room_id)
        return conn

    async def listen(websocket: WebSocket, conn: Connection) -> None:
        try:
            await read_messages(websocket, conn)
        except Exception:
            logger.exception("A live connection stopped.")
            conn._finish(Close.UNREADABLE)

    async def read_messages(websocket: WebSocket, conn: Connection) -> None:
        while conn.closing is None:
            given = await receive(websocket, QUIET_SECONDS)
            if isinstance(given, int):
                conn._finish(given)
                return
            size = len(given.encode())
            if size > SKETCH_BYTES:
                conn._finish(Close.TOO_BIG)
                return
            try:
                message = FromPage.model_validate_json(given).root
            except ValidationError:
                conn._finish(Close.UNREADABLE)
                return
            if size > MESSAGE_BYTES and not isinstance(message, MySketch):
                conn._finish(Close.TOO_BIG)
                return
            if isinstance(message, Hello):
                conn._finish(Close.UNREADABLE)
                return
            if not conn.allowed(message.type):
                conn._finish(Close.TOO_FAST)
                return
            # Checked again for every message: a role changed or a person taken out counts at once.
            place = rooms.role_of(conn.room_id, conn.member_id, conn.sub)
            if place is None:
                conn._enqueue(None, text({"type": "closed"}))
                conn._finish(Close.REMOVED)
                return
            role, _ = place
            match message:
                case Ping():
                    conn._enqueue(None, text({"type": "pong"}))
                case MySpot(spot=spot) if spot.following is None or (
                    spot.following != conn.member_id and spot.following in rooms.present_members(conn.room_id)
                ):
                    hub.said(conn, "spot", spot.model_dump(mode="json"))
                case MyCursor(cursor=cursor):
                    # Without `item` when the page sent none, as an older page sends it.
                    hub.said(conn, "cursor", cursor.model_dump(mode="json", exclude_none=True) if cursor else None)
                case MySketch(drawing=drawing) if role != "view":
                    hub.said(conn, "sketch", drawing)
                case MyTyping(block=block) if role != "view":
                    hub.said(conn, "typing", block)
                case _:
                    # Dropped: a viewer drawing or writing, or a spot following someone who isn't in the game.
                    pass
