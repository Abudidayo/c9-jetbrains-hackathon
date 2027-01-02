import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import { droppedWords } from "../evaluation/useEvaluation";
import { Popover } from "../Popover";
import { colours, drawTools, isMarker, markerLabelLimit, markerTools, sizes, textLimit } from "./drawings";
import type { Colour, DrawTool, MarkerTool, Size } from "./drawings";
import { DrawIcon } from "./DrawIcon";
import { undoShortcut } from "./useDrawingEditor";
import type { DrawingEditor } from "./useDrawingEditor";
import "./draw.css";

const sizeOrder = Object.keys(sizes) as Size[];

function TextEntry({ editor, returnToMap }: { editor: DrawingEditor; returnToMap: () => void }) {
  // Nothing typed, or only spaces: the box stays open and says so in red on the field, in place of the browser's note.
  const [empty, setEmpty] = useState(false);
  return (
    <form className="draw-entry" noValidate onSubmit={event => {
      event.preventDefault();
      const words = String(new FormData(event.currentTarget).get("mapText") ?? "");
      if (!words.trim()) {
        setEmpty(true);
        event.currentTarget.querySelector("input")?.focus();
        return;
      }
      editor.submitText(words);
      returnToMap();
    }}>
      <label htmlFor="draw-text">Map text</label>
      <input id="draw-text" name="mapText" maxLength={textLimit} autoFocus value={editor.textWords}
        aria-invalid={empty || undefined} aria-describedby={empty ? "draw-text-empty" : undefined}
        onChange={event => {
          editor.setTextWords(event.target.value);
          setEmpty(false);
        }}
        onKeyDown={event => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            editor.setTextPoint(null);
            returnToMap();
          }
        }} />
      {empty && <p id="draw-text-empty" className="form-error" role="alert">Type some text</p>}
      <div>
        <button type="submit">Add text</button>
        <button type="button" onClick={() => { editor.setTextPoint(null); returnToMap(); }}>Cancel</button>
      </div>
    </form>
  );
}

/** Where new drawings stay (D-068): on the round on the Replay, else on the tab. */
function placeWords(place: string | null) {
  if (place === null) return "Drawings stay on every round and tab.";
  return place.startsWith("Replay") ? "Drawings stay on this round." : "Drawings stay on this tab.";
}

/** Up and down move along the rail, as in any toolbar. */
function moveAlong(event: KeyboardEvent<HTMLDivElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(":scope > button:not(:disabled)"));
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  event.preventDefault();
  buttons[(at + step + buttons.length) % buttons.length].focus();
}

/**
 * The slim rail of drawing tools floating at the left of the map: the tools, a marker pop-up, the colour, the line
 * size, Undo and Clear. Typing map text, notes and problems show in a small box beside it.
 */
