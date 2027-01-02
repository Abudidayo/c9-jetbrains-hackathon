import { expect, type Page, type Route } from "@playwright/test";
import { coach } from "./session";

/**
 * Stand-ins for the sharing routes (docs/LIVE_SHARING.md), so these checks run on their own, before and after the
 * service has them. Every person and email is invented.
 */
type Role = "owner" | "edit" | "view";
export interface Member { id: string; email: string; name: string | null; role: Role; joined: boolean }
export interface Room { id: string; game_id: string; role: Role; owner: string; members: Member[]; grant: string }

export const sharedGame = "showmatch.1.ascent";
export const ownerName = "Practice Coach";

export function room(part: Partial<Room> = {}): Room {
  return {
    id: "room-e2e", game_id: sharedGame, role: "owner", owner: ownerName, grant: "invented-grant",
    members: [{ id: "m-owner", email: coach.email, name: ownerName, role: "owner", joined: true }],
    ...part,
  };
}

interface Options {
  /** What `GET /rooms` starts with. */
  rooms?: Room[];
  /** Whether an invite's email goes out. */
  sent?: boolean;
  /** Where invite links point. */
  site?: string;
  /** What `/invites/open` says, or null for an invite that no longer works. */
  invite?: { email: string; owner: string; role: "edit" | "view"; joined: boolean } | null;
  /** The room `/invites/accept` lets the person into. */
  accepted?: Room;
}

export async function standInSharing(page: Page, options: Options = {}) {
  const rooms = [...(options.rooms ?? [])];
  const calls: { method: string; path: string; body: unknown }[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  const nothingSaved = { detail: "No saved work here yet." };

  await page.route(/\/api\/(rooms|invites)(\/|$)/, async (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname.replace(/^\/api/, "");
    const body = request.postData() ? JSON.parse(request.postData()!) : undefined;
    calls.push({ method, path, body });
    const [, , roomId, part, memberId] = path.split("/");
    const found = rooms.find(({ id }) => id === roomId);
    if (path === "/rooms" && method === "GET") return json(route, rooms);
    if (path === "/rooms" && method === "POST") {
      const shared = rooms.find((item) => item.game_id === body.game_id && item.role === "owner") ?? room({ game_id: body.game_id });
      if (!rooms.includes(shared)) rooms.push(shared);
      return json(route, shared);
    }
    if (path === "/invites/open") return options.invite ? json(route, options.invite) : json(route, { detail: "This invite no longer works." }, 404);
    if (path === "/invites/accept") {
      if (!options.accepted) return json(route, { detail: "This invite no longer works." }, 404);
      if (!rooms.includes(options.accepted)) rooms.push(options.accepted);
      return json(route, options.accepted);
    }
    if (!found) return json(route, { detail: "This game is no longer shared." }, 404);
    if (part === "members" && method === "POST") {
      const member = found.members.find(({ email }) => email === body.email)
        ?? { id: `m-${found.members.length}`, email: body.email, name: null, role: body.role, joined: false };
      found.members = [...found.members.filter((other) => other !== member), member];
      const site = options.site ?? new URL(request.url()).origin;
      return json(route, { member, link: `${site}/invite#invented-token-${member.id}`, sent: options.sent ?? true });
    }
    if (part === "members" && method === "PATCH") {
      found.members = found.members.map((member) => member.id === memberId ? { ...member, role: body.role } : member);
      return json(route, found);
    }
    if (part === "members" && method === "DELETE") {
      found.members = found.members.filter((member) => member.id !== memberId);
      return json(route, found);
    }
    if ((part === "evaluation" || part === "drawings") && method === "GET") return json(route, nothingSaved, 404);
    if (part === "evaluation" || part === "drawings") return route.fulfill({ status: 204, headers: { ETag: `"${Date.now()}"` } });
    return json(route, { detail: "Not built in the stand-in." }, 501);
  });
  return { rooms, calls, called: (method: string, path: string) => calls.filter((call) => call.method === method && call.path === path) };
}

/** Signs in on the hosted site's sign-in page, as Share sends someone there. */
export async function signInHere(page: Page, email = coach.email, password = coach.password) {
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.keyboard.press("Enter");
}
