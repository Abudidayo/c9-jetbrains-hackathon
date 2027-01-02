"""Shared games, called rooms in the code: who is in them, what each may do, and their saved work
(docs/LIVE_SHARING.md).

On the coach's service a room's work is the game's saved work in the CoachStore, so the older `/work/games/...` routes
and the room routes read and write the same files with the same ETags. The rooms themselves are kept in the same folder.
On the hosted sample site rooms and their work are kept in memory only, within limits that keep its 512 MB free.

Every method here is safe to call from the HTTP routes' threads and from the live connection's event loop. The lock on
the rooms is never held while writing to disk: the coach's service copies its rooms under it and writes them after.
"""

import re
import secrets
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime
from hashlib import sha256
from pathlib import Path
from threading import Lock, RLock

from fastapi import HTTPException, Request
from pydantic import BaseModel

from .auth import EMAIL_PATTERN, email_key, same_email, signed_in
from .auth0 import Identity
from .sharing import GivenRole, Member, Role, WorkKind
from .store import (
    CoachStore,
    EvaluationDocument,
    SavedKind,
    WorkDocument,
    check_snapshot_drawings,
    etag_of,
    parse_evaluation,
)

ROOM_MISSING = "This shared game isn't there any more."
OWNER_ONLY = "Only the person who shared this game can do that."
VIEW_ONLY = "You can only view this game."
NO_ACCESS = "You don't have access to this game's work."
NOTHING_SAVED = "No saved work here yet."
CHANGED = {
    "evaluation": "The saved evaluation changed before this save.",
    "drawings": "The saved drawings changed before this save.",
}
EMAIL = re.compile(EMAIL_PATTERN)
MEMBERS_PER_ROOM = 20
KINDS: tuple[WorkKind, ...] = ("evaluation", "drawings")


class MemberRecord(BaseModel):
    """Someone in a room. A joined member is bound to the account that accepted, never only to its email."""

    id: str
    email: str
    name: str | None = None
    role: Role
    joined: bool = False
    sub: str | None = None


class RoomRecord(BaseModel):
    id: str
    game_id: str
    owner: MemberRecord
    members: list[MemberRecord] = []


class RoomsFile(BaseModel):
    """The coach's service's rooms, and the accounts that came in through an invite."""

    rooms: list[RoomRecord] = []
    guests: list[str] = []


@dataclass
class RoomState:
    record: RoomRecord
    used: float = field(default_factory=time.monotonic)
    # The hosted site's own copy of the work, as saved bytes, and when each was last changed in the web app.
    work: dict[str, bytes] = field(default_factory=dict)
    stamps: dict[str, datetime] = field(default_factory=dict)
    # The kinds of work whose copy here wins over any a tab brings. After a restart of the hosted site none does: the
    # newest copy by `updated_at` wins, until someone saves that kind.
    settled: set[str] = field(default_factory=lambda: set(KINDS))
    # Whether the owner's list of people has been taken since it started (hosted site, after a restart).
    listed: bool = True
    # The address of the computer it was opened from (hosted site), so no one computer fills the site.
    place: str = ""
    # Who filled or saved each kind before the owner's list arrived, so what someone no longer allowed to edit wrote
    # is replaced by the owner's copy.
    writers: dict[str, set[str]] = field(default_factory=dict)


def new_id() -> str:
    return secrets.token_urlsafe(12)


class Listeners:
    """What the live connection is told when a room changes. Set by live.py; does nothing until then."""

    def work_changed(self, room_id: str, kind: WorkKind, etag: str, by: str) -> None:
        pass

    def role_changed(self, room_id: str, member_id: str, role: Role) -> None:
        pass

    def removed(self, room_id: str, member_id: str) -> None:
        pass

    def members_changed(self, room_id: str, owner_id: str, members: list[dict]) -> None:
        """Someone was invited, changed, removed or joined: the owner's other tabs keep their Share list right."""

    def present(self) -> set[str]:
        """The rooms someone has open right now."""
        return set()


