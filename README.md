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
| `scripts/` | `check_no_restricted_data.py` (commit guard) |
| `fixtures/synthetic/` | Hand-made data for development and tests |
| `data/` | Local only, git-ignored: everything built from the licensed data |

## Getting started

```sh
git config core.hooksPath .githooks          # restricted-data guard on every commit
```

Working with real match data needs the licensed GRID starter repository cloned **next to** this repo
(`../stl-hackathon-2026-grid-starter`, or set `STL_DATA_DIR`). See `docs/DATA_LICENSING.md` and `docs/TESTING.md`.

## Data

This repository contains no GRID data and nothing derived from it. The data is proprietary to Cloud9 / GRID / Riot
Games and licensed only for the hackathon; it is loaded from a local clone at run time.

## Licence

Code: MIT (`LICENSE`). The licence does not extend to the hackathon data.
