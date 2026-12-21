import { expect, it, vi } from "vitest";
import { endPictureVisit, keptAnswer, newPictureCache } from "./pictureData";

// A request that only ends when its signal aborts, as a fetch waiting on a sleeping service does.
const hanging = (signal: AbortSignal) => new Promise<string>((_, reject) => {
  signal.addEventListener("abort", () => reject(signal.reason));
});

it("gives a visit's requests one signal and stops them when the visit ends", async () => {
  const cache = newPictureCache();
  const signals: AbortSignal[] = [];
  const load = (signal: AbortSignal) => {
    signals.push(signal);
    return hanging(signal);
  };
  const first = keptAnswer(cache, "round|1", load);
  const second = keptAnswer(cache, "duels", load);
  expect(signals).toHaveLength(2);
  expect(signals[0]).toBe(signals[1]);
  expect(signals[0].aborted).toBe(false);

  endPictureVisit(cache);
  await expect(first).rejects.toMatchObject({ name: "AbortError" });
  await expect(second).rejects.toMatchObject({ name: "AbortError" });
  expect(cache.size).toBe(0);
});

it("asks afresh after the visit ends, and a stopped answer never drops the one asked for in its place", async () => {
  const cache = newPictureCache();
  const stopped = keptAnswer(cache, "round|1", hanging);
  endPictureVisit(cache);

  const load = vi.fn((signal: AbortSignal) => Promise.resolve(signal.aborted ? "stopped" : "fresh"));
  const fresh = keptAnswer(cache, "round|1", load);
  await expect(stopped).rejects.toMatchObject({ name: "AbortError" });
  await expect(fresh).resolves.toBe("fresh");
  expect(keptAnswer(cache, "round|1", load)).toBe(fresh);
  expect(load).toHaveBeenCalledTimes(1);
});
