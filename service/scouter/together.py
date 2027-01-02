"""What the Share routes do: rooms, grants, invites and their emails, and tickets for the live connection."""

import logging
import os
import re
from dataclasses import dataclass, field
from urllib.parse import urlsplit

from fastapi import HTTPException, Request

from .auth import email_key
from .auth import signed_in as person
from .limits import Daily, Window, client_ip, count_all
from .live import Hub, Tickets
from .mail import Mailer
from .rooms import GRANT_GONE, INVITE_GONE, MemberRecord, RoomRecord, Rooms
from .sharing import GivenRole, Invite, InviteDetails, Member, RestoredRoom, RestoreRoom, Room, ShareGame, Ticket
from .signing import Signer

logger = logging.getLogger("uvicorn.error")
INVITE_SECONDS = 14 * 24 * 60 * 60
GRANT_SECONDS = 30 * 24 * 60 * 60
LOCAL_SITE = re.compile(r"https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?")
DEFAULT_SITE = "http://localhost:5173"


def public_url() -> str | None:
    """`SCOUTER_PUBLIC_URL`, the web app's own address, when it is one."""
    setting = os.environ.get("SCOUTER_PUBLIC_URL", "").strip().rstrip("/")
    if not setting:
        return None
    parts = urlsplit(setting)
    if parts.scheme != "https" and not LOCAL_SITE.fullmatch(setting) or not parts.hostname or parts.path:
        logger.error("SCOUTER_PUBLIC_URL isn't a web address like https://example.com, so it isn't used.")
        return None
    return setting


