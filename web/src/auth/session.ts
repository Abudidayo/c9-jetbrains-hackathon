import { createContext, useContext } from "react";
import type { components } from "../api/schema";

/** Who is signed in. `guest` is someone invited to a game on the coach's own computer. */
export type Coach = Omit<components["schemas"]["SignedIn"], "guest"> & { guest?: boolean };

export const SessionContext = createContext<{
  coach: Coach | null;
  setCoach: (coach: Coach | null) => void;
  /** True while the hosted site asks whether this browser is still signed in. */
  checking?: boolean;
  /** On the hosted site, changes when someone else signs in on the page than before (`peopleHere`). */
  people?: number;
} | null>(null);

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("The session provider is missing.");
  return session;
}

// Who signed in on the invite page, so the app it opens starts from them instead of checking the session again. A
// session that has ended since is found on the next call, as anywhere in the app.
let rememberedCoach: Coach | undefined;

export function rememberCoach(coach: Coach | null) {
  rememberedCoach = coach ?? undefined;
}

export const remembered = () => rememberedCoach;
