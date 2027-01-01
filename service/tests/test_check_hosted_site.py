"""The check of the hosted site finds what may not be published. Invented answers and files only."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parents[2] / "scripts"))

import check_hosted_site as check  # noqa: E402


@pytest.fixture(scope="module")
def sample():
    return check.sample_service()


def test_the_invented_sample_alone_passes(sample):
    asked, problems = check.different_answers(sample, sample)
    assert asked > 40 and problems == []


@pytest.mark.parametrize(
    "path,change",
    [
        ("/games", lambda answer: answer["games"].append(answer["games"][0] | {"id": "someone-elses-game"})),
        ("/library/games", lambda answer: answer["games"][0]["game"].update(source="grid")),
        ("/games/practice.1.ascent/rounds/1", lambda answer: answer.update(roster=[])),
    ],
)
def test_an_answer_that_is_not_from_the_sample_is_found(sample, path, change):
    def site(asked, body):
        answer = sample(asked, body)
        if asked == path:
            change(answer)
        return answer

    _, problems = check.different_answers(site, sample, waits=(0, 0))
    assert problems == [f"{path}: not what the invented sample says"]


def test_an_answer_the_service_had_no_time_to_finish_is_asked_again(sample):
    path = "/teams/overview?source=invented&team_id=blue"
    tries = []

    def site(asked, body):
        if asked == path:
            tries.append(asked)
            if len(tries) == 1:
                return {}
        return sample(asked, body)

    assert check.different_answers(site, sample, waits=(0, 0))[1] == []
    assert len(tries) == 2


def test_every_named_file_is_downloaded_and_a_data_file_is_found(monkeypatch, tmp_path):
    site = {
        "/": '<script src="/assets/index-a1.js"></script><link href="/assets/index-b2.css">',
        "/evaluation/": '<script src="reader.js"></script>',
        "/evaluation/reader.js": "",
        "/assets/index-a1.js": 'load("assets/games-c3.json"); source["../map/kite.png"]; old("/gone.png"); '
        'go("/games/a.1.ascent"); up("/assets/../../out.png")',
        "/assets/index-b2.css": "a{background:url(/assets/map-d4.png)} b{src:url(./font-e5.woff2)}",
        "/assets/games-c3.json": "{}",
        "/assets/map-d4.png": "",
        "/assets/font-e5.woff2": "",
    }
    asked = []

    def read_file(address):
        path = address.removeprefix("https://site.test")
        asked.append(path)
        return site["/"].encode() if path.startswith("/games/") else site[path].encode() if path in site else None

    monkeypatch.setattr(check, "read_file", read_file)
    check.download("https://site.test", tmp_path)
    assert sorted(asked) == sorted([*site, "/gone.png", "/games/a.1.ascent"])
    files, problems = check.built_problems(tmp_path, set())
    assert len(files) == len(site)
    assert problems == ["assets/games-c3.json: not a page, script, style, font or picture"]
