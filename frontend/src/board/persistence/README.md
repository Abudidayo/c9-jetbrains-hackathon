# Board persistence (C9-17)

Saving, loading and exporting boards. Everything here moves a `BoardDoc` between the store (`useAppStore().board`) and
somewhere else: the browser's storage, a `.motifboard.json` file or a PNG. A board holds annotations only, so nothing in
this folder ever touches match data (`docs/API_CONTRACT.md`, last section).

| File                          | What it does                                                                                                                                                      |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `boardStorage.ts`             | `BoardStorage` (list, get, put, delete, last open id); `localStorage` and memory implementations; `createSafeBoardStorage`, the never-throwing layer the app uses |
| `persistence.ts`              | `createBoardPersistence`: restore on start, autosave, new / open / duplicate / delete / rename / import / export                                                  |
| `autosave.ts`                 | Debounced (500 ms, at most 5 s behind) saving of the current board; flushes on `visibilitychange` and `pagehide`                                                  |
| `migrations.ts`               | `migrateBoardDoc(raw)` and `loadBoardDoc(raw)` (migrate, then `validateBoardDoc`)                                                                                 |
| `boardFile.ts`, `fileName.ts` | File text <-> BoardDoc, size limit, readable import errors, file name sanitising, downloads                                                                       |
| `exportImage.ts`              | PNG of the current view (`exportViewAsDataUrl`, pixel ratio 2) plus a footer band; copy to clipboard                                                              |
| `BoardMenu.tsx` and friends   | The top bar control: name, save status, menu and dialogs. Mounted once, in `shell/TopBar/TopBar.tsx`                                                              |
| `useBoardPersistence.ts`      | The one hook the shell calls (`AppShell`); starts restore and autosave                                                                                            |

## Behaviour worth knowing

- **Storage is `localStorage`**, one key per board (`motif-scout:board:<id>`) plus `motif-scout:last-open-board`. Boards
  are small JSON and a person keeps dozens at most, so the quota is plenty, and a synchronous API makes restore
  deterministic and the flush on `pagehide` reliable. To move to IndexedDB, replace `createLocalBoardStorage` (the
  interface would become async).
- **Storage can fail** (private mode, blocked site data, a full quota). `createSafeBoardStorage` never throws: it keeps
  the board in memory for the visit and reports `problem` (`quota` or `unavailable`), which the top bar shows as "Not
  saved in this browser". Nothing else in the app needs to care.
- **An untouched empty "Untitled board" is not saved**, so opening the app and leaving leaves nothing behind. A board
  that was saved and then emptied is still saved.
- **Replacing the board** (new, open, duplicate, import, delete of the open board) goes through
  `boardSlice.replaceBoard`, which resets undo history and selection. A pending autosave is flushed first.
- **Rename** writes the name straight into the store (`useAppStore.setState`); it is not an item edit, so it adds no
  undo step.
- **Import** never overwrites: a file whose id is already here (saved, or the open board) gets a new id. It reads at
  most 5 MB, accepts `.json` only, and on any problem shows the first few readable errors and changes nothing.
- **Versions**: `schema_version` is checked first. Add a step to `BOARD_MIGRATIONS` when the schema changes (see the
  comment there); unknown or newer versions are refused with a clear message.

## Testing

Unit tests sit next to the code. `src/test/canvas.ts` fakes the 2D canvas, so image export is tested for its failure
paths and layout helpers; the real PNG is checked end to end in `e2e/persistence.spec.ts`
(`SCREENSHOT_DIR=/some/dir npx playwright test e2e/persistence.spec.ts` keeps screenshots of the dialogs).
