import { useSyncExternalStore } from "react";
import { getAbility, getAgentByName, mapImagesEnabled, type AbilitySlot } from "@/maps";

export interface IconState {
  status: "loading" | "loaded" | "failed";
  image: HTMLImageElement | null;
}

const NO_ICON: IconState = { status: "failed", image: null };

const cache = new Map<string, IconState>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

function load(url: string): IconState {
  const existing = cache.get(url);
  if (existing) return existing;
  const image = new Image();
  image.crossOrigin = "anonymous"; // keeps the canvas exportable (the host sends permissive CORS)
  const loading: IconState = { status: "loading", image: null };
  cache.set(url, loading);
  image.onload = () => {
    cache.set(url, { status: "loaded", image });
    emit();
  };
  image.onerror = () => {
    cache.set(url, { status: "failed", image: null });
    emit();
  };
  image.src = url;
  return loading;
}

/**
 * The decoded icon at `url`, loading it once for the whole app. `null` (images off, or no icon) gives a failed state
 * without creating an `Image`, so nothing is requested. Re-renders the caller when the image arrives.
 */
export function useIcon(url: string | null): IconState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => (url === null ? NO_ICON : load(url)),
  );
}

/** The agent's icon URL, or null when Riot art is switched off or the agent is unknown. */
export function agentIconUrl(agentName: string): string | null {
  if (!mapImagesEnabled()) return null;
  return getAgentByName(agentName)?.iconSmallUrl ?? null;
}

/** The ability's icon URL, or null when Riot art is switched off, the agent is unknown or the slot has no icon. */
export function abilityIconUrl(agentName: string, slot: AbilitySlot | null | undefined): string | null {
  if (!mapImagesEnabled() || !slot) return null;
  const agent = getAgentByName(agentName);
  return (agent && getAbility(agent, slot)?.iconUrl) ?? null;
}

/** For tests: forget every loaded icon. */
export function resetIconCache(): void {
  cache.clear();
}
