import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../App";
import { rememberCoach } from "../auth/session";
import { coach, standIn } from "./data.testing";

vi.mock(import("../map"), async (importOriginal) => ({ ...await importOriginal(), mapImageUrl: vi.fn() }));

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

it("opens the invite page in front of the coach's sign-in", async () => {
  const service = standIn();
  service.on("GET", "/auth/session", { detail: "Sign in to use Team Scouter." }, 401);
  service.on("POST", "/invites/open", { email: coach.email, owner: "Invented Owner", role: "view", joined: false });
  render(<MemoryRouter initialEntries={["/invite#invented-token"]}><App /></MemoryRouter>);
  expect(await screen.findByRole("heading", { name: "Invented Owner invited you to a game" })).toBeVisible();
  expect(screen.getByLabelText("Email")).toHaveValue(coach.email);
});

it("offers someone invited to the coach's computer their games, and no team of their own or adding games", async () => {
  const service = standIn();
  service.on("GET", "/auth/session", { ...coach, guest: true });
  render(<MemoryRouter initialEntries={["/my-team"]}><App /></MemoryRouter>);
  expect(await screen.findByRole("heading", { name: "Library" })).toBeVisible();
  const sections = within(screen.getByRole("navigation", { name: "Main" }));
  expect(sections.getAllByRole("link").map((link) => link.textContent)).toEqual(["Library"]);
  expect(screen.getByRole("link", { name: "Team Scouter home" })).toHaveAttribute("href", "/library");
  expect(screen.queryByRole("link", { name: "Add a game" })).toBeNull();
});

it("shows who is signed in on the hosted site, with Sign out, as the coach's own app does", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  window.localStorage.setItem("scouter:signed-in", "1");
  const service = standIn();
  service.on("GET", "/auth/session", coach);
  service.on("POST", "/auth/sign-out", null, 204);
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={["/library"]}><App hosted sampleDataLoaded /></MemoryRouter>);
  expect(await screen.findByText(coach.name)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Sign out" }));
  expect(screen.queryByText(coach.name)).toBeNull();
  expect(window.localStorage.getItem("scouter:signed-in")).toBeNull();
});

it("offers creating an account and a new password on the hosted site's sign-in page, and goes back after", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const service = standIn();
  service.on("POST", "/auth/sign-in", coach);
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[{ pathname: "/sign-in", state: { returnTo: "/library?map=Ascent" } }]}>
      <App hosted sampleDataLoaded />
    </MemoryRouter>,
  );
  expect(screen.getByRole("button", { name: "Create account" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Forgot password?" })).toBeVisible();
  await user.type(screen.getByLabelText("Email"), coach.email);
  await user.type(screen.getByLabelText("Password"), "invented password");
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("heading", { name: "Library" })).toBeVisible();
  expect(screen.getByText(coach.name)).toBeVisible();
});
