"""Working on a game together on the hosted sample site: rooms in memory, restarts, sign-in, invites and their emails.
Invented people and work only, and a stand-in for Brevo."""

import asyncio
import base64
import json
import logging

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sharing_helpers import (
    ANALYST,
    ASSISTANT,
    COACH,
    GAME,
    HOST,
    PASSWORD,
    STRANGER,
    People,
    browser,
    drawings,
    evaluation,
    fake_brevo,
    hosted_app,
    payload_of,
    share_and_join,
    token_of,
)

from scouter.ask_turns import JudgeTurns
from scouter.auth import (
    COOKIE,
    RESERVED_EMAIL,
    TOO_MANY_ACCOUNTS,
    TOO_MANY_RESETS,
    TOO_MANY_RESETS_TODAY,
    same_email,
)
from scouter.auth0 import Identity
from scouter.limits import BodyLimit, Window
from scouter.rooms import GRANT_GONE, VIEW_ONLY, HostedLimits, HostedRooms, Listeners
from scouter.signing import Signer
from scouter.store import CONTENT_ITEMS, WorkDocument
from scouter.together import Together

SECRET = "an invented secret that is long enough to sign with"
SITE = "https://scouter.example.test"


@pytest.fixture
def lasting(monkeypatch):
    """A hosted site whose notes outlive a restart."""
    monkeypatch.setenv("SCOUTER_SECRET", SECRET)


def people(app):
    return browser(app, COACH), browser(app, ASSISTANT)


def restart(*clients, app=None):
    """The same browsers, cookies and all, on a new copy of the service."""
    app = app or hosted_app()
    moved = []
    for client in clients:
        again = TestClient(app, base_url=HOST, headers=dict(client.headers))
        again.cookies.update(client.cookies)
        moved.append(again)
    return moved


def test_a_room_keeps_its_own_copy_of_the_work():
    app = hosted_app()
    coach, assistant = people(app)
    room, joined = share_and_join(coach, assistant, ASSISTANT, evaluation=evaluation("From the tab."))
    read = assistant.get(f"/rooms/{room['id']}/evaluation")
    assert read.status_code == 200 and read.json()["content"]["blocks"][0]["text"] == "From the tab."
    assert assistant.get(f"/rooms/{room['id']}/drawings").status_code == 404
    tag = read.headers["etag"]
    saved = assistant.put(f"/rooms/{room['id']}/evaluation", json=evaluation("Changed."), headers={"If-Match": tag})
    assert saved.status_code == 204
    stale = coach.put(f"/rooms/{room['id']}/evaluation", json=evaluation("Mine."), headers={"If-Match": tag})
    assert stale.status_code == 412
    first = coach.put(f"/rooms/{room['id']}/drawings", json=drawings(), headers={"If-None-Match": "*"})
    assert first.status_code == 204
    assert (
        coach.put(f"/rooms/{room['id']}/drawings", json=drawings(), headers={"If-None-Match": "*"}).status_code == 412
    )
    # Nothing here is the coach's own service: there is no /work on the hosted site.
    assert coach.get(f"/work/games/{GAME}/evaluation").status_code == 404
    # One room for each owner and game; someone else's share of the same game is separate.
    assert coach.post("/rooms", json={"game_id": GAME}).json()["id"] == room["id"]
    analyst = browser(app, ANALYST)
    theirs = analyst.post("/rooms", json={"game_id": GAME}).json()
    assert theirs["id"] != room["id"]
    assert analyst.get(f"/rooms/{theirs['id']}/evaluation").status_code == 404
    assert [listed["role"] for listed in assistant.get("/rooms").json()] == ["edit"]


def test_roles_on_every_route():
    app = hosted_app()
    coach, viewer = people(app)
    room, _ = share_and_join(coach, viewer, ASSISTANT, role="view", drawings=drawings())
    assert viewer.get(f"/rooms/{room['id']}/drawings").status_code == 200
    for kind, document in (("evaluation", evaluation()), ("drawings", drawings())):
        response = viewer.put(f"/rooms/{room['id']}/{kind}", json=document)
        assert (response.status_code, response.json()) == (403, {"detail": "You can only view this game."})
    member_id = coach.get("/rooms").json()[0]["members"][1]["id"]
    assert viewer.post(f"/rooms/{room['id']}/members", json={"email": ANALYST, "role": "edit"}).status_code == 403
    assert viewer.patch(f"/rooms/{room['id']}/members/{member_id}", json={"role": "edit"}).status_code == 403
    assert viewer.delete(f"/rooms/{room['id']}/members/{member_id}").status_code == 403
    assert viewer.post(f"/rooms/{room['id']}/ticket").status_code == 200
    # The owner's list is for the owner alone.
    assert viewer.get("/rooms").json()[0]["members"] == []


def test_signed_sessions_outlive_a_restart_and_sign_out_at_once(lasting):
    coach = browser(hosted_app(), COACH)
    cookie = coach.cookies.get(COOKIE)
    assert payload_of(cookie)["kind"] == "session" and PASSWORD not in json.dumps(payload_of(cookie))
    [again] = restart(coach)
    assert again.get("/auth/session").json() == {"name": "Practice Coach", "email": COACH, "guest": False}
    copy = TestClient(again.app, base_url=HOST)
    copy.cookies.set(COOKIE, cookie)
    assert again.post("/auth/sign-out").status_code == 204
    assert copy.get("/auth/session").status_code == 401
    # A session is no grant, and a grant is no session.
    room = browser(again.app, COACH).post("/rooms", json={"game_id": GAME}).json()
    assert browser(again.app, COACH).post("/rooms/restore", json={"grant": cookie}).status_code == 403
    forged = TestClient(again.app, base_url=HOST)
    forged.cookies.set(COOKIE, room["grant"])
    assert forged.get("/auth/session").status_code == 401


