import { createContext, useContext } from "react";
import type { components } from "../api/schema";

export type Coach = components["schemas"]["Coach"];

export const SessionContext = createContext<{
  coach: Coach | null;
  setCoach: (coach: Coach | null) => void;
} | null>(null);

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("The session provider is missing.");
  return session;
}
