# Motif Scout

Evidence-gated tactical intelligence for professional VALORANT teams.
*Discover the pattern. Verify the evidence. Prepare the counter.*

Entry for the Cloud9 x JetBrains "Sky's The Limit" hackathon (VALORANT category). Motif Scout finds ordered
multi-agent utility sequences an opponent repeats, tests them against teams playing the same composition and against
later matches, and turns the ones that hold up into a map-first scouting and counter-prep workflow.

**Status: Sprint 0 (foundation).** The validated analysis engine and the data guard rails are in place; the app is not
built yet. Plan: `docs/DEVELOPMENT_PLAN.md`.

## Repository

| Path | Contents |
|---|---|
| `docs/` | PRD, architecture, API contract (draft), data licensing, decisions, plan, testing, submission checklist, JetBrains workflow log, human evaluation |
| `backend/` | Python 3.14 / uv. The Phase 4 motif engine (`src/stl_research/`) and its tests |
| `frontend/` | Not scaffolded yet (D-006) |
| `scripts/` | `check_no_restricted_data.py` (commit guard), `check_golden.py` (reproduce Phase 4 results) |
| `fixtures/synthetic/` | Hand-made data for development and tests |
| `data/` | Local only, git-ignored: extracts and metrics built from the licensed data |

## Getting started

```sh
git config core.hooksPath .githooks          # restricted-data guard on every commit
cd backend && uv sync && uv run pytest -q
```

Analysis on real data needs the licensed GRID starter repository cloned **next to** this repo
(`../stl-hackathon-2026-grid-starter`, or set `STL_DATA_DIR`). See `docs/DATA_LICENSING.md` and `docs/TESTING.md`.

## Data

This repository contains no GRID data and nothing derived from it. The data is proprietary to Cloud9 / GRID / Riot
Games and licensed only for the hackathon; it is loaded from a local clone at run time.

## Licence

Code: MIT (`LICENSE`). The licence does not extend to the hackathon data.
