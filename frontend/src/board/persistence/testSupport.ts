import { expect } from "vitest";
import boardSample from "@fixtures/board-doc.sample.json";
import type { BoardDoc } from "@/contract/board-doc";
import { createEmptyBoard } from "@/store/boardSlice";

/** The synthetic sample board (3 kinds of items), as a fresh deep copy. */
export const sampleBoard = (): BoardDoc => structuredClone(boardSample) as unknown as BoardDoc;

/** A valid board with a given id, name and edit time; one note so it is not "untouched". */
export function makeBoard(id: string, overrides: Partial<BoardDoc> = {}): BoardDoc {
  return {
    ...createEmptyBoard({ id: "7eaecc1b-4337-bbf6-6ab9-04b8f06b3319", name: "Ascent" }),
    id,
    name: `Board ${id}`,
    items: [{ kind: "note", id: `${id}-note`, text: "hello", x: 1, y: 2, color: "#FFFFFF", pin: null }],
    created_at: "2026-11-20T10:00:00.000Z",
    updated_at: "2026-11-20T10:00:00.000Z",
    ...overrides,
  };
}

/** A `Storage` kept in memory, with optional failure injection. */
export function fakeStorage(options: { quotaBytes?: number; throwOn?: "all" | "write" } = {}): Storage {
  const data = new Map<string, string>();
  const used = () => [...data].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  return {
    get length() {
      if (options.throwOn === "all") throw new DOMException("blocked", "SecurityError");
      return data.size;
    },
    key: (index) => [...data.keys()][index] ?? null,
    getItem: (key) => {
      if (options.throwOn === "all") throw new DOMException("blocked", "SecurityError");
      return data.get(key) ?? null;
    },
    setItem: (key, value) => {
      if (options.throwOn) throw new DOMException("blocked", "SecurityError");
      if (options.quotaBytes !== undefined && used() + key.length + value.length > options.quotaBytes) {
        throw new DOMException("full", "QuotaExceededError");
      }
      data.set(key, value);
    },
    removeItem: (key) => {
      if (options.throwOn) throw new DOMException("blocked", "SecurityError");
      data.delete(key);
    },
    clear: () => data.clear(),
  };
}

/** `expect.stringContaining` typed as a string, so it can sit inside an object that is matched with toMatchObject. */
export const containing = (text: string): string => expect.stringContaining(text) as string;
