Findings:
1. [P2] [app.py:22](service/scouter/app.py:22) - The service has no browser-origin access and Vite has no proxy - a browser request from the web app to port 8000 is blocked, so it cannot load games.
2. [P2] [feed.py:196](service/scouter/feed.py:196) - Player changes present only in `seriesStateDelta` are discarded - a position, alive-state or ability update in that delta never reaches the timeline.
3. [P2] [export_openapi.py:8](service/export_openapi.py:8) - The export produces only an OpenAPI file, not the requested shared frontend types - the web app has no generated types to use for these responses.

Nits:
None

Verdict: Merge after fixes
