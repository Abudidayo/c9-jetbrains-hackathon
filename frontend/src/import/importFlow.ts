import type { MatchTimeline } from "@/contract/match-timeline";
import { validateMatchTimeline } from "@/contract/validate";
import { loadSampleMatch } from "@/match/sampleMatch";
import { useAppStore } from "@/store";
import { applyBoardPolicy, decideBoardPolicy, type BoardChoice, type BoardDecision } from "./boardPolicy";
import { summarizeMatch } from "./library";
import { hasUnnamedPlayers, teamNames } from "./names";
import { findImporter, unsupportedFileError } from "./registry";
import { getMatchStorage } from "./storage";
import { sortByImportedAt, type StoredMatchSummary } from "./storage/matchStorage";
import { useImportStore, type BoardQuestion } from "./importStore";
import { ImportError, throwIfAborted } from "./types";

/**
 * The import flow, as plain functions over two stores: pick an importer, run it with progress and a way to cancel, ask
 * about the board when it would be left on the wrong map, keep the match in this browser's library and make it the
 * current match. The dialog only calls these and renders `useImportStore`.
 *
 * Nothing here touches the network: a file is read by the importer in this page, and the library is IndexedDB.
 */

const ui = () => useImportStore.getState();
const app = () => useAppStore.getState();
const storage = () => getMatchStorage();

/** The single activity (an import or opening a stored match) that may run at a time. */
interface Activity {
  id: number;
  abort: AbortController;
  /** Set while a question about the board waits for an answer. */
  answer: ((choice: BoardChoice) => void) | null;
}

let counter = 0;
let activity: Activity | null = null;
/** The file of the last import, so "Try again" after a read failure does not make the person pick it again. */
let lastFile: File | null = null;

const isCurrent = (mine: Activity) => activity === mine;

function begin(what: string, stage: string): Activity | null {
  if (activity) return null;
  activity = { id: ++counter, abort: new AbortController(), answer: null };
  ui().set({ phase: { kind: "running", what, stage, fraction: null }, libraryNotice: null });
  return activity;
}

function finish(mine: Activity): void {
  if (activity === mine) activity = null;
}

/** Refreshes the library list and the storage problem from the browser. */
export async function refreshLibrary(): Promise<void> {
  const store = storage();
  const list = await store.list();
  ui().set({ library: sortByImportedAt(list), storageProblem: store.problem });
}

export function openImportDialog(): void {
  const { phase } = ui();
  ui().set({ open: true, ...(isIdleOrDone(phase) ? { phase: { kind: "idle" } } : {}) });
  void refreshLibrary();
}

const isIdleOrDone = (phase: { kind: string }) =>
  phase.kind === "idle" || phase.kind === "error" || phase.kind === "success";

/** Closes the dialog. An import or a question in progress is cancelled first. */
export function closeImportDialog(): void {
  cancelActivity();
  ui().set({ open: false, phase: { kind: "idle" }, libraryNotice: null });
}

/** Cancels the running import, or answers a waiting question with "cancel". The dialog goes back to its start view. */
export function cancelActivity(): void {
  const mine = activity;
  if (!mine) return;
  mine.abort.abort();
  mine.answer?.("cancel");
  activity = null;
  ui().set({ phase: { kind: "idle" } });
}

/** Back to the start view from an error or the success view. */
export function resetImportPhase(): void {
  if (!activity) ui().set({ phase: { kind: "idle" }, libraryNotice: null });
}

function describeBoardQuestion(
  decision: Extract<BoardDecision, { kind: "ask" }>,
  match: MatchTimeline,
): BoardQuestion {
  const board = app().board;
  const [a, b] = teamNames(match.teams);
  return {
    reason: decision.reason,
    boardName: board?.name ?? "Untitled board",
    boardMapName: board?.map.name ?? "",
    itemCount: board?.items.length ?? 0,
    matchMapName: match.match.map.name,
    matchLabel: `${a} vs ${b}`,
  };
}

