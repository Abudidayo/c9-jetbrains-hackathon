# Testing

## Runs anywhere (no GRID data)

```sh
cd backend && uv sync && uv run ruff check . && uv run pytest -q    # 18 synthetic-data tests
python3 scripts/check_no_restricted_data.py --all                   # restricted-data guard
```

CI (`.github/workflows/ci.yml`) runs both on every push to `main` and every pull request.

Limit: CI has no GRID data, so the guard's scan for real series IDs only runs locally. It depends on every clone
enabling the hook (`git config core.hooksPath .githooks`; `git config core.hooksPath` must print `.githooks`). There
is no frontend job yet; add lint, type check and Vitest when the frontend is scaffolded.

## Needs local GRID data (local mode only)

```sh
STL_DATA_DIR=<GRID starter clone> STL_DERIVED_DIR=<derived dir> \
MOTIF_SCOUT_REFERENCE=<research repo>/reports/metrics/phase4_playbook.json \
uv run --project backend python scripts/check_golden.py
```

Reproduces the Phase 4 results and compares them with the research reference: round and series counts, the class
counts and rate ratios of all four families, and the 11 retained ordered patterns with their statistics. It takes
about a minute. Run it after **any** change under `backend/src/stl_research/` and before every release.

| Date | Machine | `PYTHONHASHSEED` | Result |
|---|---|---|---|
| 2026-11-26 | Abudi | 123 | identical |
| 2026-11-27 | Abudi | 7 | identical |
| 2026-11-27 | Abudi | 0 | identical |

Three different hash seeds give the same output, which covers the PRD 16 criterion "deterministic across equivalent
runs" on one machine. Not yet run on a second machine (D-019).

## Rules

- Tests use synthetic data only; never commit a test fixture built from GRID data (`fixtures/synthetic/README.md`).
- An analytical change needs a DECISIONS entry, a regression test and a golden run. If the golden output changes on
  purpose, record the old and new numbers in the DECISIONS entry.
- Acceptance criteria to cover as the product grows: PRD section 16 (analytical, data reliability, application,
  licensing and human evaluation). Human evaluation is tracked in `EVALUATION.md`; the public payload validator is
  specified in D-015.
