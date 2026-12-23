// @ts-check
import { escaped } from "./escape.js";

/**
 * `value ?? 0` and `value || 0` turn a value that is missing into 0, and a 0 on screen reads as "none". AGENTS.md:
 * "Missing data is shown as missing, never as zero." Junie found this again and again (missing_as_known): F299 (a
 * Heatmap with unplaced deaths read as none), F431 and F446 (My team counting unchecked games as checked).
 *
 * When 0 really is right, as a counter's start, a pixel offset or a CSS length the browser leaves out, the line says
 * why in a `// zero-ok: <why>` comment, so a reviewer can check the reason instead of guessing.
 *
 * @type {import("eslint").Rule.RuleModule}
 */
export default {
  meta: {
    type: "problem",
    docs: { description: "Ban `?? 0` and `|| 0` without a reasoned `// zero-ok:` comment" },
    schema: [],
    messages: {
      zero: "`{{ code }}` shows a missing value as 0, and a coach reads 0 as \"none\" (AGENTS.md: missing data is "
        + "shown as missing, never as zero). Keep the value missing and say so (\"Not recorded\"), or, if 0 is truly right "
        + "here (a counter's start, a pixel offset), add `// zero-ok: <why>` on the line above. See docs/TESTING.md "
        + "\"Zero fallbacks in the web app\".",
    },
  },
  create(context) {
    const sourceCode = context.sourceCode;
    return {
      LogicalExpression(node) {
        if (node.operator !== "??" && node.operator !== "||") return;
        const right = node.right;
        if (right.type !== "Literal" || right.value !== 0) return;
        if (escaped(sourceCode, node, "zero-ok")) return;
        const code = sourceCode.getText(node);
        context.report({
          node,
          messageId: "zero",
          data: { code: code.length > 60 ? `... ${node.operator} 0` : code },
        });
      },
    };
  },
};
