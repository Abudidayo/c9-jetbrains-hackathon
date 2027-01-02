import { vi } from "vitest";

type Answer = (body: unknown) => Response;
const nothingSaved = () => Response.json({ detail: "No saved work here yet." }, { status: 404 });

/**
 * A stand-in for the service's work routes: documents kept by path, with a version each, as `/api/work/games/...` and
 * `/api/rooms/...` keep them. A read or save can be held back, or answered another way, once.
 */
export function workService(start: Record<string, unknown> = {}) {
  const documents = new Map(Object.entries(start));
  // Each path's version, counted from the start, so the first save makes it 1.
  const versions = new Map<string, number>();
  // zero-ok: a counter's start.
  const version = (path: string) => versions.get(path) ?? 0;
  const puts: { path: string; body: unknown }[] = [];
  const gets: string[] = [];
  // Every call as it arrives, also one still held back.
  const asked: string[] = [];
  const next = new Map<string, { hold?: Promise<void>; late?: Promise<void>; answer?: Answer }>();
  const once = (method: string, path: string) => {
    const planned = next.get(`${method} ${path}`);
    next.delete(`${method} ${path}`);
    return planned;
  };
  const etag = (path: string) => `"${version(path)}"`;
  vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
    const path = new URL(url, "http://localhost").pathname;
    const method = options?.method ?? "GET";
    const planned = once(method, path);
    asked.push(`${method} ${path}`);
    // What is read is what was saved when the read arrived, however late its answer comes.
    const [found, tag] = [documents.get(path), etag(path)];
    if (planned?.hold) await planned.hold;
    if (method === "PUT") {
      const body: unknown = JSON.parse(String(options?.body));
      puts.push({ path, body });
      if (planned?.answer) return planned.answer(body);
      documents.set(path, body);
      versions.set(path, version(path) + 1);
      const made = etag(path);
      if (planned?.late) await planned.late;
      return new Response(null, { status: 204, headers: { ETag: made } });
    }
    gets.push(path);
    if (planned?.answer) return planned.answer(undefined);
    return found === undefined ? nothingSaved() : Response.json(found, { headers: { ETag: tag } });
  }));
  return {
    puts, gets, asked, saved: (path: string) => documents.get(path),
    /** Saves a document as someone else would. */
    put(path: string, document: unknown) {
      documents.set(path, document);
      versions.set(path, version(path) + 1);
    },
    /** Holds the next call back until `release` is called. */
    hold(method: "GET" | "PUT", path: string, answer?: Answer) {
      let release = () => {};
      const held = new Promise<void>((resolve) => { release = resolve; });
      next.set(`${method} ${path}`, { hold: held, answer });
      return release;
    },
    /** Makes the next save at once, and holds back only its answer until `release` is called. */
    answerLate(path: string) {
      let release = () => {};
      const late = new Promise<void>((resolve) => { release = resolve; });
      next.set(`PUT ${path}`, { late });
      return release;
    },
    answer(method: "GET" | "PUT" | "POST", path: string, answer: Answer) {
      next.set(`${method} ${path}`, { answer });
    },
  };
}

export const refusedAsViewer = () => Response.json({ detail: "You can only view this game." }, { status: 403 });
export const unreachable = () => Response.json({ detail: "The service is busy. Try again in a minute." }, { status: 503 });
