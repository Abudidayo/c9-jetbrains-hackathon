# Motif Scout frontend

React 19 + TypeScript (strict) + Vite, with react-konva for the map board and zustand for state. Plain CSS modules
with design tokens (`src/styles/tokens.css`), dark theme. No UI kit, no Tailwind, no charting library, and nothing is
fetched at runtime.

The stack is the one scaffolded in C9-7. It differs from the proposal in `docs/DECISIONS.md` D-006 (Tailwind, SVG
maps, Recharts); that decision still needs to be settled.

## Run it

Node 24 (pinned in `.nvmrc` and `engines`). From `frontend/`:

```bash
npm ci               # install from the lockfile
npm run dev          # dev server at http://localhost:5173
npm run build        # typecheck, then production build into dist/
npm run preview      # serve dist/
```

| Script                | What it does                                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `npm run lint`        | ESLint (flat config, typescript-eslint, react-hooks)                                                                               |
| `npm run format`      | Prettier, write (`format:check` only checks)                                                                                       |
| `npm run typecheck`   | `tsc --noEmit` for the app and for the node-side configs and scripts                                                               |
| `npm test`            | Vitest + Testing Library unit tests (`test:watch` to watch)                                                                        |
| `npm run test:e2e`    | Playwright against production builds, one with map art and one with `VITE_MAP_IMAGES=off` (`npx playwright install chromium` once) |
| `npm run gen:types`   | Regenerate `src/contract/*.ts` from `../contract/*.schema.json`                                                                    |
| `npm run check:types` | Fail if the generated files are stale (CI runs it; `npm test` covers it too)                                                       |
| `npm run gen:maps`    | Refresh the map and agent metadata snapshot from valorant-api.com (see "Maps")                                                     |

## Data and the contract

- `../contract/*.schema.json` is the single source for MatchTimeline and BoardDoc (`docs/API_CONTRACT.md`). Types in
  `src/contract/match-timeline.ts` and `board-doc.ts` are **generated: never edit them**. Change the schema, run
  `npm run gen:types`, commit both.
- `src/contract/validate.ts` validates a document against the schema (Ajv, draft 2020-12, formats on) and returns
  readable errors: `validateMatchTimeline(doc)` and `validateBoardDoc(doc)` give `{ ok: true, value }` or
  `{ ok: false, errors: string[] }`. Import code must go through it.
