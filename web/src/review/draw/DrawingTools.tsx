import { useLayoutEffect, useRef, useState } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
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
  // A button that disables itself while focused (a click, the Ctrl+Z shortcut, a save finishing) would drop
  // focus to the page, where Redo, which has no button, and the playback keys can't be reached from. Focus
  // goes back to the map instead, whatever disabled the button.
  const [editingLabel, setEditingLabel] = useState(false);
  const undoButton = useRef<HTMLButtonElement>(null);
  const clearButton = useRef<HTMLButtonElement>(null);
  const undoOff = !editor.enabled || !editor.canUndo;
  const clearOff = !editor.enabled || !editor.drawings.length;
  useLayoutEffect(() => {
    if ([undoButton.current, clearButton.current].some(button => button?.disabled && button === document.activeElement)) returnToMap();
  }, [undoOff, clearOff, returnToMap]);

  function toolButton(tool: Tool, shortcut?: string) {
    return (
      <button key={tool} type="button" className="draw-tool" data-tool={tool} aria-pressed={editor.tool === tool}
        aria-keyshortcuts={shortcut} title={shortcut ? `${tool} (${shortcut})` : undefined}
        onClick={() => { setEditingLabel(false); editor.select(tool); }}>
        <DrawIcon name={tool} /><span>{tool}</span>
      </button>
    );
  }

  return (
    <div className="draw-editor">
      <div className="draw-heading">
        <h2>Draw</h2>
        <button ref={undoButton} type="button" disabled={undoOff} onClick={() => editor.undo()}
          aria-keyshortcuts={undoShortcut} title="Undo (Ctrl/⌘+Z)">
          <DrawIcon name="Undo" />Undo
        </button>
        <button ref={clearButton} type="button" disabled={clearOff} onClick={() => editor.clear()}>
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
        <div className="draw-heading draw-markers-heading"><h2>Markers</h2>
          {isMarker(editor.tool) && <button type="button" aria-label="Edit marker label"
            aria-expanded={editingLabel} onClick={() => setEditingLabel(!editingLabel)}>
            <DrawIcon name="Text" />
          </button>}
        </div>
        <div className="draw-markers">{markerTools.map(marker => toolButton(marker))}</div>
        {editor.tool === "Vision" && <p className="draw-note">
          Click where the player stands, or drag the way they look. Size sets how wide they see. Use Move to drag the
          round handle and turn it.
        </p>}
        {editingLabel && isMarker(editor.tool) && <div className="draw-entry">
          <label htmlFor="draw-marker-label">Marker label</label>
          <input id="draw-marker-label" value={editor.markerLabel} maxLength={markerLabelLimit}
            onChange={event => editor.setMarkerLabel(event.target.value)} />
        </div>}
      </fieldset>
      {editor.enabled && <p className="draw-note">Drawings stay on every round and tab.</p>}
      {editor.loading && <LoadingPlaceholder variant="line" className="draw-message" label="Loading drawings..." />}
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
