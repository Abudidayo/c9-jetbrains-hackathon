export type TeamLabel = { name: string; note?: string };

export function labelText({ name, note }: TeamLabel) {
  return note ? `${name} (${note})` : name;
}

// Teams that would still read the same, such as two teams with no recorded name, are numbered in
// list order, so each choice can be told apart from the others.
export function numberedLabels<T>(items: T[], key: (item: T) => string, label: (item: T) => TeamLabel) {
  const labels = items.map(label);
  const texts = labels.map((item) => labelText(item).replace(/\s+/g, " ").trim());
  return new Map(items.map((item, index): [string, TeamLabel] => {
    const own = labels[index];
    const text = texts[index];
    if (texts.indexOf(text) === texts.lastIndexOf(text)) return [key(item), own];
    const number = String(texts.slice(0, index + 1).filter((other) => other === text).length);
    return [key(item), { ...own, note: own.note ? `${own.note}, ${number}` : number }];
  }));
}
