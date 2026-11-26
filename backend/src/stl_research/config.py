"""Central configuration: data locations and output locations.

Motif Scout copy of the research repo's ``config.py``. Only the default paths differ (see docs/DECISIONS.md, D-003):
nothing the engine writes may land in a tracked folder of this repository.

The GRID data repository is never copied into this project. It is referenced by path through ``STL_DATA_DIR``
(default: a sibling clone of this repository named ``stl-hackathon-2026-grid-starter``). Everything derived from it,
including aggregate metrics, is written under ``data/`` at the repository root, which is git-ignored.
"""

from __future__ import annotations

import os
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_ROOT.parent
# Kept for compatibility with research code that resolves paths from PROJECT_ROOT.
PROJECT_ROOT = REPO_ROOT

DATA_DIR = Path(
    os.environ.get("STL_DATA_DIR", REPO_ROOT.parent / "stl-hackathon-2026-grid-starter")
).resolve()

# Restricted derivatives (row-level extracts, databases, logs). Git-ignored.
DERIVED_DIR = Path(os.environ.get("STL_DERIVED_DIR", REPO_ROOT / "data" / "derived")).resolve()
LOG_DIR = Path(os.environ.get("STL_LOG_DIR", REPO_ROOT / "data" / "logs")).resolve()

# Aggregate outputs. In the research repo these were committed; here they stay local until a public-safe allowlist
# exists (docs/DATA_LICENSING.md), so they also live under the git-ignored data/ folder.
REPORTS_DIR = Path(os.environ.get("STL_REPORTS_DIR", REPO_ROOT / "data" / "reports")).resolve()
METRICS_DIR = REPORTS_DIR / "metrics"
FIGURES_DIR = REPORTS_DIR / "figures"

GAMES = ("val", "lol")


def feed_path(game: str, series_id: str) -> Path:
    return DATA_DIR / game / f"events_{series_id}_grid.jsonl.zst"


def supplement_path(series_id: str) -> Path:
    return DATA_DIR / "val-ability-supplements" / f"{series_id}.jsonl.zst"
