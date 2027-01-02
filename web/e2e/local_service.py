"""The local service for the browser checks: invented games only, and a stand-in for Auth0.

Run by `playwright.config.ts`. It never reads `STL_DATA_DIR`, the coach's Library or `data/coach-work/`: every folder
it uses is made fresh under `SCOUTER_E2E_ROOT` from the invented sample in `service/sample`.

Little homie's model is a stand-in too: it plays back the replies written for the invented questions in
`service/sample/questions.json`. The tools, the checks and the answers are the real ones.

The collection holds four things:
- a copy of the invented sample at another path, which must still be labelled invented everywhere;
- a copy of the invented full match, which little homie is asked about;
- an invented game whose recorded final score can't be read, for the "could not be read" screens;
- the invented games of `service/tests/invented_library.py`, for questions that look beyond the open game.
"""

import csv
import json
import os
import re
import shutil
import sys
import threading
from contextlib import contextmanager
from pathlib import Path

import uvicorn

SERVICE = Path(__file__).resolve().parents[2] / "service"
sys.path[:0] = [str(SERVICE), str(SERVICE / "tests")]

from invented_library import write_library  # noqa: E402

from scouter.app import create_app  # noqa: E402
from scouter.auth0 import Identity, provider_error  # noqa: E402
from scouter.harness.model import ModelReply, ToolCall  # noqa: E402
from scouter.harness.note import QUESTION as NOTE_QUESTION  # noqa: E402

EMAIL = "coach@example.test"
PASSWORD = "invented password"
# A second invented person, so two browsers can be two people working on one game (docs/LIVE_SHARING.md).
ASSISTANT_EMAIL = "assistant@example.test"
ASSISTANT_NAME = "Practice Assistant"
# Someone invited to one game only, for the checks of what a guest reaches. No other check shares a game with them.
SCOUT_EMAIL = "scout@example.test"
SCOUT_NAME = "Practice Scout"
# Who shares in the checks with two people. Not the coach: on the coach's own service a shared game stays shared, and
# the other checks open the coach's games unshared.
OWNER_EMAIL = "owner@example.test"
OWNER_NAME = "Practice Owner"
# A second person who may ask little homie on the hosted site. Each person gets one answer at a time, so two checks that
# run side by side ask as two people.
ANALYST_EMAIL = "analyst@example.test"
ANALYST_NAME = "Practice Analyst"
# Settings that would reach a real service, or sign with a real secret. The browser checks never use them.
OUTSIDE_SETTINGS = (
    "BREVO_API_KEY",
    "SCOUTER_MAIL_FROM",
    "SCOUTER_SECRET",
    "SCOUTER_PUBLIC_URL",
    "RENDER_EXTERNAL_HOSTNAME",
)


def in_b_site(rounds: str) -> tuple[str, dict]:
    return "position_heat", {"round_set": rounds, "area": "B Site", "part": "before_plant"}


# Questions that look beyond the open game. The app picks the games and the rounds; the model asks for one count.
WIDER = {
    # Their eco rounds are the first round set of the wider look, and the seventh when only the open game is read.
    "What does Sentinels usually do during eco rounds?": [
        in_b_site("R1"),
        ("write_answer", {"rows": ["C1.1"]}),
        in_b_site("R7"),
        ("write_answer", {"rows": ["C2.1"]}),
    ],
    # The app counts each team's rounds for this one, so the model only picks rows.
    "How do teams get onto B against this?": [("write_answer", {"rows": ["C1.1", "C2.1"]})],
}


