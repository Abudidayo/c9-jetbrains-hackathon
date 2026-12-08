# AGENTS.md

Instructions for every coding agent working in this repository (Junie, Claude Code, Codex, ...). Both developers'
agents follow the same files; if something here conflicts with your own defaults, this file wins.

## Read first

1. `PRODUCT.md` - what Team Scouter is, who it is for, and its principles.
2. `docs/DATA_LICENSING.md` - what may never enter the repo or leave the machine.
3. `docs/DECISIONS.md` - accepted and proposed decisions. Don't build on a Proposed one without agreement.
4. `docs/ARCHITECTURE.md` - the parts of the app and how they fit.
5. The Linear issue you are working on (project "Team Scouter - web app"). It says what to build, which prototype
   board to match, and when it is done.

The clickable prototype is the source of truth for look and behaviour. The link is on every Linear issue.

## Hard rules

- **Never commit GRID data or anything derived from it**, including aggregate metrics, fixtures sampled from real data
  and generated public payloads. Never `git add -A` / `git add .`; stage files by name and read
  `git diff --cached --name-only` first. Enable the guard once per clone: `git config core.hooksPath .githooks`.
- Don't upload GRID data or derivatives to third-party services (no hosted LLMs over the data, no embeddings, no cloud
  databases). No GRID-derived numbers in Linear, pull requests or published pages.
- Samples and demo data are invented and labelled as invented.
- Don't fabricate research results, human feedback or IDE usage logs.
- Never draw cast positions as landing positions. Never present a round outcome as caused by a habit.
- Every number the app shows comes with what it was counted over. Missing data is shown as missing, never as zero.
- Little homie never produces a number itself: plain code finds the facts and plain code checks the answer
  (`docs/research/assistant-harness.md`).
- Whoever takes a big Linear issue owns it and its sub-issues. Don't change work under someone else's big issue
  without coordinating in a pull request.
- Don't create competing implementations, a second frontend, or a different API schema. Shared types come from
  `docs/API_CONTRACT.md`.
- No jargon in the product UI. Use the words a coach uses.

## Agent roles

- Junie is the reviewer for every pull request (`.junie/guidelines.md`). Other agents build. Ask for a review by
  commenting `/junie review` on the pull request when it is ready, not after every push (`docs/junie-review.md`).
- After each real agent task, add one line to `docs/build-log.md`. It is our evidence of JetBrains use. Junie review
  rows are written by `scripts/junie_review.py log` from the real review records; don't add them by hand.

## Conventions

- Stack (DECISIONS D-024): React + TypeScript + Vite + Tailwind web app; Python data service (uv, ruff, pytest,
  FastAPI on `127.0.0.1`). Python reads the match data and does all the counting; the web app only shows it.
- Data shapes are defined once, in the Python service. TypeScript types are generated from its OpenAPI schema, never
  written by hand.
- Team colours (D-027): the coach's team is always Cloud9 blue, the opponent one other colour, for the whole game.
- Small pull requests into `main`; CI must be green. Record decisions in `docs/DECISIONS.md`.
- Code, docs and commit messages in English. Use the plain hyphen, not the em dash, in new docs.
