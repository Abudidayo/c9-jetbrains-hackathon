import { useContext } from "react";
import { SnapshotContext } from "./snapshotParts";
import type { WholePart } from "./snapshotView";

/** The camera's line icon, as on the prototype's part cameras and its "Take a snapshot" button. */
export function CameraIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <path d="M2.8 6.6h3.3l1.5-2.2h4.8l1.5 2.2h3.3v9.6H2.8z" fill="none" stroke="currentColor" strokeWidth="1.7"
        strokeLinejoin="round" />
      <circle cx="10" cy="11.2" r="2.9" fill="none" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

/**
 * The small camera on a part: a 32px target around a 24px chip. It goes straight to the note. Where it sits is up to
 * the part (`className`). Without the camera (a part shown on its own) there is no button.
 */
export function PartCamera({ target, label, className }: { target: WholePart; label: string; className?: string }) {
  const controls = useContext(SnapshotContext);
  if (!controls) return null;
  return (
    <button type="button" className={`snapshot-part-camera${className ? ` ${className}` : ""}`}
      aria-label={`Snapshot: ${label}`} title="Take a snapshot"
      onClick={(event) => {
        event.stopPropagation();
        controls.take(target, event.currentTarget.closest("[data-snapshot-part]"), event.currentTarget);
      }}>
      <i><CameraIcon size={14} /></i>
    </button>
  );
}
