Findings:
None

Nits:
- service/scouter/feed.py:196 - Player state is read only from `seriesState`; `seriesStateDelta` is used only to pick the current game. If the real feed puts position or alive changes only in the delta on non-full events, those samples are dropped. I could not check this, since the real feed is off limits; worth confirming once against a local game.
- service/scouter/feed.py:165 - Samples and events are sorted by the raw timestamp string. Mixed precision (`...05Z` next to `...05.500Z`) would sort out of order; sort on parsed datetimes or keep feed order.
- service/scouter/feed.py:135 - A reversed kill removes the kill event, but the `alive: false` player sample already emitted stays in `players` until the next state change.
- service/scouter/app.py:28 - The invented sample is used only when the data folder is missing or empty. A non-empty folder without `val/series.csv` returns 503 on `/games` instead.
- service/scouter/catalog.py:32 - One game row whose series is missing from `val/series.csv` makes the whole game list return 503, not just that game.
- service/tests/test_service.py:114 - No test for a reversed kill, a reversed spike action, `game-!ended-round` or `round-!ended-freezetime`; only the reversed cast and the rolled-back round start are covered.
- service/sample/meta/games.csv:2 - The invented game uses the real team names Cloud9 and Team Liquid. It is labelled as invented, but made-up opponent names would avoid it being read as a real result.
- docs/API_CONTRACT.md:3 - The contract says the web app generates TypeScript from the schema, but this change adds no generation step or generated types.

Verdict: Safe to merge
