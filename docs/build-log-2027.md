# Build log, 2027

The next part of `docs/build-log.md`, which stays as it is because it reached the repository's 512 KB limit for a file.
One line per real task, added by the person who did it. Never invent or tidy up an entry after the fact.

| Date | Who | Tool and agent | What we asked | What came back | What we changed or decided |
|---|---|---|---|---|---|
| 2026-12-31 | Jessica | Claude Code (Opus 5.6) in T3 Code | Bring the README and PRODUCT.md up to date | The README still said the app shell was ready and PRODUCT.md that the stack was not decided. Both now say what works, where the hosted sample is and that the packaged version is not built yet | Every review tab, My team, Library and Evaluations opened on the hosted site in a clean browser before the README said so. Asking little homie there was not tried |
| 2026-12-31 | Jessica | Codex (GPT-6.2 Sol) in T3 Code | Add checked round wins and player kill and death totals (C9-95) | Reused the Heatmap's kill and death records, added fixed sentences and checked all players when ranking | Invented replay counts match the 13-9 score and the Heatmap. Scripted answers check filters, gaps, ties and the existing first-kills and why-win replies |
| 2026-12-31 | Jessica | Codex (GPT-6.2 Sol) in T3 Code | Fix match-count routing after two reviews (C9-95) | Whole-question, player and buy checks, one retry and gap notes | 320 routing questions compared, 1097 focused tests passed |
| 2027-01-01 | Jessica | Claude Code (Opus 5.6) in T3 Code | Start a new build log, as the old one was full | The data check refused a commit because the old file would have passed 512 KB | New rows go in this file. `scripts/junie_review.py` writes here and its merge gate leaves this file out |
| 2027-01-01 | Jessica | Claude Code (Opus 5.6) in T3 Code | Fix what the third review of the match counts found (C9-95) | "Against their ecos" no longer counts our own ecos, notes name the missing side or deaths, and timed-out rankings and other counts no longer give a wrong answer | 34 of the new test cases fail on the version before |
| 2027-01-01 | Jessica | Claude Code (Opus 5.6) in T3 Code | Check what the hosted site publishes, not only what is in git (C9-75) | `--built` for the data check, and `check_hosted_site.py` for the live site | Both pass on the live site: no data file, and every answer is the invented sample's. The series-ID scan was not run, as the GRID data repo is not on this Mac |
