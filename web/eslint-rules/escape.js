// @ts-check

/**
 * The reasoned comment that lets one line through a Team Scouter lint rule, as `// zero-ok: <why>`. It sits on the
 * line, or in the comment lines right above it. A marker with no reason, or a reason of one word, does not count.
 *
 * @param {import("eslint").SourceCode} sourceCode
 * @param {import("estree").Node} node
 * @param {string} marker such as "zero-ok"
 */
export function escaped(sourceCode, node, marker) {
  const line = node.loc?.start.line;
  if (!line) return false;
  const pattern = new RegExp(`\\b${marker}:\\s*(\\S+\\s+\\S+.{6,})`);
  const comments = sourceCode.getAllComments();
  // The comment lines right above the expression's line, up to the first line that is not a comment.
  const above = new Set();
  for (let at = line - 1; at > 0; at -= 1) {
    const text = sourceCode.lines[at - 1].trim();
    if (!["//", "/*", "*", "{/*"].some((start) => text.startsWith(start))) break;
    above.add(at);
  }
  return comments.some((comment) => {
    const start = comment.loc?.start.line ?? 0;
    const end = comment.loc?.end.line ?? 0;
    const near = (start <= line && end >= line) || above.has(end) || above.has(start);
    return near && pattern.test(comment.value);
  });
}