def test_without_a_secret_sessions_end_with_the_service():
    coach = browser(hosted_app(), COACH)
    [again] = restart(coach)
    assert again.get("/auth/session").status_code == 401


def test_a_short_secret_is_not_used(monkeypatch, caplog):
    monkeypatch.setenv("SCOUTER_SECRET", "short")
    coach = browser(hosted_app(), COACH)
    [again] = restart(coach)
    assert again.get("/auth/session").status_code == 401
    assert "SCOUTER_SECRET is too short" in caplog.text


def test_restore_after_a_restart(lasting):
    app = hosted_app()
    coach, assistant = people(app)
    analyst = browser(app, ANALYST)
    room, editor_room = share_and_join(coach, assistant, ASSISTANT, evaluation=evaluation("Before."))
    invite = coach.post(f"/rooms/{room['id']}/members", json={"email": ANALYST, "role": "view"}).json()
    viewer_room = analyst.post("/invites/accept", json={"token": token_of(invite["link"])}).json()
    owner_room = coach.get("/rooms").json()[0]

    coach, assistant, analyst = restart(coach, assistant, analyst)
    assert coach.get(f"/rooms/{room['id']}/evaluation").status_code == 404
    # A viewer back first can't fill the room.
    back = analyst.post("/rooms/restore", json={"grant": viewer_room["grant"], "evaluation": evaluation("Viewer's.")})
    assert back.status_code == 200 and back.json()["role"] == "view"
    assert analyst.get(f"/rooms/{room['id']}/evaluation").status_code == 404
    # The first editor back fills it.
    filled = assistant.post(
        "/rooms/restore", json={"grant": editor_room["grant"], "evaluation": evaluation("Editor's.")}
    )
    assert filled.status_code == 200 and filled.json()["role"] == "edit"
    # Later ones, the owner too, don't overwrite it; the owner's list of people is taken.
    later = coach.post(
        "/rooms/restore",
        json={"grant": owner_room["grant"], "evaluation": evaluation("Owner's."), "members": owner_room["members"]},
    )
    assert later.status_code == 200
    assert later.json()["owner"] == "Practice Coach" and later.json()["role"] == "owner"
    assert [member["email"] for member in later.json()["members"]] == [COACH, ASSISTANT, ANALYST]
    text = coach.get(f"/rooms/{room['id']}/evaluation").json()["content"]["blocks"][0]["text"]
    assert text == "Editor's."
    again = assistant.post("/rooms/restore", json={"grant": editor_room["grant"], "evaluation": evaluation("Late.")})
    assert again.status_code == 200
    assert coach.get(f"/rooms/{room['id']}/evaluation").json()["content"]["blocks"][0]["text"] == "Editor's."
    # Saving works again, with the same rules.
    assert analyst.put(f"/rooms/{room['id']}/evaluation", json=evaluation()).status_code == 403
    assert coach.put(f"/rooms/{room['id']}/drawings", json=drawings()).status_code == 204


def test_the_owners_list_decides_who_comes_back(lasting):
    app = hosted_app()
    coach, assistant = people(app)
    room, joined = share_and_join(coach, assistant, ASSISTANT)
    owner_room = coach.get("/rooms").json()[0]
    coach.delete(f"/rooms/{room['id']}/members/{owner_room['members'][1]['id']}")
    after = coach.get("/rooms").json()[0]

    coach, assistant = restart(coach, assistant)
    assert coach.post("/rooms/restore", json={"grant": after["grant"], "members": after["members"]}).status_code == 200
    refused = assistant.post("/rooms/restore", json={"grant": joined["grant"]})
    assert (refused.status_code, refused.json()) == (403, {"detail": GRANT_GONE})

    # Back before the owner, a removed person gets in on their grant, until the owner's list arrives.
    coach, assistant = restart(coach, assistant)
    assert assistant.post("/rooms/restore", json={"grant": joined["grant"]}).status_code == 200
    assert coach.post("/rooms/restore", json={"grant": after["grant"], "members": after["members"]}).status_code == 200
    assert assistant.get(f"/rooms/{room['id']}/drawings").status_code == 404
    assert assistant.post("/rooms/restore", json={"grant": joined["grant"]}).status_code == 403
    assert assistant.get("/rooms").json() == []


def test_a_grant_never_raises_its_own_role(lasting):
    app = hosted_app()
    coach, viewer = people(app)
    room, viewer_room = share_and_join(coach, viewer, ASSISTANT, role="view")
    grant = viewer_room["grant"]
    payload = payload_of(grant)
    assert payload["role"] == "view" and "sub" not in payload["owner"] and "email" not in payload["owner"]
    [viewer] = restart(viewer)
    # Changed to say "edit": the signature no longer fits.
    body = json.dumps({**payload, "role": "edit"}, separators=(",", ":")).encode()
    forged = base64.urlsafe_b64encode(body).rstrip(b"=").decode() + "." + grant.split(".")[1]
    assert viewer.post("/rooms/restore", json={"grant": forged}).status_code == 403
    # Signed with another secret.
    other = Signer(b"another invented secret that is long enough").sign("grant", {**payload, "role": "edit"}, 60)
    assert viewer.post("/rooms/restore", json={"grant": other}).status_code == 403
    # The body can't carry a role.
    extra = viewer.post("/rooms/restore", json={"grant": grant, "role": "edit"})
    assert extra.status_code == 422 and grant not in extra.text
    # Someone else's grant is no use to them.
    stranger = browser(viewer.app, STRANGER)
    assert stranger.post("/rooms/restore", json={"grant": grant}).status_code == 403
    back = viewer.post("/rooms/restore", json={"grant": grant, "evaluation": evaluation("Viewer's.")})
    assert back.json()["role"] == "view"
    assert viewer.put(f"/rooms/{room['id']}/evaluation", json=evaluation()).status_code == 403


