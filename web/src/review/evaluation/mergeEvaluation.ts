import { mergeText } from "./mergeText";
import type { Evaluation, EvaluationBlock } from "./useEvaluation";

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

const nothingYet: Evaluation = { title: "", blocks: [], status: "Not started" };

/** Whether one side put the blocks it shares with `base` in another order. */
function moved(base: EvaluationBlock[], side: EvaluationBlock[]) {
  const inSide = new Set(side.map(block => block.id));
  const inBase = new Set(base.map(block => block.id));
  const before = base.filter(block => inSide.has(block.id));
  const after = side.filter(block => inBase.has(block.id));
  return before.some((block, index) => block.id !== after[index].id);
}

/**
 * A block both sides changed: the texts with the changes of both (`mergeText`), anything else as this page has it
 * when it changed it.
 */
function mergeBlock(base: EvaluationBlock, mine: EvaluationBlock, theirs: EvaluationBlock): EvaluationBlock {
  const [was, my, their] = [base, mine, theirs] as unknown as Record<string, unknown>[];
  const merged: Record<string, unknown> = {};
  // In the order of the block both started from, so the same block always reads the same when compared.
  for (const key of new Set([...Object.keys(was), ...Object.keys(my), ...Object.keys(their)])) {
    const [before, mineValue, theirValue] = [was[key], my[key], their[key]];
    const value = typeof before === "string" && typeof mineValue === "string" && typeof theirValue === "string"
      ? mergeText(before, mineValue, theirValue)
      : same(mineValue, before) ? theirValue : mineValue;
    if (value !== undefined) merged[key] = value;
  }
  return merged as unknown as EvaluationBlock;
}

/**
 * Two lists of blocks changed from the same `base`, put together block by block, by ID:
 * - a block changed on one side keeps that change, and when both changed it, both sides' changes to its texts are
 *   kept (`mergeBlock`);
 * - blocks added on either side stay;
 * - a block removed on one side stays removed, unless the other side changed it;
 * - a block this page put back with Undo (`restored`, as it was removed) keeps what the other side wrote in it since;
 * - the order is the one of the side that moved something, this page's when both did or neither did. A block only
 *   the other side has goes after the block it follows there, or at the end when it was added at the end.
 */
export function mergeBlocks(
  base: EvaluationBlock[], mine: EvaluationBlock[], theirs: EvaluationBlock[],
  restored: ReadonlyMap<string, EvaluationBlock> = new Map(),
) {
  const was = new Map(base.map(block => [block.id, block]));
  const mineById = new Map(mine.map(block => [block.id, block]));
  const theirsById = new Map(theirs.map(block => [block.id, block]));
  const kept = new Map<string, EvaluationBlock>();
  for (const id of new Set([...mineById.keys(), ...theirsById.keys()])) {
    const my = mineById.get(id);
    const their = theirsById.get(id);
    // A block this page removed and put back, which the other side kept: both start from it as it was removed.
    const before = was.get(id) ?? (my && their ? restored.get(id) : undefined);
    if (!before) kept.set(id, (my ?? their)!);
    else if (my && their) {
      kept.set(id, same(my, before) ? their : same(their, before) ? my : mergeBlock(before, my, their));
    }
    else if (my && !same(my, before)) kept.set(id, my);
    else if (their && !same(their, before)) kept.set(id, their);
  }
  const [lead, other] = moved(base, theirs) && !moved(base, mine) ? [theirs, mine] : [mine, theirs];
  const order = lead.map(block => block.id).filter(id => kept.has(id));
  const inLead = new Set(order);
  // Blocks added at the end of the other side, such as notes from the note bar, stay at the end.
  const lastShared = other.reduce((last, block, index) => inLead.has(block.id) ? index : last, -1);
  let after = -1;
  other.forEach(({ id }, index) => {
    if (!kept.has(id)) return;
    const at = order.indexOf(id);
    if (at >= 0) after = at;
    else if (index > lastShared) order.push(id);
    else order.splice(++after, 0, id);
  });
  return order.map(id => kept.get(id)!);
}

/** `base`, with each part that `theirs` has just as one of `sent` had it taken from there. */
function withSent<T extends object>(base: T, sent: T[], theirs: T): T {
  const from = { ...base };
  for (const key of Object.keys(theirs) as (keyof T)[]) {
    if (sent.some(save => same(save[key], theirs[key]))) from[key] = theirs[key];
  }
  return from;
}

/**
 * What this page's changes start from when the answer to a save of its own was lost, so the save may have gone in. What
 * the saved evaluation has just as one of those saves (`sent`) had it is this page's own earlier version, not someone
 * else's: a correction made since replaces it. What someone else changed since stays a change of theirs.
 */
function startedFrom(base: Evaluation, sent: Evaluation[], theirs: Evaluation): Evaluation {
  if (!sent.length) return base;
  const sentBlocks = (id: string) => sent.flatMap(save => save.blocks.filter(block => block.id === id));
  const theirsById = new Map(theirs.blocks.map(block => [block.id, block]));
  const was = new Map<string, EvaluationBlock>();
  for (const block of base.blocks) {
    const their = theirsById.get(block.id);
    if (their) was.set(block.id, withSent(block, sentBlocks(block.id), their));
    // Gone from both the saved evaluation and a save of this page: this page took it out.
    else if (sentBlocks(block.id).length === sent.length) was.set(block.id, block);
  }
  for (const block of theirs.blocks) {
    const added = was.has(block.id) ? [] : sentBlocks(block.id);
    if (added.length) was.set(block.id, withSent(added.at(-1)!, added, block));
  }
  const ids = sent.some(save => !moved(save.blocks, theirs.blocks))
    ? new Set([...theirsById.keys(), ...was.keys()]) : was.keys();
  return {
    ...withSent(base, sent, theirs),
    blocks: [...ids].flatMap(id => was.get(id) ?? []),
  };
}

export interface Merged {
  evaluation: Evaluation;
  /**
   * True when the saved version was locked in elsewhere and this page changed something without unlocking it: none of
   * this page's changes may be saved until the coach unlocks it here.
   */
  held: boolean;
}

/**
 * This page's evaluation on top of one saved elsewhere since this page read `base`. The title keeps the changes of both
 * (`mergeText`), the blocks are merged by ID (`mergeBlocks`), and the status is this page's only when the coach chose one
 * here. Moving the status to In progress by itself is not a change of the coach's. `sent` are this page's saves since
 * `base` whose answer was lost (`startedFrom`).
 */
export function mergeEvaluations(
  mine: Evaluation, base: Evaluation | null, theirs: Evaluation, statusChosen: boolean, sent: Evaluation[] = [],
  restored: ReadonlyMap<string, EvaluationBlock> = new Map(),
): Merged {
  const from = startedFrom(base ?? nothingYet, sent, theirs);
  const statusChanged = base ? mine.status !== from.status : statusChosen;
  const evaluation: Evaluation = {
    title: mergeText(from.title, mine.title, theirs.title),
    blocks: mergeBlocks(from.blocks, mine.blocks, theirs.blocks, restored),
    status: statusChanged ? mine.status : theirs.status,
  };
  const held = theirs.status === "Done" && !statusChanged && !same(evaluation, theirs);
  return { evaluation, held };
}
