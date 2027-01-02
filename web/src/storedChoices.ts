import { useCallback, useEffect, useState } from "react";

/**
 * A coach's choices, remembered in this browser under `key`. Every open tab follows a change made in another, so a tab
 * never saves an old copy over it. `read` gives the choices kept now and has to be the same function every time.
 */
export function useStoredChoices<T>(key: string, read: () => T) {
  const [choices, setChoices] = useState(read);
  useEffect(() => {
    // The browser tells every tab but the one that made the change. Without a key, everything was cleared.
    const follow = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setChoices(read());
    };
    window.addEventListener("storage", follow);
    return () => window.removeEventListener("storage", follow);
  }, [key, read]);
  const change = useCallback((next: T) => {
    setChoices(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Without storage the choices still apply for this visit.
    }
  }, [key]);
  return [choices, change] as const;
}
