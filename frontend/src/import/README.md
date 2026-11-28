# Import screen (C9-19)

Loads a match from a file into the app, and keeps the matches you imported in this browser. A `MatchTimeline`
(`docs/API_CONTRACT.md`, last section) goes in, the current match (`matchSlice.setMatch`) comes out, and playback
resets to round 1 as before.

**Data rule.** A match made from a person's replay stays on that person's machine; one made from GRID data is local
mode only and never in a public build. So: files are read in this page, stored matches live in this browser's
IndexedDB only ("Stored in this browser only." is shown in the library), nothing is ever written under `public/`,
bundled or sent over the network (`e2e/import.spec.ts` asserts that no request leaves for anywhere but the page itself
and the map image host), and there is deliberately **no export** of a match (redistributing match data is a licensing
question).

| File                                      | What it does                                                                                        |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `types.ts`                                | `MatchImporter`, `ImportError` and its codes, `ImportProgress`, `throwIfAborted`                    |
| `registry.ts`                             | `registerImporter`, `findImporter`, `listImporters`; discovers `*.importer.ts` files                |
| `matchTimelineJson.importer.ts`           | `.json` files: size limit, parse, `validateMatchTimeline`, first readable errors                    |
| `vrf.importer.ts`                         | placeholder for `.vrf` replays: recognises the type, says it is not supported yet                   |
| `importFlow.ts`                           | the whole flow as plain functions (run, cancel, board question, library, restore on start)          |
| `boardPolicy.ts`                          | what a new match does to the board (pure decision + the few store calls that apply it)              |
| `storage/`                                | `MatchStorage` (async), IndexedDB and memory implementations, the never-throwing `SafeMatchStorage` |
| `importStore.ts`                          | UI state of the dialog (phase, library list, storage problem)                                       |
| `ImportEntry.tsx`                         | the top bar's "Import match" button, mounted once; also mounts the dialog and the drop overlay      |
| `ImportDialog.tsx`, `LibraryList.tsx`     | dialog views (start, progress, board question, error, success) and the library                      |
| `DropOverlay.tsx`, `useWindowFileDrop.ts` | the full-window drop target; reacts to file drags only (`dataTransfer.types` contains "Files")      |
| `useRestoreMatchOnStart.ts`               | one hook in `AppShell`: reopen the last opened match, else the sample                               |
| `names.ts`, `sourceLabel.ts`              | display fallbacks: "Player 3 (Jett)", "Team 1", "Imported file" / "Replay"                          |

## Plugging in the `.vrf` converter (C9-12)

Replace only the `import` of `vrf.importer.ts`; nothing else changes. The seam:

```ts
interface MatchImporter {
  id: string; //                                   "vrf"
  label: string; //                                shown in the accepted-types list
  extensions: string[]; //                         [".vrf"]
  note?: string; //                                drop this when the converter works ("not supported yet in this build")
  accepts(file: File): boolean; //                 name / type only, never reads the file
  import(
    file: File,
    onProgress: (p: { stage: string; fraction: number | null }) => void, // fraction 0..1, or null for "working"
    signal: AbortSignal, //                        stop soon after it aborts, with ImportError("cancelled", ...)
  ): Promise<MatchTimeline>; //                    already validated, synthetic: false
}
```

Throw `ImportError(code, message, { details })` for every expected failure; the dialog shows a heading per code
(`errorText.ts`) and your message under it. `unsupported_game_version` is already in the code list for a replay from a
game build newer than the converter. Parsing runs in the browser (WebAssembly), the file never leaves the machine, a
full replay is about 85 MB (so the converter, not the JSON importer, owns its own size limit) and replays carry no
player names (write `name: ""`; `names.ts` shows "Player 3 (Jett)").

## Size limit and speed

The JSON importer opens files up to **50 MB**. A 30-round match at 10 Hz is about 7 MB (6.8 MB measured on generated
data), a 50-round overtime match about 14 MB. Measured with generated matches (Node for the pieces, Chromium for the
whole flow): 6.8 MB parses in 12 ms, 41 MB in 63 ms, validation of 41 MB takes 20 ms. Importing 7, 17 and 41 MB files
end to end in Chromium (read, parse, validate, store in IndexedDB, set the match) took about 70, 130 and 190 ms with
**no long task** (none over 50 ms) and reopening the stored 41 MB match after a reload took about 85 ms. A worker would
hand the result back by structured clone at about the cost of parsing it, so there is no worker: the file is read
asynchronously and the importer yields to the browser between stages, so the stage text paints and Cancel works.

## Storage

IndexedDB (`motif-scout-matches`): `summaries` (what the library list shows), `matches` (the documents, structured-cloned
as they are) and `meta` (the id of the last opened match). Listing never loads a match. A write resolves when its
transaction has completed. `createSafeMatchStorage` never rejects: when IndexedDB is missing, blocked or full, the match
is kept in memory for the visit, listed as "This visit only", and the library says why in one calm line. Importing a
match with an id that is already stored replaces the stored copy. On start the last opened match is reopened, else the
sample loads as before; "Load the sample match" is always in the library and makes the next start begin on the sample.

## Board and match

`decideBoardPolicy(board, match)`:

- the board has no items: it follows the match's map (keeping its name) and records `match_ref` (id only);
- it has items, the same map, and no `match_ref` or the same match: untouched;
- it has items and is on another map, or its `match_ref` names another match: ask, with "Open a new board for this
  match" as the default, "Keep this board" and "Cancel import". The board is never changed silently. "New" saves the
  current board first.

## Testing

Unit tests sit next to the code: the memory storage, the safe wrapper with failing storages and the IndexedDB
implementation's failure paths (no `fake-indexeddb` dependency was added, to keep the lockfile unchanged). The real
IndexedDB is exercised end to end in `e2e/import.spec.ts` (import, reload, reopen, remove).
`SCREENSHOT_DIR=/some/dir npx playwright test e2e/import.spec.ts` keeps screenshots of every dialog state.
