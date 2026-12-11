export type TeamLabel = { name: string; note?: string };

export function labelText({ name, note }: TeamLabel) {
  return note ? `${name} (${note})` : name;
}

export function normalizeLabel(text: string) {
  return text.replace(/\s+/g, " ").trim().toUpperCase();
}

// Teams that would still read the same, such as two teams with no recorded name, are numbered in
// list order, so each choice can be told apart from the others.
export function numberedLabels<T>(items: T[], key: (item: T) => string, label: (item: T) => TeamLabel) {
  const labels = items.map(label);
  const displayText = (item: TeamLabel) => normalizeLabel(labelText(item));
  const texts = labels.map(displayText);
  const used = new Set(texts);
  return new Map(items.map((item, index): [string, TeamLabel] => {
    const own = labels[index];
    const text = texts[index];
    if (texts.indexOf(text) === texts.lastIndexOf(text)) return [key(item), own];
    let number = 0;
    let numbered: TeamLabel;
    let candidate: string;
    do {
      number += 1;
      numbered = { ...own, note: own.note ? `${own.note}, ${number}` : String(number) };
      candidate = displayText(numbered);
    } while (used.has(candidate));
    used.add(candidate);
    return [key(item), numbered];
  }));
}
