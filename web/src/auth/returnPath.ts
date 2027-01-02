import { createPath, matchPath } from "react-router-dom";

export const signInPath = "/sign-in";
const homePath = "/my-team";

/** Where signing in goes back to: the page the sign-in page was opened from, when it is one of this app's. */
export function returnPath(state: unknown) {
  if (typeof state !== "object" || state === null || !("returnTo" in state)) return homePath;
  const { returnTo } = state;
  if (typeof returnTo !== "string" || !returnTo.startsWith("/") || returnTo.startsWith("//")) return homePath;
  try {
    const url = new URL(returnTo, window.location.origin);
    if (url.origin !== window.location.origin || url.pathname.startsWith("//")
      || matchPath(signInPath, decodeURI(url.pathname))) return homePath;
    return createPath(url);
  } catch {
    return homePath;
  }
}
