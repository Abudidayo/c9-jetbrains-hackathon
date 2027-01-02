import {
  ApiError, evaluationSavesSettled, getDrawings, getEvaluation, isNothingSaved, keepOwnWorkIn, ownCopy, peopleHere,
  samePersonHere, saveDrawings, saveEvaluation, tabWorkFor, tabWorkGiven,
} from "../api/client";
import { drawingVersion, mergeDrawings, readDrawings, type Drawing } from "../review/draw/drawings";
import { keepUnsavedDrawings } from "../review/draw/useDrawingEditor";
import { mergeBlocks } from "../review/evaluation/mergeEvaluation";
import { mergeText } from "../review/evaluation/mergeText";
import {
  fromDocument, keepUnsaved, newBlockId, overLimit, refusedWords, type Evaluation,
} from "../review/evaluation/useEvaluation";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const nothingYet: Evaluation = { title: "", blocks: [], status: "Not started" };
const changedElsewhere = 412;
const attempts = 3;

/**
 * What the person wrote in the tab outside their shared game (`tab`, changed from `base`), added to the shared game's
 * evaluation (`room`). Nothing in the shared game is taken out or written over: a block gone from the tab stays, a
 * block both changed keeps the changes of both, and the shared game's order stays, with what the tab added where it
 * is there. A title changed on both sides stays the shared game's, and the tab's goes in as a heading, so no words are
 * lost. `held` when the shared game is locked in and the tab didn't lock or unlock it: the additions then wait for the
 * coach to unlock it.
 */
export function addedEvaluation(base: Evaluation | null, tab: Evaluation, room: Evaluation) {
  const from = base ?? nothingYet;
  const inTab = new Set(tab.blocks.map(block => block.id));
  // A block the tab took out counts as one it never had, so the shared game keeps it.
  const blocks = mergeBlocks(from.blocks.filter(block => inTab.has(block.id)), room.blocks, tab.blocks);
  let title = room.title;
  const titled = tab.title.trim() && tab.title !== from.title && tab.title !== room.title;
  if (titled && room.title !== from.title && room.title.trim()) {
    // Not again when it went in before without an answer.
    if (!room.blocks.some(block => block.kind === "heading" && block.text === tab.title)) {
      const first = blocks.findIndex(block => !room.blocks.some(({ id }) => id === block.id));
      blocks.splice(first < 0 ? blocks.length : first, 0, { id: newBlockId(), kind: "heading", text: tab.title });
    }
  } else if (titled) title = mergeText(from.title, room.title, tab.title);
  const statusChanged = base !== null && tab.status !== base.status;
  const evaluation: Evaluation = { title, blocks, status: statusChanged ? tab.status : room.status };
  // Adding to it starts it, as a first change in the review does.
  if (evaluation.status === "Not started" && !same(evaluation, room)) evaluation.status = "In progress";
  return { evaluation, held: room.status === "Done" && !statusChanged && !same(evaluation, room) };
}

/**
 * The drawings made in the tab outside the shared game added to the shared game's: a drawing erased in the tab stays,
 * one both changed stays as the shared game has it, and one the shared game erased stays erased.
 */
export function addedDrawings(base: Drawing[] | null, tab: Drawing[], room: Drawing[]) {
  const inTab = new Set(tab.map(drawing => drawing.id));
  return mergeDrawings((base ?? []).filter(drawing => inTab.has(drawing.id)), room, tab);
}

async function retried(run: () => Promise<void>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === changedElsewhere) || attempt >= attempts) throw error;
    }
  }
}

const orNothing = <T>(read: Promise<T>) => read.catch((error: unknown) => {
  if (isNothingSaved(error)) return null;
  throw error;
});

async function addEvaluation(gameId: string, roomId: string, tab: Evaluation, base: Evaluation | null, stillHere: () => void) {
  const copy = ownCopy(gameId);
  await retried(async () => {
    stillHere();
    const read = await orNothing(getEvaluation(copy));
    stillHere();
    const room = read ? fromDocument(read.document) : null;
    const { evaluation, held } = room ? addedEvaluation(base, tab, room) : { evaluation: tab, held: false };
    const document = {
      schema_version: 1, updated_at: new Date().toISOString(),
      content: { title: evaluation.title, blocks: evaluation.blocks }, status: evaluation.status,
    };
    if (!room || !same(evaluation, room)) {
      let refused = held ? null : overLimit(evaluation);
      if (!held && !refused) {
        try {
          await saveEvaluation(copy, document, read?.etag ?? null);
        } catch (error) {
          stillHere();
          refused = refusedWords(error);
          if (!refused) throw error;
        }
        stillHere();
      }
      // Locked in, or more than an evaluation holds: the game opens, and the review offers the additions and says why
      // they are not saved.
      if (held || refused) keepUnsaved(copy, evaluation, { evaluation: room, etag: read?.etag ?? null }, refused);
    }
    tabWorkGiven(gameId, roomId, { evaluation: document });
  });
}

async function addDrawings(gameId: string, roomId: string, tab: Drawing[], base: Drawing[] | null, stillHere: () => void) {
  const copy = ownCopy(gameId);
  await retried(async () => {
    stillHere();
    const read = await orNothing(getDrawings(copy));
    stillHere();
    const room = read ? readDrawings(read.document) : null;
    const content = room ? addedDrawings(base, tab, room) : tab;
    const document = { schema_version: drawingVersion, updated_at: new Date().toISOString(), content };
    try {
      if (!room || !same(content, room)) await saveDrawings(copy, document, read?.etag ?? null);
    } catch (error) {
      if (!(error instanceof ApiError && error.tooBig)) throw error;
      // Too many together: the game still opens with them all, and says they are not saved.
      stillHere();
      keepUnsavedDrawings(copy, room ?? [], content, error);
    }
    stillHere();
    tabWorkGiven(gameId, roomId, { drawings: document });
  });
}

// One at a time for each person's game, so a review opened twice adds nothing twice.
const adding = new Map<string, Promise<void>>();

/**
 * On the hosted site, the person's own work and their shared game of it are one (docs/LIVE_SHARING.md): what they wrote
 * and drew in the tab while outside it, signed out or before signing in, is added to it as they come back. Only ever
 * for the owner: someone invited never has their own work put in someone else's game. It fails when someone else signs
 * in before it is done.
 */
export function addTabWork(gameId: string, roomId: string) {
  const key = `${peopleHere()} ${gameId}`;
  const running = adding.get(key);
  if (running) return running;
  const stillHere = samePersonHere();
  const run = (async () => {
    // What the review sent as it closed is in the tab first. From then on the person's own work is in the shared game.
    await evaluationSavesSettled();
    stillHere();
    keepOwnWorkIn(gameId, roomId);
    const { evaluation, drawings } = tabWorkFor(gameId, roomId);
    await Promise.all([
      evaluation && addEvaluation(gameId, roomId, fromDocument(evaluation.tab),
        evaluation.base && fromDocument(evaluation.base), stillHere),
      drawings && addDrawings(gameId, roomId, readDrawings(drawings.tab), drawings.base && readDrawings(drawings.base), stillHere),
    ]);
  })().finally(() => adding.delete(key));
  adding.set(key, run);
  return run;
}
