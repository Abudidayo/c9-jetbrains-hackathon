import { HistoryButtons } from "@/board/history/HistoryButtons";
import { useAppStore } from "@/store";
import { PALETTE, STROKE_WIDTHS, useDrawingStore } from "./drawingStore";
import { chooseColor, chooseWidth, hasStyleTarget, selectedColor, selectedWidth } from "./styleActions";
import { isLightColor } from "./strokeSizing";
import styles from "./StyleBar.module.css";

/**
 * The floating bar at the top centre of the board: colour, stroke width, undo and redo. With drawings or notes
 * selected, colour and width change them (one undo step); with nothing selected they set the style of the next one.
 */
export function StyleBar() {
  const defaultColor = useDrawingStore((state) => state.color);
  const defaultWidth = useDrawingStore((state) => state.width);
  const targetsSelection = useAppStore(hasStyleTarget);
  const shownColor = useAppStore(selectedColor) ?? (targetsSelection ? null : defaultColor.toUpperCase());
  const shownWidth = useAppStore(selectedWidth) ?? (targetsSelection ? null : defaultWidth);

  return (
    <div className={styles.bar} role="toolbar" aria-label="Drawing style">
      <div className={styles.group} role="radiogroup" aria-label="Colour">
        {PALETTE.map((swatch) => {
          const checked = shownColor === swatch.value.toUpperCase();
          return (
            <button
              key={swatch.value}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={swatch.name}
              title={swatch.name}
              className={styles.swatch}
              data-light={isLightColor(swatch.value)}
              style={{ "--swatch": swatch.value } as React.CSSProperties}
              onClick={() => chooseColor(swatch.value)}
            />
          );
        })}
      </div>
      <span className={styles.rule} aria-hidden="true" />
      <div className={styles.group} role="radiogroup" aria-label="Stroke width">
        {STROKE_WIDTHS.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={shownWidth === option.value}
            aria-label={`${option.name} stroke`}
            title={`${option.name} stroke`}
            className={styles.widthButton}
            onClick={() => chooseWidth(option.value)}
          >
            <span className={styles.widthSample} style={{ height: 1 + option.value * 0.45 }} />
          </button>
        ))}
      </div>
      <span className={styles.rule} aria-hidden="true" />
      <HistoryButtons />
    </div>
  );
}
