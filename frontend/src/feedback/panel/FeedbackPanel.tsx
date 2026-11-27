import { useAppStore } from "@/store";
import { EmptyState } from "@/ui/EmptyState/EmptyState";
import { FeedbackView } from "./FeedbackView";
import { useFeedbackReport } from "./useFeedbackReport";

/**
 * The Feedback tab (C9-21): plain, checkable observations about the loaded match and a way to jump to the rounds and
 * moments behind each one. Descriptive counts of this match only; see `src/feedback/README.md`.
 */
export function FeedbackPanel() {
  const { match, report } = useFeedbackReport();
  const status = useAppStore((s) => s.matchStatus);

  if (!match || !report) {
    return (
      <EmptyState title="No match loaded">
        {status === "loading"
          ? "The match is loading."
          : "Load a match to see plain counts of what happened in its rounds."}
      </EmptyState>
    );
  }
  return <FeedbackView match={match} report={report} />;
}
