Findings:
1. [P2] [app.py:22](service/scouter/app.py:22) - The browser cannot read the service: a request from the Vite app to port 8000 is blocked by CORS, and Vite has no proxy.
2. [P2] [API_CONTRACT.md:3](docs/API_CONTRACT.md:3) - The promised shared TypeScript types are absent, as is a generation command for the web app.
3. [P2] [feed.py:196](service/scouter/feed.py:196) - Player changes in `seriesStateDelta` are discarded. A cast carrying its position and charges only there leaves the timeline at the previous state.
4. [P2] [feed.py:225](service/scouter/feed.py:225) - Reversing a round end without a new full snapshot reopens the round but still reports the old winner and end reason from `final_segments`.
5. [P2] [feed.py:239](service/scouter/feed.py:239) - Buy-phase economy is ignored unless the event has a full snapshot. A partial freezetime-end event containing team balances therefore returns them as missing.
6. [P2] [feed.py:81](service/scouter/feed.py:81) - An explicit empty ability inventory in a partial update retains the previous abilities, so the timeline reports charges that are no longer present.

Nits:
- None

Verdict: Merge after fixes
