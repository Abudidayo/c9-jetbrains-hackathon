import type { MatchTimeline } from "@/contract/match-timeline";
import { teamNames } from "./names";
import type { StoredMatchSummary } from "./storage/matchStorage";

/** The summary stored beside a match: enough for the library list, without its positions. */
export function summarizeMatch(
  match: MatchTimeline,
  info: { sizeBytes: number; fileName: string | null; importedAt?: Date },
): StoredMatchSummary {
  return {
    id: match.match.id,
    mapName: match.match.map.name,
    mapId: match.match.map.id,
    teamNames: teamNames(match.teams),
    rounds: match.rounds.length,
    sourceKind: match.source.kind,
    synthetic: match.synthetic,
    importedAt: (info.importedAt ?? new Date()).toISOString(),
    sizeBytes: info.sizeBytes,
    fileName: info.fileName,
    schemaVersion: match.schema_version,
  };
}
