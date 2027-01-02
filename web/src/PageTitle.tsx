import { useLayoutEffect } from "react";

/** Reuse the title from the first HTML for the current page. */
export function PageTitle({ children }: { children: string }) {
  useLayoutEffect(() => {
    const previous = document.title;
    document.title = `${children} | Team Scouter`;
    return () => { document.title = previous; };
  }, [children]);
  return null;
}
