"""Signed notes: one kind never passes as another, and a changed or expired one is refused."""

import itertools
import stat

import pytest

from scouter.signing import Signer, hosted_signer, local_signer

KINDS = ("session", "invite", "grant")


def test_each_kind_only_as_itself():
    signer = Signer(b"an invented secret that is long enough to sign with")
    for made, read in itertools.product(KINDS, KINDS):
        note = signer.sign(made, {"room": "r"}, 60)
        assert (signer.read(read, note) is not None) == (made == read), (made, read)


def test_changed_expired_or_foreign_notes():
    signer = Signer(b"an invented secret that is long enough to sign with")
    note = signer.sign("invite", {"room": "r"}, 60, now=1_000)
    assert signer.read("invite", note, now=1_059)["room"] == "r"
    assert signer.read("invite", note, now=1_060) is None
    body, mac = note.split(".")
    assert signer.read("invite", f"{body}x.{mac}", now=1_000) is None
    assert signer.read("invite", f"{body}.{mac[::-1]}", now=1_000) is None
    assert Signer(b"another invented secret, also long enough").read("invite", note, now=1_000) is None
    for junk in (None, "", "x", "a.b.c", "!!.!!", "." * 5000):
        assert signer.read("invite", junk) is None


def test_the_kind_inside_can_not_be_swapped():
    # A note signed as an invite with "kind": "grant" written in its payload is still only an invite.
    signer = Signer(b"an invented secret that is long enough to sign with")
    note = signer.sign("invite", {"kind": "grant"}, 60)
    assert signer.read("grant", note) is None
    assert signer.read("invite", note)["kind"] == "invite"


def test_secrets(tmp_path, monkeypatch):
    signer, lasting = hosted_signer()
    assert not lasting
    monkeypatch.setenv("SCOUTER_SECRET", "x" * 40)
    _, lasting = hosted_signer()
    assert lasting
    assert local_signer(tmp_path).sign("grant", {}, 60, now=0) == Signer(b"x" * 40).sign("grant", {}, 60, now=0)
    assert not (tmp_path / "secret.key").exists()
    monkeypatch.delenv("SCOUTER_SECRET")
    made = local_signer(tmp_path).sign("grant", {}, 60, now=0)
    assert stat.S_IMODE((tmp_path / "secret.key").stat().st_mode) == 0o600
    assert local_signer(tmp_path).sign("grant", {}, 60, now=0) == made
    (tmp_path / "secret.key").write_text("short")
    with pytest.raises(RuntimeError):
        local_signer(tmp_path).sign("grant", {}, 60)
