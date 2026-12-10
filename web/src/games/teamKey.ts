// A team recorded without an ID is known only by its recorded name, so a filter choice is keyed by
// the ID when there is one and by the name otherwise.
export function teamKey(team: { id: string; name?: string | null }) {
  return team.id ? `id:${team.id}` : `name:${team.name ?? ""}`;
}

export function teamFromKey(key: string | undefined): { id?: string; name?: string } {
  if (!key) return {};
  return key.startsWith("id:") ? { id: key.slice(3) } : { name: key.slice(5) };
}
