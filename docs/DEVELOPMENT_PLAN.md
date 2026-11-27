# Development plan

Dates and scope: PRD sections 17-19. Internal submission 2027-01-10; official deadline 2027-01-12 11:00 PT.

Owner codes: **J** Jessica, **A** Abudi, **TBD** waits for the ownership decision below. An owner marked "(proposed)"
is a suggestion, not an agreement.

## Sprint 0 - Foundation (2026-11-26 to 11-29)

| # | Task (PRD 17) | Owner | State |
|---|---|---|---|
| 1 | Inspect research repo and environment | A | done: research repo has no git history; engine, tests and derived extracts present on Abudi's machine |
| 2 | Shared product repo | A | done: `Abudidayo/motif-scout`, private for now (D-004) |
| 3 | Confirm engineering responsibilities | J + A | **open** (see "Open decisions") |
| 4 | JetBrains IDE set up | each | open; log the first session in `JETBRAINS_WORKFLOW.md` |
| 5 | Review current competition requirements | A | drafted from the 2026-11-25 research in `SUBMISSION.md`; re-verify against the live rules |
| 6 | Record GRID licensing constraints | A | done: `DATA_LICENSING.md`; organiser question still open |
| 7 | GRID-safe repo structure | A | done: `.gitignore`, pre-commit hook, CI guard |
| 8 | Preserve and integrate the validated engine | A | done: copied unchanged (D-002), golden check identical |
| 9 | Reusable tests and golden metrics | A | done: 18 synthetic tests; `scripts/check_golden.py` (local data) |
| 10 | Architecture and API contract | J | draft: `ARCHITECTURE.md`, `API_CONTRACT.md`; type fields and metric definitions not written yet |
| 11 | Public-safe and local-only schemas | J | open; allowlist rules proposed in D-015 |
| 12 | Synthetic fixtures | J (proposed) | open (after 11) |
| 13 | Frontend and backend scaffolding | TBD | open (after D-006, D-007 and ownership) |
| 14 | Dependencies for the first vertical slice | A | listed below |

### Sprint 0 exit criteria (PRD 17)

| Criterion | State |
|---|---|
| Both developers share the same specification | open: Jessica has not been given repo access yet |
| Repository structure is established | met |
| Component ownership is clear | open |
| Restricted data exclusions are verified | met (hook + CI; see TESTING for the CI limit) |
| Existing analytical tests run in the permitted environment | met on Abudi's machine; not yet on Jessica's |
| API schema is available to both agents | open: endpoints drafted, types not defined |
| No duplicate implementation work is underway | met (nothing scaffolded) |

Sprint 0 cannot close until rows 3, 10 and 11 are done. If they slip past 11-29, Sprint 1 starts with them and its
own scope shrinks by the same amount; do not start parallel feature work on an unfrozen contract.

## Open decisions (need both developers)

| # | Decision | Needed by | Blocks |
|---|---|---|---|
| 1 | **Ownership.** Jessica: data, engine, backend, API, evidence schema (PRD 14). Abudi: domain, workflow, map requirements, usability, demo narrative. Undecided: frontend, evidence and ranking layer, public build | 11-29 | scaffolding, all of Sprint 1 |
| 2 | **Jessica's GitHub username**, to add her as a collaborator | 11-29 | everything Jessica does |
| 3 | **Frontend stack** (D-006, D-012) and **API framework** (D-007) | 11-29 | scaffolding |
| 4 | **How Jessica gets the data, the extracts and the golden reference** (D-019) | 11-30 | her local mode and golden check |
| 5 | **Ranking method** (D-010) | 12-01 | "automatically surface PB-1" |
| 6 | **Map assets and coordinate transform** (D-014) | 12-01 | map-first view |
| 7 | **Scope changes to P0** (D-011, D-013) | 12-01 | Sprint 2 size |
| 8 | **Cloud9 use case** (D-016) | 12-06 | demo narrative, Sprint 3 |
| 9 | ~~Public hosting (D-017)~~ decided 2026-11-27: Vercel | done | public build |
| 10 | **When the repo goes public** (D-004) | 01-05 | submission |

Proposed entries D-010 to D-020 in `DECISIONS.md` hold a concrete suggestion for each; none is agreed.

## Foundation layer (D-021, proposed 2026-11-27)

The map board, match playback, replay import and per-match feedback are tracked ticket by ticket in the Linear project
"Foundation" (C9-6 to C9-21), in five waves; this file does not repeat them. Hosting is Vercel (D-017). The Sprint 1
slice below is built on this board once its map stage exists (C9-11). Capacity for it is not yet in the table at the
end of this plan.

## Dependencies for the Sprint 1 vertical slice (PB-1: 100 Thieves GC, Icebox)

- Jessica needs the GRID data repo locally and either the derived extracts (built with `stl run extract` and
  `stl run supplement`) or a copy shared within the team (licence s.4(a) allows team sharing, never via git). D-019.
- Agreed API types for MotifSummary and MotifDetail, and synthetic fixtures for them.
- A ranking rule (D-010), even a minimal one, so PB-1 is surfaced by the pipeline and not hardcoded (PRD 18).
- Map asset for Icebox with a verified coordinate transform, and its licence source (D-014).
- Timing reference confirmed (D-009).

