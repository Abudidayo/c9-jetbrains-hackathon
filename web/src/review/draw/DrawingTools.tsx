import { useEffect, useRef } from "react";
import { colours, drawTools, isMarker, markerLabelLimit, markerTools, sizes, textLimit } from "./drawings";
import type { Colour, DrawTool, Size, Tool } from "./drawings";
import { DrawIcon } from "./DrawIcon";
import { undoShortcut } from "./useDrawingEditor";
import type { DrawingEditor } from "./useDrawingEditor";
import "./draw.css";

function TextEntry({ editor, returnToMap }: { editor: DrawingEditor; returnToMap: () => void }) {
  return (
    <form className="draw-entry" onSubmit={event => {
      event.preventDefault();
      editor.submitText(String(new FormData(event.currentTarget).get("mapText") ?? ""));
      returnToMap();
    }}>
      <label htmlFor="draw-text">Map text</label>
      <input id="draw-text" name="mapText" maxLength={textLimit} autoFocus required
        onKeyDown={event => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            editor.setTextPoint(null);
            returnToMap();
          }
        }} />
      <div>
        <button type="submit">Add text</button>
        <button type="button" onClick={() => { editor.setTextPoint(null); returnToMap(); }}>Cancel</button>
      </div>
    </form>
  );
}

export function DrawingTools({ editor, returnToMap }: { editor: DrawingEditor; returnToMap: () => void }) {
  // Undo or Clear that disables itself while focused would drop focus to the page, out of reach of the
  // keyboard shortcuts, and Redo has no button. Focus goes to the map instead, where the shortcuts work.
  const pressed = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const button = pressed.current;
    pressed.current = null;
    if (button?.disabled) returnToMap();
  });

  function press(button: HTMLButtonElement, action: () => void) {
    pressed.current = document.activeElement === button ? button : null;
    action();
  }

  function toolButton(tool: Tool, shortcut?: string) {
    return (
      <button key={tool} type="button" className="draw-tool" data-tool={tool} aria-pressed={editor.tool === tool}
        aria-keyshortcuts={shortcut} title={shortcut ? `${tool} (${shortcut})` : undefined}
        onClick={() => editor.select(tool)}>
        <DrawIcon name={tool} /><span>{tool}</span>
      </button>
    );
  }

  return (
    <div className="draw-editor">
      <div className="draw-heading">
        <h2>Draw</h2>
        <button type="button" disabled={!editor.enabled || !editor.canUndo} onClick={event => press(event.currentTarget, editor.undo)}
          aria-keyshortcuts={undoShortcut} title="Undo (Ctrl/⌘+Z)">
          <DrawIcon name="Undo" />Undo
        </button>
        <button type="button" disabled={!editor.enabled || !editor.drawings.length} onClick={event => press(event.currentTarget, editor.clear)}>
          <DrawIcon name="Clear" />Clear
        </button>
      </div>
      <fieldset className="draw-options" aria-label="Draw on the map" disabled={!editor.enabled}>
        <div className="draw-tools">
          {(Object.keys(drawTools) as DrawTool[]).map(tool => toolButton(tool, drawTools[tool].toUpperCase()))}
        </div>
        <div className="draw-settings">
          <fieldset>
            <legend>Size</legend>
            <div className="draw-sizes">
              {(Object.keys(sizes) as Size[]).map(size =>
                <button key={size} type="button" aria-label={size} aria-pressed={editor.size === size}
                  title={size} onClick={() => editor.setSize(size)}><i data-size={size} /></button>)}
            </div>
          </fieldset>
          <fieldset>
            <legend>Color</legend>
            <div className="draw-colours">
              {(Object.keys(colours) as Colour[]).map(colour =>
                <button key={colour} type="button" aria-label={colour} aria-pressed={editor.colour === colour}
                  title={colour} style={{ backgroundColor: colours[colour] }} onClick={() => editor.setColour(colour)} />)}
            </div>
          </fieldset>
        </div>
        {editor.textPoint
          ? <TextEntry editor={editor} returnToMap={returnToMap} />
          : editor.tool === "Text" && <p className="draw-note">Click the map where the text goes.</p>}
        <div className="draw-heading draw-markers-heading"><h2>Markers</h2></div>
        <div className="draw-markers">{markerTools.map(marker => toolButton(marker))}</div>
        {isMarker(editor.tool) && <div className="draw-entry">
          <label htmlFor="draw-marker-label">Marker label</label>
          <input id="draw-marker-label" value={editor.markerLabel} maxLength={markerLabelLimit}
            onChange={event => editor.setMarkerLabel(event.target.value)} />
          <p>{editor.tool === "Vision" ? "Click the map to place it, or drag to aim it." : "Click the map to place it."}</p>
        </div>}
      </fieldset>
      {editor.enabled && <p className="draw-note">Drawings stay on every round and tab.</p>}
      {editor.loading && <p className="draw-message" role="status">Loading drawings...</p>}
      {editor.error && <div className="draw-message">
        <p role="alert">Could not load drawings. {editor.error.message}</p>
        <button type="button" onClick={editor.retryLoad}>Try loading again</button>
      </div>}
      {editor.saveError && <div className="draw-message">
        <p role="alert">Could not save drawings. {editor.saveError}</p>
        <button type="button" onClick={editor.retrySave}>Try saving again</button>
      </div>}
    </div>
  );
}