/** Shows the question and waits for the answer. Resolves "cancel" when the activity is cancelled meanwhile. */
function askAboutBoard(mine: Activity, question: BoardQuestion): Promise<BoardChoice> {
  return new Promise<BoardChoice>((resolve) => {
    mine.answer = (choice) => {
      mine.answer = null;
      resolve(choice);
    };
    ui().set({ phase: { kind: "choosing", question } });
  });
}

/** The button the person pressed in the board question. */
export function answerBoardQuestion(choice: BoardChoice): void {
  const mine = activity;
  if (!mine?.answer) return;
  if (choice === "cancel") {
    cancelActivity();
    return;
  }
  const answer = mine.answer;
  ui().set({ phase: { kind: "running", what: "the match", stage: "Opening the match", fraction: null } });
  answer(choice);
}

/**
 * Asks about the board when needed, then lets `commit` store the match, then moves the board and sets the match.
 * Returns false when the person cancelled (nothing changed).
 */
async function activate(
  mine: Activity,
  match: MatchTimeline,
  commit?: () => Promise<void>,
): Promise<boolean> {
  const decision = decideBoardPolicy(app().board, match);
  let choice: BoardChoice = "keep";
  if (decision.kind === "ask") {
    choice = await askAboutBoard(mine, describeBoardQuestion(decision, match));
    if (choice === "cancel" || !isCurrent(mine)) return false;
  }
  await commit?.();
  if (!isCurrent(mine)) return false;
  applyBoardPolicy(decision, choice, match);
  app().setMatch(match);
  return true;
}

function toFailure(error: unknown): ImportError {
  if (error instanceof ImportError) return error;
  return new ImportError("unknown", "Something went wrong while importing this file. Nothing was changed.", {
    cause: error,
  });
}

/** Imports a file: chooses the importer, runs it, and makes the result the current match. Never throws. */
export async function startImport(file: File): Promise<void> {
  const mine = begin(file.name, "Starting");
  if (!mine) return; // one at a time
  lastFile = file;
  ui().set({ open: true });
  void refreshLibrary();
  try {
    const importer = findImporter(file);
    if (!importer) throw unsupportedFileError(file);
    const match = await importer.import(
      file,
      (progress) => {
        if (isCurrent(mine))
          ui().set({
            phase: { kind: "running", what: file.name, stage: progress.stage, fraction: progress.fraction },
          });
      },
      mine.abort.signal,
    );
    throwIfAborted(mine.abort.signal);

    const summary = summarizeMatch(match, { sizeBytes: file.size, fileName: file.name });
    const replaced = ui().library?.some((entry) => entry.id === summary.id) ?? false;
    let persisted = true;
    const applied = await activate(mine, match, async () => {
      const outcome = await storage().put(summary, match);
      persisted = outcome.persisted;
    });
    if (!applied || !isCurrent(mine)) return;
    await storage().setLastOpenId(summary.id);
    ui().set({
      phase: {
        kind: "success",
        summary,
        persisted,
        replaced,
        unnamedPlayers: hasUnnamedPlayers(match.players),
      },
    });
    await refreshLibrary();
  } catch (error) {
    const failure = toFailure(error);
    if (!isCurrent(mine)) return; // cancelled: the dialog is already back at its start
    if (failure.code === "cancelled") {
      ui().set({ phase: { kind: "idle" } });
    } else {
      ui().set({
        phase: {
          kind: "error",
          fileName: file.name,
          code: failure.code,
          message: failure.message,
          details: failure.details,
          retryable: failure.code === "corrupt" || failure.code === "unknown",
        },
      });
    }
  } finally {
    finish(mine);
  }
}

/** Runs the last import again (after a failure that may have been temporary, such as a file that could not be read). */
export function retryLastImport(): void {
  if (lastFile) void startImport(lastFile);
}

/** The stored copy is usable if it still looks like a MatchTimeline this build reads. */
function looksUsable(match: MatchTimeline | null): match is MatchTimeline {
  return (
    match !== null &&
    match.schema_version === "0.1.0" &&
    Array.isArray(match.rounds) &&
    match.rounds.length > 0 &&
    Array.isArray(match.teams) &&
    match.teams.length === 2
  );
}

