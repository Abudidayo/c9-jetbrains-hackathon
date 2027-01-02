"""Working on one game together: who is in a shared game, its saved work, and the live connection (DECISIONS D-068).

The shapes here are the contract of docs/LIVE_SHARING.md. The web app's types are generated from them.
"""

from typing import TYPE_CHECKING, Annotated, Literal

from fastapi import APIRouter, FastAPI, Header, Request, Response
from pydantic import BaseModel, ConfigDict, Field, JsonValue, RootModel

from .auth import EmailInput, signed_in
from .models import ErrorResponse
from .store import EvaluationDocument, HeatChoice, RoundNumber, Seconds, StatsPair, UtilityChoice, WorkDocument

if TYPE_CHECKING:
    from .together import Together

type GivenRole = Literal["view", "edit"]
type Role = Literal["owner", "edit", "view"]
type WorkKind = Literal["evaluation", "drawings"]
type MemberId = Annotated[str, Field(min_length=1, max_length=64, description="Stays the same in one shared game.")]
type Token = Annotated[str, Field(min_length=1, max_length=4_000)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Member(BaseModel):
    """Someone on the Share pop-up's list."""

    id: MemberId
    email: str
    name: str | None = Field(description="Null until they accept the invite.")
    role: Role
    joined: bool = Field(description="False while the invite waits to be accepted.")


class Room(BaseModel):
    """A game someone shared, as the signed-in person sees it."""

    id: str
    game_id: str
    role: Role = Field(description="What the signed-in person may do.")
    owner: str = Field(description="The name of the person who shared it.")
    members: list[Member] = Field(description="Everyone in it. Only the owner sees the list; it is empty for others.")
    grant: Token = Field(
        description="A signed note of this person's place in it. The hosted site keeps shared games in memory, so "
        "the web app sends it back to open the game again after a restart."
    )


class RestoredRoom(Room):
    """A shared game opened again after a restart of the hosted site."""

    not_taken: list[WorkKind] = Field(
        description="The work the tab sent that the shared game kept its own copy of instead, because that copy is "
        "newer or someone saved it since the restart. Read it again and merge."
    )


class ShareGame(Strict):
    """Starts sharing a game. The hosted site keeps the coach's work in the tab, so it comes along."""

    game_id: Annotated[str, Field(min_length=1, max_length=200)]
    evaluation: EvaluationDocument | None = None
    drawings: WorkDocument | None = None


class RestoreRoom(Strict):
    """Opens a shared game again after the hosted site restarted."""

    grant: Token
    evaluation: EvaluationDocument | None = None
    drawings: WorkDocument | None = None
    members: list[Member] = Field(default=[], max_length=50, description="The list as the owner last saw it.")


class InviteMember(EmailInput):
    model_config = ConfigDict(extra="forbid")
    role: GivenRole
    keep: bool = Field(default=False, description="True when someone already on the list keeps the access they have.")
    send: bool = Field(default=True, description="False to get the invite's link again without another email.")


class ChangeMember(Strict):
    role: GivenRole


class Invite(BaseModel):
    """An invite that was just made."""

    member: Member
    link: str = Field(description="Opens the invite. Only for the person invited.")
    sent: bool = Field(description="False when no email went out, so the owner passes the link on.")


class InviteToken(Strict):
    token: Token


class InviteDetails(BaseModel):
    """What the invite page shows before signing in."""

    email: str
    owner: str
    role: GivenRole
    joined: bool = Field(
        default=False, description="True once this email has accepted, so the page lets them straight in."
    )


class Ticket(BaseModel):
    """Lets one live connection open, once and within half a minute."""

    ticket: str
    url: str | None = Field(
        description="Where to connect. Null for `/api/live` on the page's own address, as on the coach's computer."
    )


# The live connection: JSON messages over a WebSocket at `/live`. The first message is `hello`.


class LiveZoom(Strict):
    """The part of the map on screen. In game coordinates, as the map can be turned differently for each person."""

    x: float = Field(description="The middle of what is shown, in game coordinates.")
    y: float
    scale: Annotated[float, Field(ge=1, le=20)]


class LiveStats(Strict):
    view: Literal["Duels", "Economy"]
    pair: StatsPair | None


class LiveSpot(Strict):
    """Where someone is in the game. Ask little homie is private, so nothing here says it is open."""

    tab: Literal["Replay", "Utility", "Heatmap", "Stats"]
    round_number: RoundNumber | None
    seconds: Seconds = Field(description="The round's clock when this was sent. It runs on from there while playing.")
    playing: bool
    speed: Annotated[float, Field(gt=0, le=10)]
    evaluation: Literal["closed", "open", "full"]
    utility: UtilityChoice | None = None
    heatmap: HeatChoice | None = None
    stats: LiveStats | None = None
    zoom: LiveZoom | None = Field(default=None, description="Null for the whole map.")
    following: MemberId | None = Field(
        default=None,
        description="Whose page this one follows with take control, so following round in a circle never loops.",
    )


class CursorItem(Strict):
    """The block or row of the panel the pointer is over, so it lands on the same one in a window laid out otherwise."""

    key: str = Field(
        max_length=100,
        pattern=r"^(block:.+|item:\d+(:[0-9a-z]{1,8})?)$",
        description="`block:{id}` for a block of the evaluation, `item:{n}:{list}` for the panel's row n, counted from "
        "0, in the list the letters name, so a page showing another list shows no cursor there.",
    )
    x: Annotated[float, Field(ge=0, le=1, description="0 to 1 across it.")]
    y: Annotated[float, Field(ge=0, le=1, description="0 to 1 down it.")]


class LiveCursor(Strict):
    """Where someone's pointer is. On the map it is in game coordinates, so it points at the same place for everyone."""

    over: Literal["map", "panel", "player", "page"]
    x: float = Field(description="On the map, game coordinates. Elsewhere, 0 to 1 across the part it is over.")
    y: float = Field(
        description="On the map, game coordinates. Over the panel, pixels down its content. Elsewhere, 0 to 1 down."
    )
    item: CursorItem | None = Field(
        default=None,
        description="Over a block or row of the panel, where in it. Without it, as from an older page, x and y say.",
    )


class LivePerson(BaseModel):
    """Someone in the game right now."""

    id: MemberId
    name: str
    role: Role
    colour: Annotated[int, Field(ge=0, le=7, description="Which of the people colours is theirs, for everyone.")]
    spot: LiveSpot | None
    spot_age: Annotated[int, Field(ge=0)] | None = Field(
        description="Milliseconds since the service received their spot, so a page joining during play runs the clock "
        "from then. Null without a spot."
    )
    cursor: LiveCursor | None
    typing: str | None = Field(description="The evaluation block they are writing in.")


class Hello(Strict):
    type: Literal["hello"]
    ticket: str


class MySpot(Strict):
    type: Literal["spot"]
    spot: LiveSpot


class MyCursor(Strict):
    type: Literal["cursor"]
    cursor: LiveCursor | None


class MySketch(Strict):
    """A drawing while it is being made or carried, before it is saved. Editors only."""

    type: Literal["sketch"]
    drawing: dict[str, JsonValue] | None


class MyTyping(Strict):
    """The evaluation block being written in, or null. Editors only."""

    type: Literal["typing"]
    block: Annotated[str, Field(max_length=64)] | None


class Ping(Strict):
    type: Literal["ping"]


class FromPage(RootModel):
    """Every message the web app sends."""

    root: Annotated[Hello | MySpot | MyCursor | MySketch | MyTyping | Ping, Field(discriminator="type")]


class Welcome(BaseModel):
    type: Literal["welcome"]
    you: MemberId
    name: str = Field(description="Your own name as the others see it, so everyone's bubbles have the same letters.")
    role: Role
    people: list[LivePerson] = Field(description="Everyone else who is here.")


class PersonHere(BaseModel):
    """Someone came in, or their name or role changed."""

    type: Literal["person"]
    person: LivePerson


class PersonLeft(BaseModel):
    type: Literal["left"]
    id: MemberId


class PersonSpot(BaseModel):
    type: Literal["spot"]
    id: MemberId
    spot: LiveSpot
    spot_age: Annotated[int, Field(ge=0)] | None = Field(
        default=None,
        description="Milliseconds since the service received this spot: more than none when the person went back to "
        "another tab, whose spot came earlier. Missing from an older service.",
    )


class PersonCursor(BaseModel):
    type: Literal["cursor"]
    id: MemberId
    cursor: LiveCursor | None


class PersonSketch(BaseModel):
    type: Literal["sketch"]
    id: MemberId
    drawing: dict[str, JsonValue] | None


class PersonTyping(BaseModel):
    type: Literal["typing"]
    id: MemberId
    block: str | None


class WorkChanged(BaseModel):
    """Someone saved the evaluation or the drawings. Read them again unless this ETag is already yours."""

    type: Literal["work"]
    kind: WorkKind
    etag: str
    by: MemberId


class RoleChanged(BaseModel):
    type: Literal["role"]
    role: Role


class MembersChanged(BaseModel):
    """The Share list changed: someone was invited, changed, taken out or joined. Only the owner is sent this, when
    their tab connects and after each change, so a list open in another of their tabs stays right."""

    type: Literal["members"]
    members: list[Member] = Field(description="Everyone in the game, as `Room.members`.")


class RoomClosed(BaseModel):
    """You were taken out of the game. The connection closes after this."""

    type: Literal["closed"]


class Pong(BaseModel):
    type: Literal["pong"]


class ToPage(RootModel):
    """Every message the service sends."""

    root: Annotated[
        Welcome
        | PersonHere
        | PersonLeft
        | PersonSpot
        | PersonCursor
        | PersonSketch
        | PersonTyping
        | WorkChanged
        | RoleChanged
        | MembersChanged
        | RoomClosed
        | Pong,
        Field(discriminator="type"),
    ]


def describe_live_messages(app: FastAPI) -> None:
    """Puts the WebSocket's messages in the OpenAPI schema, which has no place for WebSockets, so the web app's types
    come from here like the rest."""

    @app.webhooks.post("live-from-page", operation_id="liveFromPage")
    def from_page(message: FromPage) -> None:
        """Sent by the web app on the live connection."""

    @app.webhooks.post("live-to-page", operation_id="liveToPage")
    def to_page(message: ToPage) -> None:
        """Sent by the service on the live connection."""


def sharing_router(together: Together) -> APIRouter:
    """The routes of docs/LIVE_SHARING.md. What they do is in together.py, rooms.py and live.py."""
    router = APIRouter(tags=["Sharing"])
    missing = {404: {"model": ErrorResponse}}
    refused = {403: {"model": ErrorResponse}, **missing}
    limited = {429: {"model": ErrorResponse}}
    too_big = {413: {"model": ErrorResponse, "description": "More than the hosted sample site keeps"}}
    tagged = {"headers": {"ETag": {"required": True, "schema": {"type": "string"}}}}
    changed = {412: {"model": ErrorResponse, "description": "The saved work changed before this save"}}

    @router.get("/rooms", operation_id="listRooms")
    def list_rooms(request: Request) -> list[Room]:
        """Every shared game the signed-in person is in, their own first."""
        return together.list(request)

    @router.post("/rooms", operation_id="shareGame", responses={**refused, **limited, **too_big})
    def share_game(body: ShareGame, request: Request) -> Room:
        """Shares a game, or returns the signed-in person's share of it when there is one."""
        return together.share(body, request)

    @router.post("/rooms/restore", operation_id="restoreRoom", responses={**refused, **limited, **too_big})
    def restore_room(body: RestoreRoom, request: Request) -> RestoredRoom:
        return together.restore(body, request)

    @router.post("/rooms/{room_id}/members", operation_id="inviteMember", responses={**refused, **limited})
    def invite_member(room_id: str, body: InviteMember, request: Request) -> Invite:
        """Invites someone, or sends their invite again. Owner only."""
        return together.invite(room_id, body.email, body.role, request, keep=body.keep, send=body.send)

    @router.patch("/rooms/{room_id}/members/{member_id}", operation_id="changeMember", responses=refused)
    def change_member(room_id: str, member_id: str, body: ChangeMember, request: Request) -> Room:
        return together.change(room_id, member_id, body.role, request)

    @router.delete("/rooms/{room_id}/members/{member_id}", operation_id="removeMember", responses=refused)
    def remove_member(room_id: str, member_id: str, request: Request) -> Room:
        return together.remove(room_id, member_id, request)

    @router.post("/invites/open", operation_id="openInvite", responses=missing)
    def open_invite(body: InviteToken) -> InviteDetails:
        """Reads an invite. The only route here that needs no session: the token is the proof."""
        return together.open_invite(body.token)

    @router.post("/invites/accept", operation_id="acceptInvite", responses={**refused, **limited})
    def accept_invite(body: InviteToken, request: Request) -> Room:
        """Lets the signed-in person in, when the invite is for their email."""
        return together.accept(body.token, request)

    @router.post("/rooms/{room_id}/ticket", operation_id="getLiveTicket", responses={**missing, **limited})
    def live_ticket(room_id: str, request: Request) -> Ticket:
        return together.ticket(room_id, request)

    def read(room_id: str, kind: WorkKind, request: Request) -> Response:
        payload, tag = together.rooms.read_work(room_id, signed_in(request), kind)
        # Sent as read: an evaluation saved before today's limits opens even when it is over them.
        return Response(payload, media_type="application/json", headers={"ETag": tag})

    def save(room_id, kind, document, request, response, if_match, if_none_match) -> None:
        response.headers["ETag"] = together.rooms.save_work(
            room_id, signed_in(request), kind, document, if_match=if_match, if_none_match=if_none_match
        )

    @router.get(
        "/rooms/{room_id}/evaluation",
        operation_id="getRoomEvaluation",
        responses={**missing, 200: tagged},
        response_model=EvaluationDocument,
    )
    def get_room_evaluation(room_id: str, request: Request) -> Response:
        return read(room_id, "evaluation", request)

    @router.put(
        "/rooms/{room_id}/evaluation",
        operation_id="saveRoomEvaluation",
        status_code=204,
        responses={204: tagged, **refused, **changed, **limited, **too_big},
    )
    def save_room_evaluation(
        room_id: str,
        document: EvaluationDocument,
        request: Request,
        response: Response,
        if_match: Annotated[str | None, Header()] = None,
        if_none_match: Annotated[str | None, Header()] = None,
    ) -> None:
        save(room_id, "evaluation", document, request, response, if_match, if_none_match)

    @router.get(
        "/rooms/{room_id}/drawings",
        operation_id="getRoomDrawings",
        responses={**missing, 200: tagged},
        response_model=WorkDocument,
    )
    def get_room_drawings(room_id: str, request: Request) -> Response:
        return read(room_id, "drawings", request)

    @router.put(
        "/rooms/{room_id}/drawings",
        operation_id="saveRoomDrawings",
        status_code=204,
        responses={204: tagged, **refused, **changed, **limited, **too_big},
    )
    def save_room_drawings(
        room_id: str,
        document: WorkDocument,
        request: Request,
        response: Response,
        if_match: Annotated[str | None, Header()] = None,
        if_none_match: Annotated[str | None, Header()] = None,
    ) -> None:
        save(room_id, "drawings", document, request, response, if_match, if_none_match)

    return router
