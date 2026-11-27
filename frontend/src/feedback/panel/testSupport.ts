import sample from "@fixtures/match-timeline.sample.json";
import type { MatchTimeline } from "@/contract/match-timeline";
import { analyzeMatch } from "@/feedback";
import type { FeedbackReport } from "../types";
import { describeArea } from "./describeArea";

/** The synthetic sample match as the app loads it. */
export const sampleMatch = sample as unknown as MatchTimeline;

/** Stand-in for the maps module that splits the sample's Ascent coordinates into two halves (as the logic tests do). */
export const halves = (_mapId: string, p: { x: number; y: number }): string | null =>
  p.x > 3000 ? "A side" : "Mid and B side";

/** What the app shows on the sample: the real callout names. */
export const sampleReport = (): FeedbackReport => analyzeMatch(sampleMatch, { describeArea });
/** Adds a "first kill area" observation, which the sample only has with a coarser area naming than the callouts. */
export const sampleReportWithHalves = (): FeedbackReport =>
  analyzeMatch(sampleMatch, { describeArea: halves });
/** No area labeller: first kills are left out and counted, so "What was left out" has an entry. */
export const sampleReportUnlabelled = (): FeedbackReport => analyzeMatch(sampleMatch);
