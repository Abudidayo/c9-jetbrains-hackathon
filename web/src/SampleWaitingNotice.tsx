import { useSyncExternalStore } from "react";
import { sampleWaiting } from "./api/client";

export function SampleWaitingNotice() {
  const waiting = useSyncExternalStore(sampleWaiting.subscribe, sampleWaiting.getSnapshot);
  return (
    <div className="sample-waiting-slot" role="status">
      {waiting > 0 && (
        <p className="sample-waiting-notice">
          Getting the sample game ready. This can take a minute or two.
        </p>
      )}
    </div>
  );
}
