import { createContext, useEffect, useRef } from "react";
import { useLocation, useNavigationType, useSearchParams } from "react-router-dom";
import { labelText, teamKey, type TeamLabel } from "./teamLabels";

type NamedTeam = { id: string; name: string | null };
type GameListVisit = { query: string; shown: number; href: string; offset: number; scroll: number };

export const GameListHistory = createContext<Map<string, GameListVisit> | null>(null);

export function useGameListAddress() {
  const [address, setAddress] = useSearchParams();
  const location = useLocation();
  const navigation = useNavigationType();
  // A change takes a moment to reach `address`. One made meanwhile goes on from it, so quick choices are all kept.
  const coming = useRef<URLSearchParams | null>(null);
  useEffect(() => {
    if (navigation !== "REPLACE" || address.toString() === coming.current?.toString()) coming.current = null;
  }, [location, address, navigation]);

  function update(values: Record<string, string | undefined>) {
    const next = new URLSearchParams(coming.current ?? address);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    coming.current = next;
    // Editing a list updates the same history entry. Opening a game gets a new one.
    setAddress(next, { replace: true });
  }

  return { address, update };
}

// Use the same visible name in the address as in the list, including any note that tells two teams apart.
export function teamAddressName(labels: ReadonlyMap<string, TeamLabel>, key?: string) {
  const label = key && labels.get(key);
  return label ? labelText(label) : undefined;
}

export function teamInAddress<Team extends NamedTeam>(
  name: string | null, teams: Team[], labels: ReadonlyMap<string, TeamLabel>,
): Team | undefined {
  if (!name) return undefined;
  return teams.find((team) => teamAddressName(labels, teamKey(team)) === name);
}

export function mapInAddress(name: string | null, maps: string[]) {
  // Keep the URL's spelling when the service returns the same map with a different case.
  return name && maps.some((map) => map.toLowerCase() === name.toLowerCase()) ? name : undefined;
}

export const clearTeamGameFilters = { opponent: undefined, map: undefined, result: undefined, order: undefined };