def test_an_invite_opens_after_a_restart(lasting):
    app = hosted_app()
    coach, assistant = people(app)
    room = coach.post("/rooms", json={"game_id": GAME, "drawings": drawings()}).json()
    invite = coach.post(f"/rooms/{room['id']}/members", json={"email": ASSISTANT, "role": "edit"}).json()
    token = token_of(invite["link"])
    listed = coach.get("/rooms").json()[0]["members"]
    coach, assistant = restart(coach, assistant)
    signed_out = TestClient(coach.app, base_url=HOST)
    assert signed_out.post("/invites/open", json={"token": token}).json() == {
        "email": ASSISTANT,
        "owner": "Practice Coach",
        "role": "edit",
        "joined": False,
    }
    joined = assistant.post("/invites/accept", json={"token": token})
    assert joined.status_code == 200 and joined.json()["role"] == "edit"
    # The room started again empty; the owner's tab fills it.
    back = coach.post("/rooms/restore", json={"grant": room["grant"], "drawings": drawings("again"), "members": listed})
    assert back.status_code == 200
    assert [member["joined"] for member in back.json()["members"]] == [True, True]
    assert assistant.get(f"/rooms/{room['id']}/drawings").json()["content"] == {"lines": ["again"]}


def invented(number: int) -> Identity:
    return Identity(sub=f"invented|{number}", name="Invented", email=f"person{number}@example.test")


def test_limits_keep_the_sample_site_small():
    coach = browser(hosted_app(), COACH)
    assert coach.post("/rooms", json={"game_id": "no-such-game"}).status_code == 404
    big = evaluation(blocks=[{"id": f"b{n}", "kind": "text", "text": "x" * 20_000} for n in range(120)])
    assert coach.post("/rooms", json={"game_id": GAME, "evaluation": big}).status_code == 413

    limits = HostedLimits(rooms=3, rooms_per_owner=2, document_bytes=2_000, total_bytes=5_000)
    rooms = HostedRooms(lambda game_id: True, limits)
    one, two, three = invented(1), invented(2), invented(3)
    first, _ = rooms.share(one, "a")
    second, _ = rooms.share(one, "b")
    with pytest.raises(HTTPException) as owner_full:
        rooms.share(one, "c")
    assert owner_full.value.status_code == 429
    third, _ = rooms.share(two, "a")
    with pytest.raises(HTTPException) as site_full:
        rooms.share(three, "a")
    assert site_full.value.status_code == 429

    def save(room, person, size):
        document = WorkDocument.model_validate(drawings("x" * size))
        return rooms.save_work(room.id, person, "drawings", document, if_match=None, if_none_match=None)

    with pytest.raises(HTTPException) as document:
        save(first, one, 3_000)
    assert document.value.status_code == 413
    save(first, one, 1_700)
    save(second, one, 1_700)
    with pytest.raises(HTTPException) as memory:
        save(third, two, 1_700)
    assert memory.value.status_code == 429
    save(first, one, 100)  # A smaller save makes room.
    save(third, two, 1_700)


def test_one_person_or_one_computer_never_fills_the_sample_site():
    limits = HostedLimits(bytes_per_owner=4_000, bytes_from_one_place=6_000, rooms_from_one_place=3)
    rooms = HostedRooms(lambda game_id: True, limits)
    one, two, three, far = (invented(n) for n in range(1, 5))

    def work(size: int) -> WorkDocument:
        return WorkDocument.model_validate(drawings("x" * size))

    def save(room, person, size):
        return rooms.save_work(room.id, person, "drawings", work(size), if_match=None, if_none_match=None)

    first, _ = rooms.share(one, "a", drawings=work(3_000), place="here")
    # One person's games together.
    with pytest.raises(HTTPException) as theirs:
        rooms.share(one, "b", drawings=work(3_000), place="here")
    assert theirs.value.status_code == 429 and "The games you share" in theirs.value.detail
    # One computer's, whoever signs in there. What was refused left nothing behind.
    second, _ = rooms.share(two, "a", drawings=work(2_000), place="here")
    with pytest.raises(HTTPException) as here:
        save(second, two, 3_500)
    assert here.value.status_code == 429 and "can't keep more" in here.value.detail
    save(first, one, 100)
    save(second, two, 3_500)
    # Another computer has room of its own.
    rooms.share(far, "a", drawings=work(3_000), place="there")
    rooms.share(three, "a", place="here")
    with pytest.raises(HTTPException) as many:
        rooms.share(three, "b", place="here")
    assert many.value.status_code == 429
    rooms.share(far, "b", place="there")


def test_someone_who_had_joined_gets_back_in_with_their_invite_after_a_restart(lasting):
    app = hosted_app()
    coach, assistant = people(app)
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    invite = coach.post(f"/rooms/{room['id']}/members", json={"email": ASSISTANT, "role": "edit"}).json()
    token = {"token": token_of(invite["link"])}
    assert assistant.post("/invites/accept", json=token).status_code == 200
    owner = coach.get("/rooms").json()[0]

    # The owner is back first, and the person invited has only the link, as on another computer.
    coach, assistant = restart(coach, assistant)
    back = coach.post("/rooms/restore", json={"grant": owner["grant"], "members": owner["members"]})
    assert back.status_code == 200 and back.json()["members"][1]["joined"]
    assert assistant.post("/invites/accept", json=token).status_code == 200
    assert assistant.get("/rooms").json()[0]["role"] == "edit"
    # The place is theirs again, and only theirs.
    assert browser(coach.app, ANALYST).post("/invites/accept", json=token).status_code == 403


