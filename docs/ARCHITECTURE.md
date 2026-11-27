# Architecture

Status 2026-11-26: the engine and the data guard rails exist; the API and the frontend are proposed (D-006, D-007).

```text
GRID data repo (outside this repo, STL_DATA_DIR)
        |  streaming zstd reader            backend/src/stl_research/ingestion
        v
Parquet extracts in data/derived/           backend/src/stl_research/profiling (uv run stl run extract ...)
        |  DuckDB views                     profiling/db.py: connect()
        v
Phase 4 motif engine                        valorant/playbook.py + playbook_v2.py (unchanged, D-002)
        v
Product evidence layer (to build)           ranking, timing, pace, context, staleness, coach-label mapping
       /                         \
      v                           v
Local FastAPI (127.0.0.1)    Public build: allowlisted aggregate JSON -> static hosting
      v                           v
Local frontend               Static public frontend (same code, public data schema)
```

## Components and owners

| Component | Folder | Owner | State |
|---|---|---|---|
| Ingestion + extracts | `backend/src/stl_research/{ingestion,profiling,discovery}` | Jessica | copied, tested |
| Motif engine | `backend/src/stl_research/valorant` | Jessica | copied, golden check passes |
| Evidence layer + ranking | `backend/src/motif_scout/` (to create) | TBD | not started |
| Local API | `backend/src/motif_scout/api/` (to create) | Jessica (PRD 14) | contract draft |
| Public build + payload validator | `scripts/build_public_demo.py`, `scripts/validate_public_payload.py` | TBD | not started |
| Frontend: map board, playback, import, feedback (D-021) | `frontend/` | TBD | in progress (Linear project "Foundation") |
| Shared formats: MatchTimeline, BoardDoc | `contract/`, `fixtures/synthetic/` | TBD | proposed, `API_CONTRACT.md` |
| Domain validation, map requirements, counter-prep workflow | docs, review sessions | Abudi | ongoing |

"TBD" rows wait for the ownership decision in `DEVELOPMENT_PLAN.md`.

## Principles

- The engine is the intelligence. No LLM features, no vector DB, no extra database server, no cloud backend, no auth.
- Restricted fields are removed at build time, never hidden in the UI (DATA_LICENSING).
- A display filter never relabels a precomputed result as recomputed for a new cohort (PRD 11): every number carries
  which cohort produced it.
- Missing data is `null` with a reason, never `0`.
- Coach notes and draft reports live in browser storage on the coach's machine (local mode). They contain no GRID data
  in public mode.
