import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useEvaluationPlace } from "./evaluationPlace";
import { narrowWindow } from "./fullPage";

afterEach(() => vi.unstubAllGlobals());

function windowWidth(narrow: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === narrowWindow && narrow }) as MediaQueryList);
}

it("opens beside the map, not full page, when someone followed asks for it in a narrow window", () => {
  windowWidth(true);
  let open = false;
  const { result, rerender } = renderHook(() => useEvaluationPlace(open, next => { open = next; }));
  act(() => result.current.setPlace("full"));
  rerender();
  expect(result.current.place).toBe("open");
  expect(result.current.full).toBe(false);
});

it("fills the review when asked in a wide window", () => {
  windowWidth(false);
  let open = false;
  const { result, rerender } = renderHook(() => useEvaluationPlace(open, next => { open = next; }));
  act(() => result.current.setPlace("full"));
  rerender();
  expect(result.current.place).toBe("full");
  expect(result.current.full).toBe(true);
});