def test_idle_rooms_go():
    rooms = HostedRooms(lambda game_id: True, HostedLimits(idle_seconds=-1))
    owner = invented(1)
    first, _ = rooms.share(owner, "a")
    rooms.share(owner, "b")
    assert [record.game_id for record, _ in rooms.for_person(owner)] == ["b"]
    assert first.id not in {record.id for record, _ in rooms.for_person(owner)}


def test_sign_up_on_the_hosted_site_is_limited():
    provider = People()
    app = hosted_app(auth0=provider)
    client = browser(app)
    details = {"password": PASSWORD, "team": "Invented"}
    for number in range(10):
        response = client.post("/auth/create-account", json={**details, "email": f"new{number}@example.test"})
        assert response.status_code == 200, response.text
    refused = client.post("/auth/create-account", json={**details, "email": "one.more@example.test"})
    assert (refused.status_code, refused.json()) == (429, {"detail": TOO_MANY_ACCOUNTS})
    assert len(provider.created) == 10
    assert client.post("/auth/forgot-password", json={"email": COACH}).status_code == 200


def test_password_resets_say_how_long_to_wait(monkeypatch):
    now = [0.0]
    monkeypatch.setattr("scouter.auth.Window", lambda *limit: Window(*limit, clock=lambda: now[0]))
    client = browser(hosted_app(auth0=People()))

    def resets(count: int):
        answers = [client.post("/auth/forgot-password", json={"email": COACH}) for _ in range(count)]
        return [(answer.status_code, answer.json().get("detail")) for answer in answers]

    for start in (0, 601, 1202):
        now[0] = start
        assert resets(10) == [(200, None)] * 10
    assert resets(1) == [(429, TOO_MANY_RESETS)]
    now[0] = 1803
    assert resets(1) == [(429, TOO_MANY_RESETS_TODAY)]
    now[0] = 86_401
    assert resets(1) == [(200, None)]


ON_RENDER = "https://scouter-api.example.test"


def from_computer(app, address: str, **headers) -> TestClient:
    """A browser on its own computer, as Render's Cloudflare tells the service."""
    return TestClient(app, base_url=ON_RENDER, headers={"cf-connecting-ip": address, **headers})


def test_each_computer_has_its_own_sign_up_limit(monkeypatch):
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "scouter-api.example.test")
    provider = People()
    app = hosted_app(auth0=provider)
    details = {"password": PASSWORD, "team": "Invented"}
    stranger = from_computer(app, "203.0.113.7")
    for number in range(10):
        # Saying it is someone else in X-Forwarded-For changes nothing: only Cloudflare's header counts.
        spoofed = {"x-forwarded-for": f"198.51.100.{number}"}
        made = stranger.post(
            "/auth/create-account", json={**details, "email": f"x{number}@example.test"}, headers=spoofed
        )
        assert made.status_code == 200, made.text
    assert stranger.post("/auth/create-account", json={**details, "email": "y@example.test"}).status_code == 429
    # The person invited, on another computer, still gets in.
    invited = from_computer(app, "198.51.100.20").post("/auth/create-account", json={**details, "email": ASSISTANT})
    assert invited.status_code == 200
    # Password resets likewise.
    for _ in range(10):
        assert stranger.post("/auth/forgot-password", json={"email": COACH}).status_code == 200
    assert stranger.post("/auth/forgot-password", json={"email": COACH}).status_code == 429
    assert from_computer(app, "198.51.100.20").post("/auth/forgot-password", json={"email": COACH}).status_code == 200


def test_the_whole_site_still_has_a_ceiling(monkeypatch):
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "scouter-api.example.test")
    app = hosted_app()
    details = {"password": PASSWORD, "team": "Invented"}
    answers = [
        from_computer(app, f"203.0.113.{number}").post(
            "/auth/create-account", json={**details, "email": f"new{number}@example.test"}
        )
        for number in range(51)
    ]
    assert [answer.status_code for answer in answers] == [200] * 50 + [429]


def test_off_render_nobody_chooses_their_own_address():
    app = hosted_app()
    details = {"password": PASSWORD, "team": "Invented"}
    for number in range(11):
        client = TestClient(app, base_url=HOST, headers={"cf-connecting-ip": f"203.0.113.{number}"})
        answer = client.post("/auth/create-account", json={**details, "email": f"new{number}@example.test"})
    assert answer.status_code == 429


def test_emails_are_compared_in_plain_ascii(monkeypatch):
    # ß folds to ss, so casefold() would let a look-alike address pass as a judge's or an invitee's.
    assert not same_email("aßistant@example.test", ASSISTANT)
    assert same_email(" Assistant@Example.TEST ", ASSISTANT)
    judges = JudgeTurns(frozenset({ASSISTANT}))
    with pytest.raises(HTTPException) as refused:
        judges.count("aßistant@example.test")
    assert refused.value.status_code == 403
    judges.count(ASSISTANT.upper())
    app = hosted_app()
    coach = browser(app, COACH)
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    for email in ("aßistant@example.test", "assistant@exämple.test"):
        assert coach.post(f"/rooms/{room['id']}/members", json={"email": email, "role": "edit"}).status_code == 422
        signing_in = browser(app).post("/auth/sign-in", json={"email": email, "password": PASSWORD})
        assert (signing_in.status_code, signing_in.json()) == (422, {"detail": "Enter a valid email address."})


