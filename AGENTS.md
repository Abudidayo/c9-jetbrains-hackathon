# AGENTS.md

Instructions for every coding agent working in this repository (Junie, Claude Code, Codex, ...). Both developers'
agents follow the same files; if something here conflicts with your own defaults, this file wins.

## Read first

1. `docs/PRD.md` - product scope and principles (source of truth).
2. `docs/DATA_LICENSING.md` - what may never enter the repo or leave the machine.
3. `docs/DECISIONS.md` - accepted and proposed decisions. Don't build on a Proposed one without agreement.
4. `docs/DEVELOPMENT_PLAN.md` - current sprint, owners, open questions.
5. `docs/SUBMISSION.md` - what the competition requires. `docs/JETBRAINS_WORKFLOW.md` - log real JetBrains tool use as
   it happens. `docs/EVALUATION.md` - human testing; record only what was observed.

## Hard rules

- **Never commit GRID data or anything derived from it**, including aggregate metrics, fixtures sampled from real data
  and generated public payloads. Never `git add -A` / `git add .`; stage files by name and read
  `git diff --cached --name-only` first. Enable the guard once per clone: `git config core.hooksPath .githooks`.
- Don't upload GRID data or derivatives to third-party services (no hosted LLMs over the data, no embeddings, no cloud
  databases).
- **Don't change the methodology** in `backend/src/stl_research/` (pattern definitions, peer cohorts, tests,
  corrections, classes) without a DECISIONS entry, a regression test and a passing `scripts/check_golden.py`
  (`docs/TESTING.md`). Never tune it to produce more Robust results.
- Don't fabricate research results, human feedback or IDE usage logs.
- Keep engine classes and coach-facing labels separate (D-008); never show Exploratory or untestable motifs as
  validated; never draw cast positions as landing positions; never present round outcomes as caused by a motif.
- Don't modify a component another developer owns (`docs/ARCHITECTURE.md`) without coordinating in a pull request.
- Don't create competing implementations, a second frontend, or a different API schema. Shared types come from
  `docs/API_CONTRACT.md`.

## Conventions

- Python 3.14, uv, ruff (line length 120), pytest. Run from `backend/`.
- Small pull requests into `main`; CI must be green. Record decisions in `docs/DECISIONS.md`.
- Code, docs and commit messages in English. Use the plain hyphen, not the em dash, in new docs.
