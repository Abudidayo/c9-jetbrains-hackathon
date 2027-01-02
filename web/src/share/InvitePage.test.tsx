import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OpenSession } from "../auth/OpenSession";
import { rememberCoach } from "../auth/session";
import { InvitePage } from "./InvitePage";
import { coach, gameId, room, standIn } from "./data.testing";

const invite = { email: coach.email, owner: "Invented Owner", role: "edit", joined: false };
const token = "invented.token-1";

function Address() {
  const location = useLocation();
  return <p aria-label="Address">{`${location.pathname}${location.search}${location.hash}`}</p>;
}

function Game() {
  const location = useLocation();
  return <p>Game {location.pathname}{location.search}</p>;
}

/** Opens the invite page as the email's link does: the token after the `#`. */
function openInvite(hash = `#${token}`) {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[`/invite${hash}`]}>
      <OpenSession always>
        <Routes>
          <Route path="/invite" element={<InvitePage />} />
          <Route path="/library/games/:id" element={<Game />} />
          <Route path="/" element={<p>Home</p>} />
        </Routes>
        <Address />
      </OpenSession>
    </MemoryRouter>,
  );
  return user;
}

const signedOut = { detail: "Sign in to use Team Scouter." };

beforeEach(() => {
  rememberCoach(null);
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("reads the token from after the #, takes it out of the address, and never sends it in one", async () => {
  const service = standIn();
  service.on("GET", "/auth/session", signedOut, 401);
  service.on("POST", "/invites/open", invite);
  openInvite();
  expect(await screen.findByRole("heading", { name: "Invented Owner invited you to a game" })).toBeVisible();
  expect(screen.getByLabelText("Address")).toHaveTextContent(/^\/invite$/);
  expect(service.called("POST", "/invites/open")[0].body).toEqual({ token });
  expect(service.calls.every(({ path }) => !path.includes(token))).toBe(true);
});

it("lets a new person create an account with the invited email and puts them in the game", async () => {
  const service = standIn();
  service.on("GET", "/auth/session", signedOut, 401);
  service.on("POST", "/invites/open", invite);
  service.on("POST", "/auth/create-account", coach);
  service.on("POST", "/invites/accept", room({ id: "room-7", role: "edit" }));
  const user = openInvite();
  expect(await screen.findByLabelText("Email")).toHaveValue(coach.email);
  await user.click(screen.getByRole("button", { name: "Create account" }));
  // The others see this name, so it asks for the person's own, not a team.
  expect(screen.queryByLabelText("Team name")).toBeNull();
  await user.type(screen.getByLabelText("Your name"), "Invented Assistant");
  await user.type(screen.getByLabelText("Password"), "invented password");
  await user.click(screen.getAllByRole("button", { name: "Create account" }).at(-1)!);
  expect(await screen.findByText(`Game /library/games/${gameId}?room=room-7`)).toBeVisible();
  expect(service.called("POST", "/auth/create-account")[0].body).toEqual({
    email: coach.email, password: "invented password", name: "Invented Assistant",
  });
  expect(service.called("POST", "/invites/accept")[0].body).toEqual({ token });
});

it("lets a known person sign in and puts them in the game without another click", async () => {
  const service = standIn();
  service.on("GET", "/auth/session", signedOut, 401);
  service.on("POST", "/invites/open", invite);
  service.on("POST", "/auth/sign-in", coach);
  service.on("POST", "/invites/accept", room({ id: "room-7", role: "edit" }));
  const user = openInvite();
  await user.type(await screen.findByLabelText("Password"), "invented password");
  await user.keyboard("{Enter}");
  expect(await screen.findByText(`Game /library/games/${gameId}?room=room-7`)).toBeVisible();
});

it("asks someone signed in to join with one button", async () => {
  const service = standIn();
  service.on("GET", "/auth/session", coach);
  service.on("POST", "/invites/open", invite);
  service.on("POST", "/invites/accept", room({ id: "room-7", role: "edit" }));
  const user = openInvite();
  await user.click(await screen.findByRole("button", { name: "Join" }));
  expect(await screen.findByText(`Game /library/games/${gameId}?room=room-7`)).toBeVisible();
});

it("lets someone already in the game straight in", async () => {
  const service = standIn();
  service.on("GET", "/auth/session", coach);
  service.on("POST", "/invites/open", { ...invite, joined: true });
  service.on("POST", "/invites/accept", room({ id: "room-7", role: "edit" }));
  openInvite();
  expect(await screen.findByText(`Game /library/games/${gameId}?room=room-7`)).toBeVisible();
});

it("says which email the invite is for when signed in with another, and switches account", async () => {
  const service = standIn();
  service.on("GET", "/auth/session", { name: "Someone Else", email: "else@example.test" });
  service.on("POST", "/invites/open", invite);
  service.on("POST", "/auth/sign-out", null, 204);
  const user = openInvite();
  expect(await screen.findByText(coach.email)).toBeVisible();
  expect(screen.getByText(/This invite is for/)).toHaveTextContent(`This invite is for ${coach.email}.`);
  expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Switch account" }));
  expect(await screen.findByLabelText("Email")).toHaveValue(coach.email);
  expect(service.called("POST", "/auth/sign-out")).toHaveLength(1);
});

it("says plainly when the invite has expired or was taken back, with a way home", async () => {
  const service = standIn();
  service.on("GET", "/auth/session", coach);
  service.on("POST", "/invites/open", { detail: "This invite has expired." }, 404);
  const user = openInvite();
  expect(await screen.findByText("This invite no longer works.")).toBeVisible();
  // It is an error, so it is in red (D-065).
  expect(screen.getByText("This invite no longer works.")).toHaveClass("form-error");
  await user.click(screen.getByRole("link", { name: "Go to Team Scouter" }));
  expect(screen.getByText("Home")).toBeVisible();
});

it("tries a failed invite again without a reload, which would lose it", async () => {
  const service = standIn();
  let up = false;
  service.on("GET", "/auth/session", coach);
  service.on("POST", "/invites/open", () => up ? Response.json(invite) : new Response("Internal Server Error", { status: 500 }));
  const user = openInvite();
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach Team Scouter. Try again in a minute.");
  up = true;
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("button", { name: "Join" })).toBeVisible();
  expect(service.called("POST", "/invites/open")).toHaveLength(2);
});

it("says the same for a link without a token, and asks nothing about it", async () => {
  const service = standIn();
  service.on("GET", "/auth/session", coach);
  openInvite("");
  expect(await screen.findByText("This invite no longer works.")).toBeVisible();
  expect(service.called("POST", "/invites/open")).toEqual([]);
});

it("says when the person was taken out before joining", async () => {
  const service = standIn();
  service.on("GET", "/auth/session", coach);
  service.on("POST", "/invites/open", invite);
  service.on("POST", "/invites/accept", { detail: "This invite was taken back." }, 404);
  const user = openInvite();
  await user.click(await screen.findByRole("button", { name: "Join" }));
  expect(await screen.findByText("This invite no longer works.")).toBeVisible();
});

it("shows a refused join in red and offers Join again", async () => {
  const service = standIn();
  service.on("GET", "/auth/session", coach);
  service.on("POST", "/invites/open", invite);
  service.on("POST", "/invites/accept", { detail: "This invite is for another email." }, 403);
  const user = openInvite();
  await user.click(await screen.findByRole("button", { name: "Join" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("This invite is for another email.");
  await waitFor(() => expect(screen.getByRole("button", { name: "Join" })).toBeEnabled());
});

it("reads a second invite opened in the same tab", async () => {
  const service = standIn();
  service.on("GET", "/auth/session", coach);
  service.on("POST", "/invites/open", (init) => JSON.parse(String(init?.body)).token === token
    ? Response.json({ detail: "This invite has expired." }, { status: 404 })
    : Response.json({ ...invite, owner: "Second Owner" }));
  render(
    <MemoryRouter initialEntries={[`/invite#${token}`]}>
      <OpenSession always>
        <Routes><Route path="/invite" element={<><InvitePage /><Link to="/invite#second-token">Second</Link></>} /></Routes>
      </OpenSession>
    </MemoryRouter>,
  );
  expect(await screen.findByText("This invite no longer works.")).toBeVisible();
  await userEvent.setup().click(screen.getByRole("link", { name: "Second" }));
  expect(await screen.findByRole("heading", { name: "Second Owner invited you to a game" })).toBeVisible();
});
