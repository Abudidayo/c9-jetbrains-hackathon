# Team Scouter

A scouting tool for VALORANT coaches and analysts. Entry for the Cloud9 x JetBrains "Sky's The Limit" hackathon
(VALORANT category).

The coach adds an opponent's games, reviews each one - Replay, Utility, Stats, Heatmap - writes up an evaluation with
snapshots, and can ask little homie, an assistant that answers only from the match data and names the rounds behind
every answer.

**Status: design agreed, build not started.**

- What we are building: `PRODUCT.md`
- What it looks like: the clickable prototype (private link, held by the team)
- The plan and who is doing what: Linear, project "Team Scouter - web app"
- How it fits together: `docs/ARCHITECTURE.md`

## Repository

| Path | Contents |
|---|---|
| `PRODUCT.md` | Who it is for, what it does, the principles |
| `docs/` | Architecture, API contract, data licensing, decisions, testing, the little homie design |
| `backend/` | Python 3.14 / uv. Code that reads the match data, kept from the earlier research phase |
| `scripts/` | `check_no_restricted_data.py` (commit guard), `check_golden.py` (research engine check) |
| `fixtures/synthetic/` | Hand-made data for development and tests |
| `data/` | Local only, git-ignored: everything built from the licensed data |

## Getting started

```sh
git config core.hooksPath .githooks          # restricted-data guard on every commit
cd backend && uv sync && uv run pytest -q
```

Working with real match data needs the licensed GRID starter repository cloned **next to** this repo
(`../stl-hackathon-2026-grid-starter`, or set `STL_DATA_DIR`). See `docs/DATA_LICENSING.md` and `docs/TESTING.md`.

## Data

This repository contains no GRID data and nothing derived from it. The data is proprietary to Cloud9 / GRID / Riot
Games and licensed only for the hackathon; it is loaded from a local clone at run time.

## Earlier work

The project started as "Motif Scout", a pattern finder. Its documents and app code are not in this branch any more.
They are kept under the tags `archive/motif-scout-docs`, `archive/plan-v1`, `archive/foundation-v1` and
`archive/data-server-v1`.

## Licence

Code: MIT (`LICENSE`). The licence does not extend to the hackathon data.
