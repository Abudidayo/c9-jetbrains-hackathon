# Build log

How we used JetBrains tools (Junie, Air, WebStorm) to build Team Scouter. One line per real task, added by the person
who did it. Never invent or tidy up an entry after the fact.

| Date | Who | Tool and agent | What we asked | What came back | What we changed or decided |
|---|---|---|---|---|---|
| 2026-12-08 | Codex | T3 Code | Build the C9-35 app shell | React routes, prototype header and theme, and web CI | Set up `web/` and covered mouse and keyboard navigation with tests |
| 2026-12-08 | Abudi | Codex in T3 Code | Build the C9-36 read-only match API | Local game, round and replay endpoints with an invented sample and exported schema | Read indexes for game cards and stream the selected feed locally |
| 2026-12-08 | Abudi | Codex in T3 Code | Verify the C9-36 replay review findings | Invented regressions reproduced all three reader gaps | Corrected partial player updates, reversed events and empty inventories |
| 2026-12-08 | Abudi | Codex in T3 Code | Check two C9-36 re-review findings | Reproduced same-frame observation loss and stale inventories with invented rounds | Limited reversals to action effects and honored empty delta inventories |
| 2026-12-08 | Abudi | Codex in T3 Code | Verify reversal-frame and absolute-only charge updates | Invented rounds reproduced both errors | Replayed charge changes from corrected balances and rebased the service onto the web app shell |
| 2026-12-08 | Abudi | Codex in T3 Code | Reproduce the fourth C9-36 review finding | Invented cast and reversal frames reproduced the misplaced spend | Rebuilt affected players from ordered observations and retained independent charge changes at their original time |
| 2026-12-08 | Abudi | Codex in T3 Code | Verify kill reversal without a victim patch | Two invented round replays reproduced a death at the wrong time | Recorded each death on its kill frame so a reversal preserves an independent kill |
| 2026-12-08 | Claude | Junie via T3 Code: `mix.normal` (high), `mix.normal` (low, plan mode), Claude Fable 5.2 (low, eco) | Review the first version of PR #24 with the new short brief, once per setting, to pick the review model | 0.117, 0.137 and 0.934 credits; `mix.normal` high found the most real bugs and gave the right verdict, Fable 5.2 found none | Chose `gpt-6.1-terra` at high (what `mix.normal` uses) for the `/junie review` automation |
| 2026-12-08 | Abudi | Junie CLI, gpt-6.1-terra (high), via a T3 automation | Review PR #25, round 1, at `2c37198` | 12 findings, 0 nits, Merge after fixes; 0.229 credits | Pushed fixes; round 2 re-reviewed them |
| 2026-12-08 | Abudi | Junie CLI, gpt-6.1-terra (high), via a T3 automation | Review PR #25, round 2, at `a97a80a` | 3 findings, 0 nits, Merge after fixes; 0.123 credits | Pushed fixes; round 3 re-reviewed them |
| 2026-12-08 | Abudi | Junie CLI, gpt-6.1-terra (high), via a T3 automation | Review PR #25, round 3, at `522bc2a` | 2 findings, 0 nits, Merge after fixes; 0.075 credits | Fixed both findings and moved the reviews to GitHub Actions |
| 2026-12-08 | Claude | T3 Code | Run `/junie review` on GitHub Actions instead of a T3 webhook automation that GitHub can't reach, and fix Junie's round 3 findings on PR #25 | `junie-review.yml` with a pinned, checksum-checked Junie CLI; the data guard ignores modules planted in a checkout; paths with spaces stay whole | Junie runs without `--trust-project`, never runs the code it reviews, and only the Junie step sees the key |
| 2026-12-08 | Abudi | Codex in T3 Code | Build the shared web API layer for C9-60 | Generated types, typed client, React hook and invented-data tests | Added a local Vite proxy and a CI check for schema changes |
| 2026-12-08 | Abudi | Junie CLI, gpt-6.1-terra (high), via GitHub Actions | Review PR #26, round 1, at `eb9ab6c` | 0 findings, 0 nits, Safe to merge; 0.087 credits | Merged; the PR's own diff was unchanged after main was merged in |
| 2026-12-08 | Abudi | Junie CLI, gpt-6.1-terra (high), via GitHub Actions | Review PR #26, round 2, at `23404d8` | 4 findings, 0 nits, Do not merge; 0.158 credits | All four were in main's Junie scripts, which came in when main was merged into the branch, not in this PR; moved to the merge gate fix. Merged over the gate by Claude |
| 2026-12-08 | Abudi | Codex in T3 Code | Save the coach's work locally for C9-61 | Team selection, per-game autosave endpoints and Library evaluation statuses | Verified concurrent saves and recovery after restarting the service with invented work |
| 2026-12-08 | Abudi | Codex in T3 Code | Fix the shared web client's C9-61 response types | Regenerated the API types and handled JSON successes and empty 204 responses | Verified an invented team save and load through Vite and FastAPI |
| 2026-12-08 | Abudi | Junie CLI, gpt-6.1-terra (high), via GitHub Actions | Review PR #27, round 1, at `3f1d9aa` | 0 findings, 0 nits, Safe to merge; 0.078 credits | Merged after the merge gate passed |
| 2026-12-08 | Abudi | Codex in T3 Code | Build the shared game review frame for C9-38 | Match header, review tabs and keyboard round selection with fixed team colours | Replay reserves the map slot and all views share the round and time |
