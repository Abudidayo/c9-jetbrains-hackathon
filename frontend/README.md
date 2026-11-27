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

| Script                | What it does                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------- |
| `npm run lint`        | ESLint (flat config, typescript-eslint, react-hooks)                                        |
| `npm run format`      | Prettier, write (`format:check` only checks)                                                |
| `npm run typecheck`   | `tsc --noEmit` for the app and for the node-side configs and scripts                        |
| `npm test`            | Vitest + Testing Library unit tests (`test:watch` to watch)                                 |
| `npm run test:e2e`    | Playwright smoke test against the production build (`npx playwright install chromium` once) |
| `npm run gen:types`   | Regenerate `src/contract/*.ts` from `../contract/*.schema.json`                             |
| `npm run check:types` | Fail if the generated files are stale (CI runs it; `npm test` covers it too)                |

## Data and the contract

- `../contract/*.schema.json` is the single source for MatchTimeline and BoardDoc (`docs/API_CONTRACT.md`). Types in
  `src/contract/match-timeline.ts` and `board-doc.ts` are **generated: never edit them**. Change the schema, run
  `npm run gen:types`, commit both.
- `src/contract/validate.ts` validates a document against the schema (Ajv, draft 2020-12, formats on) and returns
  readable errors: `validateMatchTimeline(doc)` and `validateBoardDoc(doc)` give `{ ok: true, value }` or
  `{ ok: false, errors: string[] }`. Import code must go through it.
- The app loads `../fixtures/synthetic/match-timeline.sample.json` on start. It is reached through the `@fixtures`
  Vite alias (schemas: `@schemas`, source: `@`), never copied under `public/`: `frontend/public/data/` is blocked by
  the repo's data guard. Only synthetic data belongs in this folder; see `docs/DATA_LICENSING.md`.
- The synthetic BoardDoc sample carries a `synthetic: true` marker that the BoardDoc schema does not define, so
  strip it before validating (the backend contract test does the same).

## Layout

```text
src/
  main.tsx, App.tsx          entry; App loads the sample match
  styles/                    tokens.css (design tokens), global.css
  contract/                  generated types, validate.ts (Ajv)
  store/                     one file per slice: matchSlice, boardSlice, playbackSlice, toolSlice; index.ts combines them
  match/                     loading a MatchTimeline into the store (sample match for now)
  shell/                     page layout, one folder per region
    AppShell/                the grid; only places the regions
    TopBar/                  app name, map name, team names, round count, synthetic badge
    ToolRail/                left rail; tools register via *.tool.tsx (see below)
    BoardArea/               centre area; measures itself (useElementSize) and passes the size to BoardStage
    RightPanel/              tabs Notes and Feedback
    Footer/                  Riot legal notice
    hooks/useElementSize.ts  ResizeObserver size hook
  board/stage/               BoardStage placeholder (C9-11)
  notes/                     NotesPanel placeholder (C9-20)
  feedback/                  per-match observations, pure functions (C9-13); see its README
  feedback/panel/            FeedbackPanel placeholder (C9-21)
  playback/TimelineStrip/    bottom strip placeholder (C9-18)
  ui/                        small shared components (EmptyState)
  test/setup.ts              Vitest setup
e2e/                         Playwright smoke test
scripts/gen-types.ts         type generator (run with Node's built-in TypeScript support)
```

## Where each ticket puts its code

Each ticket owns a folder, and the shell already imports it, so tickets replace a placeholder in their own folder
and rarely touch shared files.

| Ticket                                    | Code goes in                               | Replaces / plugs into                                          |
| ----------------------------------------- | ------------------------------------------ | -------------------------------------------------------------- |
| C9-8 map assets and coordinate conversion | `src/maps/`                                | new; game coordinates to map pixels live only here             |
| C9-11 map stage (Konva)                   | `src/board/stage/`                         | `BoardStage.tsx`; keep the `width`, `height` props             |
| C9-15 tokens                              | `src/board/tokens/`                        | tool via `tokens.tool.tsx`; reads and writes `boardSlice`      |
| C9-16 drawing + undo                      | `src/board/drawing/`, `src/board/history/` | tool via `drawing.tool.tsx`; undo state in its own slice file  |
| C9-17 save/load/export                    | `src/board/persistence/`                   | `validateBoardDoc` on load; `boardSlice.replaceBoard`          |
| C9-18 playback                            | `src/playback/`                            | `TimelineStrip/` and `playbackSlice`                           |
| C9-13 feedback logic                      | `src/feedback/`                            | pure functions, no React; no imports from `shell/` or `store/` |
| C9-19 import screen                       | `src/import/`                              | `validateMatchTimeline`, then `matchSlice` actions             |
| C9-20 pinned notes                        | `src/notes/`                               | `NotesPanel.tsx`                                               |
| C9-21 feedback panel                      | `src/feedback/panel/`                      | `FeedbackPanel.tsx`; calls the C9-13 functions                 |

### Seams

- **Tools** self-register: add `src/<your folder>/<name>.tool.tsx` with a default export
  `{ id, label, icon, order? }` (`ToolDefinition` in `src/shell/ToolRail/toolRegistry.ts`). The rail shows it and
  `toolSlice.activeToolId` tracks the selection. Nobody edits the rail.
- **State**: add fields and actions to your slice file. A new slice is a new file plus one line in `store/index.ts`.
  Read with selectors (`useAppStore((s) => s.round)`), never the whole store.
- **Board size**: `BoardArea` measures the centre region and renders `<BoardStage width height />` once the size is
  known. The stage never reads layout from anywhere else.
- **Game coordinates** stay in the store and the documents; only `src/maps/` converts them to pixels.

Imports use the `@/` alias for `src/`. Stay inside your folder; if you need a change in a shared file (`store/index.ts`,
`shell/`, `contract/validate.ts`), keep it small and mention it in the pull request.