- The app reopens the last imported match on start (`src/import/`, kept in this browser's IndexedDB only) and otherwise
  loads `../fixtures/synthetic/match-timeline.sample.json`. It is reached through the `@fixtures`
  Vite alias (schemas: `@schemas`, source: `@`), never copied under `public/`: `frontend/public/data/` is blocked by
  the repo's data guard. Only synthetic data belongs in this folder; see `docs/DATA_LICENSING.md`.
- The synthetic BoardDoc sample carries a `synthetic: true` marker that the BoardDoc schema does not define, so
  strip it before validating (the backend contract test does the same).

## Maps (`src/maps/`)

Everything about maps and agents, and the only place that converts game coordinates to map pixels. Pure functions
(plus one hook), imported from `@/maps`:

```ts
import { getMapById, gameToPixel, getOrientation, useMapImage } from "@/maps";

const map = getMapById(match.map.id); // undefined for an unknown id, never throws
const { px, py } = gameToPixel(map, { x, y }, { width: 1024, height: 1024 });
```

- **Metadata** comes from `src/maps/data/map-metadata.json`, a committed snapshot of valorant-api.com
  (`/v1/maps` and `/v1/agents?isPlayableCharacter=true`), imported at build time. The app makes no metadata request at
  runtime. It holds ids, names, coordinate multipliers, callouts, agent roles, ability names and image URLs, plus the
  source URL and retrieval date; no image is downloaded or committed. Refresh it with `npm run gen:maps` (it leaves the
  file alone when only the date would change) and commit the result. Maps without an image, callouts or a coordinate
  transform (ranges, modes, team deathmatch) are left out; 13 maps are in.
- **Conversion**: `nx = gameY * xMultiplier + xScalarToAdd`, `ny = gameX * yMultiplier + yScalarToAdd`, as fractions of
  the image. The game's axes are swapped relative to the image. `gameToNormalized` / `normalizedToGame` and
  `gameToPixel` / `pixelToGame` are exact inverses. Out-of-map points are not clamped. Minimap images are 1024 x 1024
  squares.
- **Orientation**: `getOrientation(map, "attacker" | "defender")` returns `{ rotation, derivedFromSpawns }`, the
  clockwise rotation (0, 90, 180 or 270) that puts that side's spawn at the bottom. It is derived from the "Attacker
  Side Spawn" and "Defender Side Spawn" callouts (rule in `orientation.ts`), because the images are not drawn alike.
  Without both callouts it returns 0 and `derivedFromSpawns: false`. `rotateNormalized` applies a rotation to a point.
  Game coordinates never rotate; only the view does.
- **Callouts**: `calloutDisplayName` ("A Main") and `nearestCallout(map, gamePoint)` for labels.
- **Image**: `useMapImage(map)` returns `{ image, status: "loading" | "loaded" | "failed" }` using an `Image` with
  `crossOrigin = "anonymous"`, so the canvas stays exportable (`media.valorant-api.com` sends
  `access-control-allow-origin: *`). Nothing is requested until a component calls the hook.
- **Schematic fallback**: `getSchematic(map)` gives labelled callout points, their game-coordinate bounding box and the
  map frame, so the stage can draw a plain labelled grid with no Riot art. Use it when the status is `"failed"`.
- **`VITE_MAP_IMAGES=off`** (build time, e.g. in `.env.production` or the CI environment; `false` and `0` also work)
  switches the Riot map art off everywhere: `mapImagesEnabled()` is false, `getMapImageUrl` returns `undefined`,
  `useMapImage` reports `"failed"` without a request, and the stage draws the schematic. Use it if Riot assets may not
  be shown on the public site. Agent icon URLs are metadata too; check `mapImagesEnabled()` before showing them if the
  same restriction applies.

## Layout

```text
src/
  main.tsx, App.tsx          entry; App loads the sample match
  styles/                    tokens.css (design tokens), global.css
  contract/                  generated types, validate.ts (Ajv)
  maps/                      map and agent metadata, game-to-map conversion, callouts, image hook (C9-8)
  store/                     one file per slice: matchSlice, boardSlice, playbackSlice, toolSlice; index.ts combines them
  match/                     loading a MatchTimeline into the store (sample match for now)
  shell/                     page layout, one folder per region
    AppShell/                the grid; only places the regions
    TopBar/                  app name, map name, team names, round count, source label / synthetic badge, import button (C9-19), board menu (C9-17)
    ToolRail/                left rail; tools register via *.tool.tsx (see below)
    BoardArea/               centre area; measures itself (useElementSize) and passes the size to BoardStage
    RightPanel/              tabs Notes and Feedback
    Footer/                  Riot legal notice
    hooks/useElementSize.ts  ResizeObserver size hook
  board/stage/               the map stage: pan, zoom, layers, pointer tools, export (C9-11); see its README
  board/tokens/              agent and ability tokens: layer, palette, placing, rotating walls (C9-15)
  board/persistence/         autosave, boards menu, file and PNG export, import, migrations (C9-17); see its README
  import/                    import screen: importers, library of imported matches, drop overlay (C9-19); see its README
  notes/                     pinned notes: pin model, Notes tab, pin bar, copy a moment (C9-20); see its README
  feedback/                  per-match observations, pure functions (C9-13); see its README
  feedback/panel/            Feedback tab: observation cards, jump to moments, map highlight (C9-21); see its README
  playback/                  round playback (C9-18): engine, clock, map layer, timeline strip; see its README
  ui/                        small shared components (EmptyState)
  test/setup.ts              Vitest setup
e2e/                         Playwright smoke test
scripts/gen-types.ts         type generator (run with Node's built-in TypeScript support)
scripts/fetch-map-metadata.ts  map and agent metadata snapshot generator
```

## Where each ticket puts its code

Each ticket owns a folder, and the shell already imports it, so tickets replace a placeholder in their own folder
and rarely touch shared files.

| Ticket                                    | Code goes in                               | Replaces / plugs into                                          |
| ----------------------------------------- | ------------------------------------------ | -------------------------------------------------------------- |
| C9-8 map assets and coordinate conversion | `src/maps/`                                | new; game coordinates to map pixels live only here             |
| C9-11 map stage (Konva)                   | `src/board/stage/`                         | done: layers via `*.layer.tsx`, tools via `*.tool.tsx`         |
| C9-15 tokens                              | `src/board/tokens/`                        | done: layer, tool (T) and palette; edits via `boardEditSlice`  |
| C9-16 drawing + undo                      | `src/board/drawing/`, `src/board/history/` | done: tools, layers, selection, style bar; see its `README.md` |
| C9-17 save/load/export                    | `src/board/persistence/`                   | `validateBoardDoc` on load; `boardSlice.replaceBoard`          |
| C9-18 playback                            | `src/playback/`                            | done: `TimelineStrip/`, `playbackSlice`, `playback.layer.tsx`  |
| C9-13 feedback logic                      | `src/feedback/`                            | pure functions, no React; no imports from `shell/` or `store/` |
| C9-19 import screen                       | `src/import/`                              | done: importers via `*.importer.ts`; `.vrf` converter plugs in |
| C9-20 pinned notes                        | `src/notes/`                               | done: `NotesPanel.tsx`, `*.scrubber.tsx` markers, pin bar      |
| C9-21 feedback panel                      | `src/feedback/panel/`                      | done: Feedback tab and highlight layer; see its `README.md`    |

### Seams

- **Tools** self-register: add `src/<your folder>/<name>.tool.tsx` with a default export
  `{ id, label, icon, order?, shortcut? }` (`ToolDefinition` in `src/shell/ToolRail/toolRegistry.ts`). The rail shows it
  and `toolSlice.activeToolId` tracks the selection (default: the Select / pan tool). A tool that works on the map adds
  `onPointerDown/Move/Up/Cancel`, `cursor` and `allowsPan`; the stage forwards pointer events with game coordinates to
  the active tool only. Nobody edits the rail.
- **Scrubber markers** self-register too: `src/<your folder>/<name>.scrubber.tsx` default-exports `{ id, Component }`
  and is rendered under the timeline's rail (`src/playback/TimelineStrip/scrubberSlots.ts`).
- **Layers** self-register the same way: `src/<your folder>/<name>.layer.tsx` default-exports
  `{ id, order, Component }` and is drawn on the map in its own Konva layer, carrying pan, zoom and rotation. Use the
  `useBoardGeometry()` / `useBoardView()` hooks to place things, `LAYER_ORDER` for your slot, and
  `exportViewAsDataUrl()` to export. Full reference and examples: `src/board/stage/README.md`.
- **State**: add fields and actions to your slice file. A new slice is a new file plus one line in `store/index.ts`.
  Read with selectors (`useAppStore((s) => s.round)`), never the whole store.
- **View**: pan, zoom and rotation live in `viewSlice` (`state.view`) and are applied to the Konva layers directly;
  `showCallouts` and `showDebug` sit beside it. The store always holds a current BoardDoc (`boardSlice`).
- **Board size**: `BoardArea` measures the centre region and renders `<BoardStage width height />` once the size is
  known. The stage never reads layout from anywhere else.
- **Game coordinates** stay in the store and the documents; only `src/maps/` converts them to pixels.

Imports use the `@/` alias for `src/`. Stay inside your folder; if you need a change in a shared file (`store/index.ts`,
`shell/`, `contract/validate.ts`), keep it small and mention it in the pull request.
