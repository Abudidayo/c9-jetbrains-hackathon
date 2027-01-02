import { vi } from "vitest";
import type { components } from "../api/schema";
import type { Coach } from "../auth/session";
import type { Room } from "./room";

// Invented people and rooms for the sharing tests. The emails use the reserved example.test domain.
export const coach: Coach = { name: "Practice Coach", email: "coach@example.test" };
export const gameId = "invented.1.ascent";
type Member = components["schemas"]["Member"];

export function member(part: Partial<Member> & { email: string }): Member {
  return { id: `m-${part.email}`, name: null, role: "edit", joined: false, ...part };
}

export function room(part: Partial<Room> = {}): Room {
  return {
    id: "room-1", game_id: gameId, role: "owner", owner: coach.name, grant: "invented-grant",
    members: [member({ id: "m-owner", email: coach.email, name: coach.name, role: "owner", joined: true })],
    ...part,
  };
}

type Handler = (init: RequestInit | undefined) => Response | Promise<Response>;

/** A stand-in for the service: answers by method and path, and keeps every call. Anything else is a 500. */
export function standIn() {
  const routes = new Map<string, Handler>();
  const calls: { method: string; path: string; body: unknown }[] = [];
  const fetchApi = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = url.replace(/^\/api/, "");
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const handler = routes.get(`${method} ${path}`);
    return handler ? handler(init) : Response.json({ detail: `No stand-in for ${method} ${path}` }, { status: 500 });
  });
  vi.stubGlobal("fetch", fetchApi);
  function on(method: string, path: string, answer: Handler): void;
  function on(method: string, path: string, answer: unknown, status?: number): void;
  function on(method: string, path: string, answer: unknown, status = 200) {
    routes.set(`${method} ${path}`, typeof answer === "function" ? answer as Handler
      : () => status === 204 ? new Response(null, { status }) : Response.json(answer, { status }));
  }
  return {
    calls,
    on,
    called: (method: string, path: string) => calls.filter((call) => call.method === method && call.path === path),
  };
}

export const drawings = (etag = '"1"') => () => Response.json(
  { schema_version: 1, updated_at: "2030-01-01T00:00:00Z", content: [] }, { headers: { ETag: etag } });
export const nothingSaved = () => Response.json({ detail: "No saved work here yet." }, { status: 404 });
