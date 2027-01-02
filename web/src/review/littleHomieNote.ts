const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean);

/**
 * Whether a note still holds nine words in a row of little homie's note, or all of a shorter one, so it is still little
 * homie's. Fewer can be just a place and a time, such as "in Defender Side Spawn before the plant in", in the coach's
 * own words.
 */
export function holdsNote(note: string, written: string) {
  const words = wordsOf(written);
  const text = ` ${wordsOf(note).join(" ")} `;
  const run = Math.min(9, words.length);
  return run > 0 && words.some((_, at) => at + run <= words.length && text.includes(` ${words.slice(at, at + run).join(" ")} `));
}
