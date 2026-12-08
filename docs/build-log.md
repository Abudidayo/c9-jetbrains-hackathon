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
| 2026-12-08 | Abudi | Codex in T3 Code | Save the coach's work locally for C9-61 | Team selection, per-game autosave endpoints and Library evaluation statuses | Verified concurrent saves and recovery after restarting the service with invented work |