class StandInAuth0:
    """Signs in the invented people above, and takes new invented accounts, kept until the service stops. Nothing is
    sent to Auth0."""

    configured = True

    def __init__(self):
        self.accounts = {
            EMAIL: ("e2e-coach", "Practice Coach", PASSWORD),
            ASSISTANT_EMAIL: ("e2e-assistant", ASSISTANT_NAME, PASSWORD),
            OWNER_EMAIL: ("e2e-owner", OWNER_NAME, PASSWORD),
            SCOUT_EMAIL: ("e2e-scout", SCOUT_NAME, PASSWORD),
            ANALYST_EMAIL: ("e2e-analyst", ANALYST_NAME, PASSWORD),
        }

    def sign_in(self, email: str, password: str) -> Identity:
        account = self.accounts.get(email.casefold())
        if account is None or password != account[2]:
            raise provider_error(403, b'{"error":"invalid_grant"}')
        sub, name, _ = account
        return Identity(sub=sub, name=name, email=email)

    def create_account(self, email: str, password: str, *, team: str | None = None, name: str | None = None):
        if email.casefold() in self.accounts:
            raise provider_error(400, b'{"code":"invalid_signup"}')
        # Without a name Auth0 names a new account after its email; the service then shows its nickname, the part
        # before the @.
        self.accounts[email.casefold()] = (f"e2e-{len(self.accounts)}", name or email.split("@")[0], password)

    def forgot_password(self, email: str):
        pass


def serve(app):
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=int(os.environ["PORT"]),
        access_log=False,
        log_level="warning",
        ws_max_size=256 * 1024,
    )


class StandInModel:
    """Answers the invented questions as `questions.json` says, sends the first two counts of a snapshot for its note,
    and gives up on anything else."""

    def __init__(self):
        cases = json.loads((SERVICE / "sample/questions.json").read_text())
        self.replies = {
            case["question"]: [
                *((call["tool"], call["arguments"]) for call in case["expected_calls"]),
                *(("write_answer", draft) for draft in case["drafts"]),
            ]
            for case in cases
        } | WIDER
        # Two people can ask at the same moment, each in a thread of their own.
        self.question = threading.local()

    @contextmanager
    def in_use(self):
        """Held for one question, so each one starts from its first reply."""
        self.question.left = None
        yield

    def reply(self, messages: list[dict], tools: list[dict], *, seconds: float) -> ModelReply:
        if self.question.left is None:
            asked = "\n".join(message["content"] or "" for message in messages)
            # The longest first: one invented question can be the start of another.
            known = sorted((question for question in self.replies if question in asked), key=len, reverse=True)
            self.question.left = iter(self.replies[known[0]] if known else [])
            if NOTE_QUESTION in asked:
                rows = list(dict.fromkeys(re.findall(r"\bC\d+\.\d+\b", asked)))
                self.question.left = iter([("write_answer", {"rows": rows[:2]})])
        tool, arguments = next(self.question.left, ("write_answer", {"cannot_answer": True}))
        return ModelReply(None, [ToolCall("invented", tool, json.dumps(arguments))])


def collection(root: Path) -> Path:
    """A copy of the invented sample and full match at another path, plus one unreadable invented game and a library of
    invented games."""
    folder = root / "collection"
    shutil.copytree(SERVICE / "sample", folder)
    full_match = SERVICE / "sample/full-match"
    shutil.copytree(full_match / "val", folder / "val", dirs_exist_ok=True, ignore=shutil.ignore_patterns("series.csv"))
    wider = write_library(root / "wider")
    shutil.copytree(wider / "val", folder / "val", dirs_exist_ok=True, ignore=shutil.ignore_patterns("series.csv"))
    for name, broken in (
        ("meta/games.csv", {"series_id": "practice-broken", "team1_score": "thirteen"}),
        ("val/series.csv", {"series_id": "practice-broken"}),
    ):
        rows = []
        for source in (folder, full_match, wider):
            with (source / name).open(encoding="utf-8", newline="") as stream:
                rows += csv.DictReader(stream)
        with (folder / name).open("w", encoding="utf-8", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=rows[0].keys())
            writer.writeheader()
            writer.writerows([*rows, dict(rows[0], **broken)])
    return folder


def main():
    for name in OUTSIDE_SETTINGS:
        os.environ.pop(name, None)
    root = Path(os.environ["SCOUTER_E2E_ROOT"]).resolve()
    shutil.rmtree(root, ignore_errors=True)
    root.mkdir(parents=True)
    app = create_app(
        data_dir=collection(root),
        store_dir=root / "coach-work",
        library_dir=root / "library",
        auth0=StandInAuth0(),
        model=StandInModel(),
    )
    serve(app)


if __name__ == "__main__":
    main()
