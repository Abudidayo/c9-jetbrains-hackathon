import sampleJson from "@fixtures/match-timeline.sample.json";
import type { MatchTimeline } from "@/contract/match-timeline";

/** The synthetic sample match as a fresh deep copy. */
export const sampleMatch = (): MatchTimeline => structuredClone(sampleJson) as unknown as MatchTimeline;

/** A valid match built from the sample with another id, map and team names, and `synthetic: false`. */
export function makeMatch(
  overrides: {
    id?: string;
    mapId?: string;
    mapName?: string;
    teams?: [string, string];
    synthetic?: boolean;
  } = {},
): MatchTimeline {
  const match = sampleMatch();
  match.synthetic = overrides.synthetic ?? false;
  match.match.id = overrides.id ?? "imported-001";
  if (overrides.mapName) match.match.map = { id: overrides.mapId ?? null, name: overrides.mapName };
  if (overrides.teams) {
    match.teams[0].name = overrides.teams[0];
    match.teams[1].name = overrides.teams[1];
  }
  return match;
}

export const fileOf = (text: string, name = "match.json", type = "application/json"): File =>
  new File([text], name, { type });

export const matchFile = (match: unknown = makeMatch(), name = "match.json"): File =>
  fileOf(JSON.stringify(match), name);

/** A file that claims to be `size` bytes without allocating them. */
export function fileWithSize(size: number, name = "huge.json"): File {
  const file = fileOf("{}", name);
  Object.defineProperty(file, "size", { value: size });
  return file;
}

export const BIND = { id: "2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba", name: "Bind" };

/** A promise settled from outside, to hold an import at a chosen step. */
export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
