import { useMemo } from "react";
import type { MatchTimeline } from "@/contract/match-timeline";
import { analyzeMatch } from "@/feedback";
import type { FeedbackReport } from "@/feedback";
import { useAppStore } from "@/store";
import { describeArea } from "./describeArea";

const reports = new WeakMap<MatchTimeline, FeedbackReport>();

/**
 * The report for a match, worked out once per match object and shared by the panel and the map layer. Loading or
 * replacing a match gives a new object, so a new analysis runs; re-rendering never does.
 */
export function getFeedbackReport(match: MatchTimeline): FeedbackReport {
  let report = reports.get(match);
  if (!report) {
    report = analyzeMatch(match, { describeArea });
    reports.set(match, report);
  }
  return report;
}

export function useFeedbackReport(): { match: MatchTimeline | null; report: FeedbackReport | null } {
  const match = useAppStore((s) => s.match);
  const report = useMemo(() => (match ? getFeedbackReport(match) : null), [match]);
  return { match, report };
}
