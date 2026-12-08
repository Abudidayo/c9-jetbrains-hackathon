# Build log

How we used JetBrains tools (Junie, Air, WebStorm) to build Team Scouter. One line per real task, added by the person
who did it. Never invent or tidy up an entry after the fact.

| Date | Who | Tool and agent | What we asked | What came back | What we changed or decided |
|---|---|---|---|---|---|
| 2026-12-08 | Codex | T3 Code | Build the C9-35 app shell | React routes, prototype header and theme, and web CI | Set up `web/` and covered mouse and keyboard navigation with tests |
| 2026-12-08 | Claude | Junie via T3 Code: `mix.normal` (high), `mix.normal` (low, plan mode), Claude Fable 5.2 (low, eco) | Review the first version of PR #24 with the new short brief, once per setting, to pick the review model | 0.117, 0.137 and 0.934 credits; `mix.normal` high found the most real bugs and gave the right verdict, Fable 5.2 found none | Chose `gpt-6.1-terra` at high (what `mix.normal` uses) for the `/junie review` automation |
