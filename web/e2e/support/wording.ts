/**
 * Words a coach must never see or hear (Junie category "Jargon or raw codes in the product UI", AGENTS.md "No jargon
 * in the product UI"). Each rule comes from a real finding; the finding is named so a failure can be traced back.
 * The same list runs over every screen, so a new screen can't bring the old mistakes back.
 */
export interface WordingRule {
  name: string;
  pattern: RegExp;
  why: string;
  fix: string;
}

export const wordingRules: WordingRule[] = [
  {
    name: "raw code",
    // SIDE_UNSPECIFIED, ROUND_END_REASON_..., any all-caps code joined by underscores.
    pattern: /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/,
    why: "a raw feed code (PR #48: SIDE_UNSPECIFIED shown in the roster)",
    fix: "Map the code to the coach's words, for example \"Side unknown\".",
  },
  {
    name: "camelCase event name",
    // timeExpired, bombDefused, seriesStateDelta. Brand names in the logo list are spelled with spaces or capitals.
    pattern: /\b[a-z]+(?:[A-Z][a-z0-9]+)+\b/,
    why: "a raw event or field name (PR #48: \"North won, timeExpired\")",
    fix: "Say what happened in plain words, for example \"time ran out\".",
  },
  {
    name: "HTTP status",
    pattern: /\bHTTP\s*\d{3}\b|\b(?:status|error)\s*(?:code\s*)?[45]\d\d\b/i,
    why: "an HTTP status (PR #46: \"The match service request failed (HTTP 500)\"; PR #56: \"HTTP 422\")",
    fix: "Tell the coach what went wrong and what to do next, without the status number.",
  },
  {
    name: "ID",
    pattern: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
    why: "a raw ID (PR #53: an agent's UUID shown instead of its name)",
    fix: "Show the name, or say the name is unknown.",
  },
  {
    name: "programming value",
    pattern: /\bundefined\b|\bnull\b|\bNaN\b|\[object Object\]|\bInfinity\b/,
    why: "a value leaked from code",
    fix: "Show what is missing in words, for example \"Not recorded\".",
  },
  {
    name: "developer command",
    pattern: /\bnpm\b|\bnpx\b|\buv run\b|\bpip install\b/,
    why: "a developer command (PR #30: missing art told the coach to run an npm command)",
    fix: "Say what is missing in the coach's words. Put setup commands in the developer console or the README.",
  },
  {
    name: "data jargon",
    pattern: /\bobservations?\b|\bindexed\b|\bpayload\b|\bendpoint\b|\bschema\b|\btimestamps?\b|\bJSON\b|\bCSV\b/i,
    why: "data jargon (PR #30: \"No timed player observations\"; PR #46: \"choose an indexed game folder\")",
    fix: "Use the words a coach uses, for example \"positions\", \"game folder\" or \"time\".",
  },
];

export interface WordingProblem {
  rule: string;
  where: string;
  text: string;
  why: string;
  fix: string;
}

export function wordingProblems(texts: { where: string; text: string }[]): WordingProblem[] {
  const problems: WordingProblem[] = [];
  for (const { where, text } of texts) {
    for (const rule of wordingRules) {
      const match = rule.pattern.exec(text);
      if (match) problems.push({ rule: rule.name, where, text: `${text.slice(0, 80)} (found "${match[0]}")`, why: rule.why, fix: rule.fix });
    }
  }
  return problems;
}
