import { useEffect, useState } from "react";

/** A drag that carries files. Dragging a token from the palette carries its own types and never "Files". */
export function isFileDrag(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

/**
 * Tracks a file being dragged over the window and hands over the files when they are dropped.
 *  - `dragging` is true from the moment a file enters the window until it leaves or is dropped;
 *  - file drags are always allowed to drop (otherwise the browser would open the file in the tab and leave the app);
 *  - every other drag (the token palette's own drag and drop) is left completely alone.
 * `enabled: false` keeps the first and third behaviour but never reports `dragging`, and drops are not handed over.
 * `shouldHandle` is asked when a drag arrives: false leaves the whole drag alone (another dialog, such as the boards
 * menu's import, has its own drop zone and must get the drop). A drop someone else already handled
 * (`defaultPrevented`) is never imported again.
 */
export function useWindowFileDrop(
  onFiles: (files: File[]) => void,
  enabled = true,
  shouldHandle: () => boolean = () => true,
): boolean {
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    // dragenter and dragleave fire for every element the pointer crosses, so count them to know when it left the window.
    let depth = 0;
    const reset = () => {
      depth = 0;
      setDragging(false);
    };
    const onEnter = (event: DragEvent) => {
      if (!isFileDrag(event) || !shouldHandle()) return;
      depth += 1;
      if (enabled) setDragging(true);
    };
    const onOver = (event: DragEvent) => {
      if (!isFileDrag(event) || !shouldHandle()) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = enabled ? "copy" : "none";
    };
    const onLeave = (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!isFileDrag(event) || event.defaultPrevented || !shouldHandle()) {
        reset();
        return;
      }
      event.preventDefault();
      const files = Array.from(event.dataTransfer?.files ?? []);
      reset();
      if (enabled && files.length > 0) onFiles(files);
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragend", reset);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragend", reset);
      window.removeEventListener("blur", reset);
    };
  }, [onFiles, enabled, shouldHandle]);

  return enabled && dragging;
}
