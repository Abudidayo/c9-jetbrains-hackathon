/** How long after the last change a board is written. */
export const AUTOSAVE_DELAY_MS = 500;
/** A board being edited without a pause (a long drag) is still written at least this often. */
export const AUTOSAVE_MAX_WAIT_MS = 5000;

export interface AutosaverOptions<T> {
  /** The thing being saved right now (the current board), or null. */
  read: () => T | null;
  /** Calls back whenever anything in the store changed; returns the unsubscribe. */
  subscribe: (onChange: () => void) => () => void;
  /** False for something that must not be written (an untouched empty board). */
  shouldSave: (value: T) => boolean;
  save: (value: T) => void;
  /** A change is waiting for the debounce. */
  onPending: () => void;
  /** A change arrived but there is nothing to write. */
  onSkipped: (value: T) => void;
  delayMs?: number;
  maxWaitMs?: number;
}

export interface Autosaver<T> {
  start: () => void;
  stop: () => void;
  /** Write now if a change is waiting. */
  flush: () => void;
  /** `value` is already on disk (just loaded or written): drop any waiting write and do not write it again. */
  markSaved: (value: T) => void;
}

/**
 * Debounced saving of the current value. Changes are detected by reference (the store replaces the board object on
 * every edit), so unrelated store updates such as panning cost one comparison. The waiting change is also written when
 * the page is hidden or closed, because the debounce timer may never fire then.
 */
export function createAutosaver<T extends object>(options: AutosaverOptions<T>): Autosaver<T> {
  const { delayMs = AUTOSAVE_DELAY_MS, maxWaitMs = AUTOSAVE_MAX_WAIT_MS } = options;
  let seen: T | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waitingSince = 0;
  let stopSubscription: (() => void) | null = null;
  let removeListeners: (() => void) | null = null;

  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const writeNow = () => {
    cancel();
    const value = options.read();
    if (value && options.shouldSave(value)) options.save(value);
  };

  const onChange = () => {
    const value = options.read();
    if (!value || value === seen) return;
    seen = value;
    if (!options.shouldSave(value)) {
      cancel();
      options.onSkipped(value);
      return;
    }
    options.onPending();
    const now = Date.now();
    if (timer === null) waitingSince = now;
    else clearTimeout(timer);
    timer = setTimeout(writeNow, Math.max(0, Math.min(delayMs, waitingSince + maxWaitMs - now)));
  };

  const onVisibility = () => {
    if (document.visibilityState === "hidden") autosaver.flush();
  };
  const onPageHide = () => autosaver.flush();

  const autosaver: Autosaver<T> = {
    start: () => {
      if (stopSubscription) return;
      seen = options.read();
      stopSubscription = options.subscribe(onChange);
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("pagehide", onPageHide);
      removeListeners = () => {
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("pagehide", onPageHide);
      };
    },
    stop: () => {
      stopSubscription?.();
      removeListeners?.();
      stopSubscription = null;
      removeListeners = null;
      cancel();
    },
    flush: () => {
      if (timer !== null) writeNow();
    },
    markSaved: (value) => {
      cancel();
      seen = value;
    },
  };
  return autosaver;
}
