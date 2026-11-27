## What and why

## Checklist

- [ ] Staged by file name; `git diff --cached --name-only` read; no GRID data or anything derived from it
- [ ] `cd backend && uv run ruff check . && uv run pytest -q` passes
- [ ] If anything under `backend/src/stl_research/` changed: DECISIONS entry, regression test, `scripts/check_golden.py` identical (or old and new numbers recorded)
- [ ] If the API shape changed: `docs/API_CONTRACT.md`, the FastAPI models and the TypeScript types updated together
- [ ] Touches only components I own (`docs/ARCHITECTURE.md`), or the owner is a reviewer
- [ ] JetBrains tool usage for this change logged in `docs/JETBRAINS_WORKFLOW.md` (or noted as done elsewhere)
