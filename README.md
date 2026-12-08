# Team Scouter

A scouting tool for VALORANT coaches and analysts. Entry for the Cloud9 x JetBrains "Sky's The Limit" hackathon
(VALORANT category).

The coach adds an opponent's games, reviews each one - Replay, Utility, Stats, Heatmap - writes up an evaluation with
snapshots, and can ask little homie, an assistant that answers only from the match data and names the rounds behind
every answer.

The web app shell is ready.
The local match service reads games, rounds and replay events.

- What we are building: `PRODUCT.md`
- What it looks like: the clickable prototype (private link, held by the team)
- The plan and who is doing what: Linear, project "Team Scouter - web app"
- How it fits together: `docs/ARCHITECTURE.md`

## Repository

| Path | Contents |
|---|---|
| `PRODUCT.md` | Who it is for, what it does, the principles |
| `web/` | Team Scouter web app |
| `docs/` | Architecture, API contract, data licensing, decisions, testing, the little homie design |
| `service/` | Read-only local match API and its invented demo game |
| `scripts/` | `check_no_restricted_data.py` (commit guard) |
| `fixtures/synthetic/` | Hand-made data for development and tests |
| `data/` | Local only, git-ignored: everything built from the licensed data |

## Getting started

```sh
git config core.hooksPath .githooks          # restricted-data guard on every commit
```

Use Node.js 24 LTS and npm. From the repository root, run `npm --prefix web ci` once to install dependencies,
then run `npm --prefix web run dev` to start the app. Open the URL Vite prints. See [the web app README](web/README.md)
for routes and checks.

With uv installed, start the service from the repository root:

```sh
uv run --locked --directory service python server.py
```

Open `http://127.0.0.1:8000/games` to see the game list. With no local dataset, the service shows an invented
practice game. See [service setup and tests](service/README.md) and the [API contract](docs/API_CONTRACT.md).

Working with real match data needs the licensed GRID starter repository cloned **next to** this repo
(`../stl-hackathon-2026-grid-starter`, or set `STL_DATA_DIR`). See `docs/DATA_LICENSING.md` and `docs/TESTING.md`.

## Data

This repository contains no GRID data and nothing derived from it. The data is proprietary to Cloud9 / GRID / Riot
Games and licensed only for the hackathon; it is loaded from a local clone at run time.

## Licence

Code: MIT (`LICENSE`). The licence does not extend to the hackathon data.
