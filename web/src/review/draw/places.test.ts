import "@testing-library/jest-dom/vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { readDrawings, shownAt, withPlaceShown, type Drawing } from "./drawings";
import { useDrawingEditor } from "./useDrawingEditor";

// Invented map drawings.
const line = (id: string, place?: string): Drawing => ({
  id, kind: "Line", colour: "White", size: "Medium", points: [{ x: 1, y: 0 }, { x: 1, y: 9 }], ...place && { place },
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("shows a drawing where it was drawn, and one from before places everywhere", () => {
  expect(shownAt(line("a", "Replay:3"), "Replay:3")).toBe(true);
  expect(shownAt(line("a", "Replay:3"), "Replay:4")).toBe(false);
  expect(shownAt(line("a", "Replay:3"), "Utility")).toBe(false);
  expect(shownAt(line("old"), "Heatmap")).toBe(true);
});

it("puts back the place's drawings without touching or moving the other places'", () => {
  const all = [line("r3", "Replay:3"), line("old"), line("u", "Utility"), line("r3b", "Replay:3")];
  const next = withPlaceShown(all, [line("r3b", "Replay:3"), line("new")], "Replay:3");
  expect(next).toEqual([line("r3b", "Replay:3"), line("new", "Replay:3"), line("u", "Utility")]);
  // A place with nothing shown yet adds at the end.
  expect(withPlaceShown([line("u", "Utility")], [line("n")], "Replay:9")).toEqual([line("u", "Utility"), line("n", "Replay:9")]);
});

it("still opens drawings saved before places, and refuses a place that isn't words", () => {
  const document = (content: unknown[]) => ({ schema_version: 2, updated_at: "2030-01-01T00:00:00Z", content });
  expect(readDrawings(document([line("old")]))).toEqual([line("old")]);
  expect(readDrawings(document([line("r", "Replay:2")]))).toEqual([line("r", "Replay:2")]);
  expect(() => readDrawings(document([{ ...line("bad"), place: 3 }]))).toThrow();
});

function savedDrawings(start: Drawing[]) {
  let saved = { schema_version: 2, updated_at: "2030-01-01T00:00:00Z", content: start };
  const puts: Drawing[][] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, options?: RequestInit) => {
    if (options?.method === "PUT") {
      saved = JSON.parse(String(options.body));
      puts.push(saved.content);
      return new Response(null, { status: 204, headers: { ETag: `"${puts.length}"` } });
    }
    return Response.json(saved, { headers: { ETag: `"${puts.length}"` } });
  }));
  return { puts, saved: () => saved.content };
}

it("undoes and redoes only the place on screen, so Undo never changes another round out of sight", async () => {
  const store = savedDrawings([line("old")]);
  const { result } = renderHook(() => useDrawingEditor("invented-places", true));
  await waitFor(() => expect(result.current.enabled).toBe(true));
  act(() => result.current.setPlace("Replay:3"));
  act(() => result.current.commit([...result.current.drawings, line("a")]));
  act(() => result.current.setPlace("Replay:5"));
  expect(result.current.drawings.map((drawing) => drawing.id)).toEqual(["old"]);
  expect(result.current.canUndo).toBe(false);
  act(() => result.current.commit([...result.current.drawings, line("b")]));
  act(() => result.current.commit([...result.current.drawings, line("c")]));

  act(() => result.current.setPlace("Replay:3"));
  expect(result.current.drawings.map((drawing) => drawing.id)).toEqual(["old", "a"]);
  act(() => result.current.undo());
  // Round 3's line goes; round 5's two stay.
  expect(result.current.drawings.map((drawing) => drawing.id)).toEqual(["old"]);
  await waitFor(() => expect(store.saved().map((drawing) => drawing.id).sort()).toEqual(["b", "c", "old"]));

  act(() => result.current.setPlace("Replay:5"));
  act(() => result.current.undo());
  expect(result.current.drawings.map((drawing) => drawing.id)).toEqual(["old", "b"]);
  act(() => result.current.clear());
  expect(result.current.drawings).toEqual([]);
  // Clear takes the place's drawings, and the one from before places that showed here; the others stay.
  act(() => result.current.setPlace("Replay:3"));
  expect(result.current.drawings).toEqual([]);
  act(() => result.current.undo());
  expect(result.current.drawings).toEqual([]);
  act(() => result.current.setPlace("Replay:5"));
  act(() => result.current.undo());
  expect(result.current.drawings.map((drawing) => drawing.id)).toEqual(["old", "b"]);
  await waitFor(() => expect(store.saved().map((drawing) => drawing.place ?? "none").sort()).toEqual(["Replay:5", "none"]));
});

