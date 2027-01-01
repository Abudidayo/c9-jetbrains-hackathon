"""Check that the hosted sample site publishes nothing but the app and the invented games.

    uv run --locked --directory service python ../scripts/check_hosted_site.py [SITE]

1. Files: downloads the site's page and every file it names, and runs the built-site rules of
   ``check_no_restricted_data.py`` on them, with the series-ID scan when the GRID data repo is present.
2. Answers: asks the site for its games, teams and counts, and compares each answer with what this checkout's service
   says about the invented sample alone. Run it from the version that is live, or a newer answer counts as different.

It only reads, signs in to nothing and never asks little homie. Exit code 0 = clean, 1 = a problem was found,
2 = the site could not be read.
"""

from __future__ import annotations

import json
import re
import sys
import tempfile
import time
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path, PurePosixPath
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urljoin, urlsplit
from urllib.request import Request, urlopen

from check_no_restricted_data import REPO, TEXT_SUFFIXES, built_problems, real_series_ids, scan_note
from fastapi.testclient import TestClient

sys.path.insert(0, str(REPO / "service"))

from scouter.app import create_app  # noqa: E402

# The app, and the page it shows an evaluation in.
PAGES = ("/", "/evaluation/")
SITE = "https://c9-team-scouter-demo.onrender.com"
# Any file type, so that a data file is found too.
NAMED_FILE = re.compile(r"""["'(`]([\w./-]+\.\w{2,8})["')`?#]""")
# Given a path and a body to post, or None to read.
Ask = Callable[[str, dict | None], object]


def fetch(url: str, body: dict | None = None) -> bytes:
    """The free service sleeps when nobody visits, and answers 502 or 503 while it wakes."""
    data = None if body is None else json.dumps(body).encode()
    request = Request(url, data, {"Content-Type": "application/json", "User-Agent": "Mozilla/5.0"})
    for wait in (5, 10, 20, 30, None):
        try:
            with urlopen(request, timeout=60) as answer:
                return answer.read()
        except HTTPError as error:
            if error.code not in (502, 503) or wait is None:
                raise
        except (URLError, TimeoutError):
            if wait is None:
                raise
        time.sleep(wait)
    raise AssertionError("the last try returns or raises")


def read_file(address: str) -> bytes | None:
    """None when nothing is published there: text can look like a file's name without being one."""
    try:
        return fetch(address)
    except HTTPError as error:
        if error.code == 404:
            return None
        raise


def names_in(text: str, path: str) -> list[str]:
    """Where the files a page, script or style names are. Vite names a script's files from the site's root, without the
    first slash. A script's other relative names are of its source files."""
    names = NAMED_FILE.findall(text)
    if path.endswith(".js"):
        return [f"/{name.lstrip('/')}" for name in names if re.match(r"/|assets/", name) and ".." not in name]
    return [urlsplit(urljoin(path, name)).path for name in names]


def download(site: str, folder: Path) -> None:
    """The site's pages and every file that they, or a file they name, name."""
    waiting, seen = list(PAGES), set(PAGES)
    app = None
    with ThreadPoolExecutor(8) as pool:
        while waiting:
            contents = list(pool.map(lambda path: read_file(site + quote(path)), waiting))
            named = []
            for path, content in zip(waiting, contents, strict=True):
                if path == "/":
                    app = content
                elif content == app:  # The site answers an address it has no file for with the app.
                    continue
                if content is None:
                    continue
                target = folder / (path.lstrip("/") + ("index.html" if path.endswith("/") else ""))
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(content)
                if target.suffix in TEXT_SUFFIXES:
                    named += names_in(content.decode(errors="replace"), path)
            waiting = [path for path in dict.fromkeys(named) if path not in seen]
            seen.update(waiting)


def questions(sample: Ask) -> Iterator[tuple[str, dict | None]]:
    """Every list, game, round and count the site's screens open with."""
    yield "/games", None
    yield "/library/games", {"source": "invented"}
    yield "/teams?source=invented", None
    for team in sample("/teams?source=invented", None)["teams"]:
        yield f"/teams/overview?source=invented&team_id={quote(team['id'])}", None
        yield f"/teams/games?source=invented&team_id={quote(team['id'])}", None
    for game in sample("/games", None)["games"]:
        path = f"/games/{quote(game['id'])}"
        yield path, None
        for stats in ("duels", "economy", "heatmap", "utility"):
            yield f"{path}/stats/{stats}", None
        for info in sample(path, None)["rounds"]:
            yield f"{path}/rounds/{info['number']}", None


def different_answers(site: Ask, sample: Ask, waits: tuple[float, ...] = (5, 15)) -> tuple[int, list[str]]:
    asked = list(questions(sample))
    # Four at a time: the free service is slow, and a judge may be using it.
    with ThreadPoolExecutor(4) as pool:
        answers = list(pool.map(lambda question: site(*question), asked))
    different = [
        question for question, answer in zip(asked, answers, strict=True) if answer != sample(*question)
    ]
    # Just after it starts, the service can run out of time and leave a game out, saying so. Data from somewhere else
    # would still be there when asked again.
    for wait in waits:
        if different:
            time.sleep(wait)
            different = [question for question in different if site(*question) != sample(*question)]
    return len(asked), [f"{path}: not what the invented sample says" for path, _ in different]


def sample_service() -> Ask:
    client = TestClient(create_app(hosted=True), base_url="http://127.0.0.1")

    def ask(path: str, body: dict | None) -> object:
        answer = client.get(path) if body is None else client.post(path, json=body)
        answer.raise_for_status()
        return answer.json()

    return ask


def main() -> int:
    site = (sys.argv[1] if len(sys.argv) > 1 else SITE).rstrip("/")
    try:
        with tempfile.TemporaryDirectory() as folder:
            download(site, Path(folder))
            ids = real_series_ids()
            files, problems = built_problems(Path(folder), ids)
        asked, different = different_answers(
            lambda path, body: json.loads(fetch(f"{site}/api{path}", body)), sample_service()
        )
    except (URLError, TimeoutError, ValueError) as error:
        print(f"check_hosted_site: could not read {site}: {error}", file=sys.stderr)
        return 2
    problems += different
    if problems:
        print(f"Hosted site check FAILED ({site}); see docs/DATA_LICENSING.md:")
        print("  " + "\n  ".join(problems))
        return 1
    scripts = sum(PurePosixPath(f).suffix == ".js" for f in files)
    print(f"Hosted site check passed: {len(files)} files ({scripts} scripts), {scan_note(ids)}.")
    print(f"{asked} answers are exactly what the invented sample says.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