/** Opens a match from the library as the current match. Closes the dialog on success; says why on failure. */
export async function openStoredMatch(id: string): Promise<void> {
  const mine = begin("the stored match", "Opening the match");
  if (!mine) return;
  try {
    const match = await storage().get(id);
    if (!isCurrent(mine)) return;
    if (!looksUsable(match)) {
      ui().set({
        phase: { kind: "idle" },
        libraryNotice: {
          tone: "error",
          message: "That match could not be opened. It may have been removed, or its stored copy is damaged.",
        },
      });
      return;
    }
    const applied = await activate(mine, match);
    if (!applied || !isCurrent(mine)) return;
    await storage().setLastOpenId(id);
    ui().set({ open: false, phase: { kind: "idle" }, libraryNotice: null });
  } finally {
    finish(mine);
  }
}

/**
 * Files dropped on the window. Exactly one is imported; anything else is explained rather than guessed at. Ignored
 * while another import or question is in progress.
 */
export function importDroppedFiles(files: readonly File[]): void {
  if (files.length === 0 || activity) return;
  const [first] = files;
  if (files.length === 1 && first) {
    void startImport(first);
    return;
  }
  const error = new ImportError("unsupported_file", "Drop one match file at a time.");
  ui().set({
    open: true,
    phase: {
      kind: "error",
      fileName: `${files.length} files`,
      code: error.code,
      message: error.message,
      details: [],
      retryable: false,
    },
  });
  void refreshLibrary();
}

/** Removes a match from this browser. The open match stays open for this visit but will not come back on reload. */
export async function removeStoredMatch(id: string): Promise<void> {
  const entry = ui().library?.find((item) => item.id === id);
  const label = entry ? `${entry.mapName}: ${entry.teamNames[0]} vs ${entry.teamNames[1]}` : "The match";
  const removed = await storage().delete(id);
  await refreshLibrary();
  ui().set({
    libraryNotice: removed
      ? { tone: "info", message: `Removed ${label} from this browser.` }
      : {
          tone: "error",
          message: `${label} could not be removed because the browser would not let go of it.`,
        },
  });
}

/** Loads the synthetic sample as the current match (asking about the board like any other match). */
export async function openSampleMatch(): Promise<void> {
  const mine = begin("the sample match", "Opening the sample match");
  if (!mine) return;
  try {
    const { default: sample } = await import("@fixtures/match-timeline.sample.json");
    const result = validateMatchTimeline(sample);
    if (!result.ok) throw new ImportError("invalid_format", "The sample match could not be loaded.");
    const applied = await activate(mine, result.value);
    if (!applied || !isCurrent(mine)) return;
    // The sample is not stored: clearing the last-open id makes the next visit start on the sample again.
    await storage().setLastOpenId(null);
    ui().set({ open: false, phase: { kind: "idle" }, libraryNotice: null });
  } catch (error) {
    if (!isCurrent(mine)) return;
    ui().set({
      phase: { kind: "idle" },
      libraryNotice: {
        tone: "error",
        message: error instanceof ImportError ? error.message : "The sample match could not be loaded.",
      },
    });
  } finally {
    finish(mine);
  }
}

/**
 * On start: reopens the match that was open last, else loads the sample as before. Only acts when nothing has started
 * a load yet. It starts its own load before the first await, so the app's sample loader (which runs after the shell's
 * effects) sees a load in progress and leaves it alone.
 */
export async function restoreMatchOnStart(): Promise<void> {
  if (app().matchStatus !== "idle") return;
  app().startMatchLoad();
  try {
    const id = await storage().getLastOpenId();
    const match = id ? await storage().get(id) : null;
    // Something else (an import) may have set a match while the library was read.
    if (app().matchStatus !== "loading") return;
    if (looksUsable(match)) {
      app().setMatch(match);
      return;
    }
  } catch {
    // The storage layer never throws; this is only a guard so the app can always fall through to the sample.
  }
  if (app().matchStatus === "loading") await loadSampleMatch();
}

export type { StoredMatchSummary };
