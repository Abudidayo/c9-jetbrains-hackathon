import { createIndexedDbMatchStorage } from "./indexedDbMatchStorage";
import { createSafeMatchStorage, type SafeMatchStorage } from "./matchStorage";

let shared: SafeMatchStorage | null = null;

/** The app's one match storage, on the browser's IndexedDB with an in-memory fallback. */
export function getMatchStorage(): SafeMatchStorage {
  shared ??= createSafeMatchStorage(createIndexedDbMatchStorage());
  return shared;
}

/** For tests: swap the shared instance (or pass null to rebuild the default one on next use). */
export function setMatchStorage(instance: SafeMatchStorage | null): void {
  shared = instance;
}
