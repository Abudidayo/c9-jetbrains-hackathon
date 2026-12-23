// @ts-check
import { escaped } from "./escape.js";
import { kindDisplayNames, serviceRules } from "./serviceRules.js";

/**
 * The web app shows what the service counted and never repeats a rule the service owns (D-024, D-032: "nothing else
 * in the service or web app may repeat the rule"). Junie found a copy drift twice, F130 and F135: the Economy chart
 * wrote its own names for the buy levels. This rule catches a copy as it is written:
 *
 * - a value from `serviceRules` written as a number, such as `const fullBuyFrom = 17_500`;
 * - a number that stands in for a value the service sends, such as `data?.grid.cell_size ?? 400`;
 * - a name for a kind of round written anywhere but `kindNames`, such as `name: "Full buy"`.
 *
 * A line that must keep one says why in a `// service-value-ok: <why>` comment.
 *
 * @type {import("eslint").Rule.RuleModule}
 */
export default {
  meta: {
    type: "problem",
    docs: { description: "Ban copies of rules the Python service owns" },
    schema: [],
    messages: {
      value: "{{ written }} repeats {{ what }}, a rule the service owns ({{ constant }} in {{ file }}). A copy here "
        + "keeps the old value when the service changes. Use {{ use }} instead. See docs/TESTING.md \"Service rules "
        + "in the web app\".",
      standIn: "`{{ code }}` writes its own {{ field }} when the service did not send one. The service owns that "
        + "value: show it as missing, or wait for the answer, instead of guessing. See docs/TESTING.md \"Service "
        + "rules in the web app\".",
      kindName: "\"{{ name }}\" names a kind of round outside `kindNames` (src/review/stats/economy.ts). Read it as "
        + "`kindNames[kind]`, keyed by the service's `kind`, so every place says the same thing (Junie F130). See "
        + "docs/TESTING.md \"Service rules in the web app\".",
    },
  },
  create(context) {
    const sourceCode = context.sourceCode;
    const allowed = (/** @type {import("estree").Node} */ node) => escaped(sourceCode, node, "service-value-ok");

    /** The name a number is given, or what it is compared with or stands in for, to tell a rule from any number. */
    function meaning(/** @type {any} */ node) {
      let at = node;
      const wrappers = ["ArrayExpression", "UnaryExpression", "TSAsExpression", "TSSatisfiesExpression"];
      while (wrappers.includes(at.parent?.type)) at = at.parent;
      const parent = at.parent;
      if (!parent) return "";
      switch (parent.type) {
        case "VariableDeclarator": return sourceCode.getText(parent.id);
        case "Property":
        case "PropertyDefinition": return sourceCode.getText(parent.key);
        case "AssignmentExpression": return sourceCode.getText(parent.left);
        case "BinaryExpression":
        case "LogicalExpression": return sourceCode.getText(parent.left === at ? parent.right : parent.left);
        case "JSXExpressionContainer":
          return parent.parent?.type === "JSXAttribute" ? sourceCode.getText(parent.parent.name) : "";
        case "CallExpression": return sourceCode.getText(parent.callee);
        default: return "";
      }
    }

    function reportValue(/** @type {any} */ node, /** @type {(typeof serviceRules)[number]} */ rule) {
      if (allowed(node)) return;
      context.report({
        node,
        messageId: "value",
        data: {
          written: `\`${sourceCode.getText(node)}\``,
          what: rule.what, constant: rule.constant, file: rule.file, use: rule.use,
        },
      });
    }

    /**
     * The answer's field a fallback number stands in for, as in `data?.grid.cell_size ?? 400`: a field is named the
     * service's way, in snake_case. A fallback of 0 is no-zero-fallback's to judge.
     */
    function standsIn(/** @type {any} */ node) {
      if (node.type !== "LogicalExpression" || (node.operator !== "??" && node.operator !== "||")) return null;
      const negative = node.right.type === "UnaryExpression" && node.right.operator === "-";
      const right = negative ? node.right.argument : node.right;
      if (right.type !== "Literal" || typeof right.value !== "number" || right.value === 0) return null;
      const left = node.left.type === "ChainExpression" ? node.left.expression : node.left;
      if (left.type !== "MemberExpression" || left.property.type !== "Identifier") return null;
      return /^[a-z0-9]+(_[a-z0-9]+)+$/.test(left.property.name) ? left.property.name : null;
    }

    const named = (/** @type {string} */ text) => text.trim().replace(/\s+/g, " ");

    function checkWords(/** @type {any} */ node, /** @type {string} */ text) {
      if (kindDisplayNames.includes(named(text)) && !inKindNames(node) && !allowed(node)) {
        context.report({ node, messageId: "kindName", data: { name: named(text) } });
      }
    }

    /** Whether a string is a value of the one `kindNames` map, where the names of the kinds of round live. */
    function inKindNames(/** @type {any} */ node) {
      const property = node.parent;
      const object = property?.parent;
      const declarator = object?.parent;
      return property?.type === "Property" && property.value === node && object?.type === "ObjectExpression"
        && declarator?.type === "VariableDeclarator" && declarator.id.type === "Identifier"
        && declarator.id.name === "kindNames";
    }

    return {
      Literal(/** @type {any} */ node) {
        if (typeof node.value === "string") {
          checkWords(node, node.value);
          return;
        }
        if (typeof node.value !== "number") return;
        // `cell_size ?? 400` is reported once, as a stand-in for the answer's field.
        if (node.parent?.right === node && standsIn(node.parent)) return;
        const rule = serviceRules.find((item) => item.value === node.value);
        if (rule && (!rule.words || rule.words.test(meaning(node)))) reportValue(node, rule);
      },
      JSXText(/** @type {any} */ node) {
        checkWords(node, node.value);
      },
      TemplateElement(/** @type {any} */ node) {
        checkWords(node, node.value.cooked ?? "");
      },
      ArrayExpression(/** @type {any} */ node) {
        const numbers = node.elements.map((/** @type {any} */ item) => item?.type === "Literal" ? item.value : null);
        for (const rule of serviceRules) {
          if (Array.isArray(rule.value) && rule.value.length === numbers.length
            && rule.value.every((value, index) => numbers[index] === value)) reportValue(node, rule);
        }
      },
      LogicalExpression(/** @type {any} */ node) {
        const field = standsIn(node);
        if (!field || allowed(node)) return;
        const data = { code: sourceCode.getText(node), field: `\`${field}\`` };
        context.report({ node, messageId: "standIn", data });
      },
    };
  },
};
