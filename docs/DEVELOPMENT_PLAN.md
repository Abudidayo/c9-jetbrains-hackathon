# Development plan

Dates and scope: PRD sections 17-19. Internal submission 2027-01-10; official deadline 2027-01-12 11:00 PT.

## Sprint 0 - Foundation (2026-11-26 to 11-29)

| # | Task (PRD 17) | State |
|---|---|---|
| 1 | Inspect research repo and environment | done: research repo has no git history; engine, tests and derived extracts present on Abudi's machine |
| 2 | Shared product repo | done: `Abudidayo/motif-scout`, private for now (D-004) |
| 3 | Confirm engineering responsibilities | **open** (see below) |
| 4 | JetBrains IDE set up | open: each developer |
| 5 | Review current competition requirements | open |
| 6 | Record GRID licensing constraints | done: `DATA_LICENSING.md`; organiser question still open |
| 7 | GRID-safe repo structure | done: `.gitignore`, pre-commit hook, CI guard |
| 8 | Preserve and integrate the validated engine | done: copied unchanged (D-002), golden check identical |
| 9 | Reusable tests and golden metrics | done: 18 synthetic tests; `scripts/check_golden.py` (local data) |
| 10 | Architecture and API contract | draft: `ARCHITECTURE.md`, `API_CONTRACT.md` |
| 11 | Public-safe and local-only schemas | open (owner: backend) |
| 12 | Synthetic fixtures | open (after 11) |
| 13 | Frontend and backend scaffolding | open (after D-006, D-007 and ownership) |
| 14 | Dependencies for the first vertical slice | listed below |

## Open decisions (need both developers)

1. **Ownership.** Jessica: data, engine, backend, API, evidence schema (confirmed in PRD 14). Abudi: domain,
   workflow, map requirements, usability, demo narrative. Not yet decided: who owns the frontend, the evidence and
   ranking layer, and the public build.
2. **Frontend stack** (D-006) and **API framework** (D-007).
3. **When the repo goes public** (before submission at the latest).
4. **Jessica's GitHub username**, to add her as a collaborator.

## Dependencies for the Sprint 1 vertical slice (PB-1: 100 Thieves GC, Icebox)

- Jessica needs the GRID data repo locally and either the derived extracts (built with `stl run extract` and
  `stl run supplement`) or a copy shared within the team (licence s.4(a) allows team sharing, never via git).
- Agreed API types for MotifSummary and MotifDetail, and synthetic fixtures for them.
- Map asset for Icebox with a verified coordinate transform, and its licence source.
- Timing reference confirmed (D-009).
