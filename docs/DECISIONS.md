# Decisions

One entry per decision. Status is **Accepted** (agreed by both developers or forced by a hard constraint) or
**Proposed** (needs the other developer's agreement before code depends on it). Add new entries at the bottom.

Decisions D-001, D-002 and D-006 to D-022 belonged to the earlier "Motif Scout" plan and were removed on 2026-12-07.
They can be read under the tag `archive/motif-scout-docs` and in the closed pull requests. The numbers are not reused.

## D-003 Everything built from the data goes to git-ignored `data/` - Accepted

Nothing the backend writes from the licensed data may land in a tracked folder (DATA_LICENSING rule 3). The data repo
defaults to a sibling of this repo; extracts, logs and metrics default to `data/` at the repo root.

## D-004 Repository - Accepted

`Abudidayo/c9-jetbrains-hackathon` on GitHub, code only, MIT licence (OSI, required by the competition). Private for
now; to be made public before submission, after a final restricted-data check. Shared JetBrains project settings
(`.idea/` minus per-user files) and `.junie/` may be committed as IDE evidence once reviewed for secrets and local
paths.

## D-005 Restricted-data guard - Accepted

Pre-commit hook plus CI job running `scripts/check_no_restricted_data.py` (DATA_LICENSING, "Guard rails").

## D-023 Product: Team Scouter, built from the prototype - Proposed

VALORANT category. The product is Team Scouter as described in `PRODUCT.md`: My team, Library, game review (Replay,
Utility by ability, Stats with Duels and Economy, Heatmap, Evaluations) and little homie. The clickable prototype is
the source of truth for look and behaviour. Out: combos, lineups, first kills. Abudi agreed the design on 2026-12-07;
Proposed until Jessica has agreed.

## D-024 Stack - Proposed

React + TypeScript + Vite + Tailwind for the web app; Python (uv, ruff, pytest) with a small local server bound to
`127.0.0.1` for the backend. To be confirmed or changed on the Foundation issue before any app code is written.

## D-025 The research engine in `backend/src/stl_research/` - Proposed

The reading code (`ingestion`, `profiling`) is kept as the starting point for the game import and the data service.
The pattern engine (`valorant/playbook*.py`, `site_v2.py`, `experiments.py`), its golden check and its tests are not
used by Team Scouter. Proposed: remove them once Jessica agrees, since she brought the engine in. Until then they stay
and the rule in `AGENTS.md` about changing them applies.

## D-026 How work is tracked - Accepted

Linear, project "Team Scouter - web app". One big issue per feature with its sub-issues nested under it. Foundation is
done first by one person and unlocks the rest. Whoever takes a big issue owns all of its sub-issues. Open decisions
sit on the big issue they affect and are recorded here once settled.