it("undoes only what was done at the place, never marks from before places erased at another place", async () => {
  const store = savedDrawings([line("old-1"), line("old-2")]);
  const { result } = renderHook(() => useDrawingEditor("invented-undo-here", true));
  await waitFor(() => expect(result.current.enabled).toBe(true));
  act(() => result.current.setPlace("Replay:4"));
  act(() => result.current.commit([...result.current.drawings, line("arrow")]));
  act(() => result.current.setPlace("Replay:5"));
  act(() => result.current.clear());
  expect(result.current.drawings).toEqual([]);
  act(() => result.current.setPlace("Replay:4"));
  act(() => result.current.undo());
  // The arrow goes. The marks cleared on round 5 stay cleared, here and everywhere.
  expect(result.current.drawings).toEqual([]);
  await waitFor(() => expect(store.saved()).toEqual([]));
  // Nothing more to undo here. Round 5's Undo brings back its marks.
  act(() => result.current.undo());
  expect(result.current.canUndo).toBe(false);
  act(() => result.current.setPlace("Replay:5"));
  act(() => result.current.undo());
  expect(result.current.drawings.map((drawing) => drawing.id)).toEqual(["old-1", "old-2"]);
  await waitFor(() => expect(store.saved().map((drawing) => drawing.id)).toEqual(["old-1", "old-2"]));
});

it("keeps a mark from before places erased at another place gone when the move made on it is undone", async () => {
  const store = savedDrawings([line("old")]);
  const { result } = renderHook(() => useDrawingEditor("invented-undo-move", true));
  await waitFor(() => expect(result.current.enabled).toBe(true));
  act(() => result.current.setPlace("Replay:1"));
  const [old] = result.current.drawings;
  act(() => result.current.commit([{ ...old, points: [{ x: 50, y: 0 }, { x: 50, y: 9 }] }]));
  act(() => result.current.setPlace("Replay:2"));
  act(() => result.current.clear());
  act(() => result.current.setPlace("Replay:1"));
  act(() => result.current.undo());
  // The move is taken back, but the mark round 2 erased stays erased, here and everywhere.
  expect(result.current.drawings).toEqual([]);
  act(() => result.current.setPlace("Replay:2"));
  expect(result.current.drawings).toEqual([]);
  await waitFor(() => expect(store.saved()).toEqual([]));
});

it("keeps a later move of a mark from before places, made at another place, when the earlier move is undone", async () => {
  const store = savedDrawings([line("old")]);
  const { result } = renderHook(() => useDrawingEditor("invented-undo-moved-again", true));
  await waitFor(() => expect(result.current.enabled).toBe(true));
  const at = (x: number): Drawing["points"] => [{ x, y: 0 }, { x, y: 9 }];
  act(() => result.current.setPlace("Replay:1"));
  const [old] = result.current.drawings;
  act(() => result.current.commit([{ ...old, points: at(50) }]));
  act(() => result.current.setPlace("Replay:2"));
  act(() => result.current.commit([{ ...old, points: at(90) }]));
  act(() => result.current.setPlace("Replay:1"));
  act(() => result.current.undo());
  // Round 2 moved it since, so it stays where round 2 put it, here and there.
  expect(result.current.drawings).toEqual([{ ...old, points: at(90) }]);
  act(() => result.current.onKeyDown(new KeyboardEvent("keydown", { key: "y", ctrlKey: true })));
  expect(result.current.drawings).toEqual([{ ...old, points: at(90) }]);
  act(() => result.current.setPlace("Replay:2"));
  act(() => result.current.undo());
  expect(result.current.drawings).toEqual([{ ...old, points: at(50) }]);
  await waitFor(() => expect(store.saved()).toEqual([{ ...old, points: at(50) }]));
});

it("saves nothing and draws nothing for someone who can only view", async () => {
  const store = savedDrawings([line("r", "Replay:1")]);
  const { result, rerender } = renderHook(({ canEdit }) => useDrawingEditor("invented-view-only", true, canEdit),
    { initialProps: { canEdit: false } });
  await waitFor(() => expect(result.current.drawings).toHaveLength(1));
  act(() => result.current.setPlace("Replay:1"));
  expect(result.current.enabled).toBe(false);
  act(() => result.current.commit([]));
  act(() => result.current.clear());
  act(() => result.current.retrySave());
  expect(result.current.drawings).toHaveLength(1);
  // Given Can edit, the same page can draw again.
  rerender({ canEdit: true });
  expect(result.current.enabled).toBe(true);
  expect(store.puts).toHaveLength(0);
});

it.each(["Replay:2", "Utility"])("keeps text and its Undo at the click after moving to %s", async (place) => {
  const other = line("other", place);
  const store = savedDrawings([other]);
  const { result } = renderHook(() => useDrawingEditor("invented-text-" + place, true));
  await waitFor(() => expect(result.current.enabled).toBe(true));
  act(() => result.current.setPlace("Replay:1"));
  const point = { x: 12, y: 34 };
  act(() => result.current.setTextPoint(point));
  act(() => result.current.setPlace(place));
  act(() => result.current.submitText("Hold here"));
  expect(result.current.drawings).toEqual([other]);
  expect(result.current.canUndo).toBe(false);
  act(() => result.current.setPlace("Replay:1"));
  expect(result.current.drawings).toMatchObject([{ place: "Replay:1", label: "Hold here", points: [point] }]);
  await waitFor(() => expect(store.saved()).toEqual([other, ...result.current.drawings]));
  act(() => result.current.undo());
  await waitFor(() => expect(store.saved()).toEqual([other]));
});
