import { useEffect, useState } from "react";

// What the Library says when someone is taken out of a shared game. Kept in memory, so a reload doesn't say it again.
let waiting: string | null = null;

export function leaveWithNotice(words: string) {
  waiting = words;
}

/** The notice waiting for the Library. It is said once. */
export function useLeaveNotice() {
  const [words] = useState(() => waiting);
  useEffect(() => {
    waiting = null;
  }, []);
  return words;
}
