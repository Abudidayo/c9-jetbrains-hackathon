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
 * - the order is the one of the side that moved something, this page's when both did or neither did. A block only
 *   the other side has goes after the block it follows there, or at the end when it was added at the end.
 */
export function mergeBlocks(base: EvaluationBlock[], mine: EvaluationBlock[], theirs: EvaluationBlock[]) {
  const was = new Map(base.map(block => [block.id, block]));
  const mineById = new Map(mine.map(block => [block.id, block]));
  const theirsById = new Map(theirs.map(block => [block.id, block]));
  const kept = new Map<string, EvaluationBlock>();
  for (const id of new Set([...mineById.keys(), ...theirsById.keys()])) {
    const before = was.get(id);
    const my = mineById.get(id);
    const their = theirsById.get(id);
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
 * here. Moving the status to In progress by itself is not a change of the coach's.
 */
export function mergeEvaluations(
  mine: Evaluation, base: Evaluation | null, theirs: Evaluation, statusChosen: boolean,
): Merged {
  const from = base ?? nothingYet;
  const statusChanged = base ? mine.status !== base.status : statusChosen;
  const evaluation: Evaluation = {
    title: mergeText(from.title, mine.title, theirs.title),
    blocks: mergeBlocks(from.blocks, mine.blocks, theirs.blocks),
    status: statusChanged ? mine.status : theirs.status,
  };
  const held = theirs.status === "Done" && !statusChanged && !same(evaluation, theirs);
  return { evaluation, held };
}
