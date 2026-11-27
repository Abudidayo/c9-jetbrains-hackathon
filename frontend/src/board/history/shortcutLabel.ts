const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Tooltip text for the undo and redo shortcuts on this platform. */
export const undoShortcut = (): string => (isMac() ? "⌘Z" : "Ctrl+Z");
export const redoShortcut = (): string => (isMac() ? "⇧⌘Z" : "Ctrl+Shift+Z");
