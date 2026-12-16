const entryQuestion = "How do we get onto B against their setup?";
const defenseQuestion = "How do they hold A on defense?";
const ecoQuestion = "What do they do on eco rounds?";
const defaultSuggestions = [entryQuestion, defenseQuestion, ecoQuestion];
const economySuggestions = [ecoQuestion, entryQuestion, defenseQuestion];

/**
 * The questions Ask and the pencil's question box offer: the Economy ones first on Economy or about it, and none the
 * coach has asked already.
 */
export function suggestionsFor(economy: boolean, questions: { text: string }[]) {
  const asked = new Set(questions.map(({ text }) => text.trim().toLowerCase()));
  return (economy ? economySuggestions : defaultSuggestions).filter(text => !asked.has(text.toLowerCase()));
}
