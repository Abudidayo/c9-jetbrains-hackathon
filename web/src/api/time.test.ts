import { afterEach, expect, it, vi } from "vitest";
import { apiDate } from "./time";

afterEach(() => vi.unstubAllEnvs());

it.each([
  "2030-01-02T00:30:00Z", "2030-01-02T01:30:00+01:00", "2030-01-02T00:30:00", "2030-01-02 00:30:00",
])("reads %s as the same moment in any time zone", (value) => {
  vi.stubEnv("TZ", "Europe/Paris");
  expect(apiDate(value).toISOString()).toBe("2030-01-02T00:30:00.000Z");
});
