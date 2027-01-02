/**
 * Two people's changes to the same text, put together from the version both started from, so neither loses words.
 *
 * Each side's change is read as the pieces of the starting text it took out and what it put in between them. The
 * result takes out what either side took out and puts in what both put in. Where both put something in at the same
 * place, both go in, the one that sorts first first, so the result is the same whichever side puts them together;
 * when one holds the other, or both are the same, it goes in once, so putting the same changes together again never
 * doubles them.
 */

// Words, runs of white space, and any other single character: the pieces a text is compared in.
const piecePattern = /[\p{L}\p{N}_'’]+|\s+|[^]/gu;
// Past this many pieces by pieces, what differs between the two ends of a text is taken as one change, to stay quick.
const compareLimit = 250_000;

const split = (text: string) => text.match(piecePattern) ?? [];

/** One side's change: which pieces of the starting text it took out, and what it put in before each piece. */
interface Change {
  out: boolean[];
  in: string[];
}

/** How `side` differs from `base`, piece by piece. */
function changeOf(base: string[], side: string[]): Change {
  const change: Change = { out: base.map(() => false), in: Array<string>(base.length + 1).fill("") };
  let start = 0;
  while (start < base.length && start < side.length && base[start] === side[start]) start++;
  let baseEnd = base.length;
  let sideEnd = side.length;
  while (baseEnd > start && sideEnd > start && base[baseEnd - 1] === side[sideEnd - 1]) {
    baseEnd--;
    sideEnd--;
  }
  const before = base.slice(start, baseEnd);
  const after = side.slice(start, sideEnd);
  const takeOut = (index: number) => { change.out[start + index] = true; };
  const putIn = (index: number, piece: string) => { change.in[start + index] += piece; };
  if (before.length * after.length > compareLimit) {
    before.forEach((_, index) => takeOut(index));
    putIn(0, after.join(""));
    return change;
  }
  // The longest run of pieces both keep, in order, counted from the end of each.
  const width = after.length + 1;
  const kept = new Uint32Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      kept[i * width + j] = before[i] === after[j]
        ? kept[(i + 1) * width + j + 1] + 1
        : Math.max(kept[(i + 1) * width + j], kept[i * width + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      i++;
      j++;
    } else if (j < after.length && (i >= before.length || kept[i * width + j + 1] >= kept[(i + 1) * width + j])) {
      // What replaces a piece goes in where it was, so what the other side put in after it stays after it.
      putIn(i, after[j++]);
    } else {
      takeOut(i++);
    }
  }
  return change;
}

const wordEnd = /[\p{L}\p{N}]$/u;
const wordStart = /^[\p{L}\p{N}]/u;

/** Whether `whole` has all of `part` in it in a row, word for word: "at" is not in "cat". */
function holds(whole: string, part: string) {
  const [all, some] = [split(whole), split(part)];
  return all.some((_, start) => some.every((piece, index) => all[start + index] === piece)) || !some.length;
}

/** What both sides put in at the same place: once when one holds the other, else both. */
function both(mine: string, theirs: string) {
  if (holds(mine, theirs)) return mine;
  if (holds(theirs, mine)) return theirs;
  return mine < theirs ? [mine, theirs] : [theirs, mine];
}

/**
 * `text` with `piece` after it. Two words never meet in either side's text, as they would read as one, so where they
 * meet here the space between them was taken out by the other side, and one goes back.
 */
const joined = (text: string, piece: string) =>
  wordEnd.test(text) && wordStart.test(piece) ? `${text} ${piece}` : text + piece;

/** `mine` and `theirs`, both changed from `base`, with the changes of both. */
export function mergeText(base: string, mine: string, theirs: string) {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const pieces = split(base);
  const my = changeOf(pieces, split(mine));
  const their = changeOf(pieces, split(theirs));
  let text = "";
  for (let index = 0; index <= pieces.length; index++) {
    for (const piece of [both(my.in[index], their.in[index])].flat()) text = joined(text, piece);
    if (index < pieces.length && !my.out[index] && !their.out[index]) text = joined(text, pieces[index]);
  }
  return text;
}

/**
 * Where a caret at `place` in `before` belongs once the text is `after`: where it was when the change is after it, and
 * moved along with the words after it when the change is before it.
 */
export function caretAfter(before: string, after: string, place: number) {
  if (before === after) return place;
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start++;
  if (place <= start) return place;
  let end = 0;
  while (end < shorter && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const moved = place + after.length - before.length;
  if (place >= before.length - end) return moved;
  // In what changed: at the same distance from the end of it, never before where it starts.
  return Math.min(Math.max(start, moved), after.length);
}
