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

Then run `npm --prefix web run dev`. Vite forwards `/api` to the service on `127.0.0.1:8000`. To use the
invented practice game, start the service with `STL_DATA_DIR="$PWD/service/sample"`. See the
[service README](../service/README.md) for local data setup.

| Page | URL |
|---|---|
| My team | `/my-team` (also the home page) |
| Library | `/library` |
| Add a game | `/library/add` |
| Game review | `/library/games/:gameId` |

Pass `sampleDataLoaded` to `App` when invented sample data is loaded. The note is hidden by default. The shared
Tailwind tokens live in `src/theme.css`, including `--color-team-coach` and `--color-team-opponent`.

Library and My team share the card in `src/games/GameCard.tsx`. Until C9-61 supplies saved work, the
`useCoachGames` hook reports no chosen team and returns "Not started" for each game. The match API has no
team or tournament logo fields, so cards show initials. Map pictures use the public
[VALORANT-API map artwork](https://valorant-api.com/) with a text fallback.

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
