import { validateMatchTimeline } from "@/contract/validate";
import { useAppStore } from "@/store";

/**
 * Loads the hand-written synthetic match (fixtures/synthetic/, reached through the `@fixtures` alias, never copied
 * under public/) into the store. Imported lazily so it becomes its own chunk. Later tickets (C9-19 import) load
 * matches through the same store actions after `validateMatchTimeline`.
 */
export async function loadSampleMatch(): Promise<void> {
  const { startMatchLoad, setMatch, failMatchLoad } = useAppStore.getState();
  startMatchLoad();
  try {
    const { default: sample } = await import("@fixtures/match-timeline.sample.json");
    const result = validateMatchTimeline(sample);
    if (result.ok) setMatch(result.value);
    else failMatchLoad(result.errors);
  } catch (error) {
    failMatchLoad([error instanceof Error ? error.message : "The sample match could not be loaded."]);
  }
}
