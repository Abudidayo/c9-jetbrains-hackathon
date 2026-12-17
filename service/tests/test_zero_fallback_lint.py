"""Tests for scripts/check_zero_fallbacks.py, which keeps missing data from becoming zero in the counting code."""

import importlib.util
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "check_zero_fallbacks.py"
spec = importlib.util.spec_from_file_location("check_zero_fallbacks", SCRIPT)
lint = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lint)


def findings(tmp_path, source: str) -> list[str]:
    path = tmp_path / "counting.py"
    path.write_text(source)
    return [finding.rule for finding in lint.check_file(path)]


@pytest.mark.parametrize(
    "source",
    [
        # F180 (PR #45): My team's per-player totals started at zero, so a game with no kill events read as 0.00 K/D.
        "@dataclass\nclass PlayerGame:\n    deaths: int = 0\n    rounds: int = 0\n",
        # The Heatmap total of F267 (PR #51) and the count_kills zero of F472 (PR #74), written as fallbacks.
        "total = sum(layer.cells.values()) or 0\n",
        "kills = len(round_kills) if round_kills is not None else 0\n",
        # The service-side shapes of the web's `?? 0` findings (F292, F393): a recorded value read with a default.
        "credits = team.get('money', 0)\n",
        "value = report.get('loadoutValue', default=0)\n",
        "armor = getattr(player, 'armor', 0)\n",
        "first = next(iter(counts), 0)\n",
        "longest = max(times, default=0)\n",
        "seconds = (at or 0.0) - start\n",
        "share = -0 if total is None else hits / total\n",
        "left = counts.pop(key, 0)\n",
    ],
)
def test_each_zero_fallback_is_found(tmp_path, source):
    assert findings(tmp_path, source)


@pytest.mark.parametrize(
    "source",
    [
        "teams = report.get('teams') or []\n",  # An empty list to loop over, not a count shown to anyone.
        "name = player.get('name') or None\n",
        "alive = state.get('alive', False)\n",  # False is not a number here.
        "rounds = sum(1 for _ in played)\n",
        "start = text.find(word, 0)\n",
        "count = len(kills) if kills is not None else None\n",
        "seen = counts.get(key, 1)\n",
        "start = max(breaks, default=None)\n",
    ],
)
def test_other_code_is_left_alone(tmp_path, source):
    assert findings(tmp_path, source) == []


def test_a_real_zero_needs_a_reason(tmp_path):
    marked = "seen = counts.get(key, 0)  # zero-ok: a tally of kills found so far starts at none\n"
    above = "# zero-ok: a tally of kills found so far starts at none\nseen = counts.get(key, 0)\n"
    bare = "seen = counts.get(key, 0)  # zero-ok\n"
    short = "seen = counts.get(key, 0)  # zero-ok: fine\n"
    unrelated = "# a comment that says nothing about zero\nseen = counts.get(key, 0)\n"
    assert findings(tmp_path, marked) == findings(tmp_path, above) == []
    assert (
        findings(tmp_path, bare)
        == findings(tmp_path, short)
        == ["`# zero-ok` needs a reason of a few words: why zero is the truth here"]
    )
    assert findings(tmp_path, unrelated) == ["`.get(key, 0)` turns a missing key into zero"]


def test_an_escape_covers_only_its_own_expression(tmp_path):
    source = "a = x.get('k', 0)  # zero-ok: a tally that starts at none counted\nb = y.get('k', 0)\n"
    path = tmp_path / "two.py"
    path.write_text(source)
    assert [finding.line for finding in lint.check_file(path)] == [2]


def test_the_counting_code_has_no_unmarked_zero_fallback(capsys):
    assert lint.main([]) == 0, capsys.readouterr().out
