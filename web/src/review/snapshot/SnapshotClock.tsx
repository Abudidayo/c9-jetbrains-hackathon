import type { components } from "../../api/schema";
import { snapshotClock } from "./describe";
import type { SnapshotView } from "./snapshotView";

type Round = components["schemas"]["Round"];

function ClockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="7.2" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M10 6v4.3l2.8 1.8" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
        strokeLinejoin="round" />
    </svg>
  );
}

/** The line under a snapshot's title that says what the in-game clock showed: "1:12 left in the round". */
export function SnapshotClock({ view, rounds }: { view: SnapshotView | null | undefined; rounds: Round[] | null | undefined }) {
  const words = snapshotClock(view, rounds);
  if (!words) return null;
  return (
    <span className="snapshot-clock" title={words.why} data-unknown={words.why ? "" : undefined}>
      <ClockIcon />
      {words.text}
    </span>
  );
}