export function DrawingTools({ editor, returnToMap }: { editor: DrawingEditor; returnToMap: () => void }) {
  // A button that disables itself while focused (a click, the Ctrl+Z shortcut, a save finishing) would drop
  // focus to the page, where Redo, which has no button, and the playback keys can't be reached from. Focus
  // goes back to the map instead, whatever disabled the button.
  const undoButton = useRef<HTMLButtonElement>(null);
  const clearButton = useRef<HTMLButtonElement>(null);
  const markerButton = useRef<HTMLButtonElement>(null);
  const colourButton = useRef<HTMLButtonElement>(null);
  const editedMarkerLabel = useRef(false);
  const [open, setOpen] = useState<"marker" | "colour" | null>(null);
  const undoOff = !editor.enabled || !editor.canUndo;
  const clearOff = !editor.enabled || !editor.drawings.length;
  useLayoutEffect(() => {
    if ([undoButton.current, clearButton.current].some(button => button?.disabled && button === document.activeElement)) returnToMap();
  }, [undoOff, clearOff, returnToMap]);

  function close(refocus: boolean) {
    const from = open === "marker" ? markerButton.current : colourButton.current;
    setOpen(null);
    if (refocus) from?.focus();
  }

  const marker: MarkerTool = isMarker(editor.tool) ? editor.tool : "Spike";
  const off = !editor.enabled;
  const tool = (name: DrawTool) => {
    const key = drawTools[name].toUpperCase();
    return (
      <button key={name} type="button" className="draw-tool" data-tool={name} aria-label={name} aria-pressed={editor.tool === name}
        aria-keyshortcuts={key} title={`${name} (${key})`} disabled={off} onClick={() => editor.select(name)}>
        <DrawIcon name={name} />
      </button>
    );
  };

  let box: ReactNode = null;
  if (editor.textPoint) box = <TextEntry editor={editor} returnToMap={returnToMap} />;
  else if (editor.tool === "Text" && editor.enabled) box = <p className="draw-note">Click the map to type</p>;
  else if (editor.tool === "Vision" && editor.enabled) box = <p className="draw-note">
    Click where they stand, or drag the way they look
  </p>;
  const problems = (editor.loading || editor.error || editor.saveError) && <>
    {editor.loading && <LoadingPlaceholder variant="line" className="draw-message" label="Loading drawings..." />}
    {editor.error && <div className="draw-message">
      <p className="form-error" role="alert">Drawings didn't load. {editor.error.message}</p>
      <button type="button" onClick={editor.retryLoad}>Try loading again</button>
    </div>}
    {editor.saveError && <div className="draw-message">
      <p className="form-error" role="alert">Drawings not saved. {editor.saveError}</p>
      <button type="button" onClick={editor.retrySave}>Try saving again</button>
    </div>}
  </>;

  return (
    <div className="draw-editor">
      <div className="draw-rail" role="toolbar" aria-label="Drawing tools" aria-orientation="vertical"
        aria-description={editor.enabled ? placeWords(editor.place) : undefined} onKeyDown={moveAlong}>
        {(["Move", "Pen", "Arrow", "Text"] as const).map(tool)}
        <button ref={markerButton} type="button" className="draw-tool" aria-label="Marker" aria-haspopup="dialog"
          aria-expanded={open === "marker"} aria-pressed={isMarker(editor.tool)} title="Marker" disabled={off}
          onClick={() => {
            editedMarkerLabel.current = false;
            setOpen(open === "marker" ? null : "marker");
          }}>
          <DrawIcon name={marker} />
        </button>
        {tool("Erase")}
        <span className="draw-rail-line" aria-hidden="true" />
        <button ref={colourButton} type="button" className="draw-tool" aria-label={`Colour: ${editor.colour}`}
          aria-haspopup="dialog" aria-expanded={open === "colour"} title="Colour" disabled={off}
          onClick={() => setOpen(open === "colour" ? null : "colour")}>
          <span className="draw-swatch" style={{ backgroundColor: colours[editor.colour] }} />
        </button>
        <button type="button" className="draw-tool" aria-label={`Line size: ${editor.size}`} title="Line size" disabled={off}
          onClick={() => editor.setSize(sizeOrder[(sizeOrder.indexOf(editor.size) + 1) % sizeOrder.length])}>
          <i className="draw-size" data-size={editor.size} />
        </button>
        <span className="draw-rail-line" aria-hidden="true" />
        <button ref={undoButton} type="button" className="draw-tool" disabled={undoOff} onClick={() => editor.undo()}
          aria-label="Undo" aria-keyshortcuts={undoShortcut} title="Undo (Ctrl/⌘+Z)">
          <DrawIcon name="Undo" />
        </button>
        <button ref={clearButton} type="button" className="draw-tool" disabled={clearOff} onClick={() => editor.clear()}
          aria-label="Clear drawings" title="Clear drawings">
          <DrawIcon name="Clear" />
        </button>
      </div>
      {(box || problems) && <div className="draw-box">{box}{problems}</div>}
      {open === "marker" && (
        <Popover anchor={markerButton} close={close} label="Markers" side="right" align="start" className="draw-pop">
          <div className="draw-picks" role="group" aria-label="Markers">
            {markerTools.map(name => (
              <button key={name} type="button" className="draw-pick" aria-pressed={editor.tool === name}
                onClick={() => {
                  // The same marker again keeps the label the field shows. Another one takes its own name, unless typed.
                  editor.select(name, editedMarkerLabel.current || name === editor.tool ? editor.markerLabel : undefined);
                  close(true);
                }}>
                <DrawIcon name={name} /><span>{name}</span>
              </button>
            ))}
          </div>
          <label className="draw-label">
            <span>Marker label</span>
            <input value={editor.markerLabel} maxLength={markerLabelLimit} placeholder="Optional"
              onChange={event => {
                editedMarkerLabel.current = true;
                editor.setMarkerLabel(event.target.value);
              }} />
          </label>
        </Popover>
      )}
      {open === "colour" && (
        <Popover anchor={colourButton} close={close} label="Colour" side="right" align="start" className="draw-pop">
          <div className="draw-picks" role="group" aria-label="Colour">
            {(Object.keys(colours) as Colour[]).map(name => (
              <button key={name} type="button" className="draw-pick" aria-pressed={editor.colour === name}
                onClick={() => { editor.setColour(name); close(true); }}>
                <span className="draw-swatch" style={{ backgroundColor: colours[name] }} /><span>{name}</span>
              </button>
            ))}
          </div>
        </Popover>
      )}
    </div>
  );
}

/** Where the tools were, for someone who can only view now and whose last drawings could not be saved. */
export function DrawingsDropped() {
  return (
    <div className="draw-editor">
      <div className="draw-box"><p className="form-error" role="alert">{droppedWords}</p></div>
    </div>
  );
}