class Rooms:
    hosted = False

    def __init__(self, game_exists: Callable[[str], bool]):
        self.game_exists = game_exists
        self._lock = RLock()
        self._rooms: dict[str, RoomState] = {}
        self.listeners = Listeners()

    # Who is who.

    def _state(self, room_id: str) -> RoomState:
        state = self._rooms.get(room_id)
        if state is None:
            raise HTTPException(404, ROOM_MISSING)
        state.used = time.monotonic()
        return state

    @staticmethod
    def member_for(record: RoomRecord, person: Identity) -> MemberRecord | None:
        if record.owner.sub == person.sub:
            return record.owner
        return next((member for member in record.members if member.joined and member.sub == person.sub), None)

    def _mine(self, room_id: str, person: Identity) -> tuple[RoomState, MemberRecord]:
        """The room and the person's place in it. Someone who isn't in it is told it isn't there."""
        state = self._state(room_id)
        member = self.member_for(state.record, person)
        if member is None:
            raise HTTPException(404, ROOM_MISSING)
        return state, member

    def _owned(self, room_id: str, person: Identity) -> RoomState:
        state, member = self._mine(room_id, person)
        if member.role != "owner":
            raise HTTPException(403, OWNER_ONLY)
        return state

    def room(self, room_id: str, person: Identity) -> tuple[RoomRecord, MemberRecord]:
        with self._lock:
            state, member = self._mine(room_id, person)
            return state.record.model_copy(deep=True), member.model_copy()

    def role_of(self, room_id: str, member_id: str, sub: str) -> tuple[Role, str] | None:
        """The member's role and name, while they are still in the room with the same account."""
        with self._lock:
            state = self._rooms.get(room_id)
            if state is None:
                return None
            record = state.record
            for member in (record.owner, *record.members):
                if member.id == member_id and member.sub == sub and (member.joined or member.role == "owner"):
                    return member.role, member.name or member.email
            return None

    def present_members(self, room_id: str) -> set[str]:
        """The IDs of the owner and everyone who has joined."""
        with self._lock:
            state = self._rooms.get(room_id)
            if state is None:
                return set()
            record = state.record
            return {record.owner.id, *(member.id for member in record.members if member.joined)}

    @staticmethod
    def listed(record: RoomRecord) -> list[dict]:
        """Everyone in the room, as the owner's Share list shows them (sharing.Member)."""
        return [
            {"id": member.id, "email": member.email, "name": member.name, "role": member.role, "joined": member.joined}
            for member in (record.owner, *record.members)
        ]

    def give_members(self, room_id: str, deliver: Callable[[list[dict]], None]) -> None:
        """Hands over the Share list, before any change made after it is told."""
        with self._lock:
            if state := self._rooms.get(room_id):
                deliver(self.listed(state.record))

    def _tell_members(self, record: RoomRecord) -> None:
        self.listeners.members_changed(record.id, record.owner.id, self.listed(record))

    def _editor(self, room_id: str, person: Identity) -> MemberRecord:
        """The person's place in the room, while they may still save there. Asked again at the moment of writing."""
        with self._lock:
            _, member = self._mine(room_id, person)
            if member.role == "view":
                raise HTTPException(403, VIEW_ONLY)
            return member.model_copy()

    @contextmanager
    def _changing(self) -> Iterator[None]:
        """Holds the lock while the rooms change, and keeps what changed once it is let go."""
        with self._lock:
            yield
        self._flush()

    def _flush(self) -> None:
        pass

    def touch(self, room_id: str) -> None:
        with self._lock:
            if (state := self._rooms.get(room_id)) is not None:
                state.used = time.monotonic()

    def for_person(self, person: Identity) -> list[tuple[RoomRecord, MemberRecord]]:
        """Every room the person is in, their own first."""
        with self._lock:
            found = [
                (state.record.model_copy(deep=True), member.model_copy())
                for state in self._rooms.values()
                if (member := self.member_for(state.record, person)) is not None
            ]
        return sorted(found, key=lambda pair: pair[1].role != "owner")

    # Who may do what.

    def invite(
        self, room_id: str, person: Identity, email: str, role: GivenRole, *, keep: bool = False
    ) -> tuple[RoomRecord, MemberRecord]:
        """Adds someone, or finds them to send their invite again with the role given now. With `keep` they stay with
        the one they have: the list the owner invites from can be older than a change made in another tab."""
        with self._changing():
            state = self._owned(room_id, person)
            record = state.record
            if same_email(email, record.owner.email):
                raise HTTPException(422, "That's your own email.")
            member = next((member for member in record.members if same_email(member.email, email)), None)
            if member is None:
                if len(record.members) >= MEMBERS_PER_ROOM:
                    raise HTTPException(422, f"A game can be shared with up to {MEMBERS_PER_ROOM} people.")
                member = MemberRecord(id=new_id(), email=email, role=role)
                record.members.append(member)
            elif member.role != role and not keep:
                member.role = role
                self.listeners.role_changed(room_id, member.id, role)
            self._persist()
            self._tell_members(record)
            return record.model_copy(deep=True), member.model_copy()

    def change(self, room_id: str, person: Identity, member_id: str, role: GivenRole) -> RoomRecord:
        with self._changing():
            state = self._owned(room_id, person)
            member = self._other(state.record, member_id)
            if member.role != role:
                member.role = role
                self._persist()
                self.listeners.role_changed(room_id, member_id, role)
                self._tell_members(state.record)
            return state.record.model_copy(deep=True)

    def remove(self, room_id: str, person: Identity, member_id: str) -> RoomRecord:
        with self._changing():
            state = self._owned(room_id, person)
            member = self._other(state.record, member_id)
            state.record.members.remove(member)
            self._persist()
            self.listeners.removed(room_id, member_id)
            self._tell_members(state.record)
            return state.record.model_copy(deep=True)

    @staticmethod
    def _other(record: RoomRecord, member_id: str) -> MemberRecord:
        if member_id == record.owner.id:
            raise HTTPException(422, "You shared this game, so you stay in it.")
        member = next((member for member in record.members if member.id == member_id), None)
        if member is None:
            raise HTTPException(404, "This person isn't in the game any more.")
        return member

    def invited(self, token: dict) -> tuple[str, str, GivenRole, bool]:
        """The email, the owner's name and the role of an invite, and whether it was accepted, while its place in the
        room is still there. Reading an invite changes nothing."""
        with self._lock:
            state = self._rooms.get(token["room"])
            if state is None:
                if not self.hosted:
                    raise HTTPException(404, INVITE_GONE)
                # The hosted site restarted since: the signed invite is all there is until someone opens the game.
                return token["email"], token["owner"]["name"], token["role"], False
            member = next((member for member in state.record.members if member.id == token["member"]), None)
            if member is None or member.role == "owner":
                raise HTTPException(404, INVITE_GONE)
            owner = state.record.owner
            return member.email, owner.name or owner.email, member.role, member.joined

    def accept(self, token: dict, person: Identity, place: str = "") -> tuple[RoomRecord, MemberRecord]:
        with self._changing():
            state = self._rooms.get(token["room"]) or self._from_token(token, place)
            record = state.record
            member = next((member for member in record.members if member.id == token["member"]), None)
            if member is None:
                raise HTTPException(404, INVITE_GONE)
            # The link itself is the proof that this person reads that mailbox, or that the owner gave it to them, so an
            # email Auth0 hasn't verified yet is accepted. What is checked is that the signed-in email is the one
            # invited, and from then on the place belongs to this account (its `sub`), not to whoever holds the email.
            # After a restart of the hosted site the owner's list names who had joined but not their accounts, so the
            # first to sign in with that email takes the place again.
            if not same_email(member.email, person.email) or member.sub not in (None, person.sub):
                raise HTTPException(403, "This invite is for another email. Sign in with the email it was sent to.")
            if record.owner.sub == person.sub:
                raise HTTPException(422, "You shared this game, so you are already in it.")
            member.joined, member.sub, member.name = True, person.sub, person.name
            self._joined(person)
            self._persist()
            self._tell_members(record)
            return record.model_copy(deep=True), member.model_copy()

    def _from_token(self, token: dict, place: str) -> RoomState:
        """A room an invite or grant names that this service doesn't know."""
        raise HTTPException(404, INVITE_GONE)

    def _joined(self, person: Identity) -> None:
        pass

    def _persist(self) -> None:
        pass

    # The work.

    def read_work(self, room_id: str, person: Identity, kind: WorkKind) -> tuple[bytes, str]:
        with self._lock:
            state, _ = self._mine(room_id, person)
            game_id = state.record.game_id
        found = self._read(state, game_id, kind)
        if found is None:
            raise HTTPException(404, NOTHING_SAVED)
        return found

    def save_work(
        self,
        room_id: str,
        person: Identity,
        kind: WorkKind,
        document: WorkDocument,
        *,
        if_match: str | None,
        if_none_match: str | None,
    ) -> str:
        member = self._editor(room_id, person)
        with self._lock:
            state, _ = self._mine(room_id, person)
            game_id = state.record.game_id
        if isinstance(document, EvaluationDocument):
            check_snapshot_drawings(document, lambda: self._saved_evaluation(state, game_id))
        # Someone taken out or made a viewer while this was on its way saves nothing.
        allowed = lambda: self._editor(room_id, person)  # noqa: E731
        tag = self._write(
            state, game_id, kind, document, if_match=if_match, if_none_match=if_none_match, allowed=allowed
        )
        self.listeners.work_changed(room_id, kind, tag, member.id)
        return tag

    def _saved_evaluation(self, state: RoomState, game_id: str) -> EvaluationDocument | None:
        found = self._read(state, game_id, "evaluation")
        return parse_evaluation(found[0]) if found else None

    def _read(self, state: RoomState, game_id: str, kind: WorkKind) -> tuple[bytes, str] | None:
        raise NotImplementedError

    def _write(
        self,
        state: RoomState,
        game_id: str,
        kind: WorkKind,
        document: WorkDocument,
        *,
        if_match: str | None,
        if_none_match: str | None,
        allowed: Callable[[], MemberRecord],
    ) -> str:
        """Saves the document when `allowed` still passes at the moment of writing."""
        raise NotImplementedError


