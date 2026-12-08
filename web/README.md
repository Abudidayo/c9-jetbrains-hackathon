# Team Scouter web app

Use Node.js 24 LTS and npm. From the repository root, install dependencies once and start the app.

```sh
npm --prefix web ci
npm --prefix web run dev
```

Open the URL printed by Vite. The shell runs on its own.

To run with the local match API, start the service from the repository root in a separate terminal.

```sh
uv run --locked --directory service python server.py
```

Then run `npm --prefix web run dev`. Vite forwards `/api` to the service on `127.0.0.1:8000`. See the
[service README](../service/README.md) for local data setup.

To run the invented demo, start the service with `STL_DATA_DIR="$PWD/service/sample"` and
`SCOUTER_STORE_DIR="$(mktemp -d)"`. Start Vite with `VITE_SCOUTER_DEMO=1 npm --prefix web run dev`.
The demo displays only invented games from the service and labels them in the header.

| Page | URL |
|---|---|
| My team | `/my-team` (also the home page) |
| Library | `/library` |
| Add a game | `/library/add` |
| Game review | `/library/games/:gameId` |

The shared Tailwind tokens live in `src/theme.css`, including `--color-team-coach` and `--color-team-opponent`.

Library and My team share the card in `src/games/GameCard.tsx`. They read the coach's team and saved
evaluation statuses from the local work API. The match API has no team or tournament logo fields, so
cards show initials. Cards show a map placeholder until local map artwork is available.

## API

Use `listGames`, `getGame` and `getRound` from `src/api/client.ts`. In React, call `useApi(listGames)` or
use `useCallback` for requests with arguments.

```ts
const loadGame = useCallback((signal: AbortSignal) => getGame(gameId, signal), [gameId]);
const { loading, error, data } = useApi(loadGame);
```

After exporting a changed service schema, run `npm --prefix web run generate:api` and commit the generated
`src/api/schema.ts`. Web CI checks that it matches `service/openapi.json`.

## Checks

Run these from `web/`. The build includes a type check and writes to `dist/`.

```sh
npm run lint
npm run typecheck
npm test
npm run build
```
