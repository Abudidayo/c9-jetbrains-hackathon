import type { MatchTimeline } from "@/contract/match-timeline";

type Source = Pick<MatchTimeline, "synthetic"> & { source: Pick<MatchTimeline["source"], "kind"> };

/**
 * The neutral label for where a loaded match came from, shown in the top bar and the library. A synthetic fixture has
 * its own badge ("Synthetic sample"), so it gets no label here.
 */
export function sourceLabel({ synthetic, source }: Source): string | null {
  if (synthetic) return null;
  switch (source.kind) {
    case "vrf":
      return "Replay";
    case "grid":
      return "GRID data";
    default:
      return "Imported file";
  }
}