INVITE_GONE = "This invite link doesn't work any more. Ask for a new one."


class LocalRooms(Rooms):
    """The coach's service: one room for a game, and its work is the game's saved work."""

    def __init__(self, store: CoachStore, game_exists: Callable[[str], bool]):
        super().__init__(game_exists)
        self.store = store
        self.path = store.root / "rooms.json"
        saved = store.read(self.path, RoomsFile) or RoomsFile()
        self._rooms = {record.id: RoomState(record) for record in saved.rooms}
        self._guests = set(saved.guests)
        # Copies of the rooms waiting to be written, numbered, so an older copy never replaces a newer one on disk.
        self._disk_lock = Lock()
        self._version = 0
        self._written = 0
        self._waiting: tuple[int, RoomsFile] | None = None

    def _persist(self) -> None:
        """Copies the rooms, under the lock. `_flush` writes the copy once the lock is let go."""
        self._version += 1
        rooms = RoomsFile(
            rooms=[state.record.model_copy(deep=True) for state in self._rooms.values()], guests=sorted(self._guests)
        )
        self._waiting = (self._version, rooms)

    def _flush(self) -> None:
        with self._lock:
            waiting, self._waiting = self._waiting, None
        if waiting is None:
            return
        version, rooms = waiting
        with self._disk_lock:
            if version > self._written:
                self.store.save(self.path, rooms)
                self._written = version

    def _joined(self, person: Identity) -> None:
        self._guests.add(person.sub)

    def is_guest(self, person: Identity) -> bool:
        """Whether this account is someone invited here rather than the coach: it came in through an invite, or its
        email has one, also one not accepted yet. The owner of a shared game is never a guest. Everyone else signed in
        here is the coach, as before anything was shared."""
        with self._lock:
            records = [state.record for state in self._rooms.values()]
            if any(record.owner.sub == person.sub for record in records):
                return False
            return person.sub in self._guests or any(
                same_email(member.email, person.email) for record in records for member in record.members
            )

    def guest_games(self, person: Identity) -> frozenset[str] | None:
        """The games someone invited has joined, or None for the coach, who reaches every game."""
        with self._lock:
            if not self.is_guest(person):
                return None
            return frozenset(
                state.record.game_id
                for state in self._rooms.values()
                if self.member_for(state.record, person) is not None
            )

    def for_game(self, game_id: str) -> RoomState | None:
        return next((state for state in self._rooms.values() if state.record.game_id == game_id), None)

    def share(self, person: Identity, game_id: str, **_work) -> tuple[RoomRecord, MemberRecord]:
        """The work is already here, so what the tab sends is not needed."""
        with self._lock:
            state = self.for_game(game_id)
            member = self.member_for(state.record, person) if state else None
            if member is not None:
                return state.record.model_copy(deep=True), member.model_copy()
            if self.is_guest(person):
                raise HTTPException(403, "Only the coach can share a game here.")
            if state is not None:
                raise HTTPException(403, "Someone else already shares this game.")
        if not self.game_exists(game_id):
            raise HTTPException(404, "Game not found.")
        with self._changing():
            if self.for_game(game_id) is not None:
                raise HTTPException(403, "Someone else already shares this game.")
            owner = MemberRecord(
                id=new_id(), email=person.email, name=person.name, role="owner", joined=True, sub=person.sub
            )
            record = RoomRecord(id=new_id(), game_id=game_id, owner=owner)
            self._rooms[record.id] = RoomState(record)
            self._persist()
            return record.model_copy(deep=True), owner.model_copy()

    def restore(self, grant: dict, person: Identity, **_work) -> tuple[RoomRecord, MemberRecord, list[WorkKind]]:
        """Rooms outlive a restart here, so the grant only opens a room the person is still in."""
        with self._lock:
            state = self._rooms.get(grant["room"])
            member = self.member_for(state.record, person) if state else None
            if state is None or member is None or member.id != grant["member"]:
                raise HTTPException(403, GRANT_GONE)
            return state.record.model_copy(deep=True), member.model_copy(), []

    def _read(self, state: RoomState, game_id: str, kind: WorkKind) -> tuple[bytes, str] | None:
        if kind == "evaluation":
            saved = self.store.read_evaluation(game_id)
            # Sent as read, as the older route does: one saved before today's limits still opens.
            return (saved[0].model_dump_json().encode(), saved[1]) if saved else None
        try:
            document, tag = self.store.load_drawings(game_id)
        except HTTPException as error:
            if error.status_code == 404:
                return None
            raise
        return document.model_dump_json().encode(), tag

    def _write(self, state, game_id, kind, document, *, if_match, if_none_match, allowed) -> str:
        return self.store.save(
            self.store.game_dir(game_id) / f"{kind}.json",
            document,
            if_match=if_match,
            if_none_match=if_none_match,
            changed=CHANGED[kind],
            allowed=allowed,
        )


