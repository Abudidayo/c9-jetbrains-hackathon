# Architecture

Status 2026-12-07: design agreed, nothing built. The stack is not chosen yet (DECISIONS D-024). This page names the
parts and how they depend on each other; it gets filled in as the Foundation issue is built.

```text
GRID data repo (outside this repo, STL_DATA_DIR)          licensed, never committed
        |
        v
Game import            brings one game in and stores it under data/ (git-ignored)
        |
        v
Local data service     read-only, 127.0.0.1 only: games, rounds, players, events over time
        |
        +--> Numbers          duels, economy, ability use, positions - one tested place for every count
        |        |
        |        +--> Little homie harness    tools that find and count, a local model, a checker
        |
        v
Web app                My team, Library, Add a game, Game review (Replay, Utility, Stats, Heatmap, Evaluations)
        ^
        |
Saved work             the coach's own drawings, evaluations and chosen team, on this machine
```

## The parts

| Part | What it does | Linear |
|---|---|---|
| Game import | Reads a game the coach picks and stores it locally in the form the data service reads | Foundation |
| Local data service | Answers every screen's questions about a game. Read-only, loopback only | Foundation |
| Saved work | Keeps what the coach makes, separate from the match data | Foundation |
| App shell, game card, review frame, map view | The shared interface parts every screen is built from | Foundation |
| Numbers | Works out every count the app shows. Screens and little homie both read from here | Stats, Utility, Heatmap |
| Screens | What the coach sees | Library, My team, Replay, Utility, Stats, Heatmap, Evaluations |
| Little homie harness | Tools, checker, model and the character on screen (`research/assistant-harness.md`) | Little homie agent harness |

## What exists today

- `backend/src/stl_research/` - code from the research phase that reads the GRID data (`ingestion`, `profiling`) and
  the earlier pattern engine (`valorant`). The reading code is the starting point for the game import and the data
  service. Whether the pattern engine stays is an open question (DECISIONS D-025).
- `scripts/check_no_restricted_data.py`, the pre-commit hook and the CI job that keep data out of the repo.

## Principles

- Everything that touches match data runs on the coach's machine. No cloud backend, no database server.
- Nothing is counted in the browser. A number on screen and a number in a little homie answer come from the same code.
- Every number carries what it was counted over. Missing data is `null` with a reason, never `0`.
- Restricted data is removed when a public build is made, never hidden in the UI (`DATA_LICENSING.md`).
- The public version is built only from an invented sample game.