def test_no_account_is_made_for_a_judges_email(monkeypatch):
    monkeypatch.setenv("SCOUTER_ASK_EMAILS", f"{ANALYST}, judge.two@example.test")
    provider = People()
    app = hosted_app(auth0=provider)
    details = {"password": PASSWORD, "team": "Invented"}
    for email in (ANALYST.upper(), "judge.two@example.test"):
        refused = browser(app).post("/auth/create-account", json={**details, "email": email})
        assert (refused.status_code, refused.json()) == (403, {"detail": RESERVED_EMAIL})
    assert provider.created == []
    # The judges still sign in, and everyone else can still make an account.
    assert browser(app).post("/auth/sign-in", json={"email": ANALYST, "password": PASSWORD}).status_code == 200
    assert browser(app).post("/auth/create-account", json={**details, "email": ASSISTANT}).status_code == 200


def test_the_ticket_says_where_to_connect(monkeypatch):
    app = hosted_app()
    coach = browser(app, COACH)
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    assert coach.post(f"/rooms/{room['id']}/ticket").json()["url"] is None
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "scouter-api.example.test")
    on_render = TestClient(hosted_app(), base_url="https://scouter-api.example.test")
    on_render.post("/auth/sign-in", json={"email": COACH, "password": PASSWORD})
    room = on_render.post("/rooms", json={"game_id": GAME}).json()
    ticket = on_render.post(f"/rooms/{room['id']}/ticket").json()
    assert ticket["url"] == "wss://scouter-api.example.test/live"


@pytest.fixture
def mail(monkeypatch):
    with fake_brevo() as brevo:
        monkeypatch.setattr("scouter.mail.BREVO_URL", brevo.url)
        monkeypatch.setenv("BREVO_API_KEY", "invented-brevo-key")
        monkeypatch.setenv("SCOUTER_MAIL_FROM", "Team Scouter <invites@example.test>")
        monkeypatch.setenv("SCOUTER_PUBLIC_URL", SITE)
        yield brevo


def test_an_invite_email(mail, caplog):
    caplog.set_level(logging.DEBUG)
    app = hosted_app(auth0=NamedPeople())
    coach = browser(app, COACH)
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    invite = coach.post(f"/rooms/{room['id']}/members", json={"email": ASSISTANT, "role": "edit"}).json()
    assert invite["sent"] is True
    assert invite["link"].startswith(f"{SITE}/invite#")
    [sent] = mail.requests
    assert sent["path"] == "/v3/smtp/email"
    assert {key.lower(): value for key, value in sent["headers"].items()}["api-key"] == "invented-brevo-key"
    body = sent["body"]
    assert body["sender"] == {"name": "Team Scouter", "email": "invites@example.test"}
    assert body["to"] == [{"email": ASSISTANT}]
    # The subject is plain text; in the HTML everything is escaped.
    assert body["subject"] == "Coach <b>& Co invited you to a game in Team Scouter"
    assert "Coach &lt;b&gt;&amp; Co invited you" in body["htmlContent"]
    assert "<b>" not in body["htmlContent"].replace("<body", "")
    assert body["htmlContent"].count("<a ") == 1 and invite["link"] in body["textContent"]
    for secret in ("Ascent", "practice", GAME):
        assert secret not in body["htmlContent"] + body["textContent"] + body["subject"]
    # Nothing in the log gives away an address, a token or a key.
    for text in (ASSISTANT, COACH, token_of(invite["link"]), "invented-brevo-key"):
        assert text not in caplog.text


def test_the_link_comes_again_without_another_email(mail):
    app = hosted_app()
    coach = browser(app, COACH)
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    members = f"/rooms/{room['id']}/members"
    first = coach.post(members, json={"email": ASSISTANT, "role": "edit"}).json()
    # Straight after: an email to the same address would have to wait a minute, a link does not.
    again = coach.post(members, json={"email": ASSISTANT, "role": "edit", "send": False})
    assert again.status_code == 200
    assert again.json()["sent"] is False and again.json()["member"] == first["member"]
    assert browser(app).post("/invites/open", json={"token": token_of(again.json()["link"])}).status_code == 200
    assert len(mail.requests) == 1


class NamedPeople(People):
    def sign_in(self, email, password):
        identity = super().sign_in(email, password)
        return identity.model_copy(update={"name": "Coach <b>& Co"}) if email == COACH else identity


def test_when_the_email_fails_the_invite_stays(mail, caplog):
    mail.status = 401
    app = hosted_app()
    coach = browser(app, COACH)
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    invite = coach.post(f"/rooms/{room['id']}/members", json={"email": ASSISTANT, "role": "view"}).json()
    assert invite["sent"] is False and invite["link"]
    assert coach.get("/rooms").json()[0]["members"][1]["email"] == ASSISTANT
    assert "answered 401" in caplog.text and ASSISTANT not in caplog.text


def test_a_slow_mail_service_holds_nothing_up(mail, monkeypatch):
    monkeypatch.setattr("scouter.mail.WAIT_SECONDS", 0.2)
    mail.delay = 1
    app = hosted_app()
    coach = browser(app, COACH)
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    invite = coach.post(f"/rooms/{room['id']}/members", json={"email": ASSISTANT, "role": "view"})
    assert invite.status_code == 200 and invite.json()["sent"] is False


def test_without_mail_settings_nothing_is_sent(monkeypatch):
    with fake_brevo() as brevo:
        monkeypatch.setattr("scouter.mail.BREVO_URL", brevo.url)
        monkeypatch.setenv("BREVO_API_KEY", "invented-brevo-key")
        app = hosted_app()
        coach = browser(app, COACH)
        room = coach.post("/rooms", json={"game_id": GAME}).json()
        invite = coach.post(f"/rooms/{room['id']}/members", json={"email": ASSISTANT, "role": "view"}).json()
        assert invite["sent"] is False
        assert brevo.requests == []


