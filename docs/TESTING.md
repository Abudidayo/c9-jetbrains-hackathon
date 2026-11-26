# Testing

## Runs anywhere (no GRID data)

```sh
cd backend && uv sync && uv run ruff check . && uv run pytest -q    # 18 synthetic-data tests
python3 scripts/check_no_restricted_data.py --all                   # restricted-data guard
```

CI (`.github/workflows/ci.yml`) runs both on every push to `main` and every pull request.

## Needs local GRID data (local mode only)

```sh
STL_DATA_DIR=<GRID starter clone> STL_DERIVED_DIR=<derived dir> \
MOTIF_SCOUT_REFERENCE=<research repo>/reports/metrics/phase4_playbook.json \
uv run --project backend python scripts/check_golden.py
```

Reproduces the Phase 4 results and compares them with the research reference: round and series counts, the class
counts and rate ratios of all four families, and the 11 retained ordered patterns with their statistics. It takes
about a minute. Last run 2026-11-26, `PYTHONHASHSEED=123`: identical. Run it after **any** change under
`backend/src/stl_research/` and before every release.

## Rules

- Tests use synthetic data only; never commit a test fixture built from GRID data (`fixtures/synthetic/README.md`).
- An analytical change needs a DECISIONS entry, a regression test and a golden run. If the golden output changes on
  purpose, record the old and new numbers in the DECISIONS entry.
- Acceptance criteria to cover as the product grows: PRD section 16 (analytical, data reliability, application,
  licensing and human evaluation).