GRANT_GONE = "This shared game can't be opened again. Ask the person who shared it for a new invite."


@dataclass(frozen=True)
class HostedLimits:
    """Enough for a sample site, and far from its 512 MB."""

    rooms: int = 300
    rooms_per_owner: int = 10
    rooms_from_one_place: int = 60
    document_bytes: int = 2_000_000
    bytes_per_owner: int = 12_000_000
    bytes_from_one_place: int = 40_000_000
    total_bytes: int = 150_000_000
    idle_seconds: float = 24 * 60 * 60


FULL = "The sample site can't keep more shared games right now. Try again later."
OWNER_FULL = "The games you share are as big as the sample site can keep. Remove some drawings or snapshots."


class HostedRooms(Rooms):
    """The hosted sample site: rooms in memory, each with its own copy of the work, one for each owner and game."""

    hosted = True

    def __init__(self, game_exists: Callable[[str], bool], limits: HostedLimits | None = None):
        super().__init__(game_exists)
        self.limits = limits or HostedLimits()

    def _sweep(self) -> None:
        """Rooms nobody has used for a day go."""
        present = self.listeners.present()
        cutoff = time.monotonic() - self.limits.idle_seconds
        for room_id, state in list(self._rooms.items()):
            if state.used < cutoff and room_id not in present:
                del self._rooms[room_id]

    def _room_fits(self, owner_sub: str | None, place: str) -> None:
        self._sweep()
        from_here = sum(state.place == place for state in self._rooms.values())
        if len(self._rooms) >= self.limits.rooms or from_here >= self.limits.rooms_from_one_place:
            raise HTTPException(429, FULL)
        if owner_sub is None:
            return
        owned = sum(state.record.owner.sub == owner_sub for state in self._rooms.values())
        if owned >= self.limits.rooms_per_owner:
            raise HTTPException(429, f"You can share up to {self.limits.rooms_per_owner} games on the sample site.")

    def _payload(self, document: WorkDocument) -> bytes:
        payload = document.model_dump_json().encode()
        if len(payload) > self.limits.document_bytes:
            raise HTTPException(413, "This is too big to keep on the sample site. Remove some drawings or snapshots.")
        return payload

    def _put(self, state: RoomState, kind: str, payload: bytes | None) -> None:
        # What makes the work smaller always fits, so someone at a limit can still shorten it.
        if payload and len(payload) > len(state.work.get(kind, b"")):
            self._work_fits(state, kind, payload)
        if payload is None:
            state.work.pop(kind, None)
        else:
            state.work[kind] = payload

    def _work_fits(self, state: RoomState, kind: str, payload: bytes) -> None:
        here = len(payload) + sum(len(other) for name, other in state.work.items() if name != kind)
        others = [
            (room, sum(len(other) for other in room.work.values()))
            for room in self._rooms.values()
            if room is not state
        ]
        owner = state.record.owner.sub
        owned = sum(size for room, size in others if owner is not None and room.record.owner.sub == owner)
        if here + owned > self.limits.bytes_per_owner:
            raise HTTPException(429, OWNER_FULL)
        from_here = sum(size for room, size in others if room.place == state.place)
        if (
            here + from_here > self.limits.bytes_from_one_place
            or here + sum(size for _, size in others) > self.limits.total_bytes
        ):
            raise HTTPException(429, FULL)

    def _payloads(
        self, evaluation: EvaluationDocument | None, drawings: WorkDocument | None
    ) -> dict[str, tuple[bytes, WorkDocument]]:
        """What a tab brings, checked before anything in the room changes."""
        found: dict[str, tuple[bytes, WorkDocument]] = {}
        if evaluation is not None:
            check_snapshot_drawings(evaluation, lambda: None)
            found["evaluation"] = self._payload(evaluation), evaluation
        if drawings is not None:
            found["drawings"] = self._payload(drawings), drawings
        return found

    def _set(self, state: RoomState, kind: str, given: tuple[bytes, WorkDocument] | None, by: str) -> None:
        """Puts this copy in the room, or takes the room's copy away, and tells everyone there."""
        payload, document = given if given else (None, None)
        self._put(state, kind, payload)
        if document is None:
            state.stamps.pop(kind, None)
            state.writers.pop(kind, None)
        else:
            state.stamps[kind] = document.updated_at
            if not state.listed:
                state.writers.setdefault(kind, set()).add(by)
        # An empty ETag when the work was taken away: no page has that version, so each reads it again.
        self.listeners.work_changed(state.record.id, kind, etag_of(payload) if payload else "", by)

    def _offer(self, state: RoomState, kind: str, given: tuple[bytes, WorkDocument], by: str) -> bool:
        """Whether the room takes the copy a tab brings after a restart: while nobody has saved that kind since, the
        newest copy by `updated_at` wins."""
        current = state.work.get(kind)
        if current == given[0]:
            return True
        if kind in state.settled or (current is not None and given[1].updated_at <= state.stamps[kind]):
            return False
        self._set(state, kind, given, by)
        return True

    def share(
        self,
        person: Identity,
        game_id: str,
        evaluation: EvaluationDocument | None = None,
        drawings: WorkDocument | None = None,
        place: str = "",
    ) -> tuple[RoomRecord, MemberRecord]:
        if not self.game_exists(game_id):
            raise HTTPException(404, "Game not found.")
        payloads = self._payloads(evaluation, drawings)
        with self._lock:
            for state in self._rooms.values():
                record = state.record
                if record.owner.sub == person.sub and record.game_id == game_id:
                    state.used = time.monotonic()
                    return record.model_copy(deep=True), record.owner.model_copy()
            self._room_fits(person.sub, place)
            owner = MemberRecord(
                id=new_id(), email=person.email, name=person.name, role="owner", joined=True, sub=person.sub
            )
            state = RoomState(RoomRecord(id=new_id(), game_id=game_id, owner=owner), place=place)
            for kind, given in payloads.items():
                self._set(state, kind, given, owner.id)
            self._rooms[state.record.id] = state
            return state.record.model_copy(deep=True), owner.model_copy()

    def _from_token(self, token: dict, place: str) -> RoomState:
        """After a restart, a room an invite or grant names starts again, empty, until an owner or editor fills it."""
        if not self.game_exists(token["game"]):
            raise HTTPException(404, INVITE_GONE)
        owner = token["owner"]
        mine = token["member"] == owner["id"]
        # A member's note holds only the owner's name and ID. The owner's account is bound when they come back.
        self._room_fits(token["sub"] if mine else None, place)
        record = RoomRecord(
            id=token["room"],
            game_id=token["game"],
            owner=MemberRecord(
                id=owner["id"],
                email=token["email"] if mine else "",
                name=owner.get("name") or None,
                role="owner",
                joined=True,
                sub=token["sub"] if mine else None,
            ),
        )
        if not mine:
            record.members.append(MemberRecord(id=token["member"], email=token["email"], role=token["role"]))
        state = RoomState(record, settled=set(), listed=False, place=place)
        self._rooms[record.id] = state
        return state

    def restore(
        self,
        grant: dict,
        person: Identity,
        *,
        evaluation: EvaluationDocument | None,
        drawings: WorkDocument | None,
        members: list[Member],
        place: str = "",
    ) -> tuple[RoomRecord, MemberRecord, list[WorkKind]]:
        """Owners and editors who come back fill the room with what their tab has: for each kind, the newest copy wins
        until someone saves it. Only the owner's list of people is taken, once; whatever someone it no longer lets edit
        wrote before it arrived is replaced by the owner's copy. Roles come from the room, or from the signed grant,
        never from the body. Also says which kinds the tab brought that the room did not take, so it can merge them."""
        if grant["sub"] != person.sub:
            raise HTTPException(403, GRANT_GONE)
        payloads = self._payloads(evaluation, drawings)
        with self._lock:
            state = self._rooms.get(grant["room"])
            if state is None:
                state = self._from_token(grant, place)
            record = state.record
            if record.game_id != grant["game"]:
                raise HTTPException(403, GRANT_GONE)
            state.used = time.monotonic()
            member = self._by_id(record, grant["member"])
            if member is None and not state.listed and grant["role"] != "owner":
                # Back before the owner: the grant says where they were until the owner's list arrives.
                if len(record.members) >= MEMBERS_PER_ROOM:
                    raise HTTPException(403, GRANT_GONE)
                member = MemberRecord(id=grant["member"], email=person.email, role=grant["role"])
                record.members.append(member)
            if member is None or (member.sub is not None and member.sub != person.sub):
                raise HTTPException(403, GRANT_GONE)
            member.joined, member.sub, member.name = True, person.sub, member.name or person.name
            if member.role == "owner":
                member.email = member.email or person.email
                # Someone invited may have opened it again first, from their computer.
                state.place = place
            replaced: set[str] = set()
            if member.role == "owner" and not state.listed:
                replaced = self._take_list(state, members)
                for kind in replaced:
                    self._set(state, kind, payloads.get(kind), member.id)
            not_taken: list[WorkKind] = []
            if member.role in ("owner", "edit"):
                offered = [kind for kind in KINDS if kind in payloads and kind not in replaced]
                not_taken = [kind for kind in offered if not self._offer(state, kind, payloads[kind], member.id)]
            self._tell_members(record)
            return record.model_copy(deep=True), member.model_copy(), not_taken

    @staticmethod
    def _by_id(record: RoomRecord, member_id: str) -> MemberRecord | None:
        return next((member for member in (record.owner, *record.members) if member.id == member_id), None)

    def _take_list(self, state: RoomState, members: list[Member]) -> set[str]:
        """Takes the owner's list of people, and gives the kinds of work written by someone it no longer lets edit."""
        record = state.record
        kept: dict[str, MemberRecord] = {}
        emails = {email_key(record.owner.email)}
        for given in members:
            if given.role == "owner" or given.id == record.owner.id:
                continue
            email = given.email.strip()
            key = email_key(email)
            if not EMAIL.fullmatch(email) or len(email) > 254 or key in emails or given.id in kept:
                raise HTTPException(422, "The list of people could not be read.")
            emails.add(key)
            earlier = self._by_id(record, given.id)
            kept[given.id] = MemberRecord(
                id=given.id,
                email=email,
                name=(earlier.name if earlier else None) or (given.name or "")[:200] or None,
                role=given.role,
                joined=bool(earlier and earlier.joined) or given.joined,
                sub=earlier.sub if earlier else None,
            )
        if len(kept) > MEMBERS_PER_ROOM:
            raise HTTPException(422, "The list of people could not be read.")
        for earlier in record.members:
            if earlier.id not in kept:
                self.listeners.removed(record.id, earlier.id)
            elif kept[earlier.id].role != earlier.role:
                self.listeners.role_changed(record.id, earlier.id, kept[earlier.id].role)
        record.members = list(kept.values())
        state.listed = True
        editors = {record.owner.id, *(member.id for member in kept.values() if member.role == "edit")}
        written, state.writers = state.writers, {}
        return {kind for kind, writers in written.items() if writers - editors}

    def _read(self, state: RoomState, game_id: str, kind: WorkKind) -> tuple[bytes, str] | None:
        with self._lock:
            payload = state.work.get(kind)
        return (payload, etag_of(payload)) if payload is not None else None

    def _write(self, state, game_id, kind, document, *, if_match, if_none_match, allowed) -> str:
        payload = self._payload(document)
        with self._lock:
            if self._rooms.get(state.record.id) is not state:
                raise HTTPException(404, ROOM_MISSING)
            member = allowed()
            current = state.work.get(kind)
            if (if_match is not None and (current is None or if_match != etag_of(current))) or (
                if_none_match is not None and (if_none_match != "*" or current is not None)
            ):
                raise HTTPException(412, CHANGED[kind])
            self._put(state, kind, payload)
            state.stamps[kind] = document.updated_at
            state.settled.add(kind)
            if not state.listed:
                state.writers.setdefault(kind, set()).add(member.id)
        return etag_of(payload)


