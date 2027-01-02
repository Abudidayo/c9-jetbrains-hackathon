"""Working on a game together on the hosted sample site: rooms in memory, restarts, sign-in, invites and their emails.
Invented people and work only, and a stand-in for Brevo."""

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

from scouter.auth import COOKIE, TOO_MANY_ACCOUNTS
from scouter.auth0 import Identity
from scouter.rooms import GRANT_GONE, HostedLimits, HostedRooms
from scouter.signing import Signer
from scouter.store import WorkDocument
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
    assert again.get("/auth/session").json() == {"name": "Practice Coach", "email": COACH}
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
    for number in range(20):
        response = client.post("/auth/create-account", json={**details, "email": f"new{number}@example.test"})
        assert response.status_code == 200, response.text
    refused = client.post("/auth/create-account", json={**details, "email": "one.more@example.test"})
    assert (refused.status_code, refused.json()) == (429, {"detail": TOO_MANY_ACCOUNTS})
    assert len(provider.created) == 20
    assert client.post("/auth/forgot-password", json={"email": COACH}).status_code == 200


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
    response = coach.post(
        "/rooms", content=b'{"game_id":"' + b"x" * 6_000_001 + b'"}', headers={"content-type": "application/json"}
    )
    assert response.status_code == 413
