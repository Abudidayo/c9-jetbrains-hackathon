# JetBrains workflow log

The competition requires real use of a JetBrains tool and scores how thoroughly it is used (`SUBMISSION.md`). PRD 20
asks for evidence of development sessions, agent-generated changes, human review, test generation, debugging,
refactoring, failed approaches and corrected outputs. That evidence cannot be reconstructed afterwards, so it is
written down as it happens.

**Never invent an entry.** If a change was made outside a JetBrains tool, the log says so.

## Baseline (honest starting point)

The Sprint 0 foundation (commits `5ebeaea`, `53ae5c2` and the planning documents that followed) was produced with a
coding agent (Claude Code) outside a JetBrains IDE, working on Abudi's machine. It consists of the engine copy, the
data guard, CI and documentation. The rules allow other editors alongside JetBrains tools, but this part does not
count as JetBrains usage and must not be described as such.

## Setup checklist (each developer)

- [ ] JetBrains IDE installed and licensed (All Products Pack code from registration); name and version noted below.
- [ ] Project opened in the IDE; Python interpreter set to `backend/.venv` (uv).
- [ ] Junie and/or Air enabled if used; note which.
- [ ] AI data-sharing and retention settings checked against `DATA_LICENSING.md` rule 4 before any agent sees GRID
      data.
- [ ] `.idea/` reviewed before the first commit of it: no secrets, no absolute local paths, no data source
      definitions (`.gitignore` already drops per-user files).

| Developer | IDE and version | Junie / Air | Date set up |
|---|---|---|---|
| Jessica | | | |
| Abudi | | | |

## Log

One row per working session or notable event. Link the commit or pull request. Keep screenshots or screen
recordings outside the repo unless they show no GRID data.

| Date | Who | Tool (IDE / Junie / Air) | What was done | What the human changed or rejected | Commit / PR |
|---|---|---|---|---|---|
| | | | | | |

Worth recording in particular: an agent suggestion that was wrong and how it was caught; a debugging session using
the IDE debugger or profiler; a refactoring done with IDE tooling; tests generated and then corrected.