def test_invite_limits(mail):
    app = hosted_app()
    coach = browser(app, COACH)
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    path = f"/rooms/{room['id']}/members"
    assert coach.post(path, json={"email": ASSISTANT, "role": "view"}).status_code == 200
    again = coach.post(path, json={"email": ASSISTANT.upper(), "role": "view"})
    assert (again.status_code, again.json()) == (429, {"detail": "Wait a minute before sending this invite again."})
    for number in range(19):
        assert coach.post(path, json={"email": f"person{number}@example.test", "role": "view"}).status_code == 200
    # The 21st email of the day, even to a new address in another game.
    other = coach.post("/rooms", json={"game_id": "showmatch.1.ascent"}).json()
    refused = coach.post(f"/rooms/{other['id']}/members", json={"email": ANALYST, "role": "view"})
    assert refused.status_code == 429 and "20 invites a day" in refused.json()["detail"]
    assert len(mail.requests) == 20


def test_the_whole_site_has_a_daily_cap(mail, monkeypatch):
    monkeypatch.setattr(Together, "SITE_EMAILS_A_DAY", 2)
    app = hosted_app()
    coach, analyst = browser(app, COACH), browser(app, ANALYST)
    room = coach.post("/rooms", json={"game_id": GAME}).json()
    for email in ("one@example.test", "two@example.test"):
        assert coach.post(f"/rooms/{room['id']}/members", json={"email": email, "role": "view"}).status_code == 200
    theirs = analyst.post("/rooms", json={"game_id": GAME}).json()
    refused = analyst.post(f"/rooms/{theirs['id']}/members", json={"email": ASSISTANT, "role": "view"})
    assert refused.status_code == 429 and "sent all its invites" in refused.json()["detail"]
    assert len(mail.requests) == 2


def test_bodies_too_big_for_the_sample_site_are_refused_first():
    app = hosted_app()
    coach = browser(app, COACH)
    # About two full documents on a shared game's routes, far less everywhere else.
    response = coach.post(
        "/rooms", content=b'{"game_id":"' + b"x" * 4_500_001 + b'"}', headers={"content-type": "application/json"}
    )
    assert response.status_code == 413
    other = browser(app).post(
        "/auth/sign-in", content=b'{"email":"' + b"x" * 1_000_001 + b'"}', headers={"content-type": "application/json"}
    )
    assert other.status_code == 413
    # Two documents at the limit still fit.
    full = "x" * 1_990_000
    both = coach.post("/rooms", json={"game_id": GAME, "drawings": drawings(full), "evaluation": None})
    assert both.status_code == 200, both.text


def test_nothing_is_read_from_someone_who_is_not_signed_in():
    app = hosted_app()
    sent: list[dict] = []

    async def receive():
        raise AssertionError("The body was read.")

    async def send(message):
        sent.append(message)

    headers = [(b"host", b"127.0.0.1"), (b"content-type", b"application/json"), (b"content-length", b"4400000")]
    scope = {
        "type": "http",
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/rooms/anything",
        "raw_path": b"/rooms/anything",
        "query_string": b"",
        "headers": headers,
        "client": ("203.0.113.5", 5000),
        "server": ("127.0.0.1", 8000),
    }
    asyncio.run(app(scope, receive, send))
    assert sent[0]["status"] == 401


