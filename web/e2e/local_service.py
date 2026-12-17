"""The local service for the browser checks: invented games only, and a stand-in for Auth0.

Run by `playwright.config.ts`. It never reads `STL_DATA_DIR`, the coach's Library or `data/coach-work/`: every folder
it uses is made fresh under `SCOUTER_E2E_ROOT` from the invented sample in `service/sample`.

The collection holds two things:
- a copy of the invented sample at another path, which must still be labelled invented everywhere;
- an invented game whose recorded final score can't be read, for the "could not be read" screens.
"""

import csv
import os
import shutil
import sys
from pathlib import Path

import uvicorn

SERVICE = Path(__file__).resolve().parents[2] / "service"
sys.path.insert(0, str(SERVICE))

from scouter.app import create_app  # noqa: E402
from scouter.auth0 import Identity, provider_error  # noqa: E402

EMAIL = "coach@example.test"
PASSWORD = "invented password"


class StandInAuth0:
    """Signs in the one invented coach. Nothing is sent to Auth0."""

    configured = True

    def sign_in(self, email: str, password: str) -> Identity:
        if email != EMAIL or password != PASSWORD:
            raise provider_error(403, b'{"error":"invalid_grant"}')
        return Identity(sub="e2e-coach", name="Practice Coach", email=email)


def collection(root: Path) -> Path:
    """A copy of the invented sample at another path, plus one unreadable invented game."""
    folder = root / "collection"
    shutil.copytree(SERVICE / "sample", folder)
    games = folder / "meta/games.csv"
    with games.open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    broken = dict(rows[0], series_id="practice-broken", team1_score="thirteen")
    with games.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=rows[0].keys())
        writer.writeheader()
        writer.writerows([*rows, broken])
    series = folder / "val/series.csv"
    with series.open(encoding="utf-8", newline="") as stream:
        listed = list(csv.DictReader(stream))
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
    )
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ["PORT"]), access_log=False, log_level="warning")


if __name__ == "__main__":
    main()
