import { useAppStore } from "@/store";
import { mapImagesEnabled, type MapImageStatus } from "@/maps";
import { fitScale, zoomLimits, zoomPercent } from "./viewMath";
import styles from "./BoardStage.module.css";

const ZOOM_STEP = 1.25;

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
      {children}
    </svg>
  );
}

/** Zoom buttons with the zoom readout, reset, and the callout toggle, over the board. */
export function ViewControls() {
  const scale = useAppStore((state) => state.view.scale);
  const fit = useAppStore((state) => state.view.fitScale);
  const viewport = useAppStore((state) => state.view.viewport);
  const showCallouts = useAppStore((state) => state.showCallouts);
  const zoomBy = useAppStore((state) => state.zoomBy);
  const resetView = useAppStore((state) => state.resetView);
  const setShowCallouts = useAppStore((state) => state.setShowCallouts);

  const limits = zoomLimits(fit || fitScale(viewport));
  const atMin = scale <= limits.min * 1.0001;
  const atMax = scale >= limits.max * 0.9999;
  const percent = zoomPercent({ scale }, fit);

  return (
    <>
      <div className={styles.controlsLeft}>
        <button
          type="button"
          className={styles.pill}
          aria-pressed={showCallouts}
          onClick={() => setShowCallouts(!showCallouts)}
          title="Show or hide callout names"
        >
          <Icon>
            <path
              d="M8 14s4.5-3.9 4.5-7.5a4.5 4.5 0 1 0-9 0C3.5 10.1 8 14 8 14Z"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <circle cx="8" cy="6.5" r="1.5" fill="currentColor" />
          </Icon>
          Callouts
        </button>
      </div>
      <div className={styles.controlsRight} role="group" aria-label="Zoom">
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => zoomBy(1 / ZOOM_STEP)}
          disabled={atMin}
          aria-label="Zoom out"
          title="Zoom out (-)"
        >
          <Icon>
            <path d="M3.5 8h9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </Icon>
        </button>
        <output className={styles.readout} data-testid="zoom-readout" aria-label="Zoom level">
          {percent}%
        </output>
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => zoomBy(ZOOM_STEP)}
          disabled={atMax}
          aria-label="Zoom in"
          title="Zoom in (+)"
        >
          <Icon>
            <path d="M3.5 8h9M8 3.5v9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </Icon>
        </button>
        <span className={styles.rule} aria-hidden="true" />
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => resetView()}
          aria-label="Reset view"
          title="Fit the map (0)"
        >
          <Icon>
            <path
              d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Icon>
        </button>
      </div>
    </>
  );
}

/** Says what the map is doing when it is not simply the picture: loading, or the schematic stand-in. */
export function MapStatusNotice({ status, mapName }: { status: MapImageStatus; mapName: string }) {
  if (status === "loading") {
    return (
      <div className={styles.loading} role="status" data-testid="map-loading">
        <span className={styles.spinner} aria-hidden="true" />
        Loading {mapName}...
      </div>
    );
  }
  if (status === "failed") {
    const off = !mapImagesEnabled();
    return (
      <div
        className={styles.notice}
        role="status"
        data-testid="map-schematic-notice"
        title={off ? "Map art is switched off in this build." : "The map image could not be loaded."}
      >
        {off ? "Schematic view" : "Map image unavailable - schematic view"}
      </div>
    );
  }
  return null;
}
