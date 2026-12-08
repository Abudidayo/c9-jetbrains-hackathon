# Team Scouter web app

Use Node.js 24 LTS and npm. From the repository root, install dependencies once and start the app.

```sh
npm --prefix web ci
npm --prefix web run dev
```

Open the URL printed by Vite. The shell runs on its own.

| Page | URL |
|---|---|
| My team | `/my-team` (also the home page) |
| Library | `/library` |
| Add a game | `/library/add` |
| Game review | `/library/games/:gameId` |

Pass `sampleDataLoaded` to `App` when invented sample data is loaded. The note is hidden by default. The shared
Tailwind tokens live in `src/theme.css`, including `--color-team-coach` and `--color-team-opponent`.

## Checks

Run these from `web/`. The build includes a type check and writes to `dist/`.

```sh
npm run lint
npm run typecheck
npm test
npm run build
```
