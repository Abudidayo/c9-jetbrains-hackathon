# Team Scouter web app

Use Node.js 24 LTS and npm. From the repository root, install dependencies once and start the app.

```sh
npm --prefix web ci
npm --prefix web run fetch:assets
npm --prefix web run dev
```

Open the URL printed by Vite. Sign in requires the local service.

To run with the local match API, start the service from the repository root in a separate terminal.

```sh
uv run --locked --directory service python server.py
```

Then run `npm --prefix web run dev`. Vite forwards `/api` to the service on `127.0.0.1:8000`. See the
[service README](../service/README.md) for local data setup.

To run a second copy beside the usual one, start the service on another port and point Vite at it with
`SCOUTER_API_PORT`. Vite allows one dev server per checkout, so a second one from the same checkout needs
`--bypass-lock`. For example, the hosted sample on ports 8010 and 5180:

```sh
SCOUTER_HOSTED=1 PORT=8010 uv run --locked --directory service python server.py
SCOUTER_API_PORT=8010 VITE_SCOUTER_HOSTED=1 VITE_SCOUTER_DEMO=1 npm --prefix web run dev -- --port 5180 --strictPort --bypass-lock
```

Follow [Sign in setup](../README.md#sign-in-setup) to configure Auth0 on the service. Opening any page first checks
`GET /api/auth/session`. If the local service cannot be reached, the sign-in screen says so and checks again every
3 seconds, so a coach with a valid session gets in once the service starts, even offline. The browser sends an HttpOnly `scouter_session` cookie to the local service, which keeps
session hashes in `sessions.json` under its coach store. Web tests mock the local API's session and sign-in responses.

To run the invented demo, start the service with `STL_DATA_DIR` set to an empty or missing folder, so it reads both
[invented sample games](../service/sample/README.md), and set `SCOUTER_LIBRARY_DIR` and `SCOUTER_STORE_DIR` to
separate temporary folders. `STL_DATA_DIR="$PWD/service/sample"` gives the practice drill alone.
Start Vite with `VITE_SCOUTER_DEMO=1 npm --prefix web run dev`.
The demo displays only invented games from the service and labels them in the header.

| Page | URL |
|---|---|
| Sign in or create an account | `/sign-in` |
| My team | `/my-team` (also the home page) |
| Library | `/library` |
| Add a game | `/library/add` |
| Game review | `/library/games/:gameId` |

The shared Tailwind tokens live in `src/theme.css`, including `--color-team-coach` and `--color-team-opponent`, and
the prototype's surfaces and text tones: `--color-raised` and `--color-selected` for panels and chosen items,
`--color-faint` for quieter secondary text, and `--color-border-hover`. `--font-number` is for scores, `--shadow-pop`
lifts a pop-up, and `--radius-box` and `--radius-control` are the two corner sizes. The same file has the shared
controls every page uses: `.button-main`, `.button-quiet`, `.text-link`, `.field` and `.form-notice` (D-063).

Library and My team share the card in `src/games/GameCard.tsx`. They read the coach's team and saved
evaluation statuses from the local work API. The match API has no logo fields, so the web app finds a
team's logo by its name in `src/teams/team-logos.json` (`src/teams/README.md`, D-039). Teams on that list show their
installed vlr.gg logo on the cards, My team and the game review. A team not on the list, or whose logo isn't installed,
shows its initials. Cards use installed map artwork and show a placeholder when the picture is missing.
Library lists unreadable games separately and lets the coach see why each game could not be read.

The game review opens on Replay. Arrow keys move between tabs, or through the round's time, and `[` and `]` change the round. The selected round and time
stay in place when switching views. The Replay map slot is in `src/review/GameReview.tsx`.
The review reads the coach's saved team from `GET /work/my-team` and gives it the coach's teal when it plays.
Otherwise, the first listed team uses teal. The other team keeps the opponent's red throughout the game (D-027).
The match (teams, score, map, date and rounds) sits in the app's top bar, in the slot `Header` leaves after the logo.
Stats shows the map with the coach's drawings, as Replay does, with its numbers in the side panel. Evaluation and Ask
little homie take the side panel and leave the map as it was.

The round player under the map (`src/review/RoundPlayer.tsx`) works as a video player does. Its round button opens every
round, grouped by half, with the side the coach's team played when every round of that half recorded it. The round's
details beside the map show the score after it as the service counted it (`score_after`), or "Score unknown". The Economy
view leaves the score and the round's winner out. The gear opens the settings (`src/review/SettingsMenu.tsx`): how the map
looks, and what the player shows. Both are kept in the browser.

Heatmap (`src/review/heatmap/`) draws the service's counted squares from `getGameHeatmap` or, with other games on the
same map added, `getHeatmap`. Each square's centre goes through the same projection as Replay, and the web app only
smooths it into heat: it never counts. One answer holds every team, player and layer, so only a new side, part of the
round, set of rounds or set of games asks the service again, and answers already given are kept for the visit. Every
label is built from the filters the answer drawn was counted for. When a picture is thin, and why heat is drawn only
on the map picture, is DECISIONS D-035. With Pick rounds on, the rounds pop-up picks rounds for the heat.

## API

Use `listGames`, `getGame` and `getRound` from `src/api/client.ts`. In React, call `useApi(listGames)` or
use `useCallback` for requests with arguments.

```ts
const loadGame = useCallback((signal: AbortSignal) => getGame(gameId, signal), [gameId]);
const { loading, error, data } = useApi(loadGame);
```

After exporting a changed service schema, run `npm --prefix web run generate:api` and commit the generated
`src/api/schema.ts` and `src/api/limits.ts`. Web CI checks that they match `service/openapi.json`.

## Checks

Run these from `web/`. The build includes a type check and writes to `dist/`.

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run e2e   # browser checks on the invented sample; run `npx playwright install chromium` once first
```

[docs/TESTING.md](../docs/TESTING.md#web-checks) says what the lint's own rules and the browser checks enforce, and
how to fix a failure.

## Hosted site

[render.yaml](../render.yaml) builds the web app and installs the game art and team logos on a free Render static site.
It sends `/api/*` to a free Python web service before falling back to `index.html` for page URLs.
Both services deploy from `main` after its CI checks pass. On first setup, confirm the `/api/*` rewrite
destination uses the API service's assigned `onrender.com` hostname. If Render adds a suffix, update
the rewrite destination in the Blueprint to match. Turn off the Blueprint's Auto Sync and apply
future Blueprint changes after CI passes, since Blueprint sync can trigger a separate deploy.

The free service sleeps after about 15 minutes without visitors. The first visit wakes it, which usually takes
about 30 seconds to a minute. The site retries for up to two minutes and shows a notice while you wait.

`VITE_SCOUTER_DEMO=1` shows and labels the invented game in the production build.
`VITE_SCOUTER_HOSTED=1` shows the hosted notices and opens the invented full match (`src/hostedStart.ts`). The Python service uses
`SCOUTER_HOSTED=1` to read only `service/sample` and omit the Library import routes. It binds to
`SCOUTER_HOST=0.0.0.0` and Render's `PORT`. Coach work stays in the open tab and is discarded on reload
or close, unless the game is shared: then it is in the shared game's memory on the service (D-068). The hosted API has
no coach-work routes. The hosted site opens without sign-in (DECISIONS D-030), so the web app skips the sign-in screen.
Sharing a game (`src/share`) opens it at `/sign-in`, and asking little homie signs in where the question is; both use
one session. The web app asks whether that session is still there only when the browser signed in before. The committed OpenAPI schema describes the
local service, including its Library, coach-work and sign-in routes.

## Round map

Import `MapView` and the optional `MapLayer` type from `src/map`. Pass `game.map` from `getGame`, the
timeline from `getRound`, the coach's team ID and an ISO timestamp on the same clock as the samples.
The map is always turned so its spawns are at the top and bottom, never left and right. The default view puts the
attacker spawn at the bottom. Put the map inside an `AppearanceContext` to view it from the defender side (defender
spawn at the bottom), or to change its icons, its names or the area names. The game review does this with the coach's
choices.
The map fits a sized container and holds each player at the most recent recorded position.

Layers return SVG elements. Every slot receives the same `project` function as the player markers.
Use `children` for Replay drawings or Utility cast positions, `belowPlayers` for marks under the players such as the
kill lines, and `underlay` for Heatmap cells below the labels. `belowPlayers` also receives where each player's icon is
now, because the map moves icons aside when they would overlap or cross its edge.
Set `showPlayers={false}` for a layer-only view.

```tsx
const castMark: MapLayer = ({ project }) => {
  if (!cast.cast_position) return null;
  const { x, y } = project(cast.cast_position);
  return <circle cx={x} cy={y} r={9} fill="var(--color-accent)" />;
};
<MapView mapName={game.map} timeline={round} at={at} coachTeamId={teamId}>{castMark}</MapView>
```

Run the dev server and open `/src/map/demo.html` for the invented practice round. Scrub, hover or focus
a player to inspect their recorded state. The production entry does not import the demo.

Run `npm run fetch:assets` from `web/` once before starting Vite or building the app. It downloads every
available public minimap, map card picture, playable agent portrait, ability icon and gun kill-feed picture, plus the
full map metadata, into the git-ignored `src/map/game-assets/` folder. Gun prices are not downloaded: they are a fixed
table in `src/review/stats/guns.ts`. It also downloads the logo of every team in `src/teams/team-logos.json`
into `src/map/game-assets/team-logo/`. The command takes no game input. If one picture fails,
setup lists it in the console, marks it missing and continues with the rest of the catalog. A team whose logo
failed shows its initials. Rerun the
command to retry, then rebuild the production app after updating art. Without the folder the app uses its
bundled area names and player initials. A message on the map says which pictures are missing. The developer
console shows the setup command.

Two public files are committed instead: `src/map/data/map-metadata.json` and, for little homie,
`src/map/data/ability-descriptions.json` (D-049). The data service reads both. `npm run fetch:assets` says when one is
out of date, for example after a game update. Run `node src/map/fetch-map-metadata.ts` in `web/` to refresh them.

All screens can import `mapImageUrl(name)` for a minimap, `mapImageUrl(name, "card")` for card art and
`agentPortraitUrl(agent)` for a portrait from `src/map`. These return local asset URLs or `undefined`.
`abilityInfo(agent, abilityId)` finds an ability's name and icon by its name in the agent's abilities, and
`gunPictureUrl(name)` (from `src/map/mapImages`) a gun's picture by its name; without an installed picture, show the
name instead.
Use `VITE_MAP_IMAGES=off` to hide map pictures.

The timeline supplies no initial spike carrier or spike coordinates. Recorded spike actions, such as a player picking
it up or dropping it, identify a carrier when possible. A yellow status shows a confirmed plant. A player whose gun
isn't known shows "Weapon unavailable".
