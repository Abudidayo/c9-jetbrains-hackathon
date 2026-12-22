"""The local service for the browser checks: invented games only, and a stand-in for Auth0.

Run by `playwright.config.ts`. It never reads `STL_DATA_DIR`, the coach's Library or `data/coach-work/`: every folder
it uses is made fresh under `SCOUTER_E2E_ROOT` from the invented sample in `service/sample`.

Little homie's model is a stand-in too: it plays back the replies written for the invented questions in
`service/sample/questions.json`. The tools, the checks and the answers are the real ones.

The collection holds three things:
- a copy of the invented sample at another path, which must still be labelled invented everywhere;
- a copy of the invented full match, which little homie is asked about;
- an invented game whose recorded final score can't be read, for the "could not be read" screens.
"""

import csv
import json
import os
import re
import shutil
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import uvicorn

SERVICE = Path(__file__).resolve().parents[2] / "service"
sys.path.insert(0, str(SERVICE))

from scouter.app import create_app  # noqa: E402
from scouter.auth0 import Identity, provider_error  # noqa: E402
from scouter.harness.model import ModelReply, ToolCall  # noqa: E402
from scouter.harness.note import QUESTION as NOTE_QUESTION  # noqa: E402

EMAIL = "coach@example.test"
PASSWORD = "invented password"


class StandInAuth0:
    """Signs in the one invented coach. Nothing is sent to Auth0."""

    configured = True

    def sign_in(self, email: str, password: str) -> Identity:
        if email != EMAIL or password != PASSWORD:
            raise provider_error(403, b'{"error":"invalid_grant"}')
        return Identity(sub="e2e-coach", name="Practice Coach", email=email)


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
        }
        self.left: Iterator[tuple[str, dict]] | None = None

    @contextmanager
    def in_use(self):
        """Held for one question, so each one starts from its first reply."""
        self.left = None
        yield

    def reply(self, messages: list[dict], tools: list[dict], *, seconds: float) -> ModelReply:
        if self.left is None:
            asked = "\n".join(message["content"] or "" for message in messages)
            # The longest first: one invented question can be the start of another.
            known = sorted((question for question in self.replies if question in asked), key=len, reverse=True)
            self.left = iter(self.replies[known[0]] if known else [])
            if NOTE_QUESTION in asked:
                rows = list(dict.fromkeys(re.findall(r"\bC\d+\.\d+\b", asked)))
                self.left = iter([("write_answer", {"rows": rows[:2]})])
        tool, arguments = next(self.left, ("write_answer", {"cannot_answer": True}))
        return ModelReply(None, [ToolCall("invented", tool, json.dumps(arguments))])


def collection(root: Path) -> Path:
    """A copy of the invented sample and full match at another path, plus one unreadable invented game."""
    folder = root / "collection"
    shutil.copytree(SERVICE / "sample", folder)
    full_match = SERVICE / "sample/full-match"
    shutil.copytree(full_match / "val", folder / "val", dirs_exist_ok=True, ignore=shutil.ignore_patterns("series.csv"))
    games = folder / "meta/games.csv"
    with games.open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    with (full_match / "meta/games.csv").open(encoding="utf-8", newline="") as stream:
        rows += csv.DictReader(stream)
    broken = dict(rows[0], series_id="practice-broken", team1_score="thirteen")
    with games.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=rows[0].keys())
        writer.writeheader()
        writer.writerows([*rows, broken])
    series = folder / "val/series.csv"
    with series.open(encoding="utf-8", newline="") as stream:
        listed = list(csv.DictReader(stream))
    with (full_match / "val/series.csv").open(encoding="utf-8", newline="") as stream:
        listed += csv.DictReader(stream)
    with series.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=listed[0].keys())
        writer.writeheader()
        writer.writerows([*listed, dict(listed[0], series_id="practice-broken")])
    return folder


def main():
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
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ["PORT"]), access_log=False, log_level="warning")


if __name__ == "__main__":
    main()
