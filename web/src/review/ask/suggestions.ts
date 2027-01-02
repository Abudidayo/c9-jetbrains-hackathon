const ecoQuestion = "What do they do on eco rounds?";

/**
 * The questions Ask and the pencil's question box offer: about the site highlighted, the Economy one first on Economy or
 * about it, and none the coach has asked already.
 */
export function suggestionsFor(economy: boolean, questions: { text: string }[], site: string | null = null) {
  const asked = new Set(questions.map(({ text }) => text.trim().toLowerCase()));
  const siteQuestions = [
    `How do we get onto ${site ?? "B"} against their setup?`,
    `How do they hold ${site ?? "A"} on defense?`,
  ];
  return (economy ? [ecoQuestion, ...siteQuestions] : [...siteQuestions, ecoQuestion])
    .filter(text => !asked.has(text.toLowerCase()));
}
