# Architecture

Status 2026-12-08: the local match service is available. Stack: React + TypeScript web app, Python data service (DECISIONS D-024). This page names the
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
        +--> Sign in         Auth0 checks credentials. The service checks a local session on each protected request.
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
| Sign in | Auth0 handles email, password and team name through the local service. The service stores local sessions with coach work. | Sign in |
| Saved work | Keeps what the coach makes, separate from the match data | Foundation |
| App shell, game card, review frame, map view | The shared interface parts every screen is built from | Foundation |
| Numbers | Works out every count the app shows. Screens and little homie both read from here | Stats, Utility, Heatmap |
| Screens | What the coach sees | Library, My team, Replay, Utility, Stats, Heatmap, Evaluations |
| Little homie harness | Tools, checker, model and the character on screen (`research/assistant-harness.md`). The tools in `service/scouter/harness/` reuse the panels' counting code. The checker turns down a draft whose numbers or rounds are missing from the tool results. | Little homie agent harness |

## What exists today

- `scripts/check_no_restricted_data.py`, the pre-commit hook and the CI job that keep data out of the repo.
- The local service reads the starter indexes and feeds directly, with an invented sample for demos and tests. See
  [the API contract](API_CONTRACT.md).
- Over named round sets, the harness counts buy levels with `economy`, player matchups with `duels`, kills and deaths
  by area with `count_kills`, recorded positions by area with `position_heat`, ability uses with `ability_use`, pairs of
  abilities with `ability_order`, plants and defuses with `spike`, guns held or used for kills with `weapon_use`,
  round wins with `rounds_won`, and player kill and death totals in the open game with `kill_totals`.
  `compare` puts two of these counts side by side.
- `map_areas` names the places on a map, and `agent_abilities` says what each ability does, in Riot's own words. Neither
  is match data.
- `answer_question` takes a question about the open game from start to finish. It builds the game state from the
  open game's record and the coach's view. It gets the rounds ready, lets the model run counts and name the rows
  that answer, then writes the sentences from those rows and checks them (D-054). Until the real model is connected,
  the tests run it with scripted replies on invented games.
- `harness/kept.py` keeps what the counts read out of a game beside that read of it, so the next count or question
  doesn't go through every recorded position again. A replaced game file is read, and counted, again.
- A question about what a team usually does, or about another team, reads that team's games in the library: this game,
  then the same map, then other maps when asked. `harness/whose.py` reads whose side and buys the question
  means, `harness/reach.py` picks the games, and `harness/wide.py` writes each row the model picks once for this game
  and once for each opponent.
- A question about how teams play against what the open round shows reads every team's games on that map.
  `harness/similar.py` finds the rounds that look like the open one and counts what the other side did in them, and
  `harness/setup_answer.py` reads the question and writes the answer, each team on its own.

## Principles

- Everything that touches match data runs on the coach's machine. No cloud backend, no database server.
- Match numbers are counted in the service. A number on screen and a number in a little homie answer come from the
  same code. Add a game is an exception: it adds up the wins, losses and rounds of the games it found in the browser
  (`web/src/games/GameFinder.tsx`).
- Every number carries what it was counted over. Missing data is `null` with a reason, never `0`.
- Restricted data is removed when a public build is made, never hidden in the UI (`DATA_LICENSING.md`).
- The public version is built only from an invented sample game.
