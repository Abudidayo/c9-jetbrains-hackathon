# Decisions

One entry per decision. Status is **Accepted** (agreed by both developers or forced by a hard constraint) or
**Proposed** (needs the other developer's agreement before code depends on it). Add new entries at the bottom.

## D-001 Category and product - Accepted

VALORANT, product Motif Scout (PRD sections 1 and 4). Decided in the research repo's `category_decision.md`, section 6,
after Abudi's ratings passed gate V2. Not to be reopened.

## D-002 Reuse the Phase 4 engine unchanged - Accepted

The research package `stl_research` (VALORANT path, ingestion, profiling) is copied into `backend/src/stl_research/`
byte for byte, except `config.py` (D-003). It keeps its name so every file can be compared with the research copy
(`backend/ENGINE_PROVENANCE.md`). The League of Legends and evaluation modules are not copied. `scripts/check_golden.py`
reproduced the Phase 4 reference exactly on 2026-11-26 (`PYTHONHASHSEED=123`): rounds 28,561, series 817; ordered
490 candidates / 154 testable / 5 Robust / 6 Promising; shuffled-order null 0 Robust.

Follow-up (Proposed): wrap the engine behind a `motif_scout` service layer instead of renaming it, so the methodology
files stay comparable with the research copy.

## D-003 All engine output goes to git-ignored `data/` - Accepted

`config.py` differs from the research copy only in its default paths: the data repo defaults to a sibling of this
repo, and derived data, logs and aggregate metrics default to `data/` at the repo root. Reason: in the research repo
`reports/metrics/` was committed; here nothing the engine writes may land in a tracked folder (DATA_LICENSING rule 3).

## D-004 Repository - Accepted

`Abudidayo/motif-scout` on GitHub, code only, MIT licence (OSI, required by the competition). Created **private** on
2026-11-26; to be made public before submission, after a final restricted-data check. Shared JetBrains project
settings (`.idea/` minus per-user files) and `.junie/` may be committed as IDE evidence once reviewed for secrets and
local paths.

## D-005 Restricted-data guard - Accepted

Pre-commit hook plus CI job running `scripts/check_no_restricted_data.py` (DATA_LICENSING, "Guard rails").

## D-006 Frontend stack - Proposed

PRD section 9: React + TypeScript + Vite + Tailwind, SVG maps, Recharts where useful, Vitest, Playwright. Not
scaffolded until both developers confirm it and the frontend owner is named.

## D-007 Backend API - Proposed

FastAPI in `backend/`, bound to `127.0.0.1` in local mode; contract in `API_CONTRACT.md` (draft). Public mode has no
API: a build step writes allowlisted aggregate JSON for static hosting.

## D-008 Coach-facing evidence labels - Proposed

Explicit one-to-one mapping from the engine's classes, never merged (PRD 8.2):

| Engine class | Coach-facing label |
|---|---|
| Robust | Validated team-specific pattern |
| Promising but uncertain | Promising pattern |
| (any class) with < 10 peer series | Recurring, not testable |
| Exploratory only | Exploratory observation |
| Not supported | Not distinctive |

"Recurring, not testable" takes precedence because the engine can never rate an untestable candidate above
Exploratory.

## D-009 Timing buckets - Proposed

Opening 0-5 s, Early > 5-20 s, Later > 20 s after the round-start reference (PRD 8.4). Facts from the engine: cast
times are `d_t_since_freeze_end`, and motifs only use casts 0-40 s after freeze end in full-buy attack rounds
(`playbook.py` docstring, `WINDOW`), so "Later" means 20-40 s. Open: confirm that GRID's freeze end equals barrier
drop before the UI says "barrier", and that the window is shown next to every motif.

Untestable candidates are recognisable in the engine output by `p is None` plus `status_note` "insufficient peer
evidence"; the engine then sets the class to Exploratory only (team rate >= 20%) or Not supported (D-008).