class SharedWork:
    """The older `/work` routes on the coach's service, once games are shared (store.WorkAccess).

    Whoever signed in without an invite is the coach, as before. Someone who came in through an invite reaches only the
    games they are in, saves only where they can edit, never changes what is the coach's alone, and keeps their own
    questions to little homie. The coach's questions stay where they always were."""

    def __init__(self, rooms: LocalRooms):
        self.rooms = rooms

    @staticmethod
    def _person(request: Request) -> Identity:
        return signed_in(request)

    def games(self, request: Request) -> frozenset[str] | None:
        return self.rooms.guest_games(self._person(request))

    def _place(self, request: Request, game_id: str) -> tuple[MemberRecord | None, bool]:
        person = self._person(request)
        with self.rooms._lock:
            state = self.rooms.for_game(game_id)
            member = self.rooms.member_for(state.record, person) if state else None
            return (member.model_copy() if member else None), self.rooms.is_guest(person)

    def may_read(self, request: Request, game_id: str) -> None:
        member, guest = self._place(request, game_id)
        if guest and member is None:
            raise HTTPException(403, NO_ACCESS)

    def may_change(self, request: Request, game_id: str) -> None:
        member, guest = self._place(request, game_id)
        if member is not None and member.role == "view":
            raise HTTPException(403, VIEW_ONLY)
        if guest and member is None:
            raise HTTPException(403, NO_ACCESS)

    def may_manage(self, request: Request) -> None:
        if self.rooms.is_guest(self._person(request)):
            raise HTTPException(403, "Only the coach can change this.")

    def questions(self, request: Request, game_id: str) -> Path:
        person = self._person(request)
        folder = self.rooms.store.game_dir(game_id)
        if self.rooms.is_guest(person):
            return folder / "questions" / f"{sha256(person.sub.encode()).hexdigest()}.json"
        return folder / "questions.json"

    def saved(self, request: Request, game_id: str, kind: SavedKind, etag: str) -> None:
        member, _ = self._place(request, game_id)
        with self.rooms._lock:
            state = self.rooms.for_game(game_id)
            room_id = state.record.id if state else None
        if room_id is not None:
            self.rooms.listeners.work_changed(room_id, kind, etag, member.id if member else "coach")