## Sprint 1 - First end-to-end vertical slice (2026-11-30 to 12-06)

Journey: select 100 Thieves GC -> Icebox -> PB-1 surfaced -> map-first evidence card -> notes -> Markdown report.

| Task | Owner |
|---|---|
| `motif_scout` service layer over the unchanged engine (D-002 follow-up) | J |
| Freeze `API_CONTRACT.md` types for Team, Map, DatasetCoverage, MotifSummary, MotifDetail; generate TypeScript types | J |
| Synthetic fixtures for those types | J (proposed) |
| Local API: teams, maps, coverage, motifs, motif detail; API contract tests | J |
| Ranking v1 (D-010) with tests | TBD |
| Coach-label mapping (D-008) including "Recurring, not testable" as a first-class state | TBD |
| Public-safe schema and `scripts/validate_public_payload.py` (D-015) | TBD |
| App shell, opponent and map selection, motif cards, loading / empty / error states | TBD (frontend) |
| Map-first motif detail: cast regions, ordered sequence, team vs peer, class, persistence, engine scope note (D-009) | TBD (frontend) |
| Coach notes in browser storage; add motif to report; Markdown export | TBD (frontend) |
| Icebox asset, transform check against known callouts, attribution (D-014) | A + frontend owner |
| Send the organiser question on per-round excerpts (`DATA_LICENSING.md`) | A |
| Decide the Cloud9 use case (D-016) | J + A |
| Frontend CI job (lint, type check, Vitest) once scaffolded | frontend owner |

Exit criteria: PRD 18. Not done until both developers can run the slice with documented commands.

## Sprint 2 - Motif Explorer (12-07 to 12-13)

| Task | Owner |
|---|---|
| All teams and maps the engine covers; coverage and denominators visible | J |
| Display filters: evidence class, composition, ability, timing bucket (API_CONTRACT) | J + frontend |
| Date and patch handling per D-013 | J |
| Timing buckets (D-009), after confirming the freeze-end reference | J; A confirms wording |
| Round context, descriptive only (PRD 8.6) | J |
| Basic staleness states (D-018) | J |
| Supporting and counterexample rounds, local mode only | J + frontend |
| Pace: review representative rounds and agree thresholds (D-011) | A + J |
| **Integration checkpoint 12-13**: both run local mode on real data; public build passes the payload validator | J + A |

## Sprint 3 - Coaching workspace (12-14 to 12-20)

| Task | Owner |
|---|---|
| Counter-prep cards and preparation checklist | frontend; A reviews |
| Scouting report workflow, public-mode export without restricted excerpts | frontend |
| Public-safe binned maps (>= 2 casts per cell or the confirmed minimum) | J |
| Cloud9 demonstration built from D-016 | A + J |
| First public deployment to the chosen host (D-017) | TBD (public build) |
| Recruit the second VALORANT tester (`EVALUATION.md`) | A |
| **Integration checkpoint 12-20**: full workflow in both modes | J + A |

## Sprint 4 - Product completion (12-21 to 12-29)

Remaining P0, usability sessions (`EVALUATION.md`), golden run, performance, accessibility, visual polish, deployment
preparation. This sprint spans the holidays: fill in "Capacity" before relying on it.

## Feature freeze, QA and submission

| Dates | Work |
|---|---|
| 12-30 | Feature freeze |
| 12-30 to 01-05 | Bug fixing; golden run; public build and licensing verification; repo made public after a final restricted-data check |
| 01-06 to 01-10 | Video under 3 minutes, methodology write-up, JetBrains tooling explanation, bonus case study, `SUBMISSION.md` checklist complete, submit |
| 01-12 11:00 PT | Official deadline (buffer only) |

## Capacity

The PRD's 50-55 person-days is an estimate, not confirmed capacity. Each developer fills in their own row; nobody
fills it in for the other.

| Developer | Days available 11-30 to 12-29 | Days available 12-30 to 01-10 | Known absences |
|---|---|---|---|
| Jessica | | | |
| Abudi | | | |

If the total is well under 50, cut in this order: P2, P1, then the P0 reductions proposed in D-011 and D-013.

## Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Ownership stays open | no frontend, Sprint 1 slips | decide by 11-29; default proposal in the decisions table |
| Cloud9 use case is weak (research: only a "weak pass") | fails the category's one "must" | decide in Sprint 1 (D-016), not Sprint 3 |
| Most team-maps show "Recurring, not testable" | product looks empty | design that state and the empty state first (D-008); demo contrasts it with a Robust motif |
| Organisers do not clear per-round excerpts, or answer late | public demo is aggregate-only | build aggregate-only by default; ask in Sprint 1 |
| Map asset permission unclear | no map-first view in public | own schematic fallback (D-014) |
| JetBrains use not evidenced | fails stage one or loses Technological Implementation points | log from the first session (`JETBRAINS_WORKFLOW.md`) |
| Research repo exists on one machine with no history | golden reference and provenance lost | D-020 |
| No second VALORANT tester | human-evaluation criterion unmet | recruit in Sprint 3, not Sprint 4 |
| P0 larger than capacity | unfinished core workflow | D-011, D-013; workflow before dashboards (PRD 5) |