@dataclass
class Together:
    rooms: Rooms
    signer: Signer
    hub: Hub = field(default_factory=Hub)
    tickets: Tickets = field(default_factory=Tickets)
    mailer: Mailer | None = None
    site: str | None = None
    live_url: str | None = None
    EMAILS_A_DAY = 20
    EMAILS_A_DAY_FROM_ONE_PLACE = 40
    SITE_EMAILS_A_DAY = 250

    def __post_init__(self):
        self.rooms.listeners = self.hub
        # Only emails count: an invite that sends nothing is bounded by the people a game can have.
        self.emails_by_person = Daily(
            self.EMAILS_A_DAY, f"You can send up to {self.EMAILS_A_DAY} invites a day. Try again tomorrow."
        )
        self.emails_to_address = Window(1, 60, "Wait a minute before sending this invite again.")
        # Brevo's free plan sends 300 a day. Each computer has a limit of its own under that, so one person with many
        # accounts can't use up the invites of everyone else.
        self.emails_in_all = (
            Daily(self.SITE_EMAILS_A_DAY, "The sample site has sent all its invites for today. Try again tomorrow.")
            if self.rooms.hosted
            else None
        )
        self.emails_from_one_place = (
            Daily(
                self.EMAILS_A_DAY_FROM_ONE_PLACE,
                "This computer has sent all the invites it can for today. Try again tomorrow.",
            )
            if self.rooms.hosted
            else None
        )
        self.ticket_rate = Window(30, 60, "Too many tries to connect. Wait a minute.")

    # What the web app is given.

    def _owner_part(self, record: RoomRecord) -> dict:
        # Only what a member may see of the owner: their name, and the ID that finds them again.
        return {"id": record.owner.id, "name": record.owner.name or ""}

    def _signed_place(self, record: RoomRecord, member: MemberRecord) -> dict:
        place = {"room": record.id, "member": member.id, "email": member.email, "role": member.role}
        if self.rooms.hosted:
            # Only the hosted site starts a room again from a note, and its games are the invented sample. The coach's
            # game IDs never leave the machine in a link or an email.
            place |= {"game": record.game_id, "owner": self._owner_part(record)}
        return place

    def view(self, record: RoomRecord, member: MemberRecord) -> Room:
        owner = record.owner
        members = (
            [
                Member(id=other.id, email=other.email, name=other.name, role=other.role, joined=other.joined)
                for other in (owner, *record.members)
            ]
            if member.role == "owner"
            else []
        )
        grant = self.signer.sign("grant", {**self._signed_place(record, member), "sub": member.sub}, GRANT_SECONDS)
        return Room(
            id=record.id,
            game_id=record.game_id,
            role=member.role,
            owner=owner.name or owner.email,
            members=members,
            grant=grant,
        )

    # The routes.

    def list(self, request: Request) -> list[Room]:
        return [self.view(*pair) for pair in self.rooms.for_person(person(request))]

    def share(self, body: ShareGame, request: Request) -> Room:
        return self.view(
            *self.rooms.share(
                person(request),
                body.game_id,
                evaluation=body.evaluation,
                drawings=body.drawings,
                place=client_ip(request),
            )
        )

    def restore(self, body: RestoreRoom, request: Request) -> RestoredRoom:
        grant = self.signer.read("grant", body.grant)
        if grant is None or not self._well_formed(grant):
            raise HTTPException(403, GRANT_GONE)
        record, member, not_taken = self.rooms.restore(
            grant,
            person(request),
            evaluation=body.evaluation,
            drawings=body.drawings,
            members=body.members,
            place=client_ip(request),
        )
        return RestoredRoom(**dict(self.view(record, member)), not_taken=not_taken)

    def _well_formed(self, note: dict) -> bool:
        keys = ("room", "member", "email", "role")
        if not all(isinstance(note.get(key), str) and note[key] for key in keys):
            return False
        if note["role"] not in ("owner", "edit", "view"):
            return False
        if self.rooms.hosted:
            owner = note.get("owner")
            return isinstance(note.get("game"), str) and isinstance(owner, dict) and isinstance(owner.get("id"), str)
        return True

    def _site(self, request: Request) -> str:
        if self.site:
            return self.site
        origin = request.headers.get("origin", "")
        return origin if LOCAL_SITE.fullmatch(origin) else DEFAULT_SITE

    def invite(
        self, room_id: str, email: str, role: GivenRole, request: Request, *, keep: bool = False, send: bool = True
    ) -> Invite:
        inviter = person(request)
        limits = []
        mailer = self.mailer if send else None
        if mailer is not None:
            limits = [(self.emails_by_person, inviter.sub), (self.emails_to_address, email_key(email) or email)]
            if self.emails_from_one_place is not None:
                limits.append((self.emails_from_one_place, client_ip(request)))
            if self.emails_in_all is not None:
                limits.append((self.emails_in_all, ""))
            for limit, key in limits:
                limit.check(key)
        record, member = self.rooms.invite(room_id, inviter, email, role, keep=keep)
        token = self.signer.sign("invite", self._signed_place(record, member), INVITE_SECONDS)
        link = f"{self._site(request)}/invite#{token}"
        count_all(limits)
        sent = mailer.send_invite(member.email, inviter.name, link) if mailer is not None else False
        listed = Member(id=member.id, email=member.email, name=member.name, role=member.role, joined=member.joined)
        return Invite(member=listed, link=link, sent=sent)

    def change(self, room_id: str, member_id: str, role: GivenRole, request: Request) -> Room:
        me = person(request)
        record = self.rooms.change(room_id, me, member_id, role)
        return self.view(record, record.owner)

    def remove(self, room_id: str, member_id: str, request: Request) -> Room:
        me = person(request)
        record = self.rooms.remove(room_id, me, member_id)
        return self.view(record, record.owner)

    def _invite(self, token: str) -> dict:
        note = self.signer.read("invite", token)
        if note is None or not self._well_formed(note) or note["role"] == "owner":
            raise HTTPException(404, INVITE_GONE)
        return note

    def open_invite(self, token: str) -> InviteDetails:
        email, owner, role, joined = self.rooms.invited(self._invite(token))
        return InviteDetails(email=email, owner=owner, role=role, joined=joined)

    def accept(self, token: str, request: Request) -> Room:
        return self.view(*self.rooms.accept(self._invite(token), person(request), client_ip(request)))

    def ticket(self, room_id: str, request: Request) -> Ticket:
        me = person(request)
        _, member = self.rooms.room(room_id, me)
        self.ticket_rate.count(me.sub)
        return Ticket(ticket=self.tickets.issue(room_id, member.id, me.sub), url=self.live_url)