def test_a_document_holds_a_bounded_number_of_values():
    app = hosted_app()
    coach = browser(app, COACH)
    many = {**drawings(), "content": [0] * (CONTENT_ITEMS + 1)}
    refused = coach.post("/rooms", json={"game_id": GAME, "drawings": many})
    assert refused.status_code == 422 and "300,000 values" in refused.text
    nested = {**drawings(), "content": {"lines": [{"x": n, "y": n} for n in range(CONTENT_ITEMS // 3)]}}
    assert coach.post("/rooms", json={"game_id": GAME, "drawings": nested}).status_code == 422
    # The list itself counts one.
    fits = {**drawings(), "content": [0] * (CONTENT_ITEMS - 1)}
    assert coach.post("/rooms", json={"game_id": GAME, "drawings": fits}).status_code == 200


def test_big_bodies_are_read_one_at_a_time():
    inside, most = 0, 0

    async def app(scope, receive, send):
        nonlocal inside, most
        inside += 1
        most = max(most, inside)
        body = b""
        while True:
            message = await receive()
            body += message.get("body", b"")
            if not message.get("more_body"):
                break
        await asyncio.sleep(0.05)
        inside -= 1
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": str(len(body)).encode()})

    limit = BodyLimit(app, most=1_000, prefix="/rooms", big=100)

    async def call(size: int, pieces: int = 1) -> tuple[int, bytes]:
        chunks = [b"x" * (size // pieces)] * pieces
        messages = [
            {"type": "http.request", "body": chunk, "more_body": n < pieces - 1} for n, chunk in enumerate(chunks)
        ]
        sent: list[dict] = []

        async def receive():
            await asyncio.sleep(0)
            return messages.pop(0) if messages else {"type": "http.disconnect"}

        async def send(message):
            sent.append(message)

        headers = [(b"content-length", str(size).encode())]
        await limit({"type": "http", "path": "/rooms", "headers": headers}, receive, send)
        return sent[0]["status"], sent[-1].get("body", b"")

    async def check():
        nonlocal most
        big = await asyncio.gather(*(call(500, pieces=5) for _ in range(4)))
        assert big == [(200, b"500")] * 4 and most == 1
        most = 0
        small = await asyncio.gather(*(call(50) for _ in range(4)))
        assert small == [(200, b"50")] * 4 and most == 4
        assert (await call(1_001))[0] == 413

    asyncio.run(check())


def test_few_big_bodies_are_taken_in_at_once():
    async def app(scope, receive, send):
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b""})

    limit = BodyLimit(app, most=1_000, prefix="/rooms", big=100, at_once=3, each_at_once=2, seconds=0.2)

    async def call(address: str, *, slow: bool = False) -> int:
        sent: list[dict] = []

        async def receive():
            if slow:
                await asyncio.sleep(60)
            return {"type": "http.request", "body": b"x" * 500, "more_body": False}

        async def send(message):
            sent.append(message)

        headers = [(b"content-length", b"500")]
        scope = {"type": "http", "path": "/rooms", "headers": headers, "client": (address, 1)}
        await limit(scope, receive, send)
        return sent[0]["status"]

    async def check():
        slow = [asyncio.create_task(call("a", slow=True)) for _ in range(2)]
        await asyncio.sleep(0.01)
        # One computer holds two places, and no more. Another still gets in, until the site's are taken too.
        assert await call("a") == 503
        assert await call("b") == 200
        slow.append(asyncio.create_task(call("b", slow=True)))
        await asyncio.sleep(0.01)
        assert await call("c") == 503
        # What takes too long gives its place back.
        assert await asyncio.gather(*slow) == [408] * 3
        assert await call("a") == 200 and await call("c") == 200

    asyncio.run(check())


class Heard(Listeners):
    def __init__(self):
        self.work: list[tuple[str, str]] = []

    def work_changed(self, room_id, kind, etag, by):
        self.work.append((kind, etag))


def text_in(client, room_id):
    answer = client.get(f"/rooms/{room_id}/evaluation")
    return answer.json()["content"]["blocks"][0]["text"] if answer.status_code == 200 else answer.status_code


def at(document: dict, time: str) -> dict:
    return {**document, "updated_at": f"2027-01-02T{time}Z"}


def test_a_removed_editor_back_first_never_keeps_what_they_wrote(lasting):
    app = hosted_app()
    coach, removed = people(app)
    room, removed_room = share_and_join(coach, removed, ASSISTANT, evaluation=evaluation("The owner's work."))
    member_id = coach.get("/rooms").json()[0]["members"][1]["id"]
    assert coach.delete(f"/rooms/{room['id']}/members/{member_id}").status_code == 200
    owner = coach.get("/rooms").json()[0]

    coach, removed = restart(coach, removed)
    # Back first with their old grant, with a newer copy, and saving over it too.
    back = removed.post(
        "/rooms/restore",
        json={
            "grant": removed_room["grant"],
            "evaluation": at(evaluation("Spoiled."), "13:00:00"),
            "drawings": drawings(),
        },
    )
    assert back.status_code == 200 and back.json()["role"] == "edit" and back.json()["not_taken"] == []
    tag = removed.get(f"/rooms/{room['id']}/evaluation").headers["etag"]
    assert (
        removed.put(
            f"/rooms/{room['id']}/evaluation", json=evaluation("Spoiled again."), headers={"If-Match": tag}
        ).status_code
        == 204
    )
    # The owner's list says they are gone: the owner's copy replaces what they wrote; what the owner has none of goes.
    mine = coach.post(
        "/rooms/restore",
        json={"grant": owner["grant"], "evaluation": evaluation("The owner's work."), "members": owner["members"]},
    )
    assert mine.status_code == 200 and mine.json()["not_taken"] == []
    assert text_in(coach, room["id"]) == "The owner's work."
    assert coach.get(f"/rooms/{room['id']}/drawings").status_code == 404
    assert removed.get(f"/rooms/{room['id']}/evaluation").status_code == 404


def test_a_demoted_editor_back_first_loses_what_they_wrote(lasting):
    app = hosted_app()
    coach, demoted = people(app)
    editor = browser(app, ANALYST)
    room, demoted_room = share_and_join(coach, demoted, ASSISTANT, drawings=drawings("the owner's"))
    invite = coach.post(f"/rooms/{room['id']}/members", json={"email": ANALYST, "role": "edit"}).json()
    editor_room = editor.post("/invites/accept", json={"token": token_of(invite["link"])}).json()
    demoted_id = coach.get("/rooms").json()[0]["members"][1]["id"]
    coach.patch(f"/rooms/{room['id']}/members/{demoted_id}", json={"role": "view"})
    owner = coach.get("/rooms").json()[0]

    coach, demoted, editor = restart(coach, demoted, editor)
    assert demoted.post("/rooms/restore", json={"grant": demoted_room["grant"]}).json()["role"] == "edit"
    assert (
        demoted.put(
            f"/rooms/{room['id']}/drawings", json=drawings("the demoted's"), headers={"If-None-Match": "*"}
        ).status_code
        == 204
    )
    # An editor still allowed came back too: the owner's copy still replaces the kind the demoted wrote.
    assert editor.post("/rooms/restore", json={"grant": editor_room["grant"]}).status_code == 200
    back = coach.post(
        "/rooms/restore",
        json={"grant": owner["grant"], "drawings": drawings("the owner's"), "members": owner["members"]},
    )
    assert back.status_code == 200
    assert coach.get(f"/rooms/{room['id']}/drawings").json()["content"] == {"lines": ["the owner's"]}
    refused = demoted.put(f"/rooms/{room['id']}/drawings", json=drawings("again"))
    assert (refused.status_code, refused.json()) == (403, {"detail": VIEW_ONLY})
    # Nobody who wrote is out: an allowed editor's save after the restart stays.
    assert editor.put(f"/rooms/{room['id']}/drawings", json=drawings("the editor's")).status_code == 204


def test_each_kind_of_work_is_filled_on_its_own(lasting):
    app = hosted_app()
    coach, assistant = people(app)
    room, editor_room = share_and_join(coach, assistant, ASSISTANT, evaluation=evaluation("The owner's evaluation."))
    owner = coach.get("/rooms").json()[0]
    coach, assistant = restart(coach, assistant)
    # The editor's tab had drawings only: the evaluation is still the owner's to bring.
    assert (
        assistant.post("/rooms/restore", json={"grant": editor_room["grant"], "drawings": drawings()}).status_code
        == 200
    )
    back = coach.post(
        "/rooms/restore",
        json={
            "grant": owner["grant"],
            "evaluation": evaluation("The owner's evaluation."),
            "members": owner["members"],
        },
    )
    assert back.json()["not_taken"] == []
    assert text_in(coach, room["id"]) == "The owner's evaluation."
    assert coach.get(f"/rooms/{room['id']}/drawings").json()["content"] == {"lines": ["invented"]}


def test_the_newest_copy_wins_until_someone_saves(lasting):
    app = hosted_app()
    coach, assistant = people(app)
    room, editor_room = share_and_join(coach, assistant, ASSISTANT)
    owner = coach.get("/rooms").json()[0]
    coach, assistant = restart(coach, assistant)
    older = {"grant": editor_room["grant"], "evaluation": at(evaluation("Older."), "12:00:00")}
    assert assistant.post("/rooms/restore", json=older).json()["not_taken"] == []
    newer = {"grant": owner["grant"], "evaluation": at(evaluation("Newer."), "12:30:00"), "members": owner["members"]}
    assert coach.post("/rooms/restore", json=newer).json()["not_taken"] == []
    assert text_in(coach, room["id"]) == "Newer."
    # The older copy, brought again, is not taken, and the tab is told so it can merge.
    again = assistant.post("/rooms/restore", json=older)
    assert again.json()["not_taken"] == ["evaluation"]
    # The same copy as the room's counts as taken.
    assert coach.post("/rooms/restore", json={**newer, "members": []}).json()["not_taken"] == []
    # Once someone saves, the room's copy wins over any a tab brings, however new.
    tag = coach.get(f"/rooms/{room['id']}/evaluation").headers["etag"]
    assert (
        coach.put(f"/rooms/{room['id']}/evaluation", json=evaluation("Saved."), headers={"If-Match": tag}).status_code
        == 204
    )
    newest = {"grant": editor_room["grant"], "evaluation": at(evaluation("Newest."), "23:00:00")}
    assert assistant.post("/rooms/restore", json=newest).json()["not_taken"] == ["evaluation"]
    assert text_in(coach, room["id"]) == "Saved."


def test_a_room_that_never_restarted_keeps_its_own_copy(lasting):
    app = hosted_app()
    coach, assistant = people(app)
    room, editor_room = share_and_join(coach, assistant, ASSISTANT, evaluation=evaluation("The room's."))
    newest = {"grant": editor_room["grant"], "evaluation": at(evaluation("From a tab."), "23:00:00")}
    assert assistant.post("/rooms/restore", json=newest).json()["not_taken"] == ["evaluation"]
    assert text_in(coach, room["id"]) == "The room's."


def test_a_copy_taken_after_a_restart_tells_the_room():
    rooms = HostedRooms(lambda game_id: True)
    heard = rooms.listeners = Heard()
    editor = invented(2)
    # A grant for a room this service doesn't know yet, as after a restart.
    grant = {
        "room": "r",
        "member": "m",
        "email": editor.email,
        "role": "edit",
        "game": "a",
        "owner": {"id": "o"},
        "sub": editor.sub,
    }
    document = WorkDocument.model_validate(drawings("from the tab"))
    _, _, not_taken = rooms.restore(grant, editor, evaluation=None, drawings=document, members=[])
    assert not_taken == [] and heard.work[-1][0] == "drawings" and heard.work[-1][1].startswith('"')


def test_a_save_on_its_way_when_someone_is_taken_out_is_refused():
    rooms = HostedRooms(lambda game_id: True)
    owner, editor = invented(1), invented(2)
    record, _ = rooms.share(owner, "a")
    record, member = rooms.invite(record.id, owner, editor.email, "edit")
    rooms.accept({"room": record.id, "member": member.id}, editor)
    payload = rooms._payload

    # Taken out after the first check, while the save is being prepared.
    def taken_out(document):
        rooms.remove(record.id, owner, member.id)
        return payload(document)

    rooms._payload = taken_out
    document = WorkDocument.model_validate(drawings("late"))
    with pytest.raises(HTTPException) as refused:
        rooms.save_work(record.id, editor, "drawings", document, if_match=None, if_none_match=None)
    assert refused.value.status_code == 404
    with pytest.raises(HTTPException) as nothing:
        rooms.read_work(record.id, owner, "drawings")
    assert nothing.value.status_code == 404

    # Made a viewer meanwhile.
    record, member = rooms.invite(record.id, owner, editor.email, "edit")
    rooms.accept({"room": record.id, "member": member.id}, editor)

    def demoted(document):
        rooms.change(record.id, owner, member.id, "view")
        return payload(document)

    rooms._payload = demoted
    with pytest.raises(HTTPException) as viewer:
        rooms.save_work(record.id, editor, "drawings", document, if_match=None, if_none_match=None)
    assert viewer.value.status_code == 403
