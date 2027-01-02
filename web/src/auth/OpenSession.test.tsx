import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useContext } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getSession, signIn } from "../api/client";
import { AskSignIn } from "../review/ask/AskSignIn";
import { coach, standIn } from "../share/data.testing";
import { OpenSession } from "./OpenSession";
import { rememberCoach, SessionContext } from "./session";

function Who() {
  const session = useContext(SessionContext);
  return <p>{session?.checking ? "checking" : session?.coach ? `signed in as ${session.coach.name}` : "signed out"}</p>;
}

beforeEach(() => {
  rememberCoach(null);
  window.localStorage.clear();
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("starts signed out on the hosted site without asking, when this browser never signed in", () => {
  const service = standIn();
  render(<OpenSession><Who /></OpenSession>);
  expect(screen.getByText("signed out")).toBeVisible();
  expect(service.calls).toEqual([]);
});

it("asks whether the session is still there when this browser signed in before", async () => {
  window.localStorage.setItem("scouter:signed-in", "1");
  const service = standIn();
  service.on("GET", "/auth/session", coach);
  render(<OpenSession><Who /></OpenSession>);
  expect(screen.getByText("checking")).toBeVisible();
  expect(await screen.findByText(`signed in as ${coach.name}`)).toBeVisible();
});

it("forgets an ended session, so the next visit asks nothing", async () => {
  window.localStorage.setItem("scouter:signed-in", "1");
  const service = standIn();
  service.on("GET", "/auth/session", { detail: "Sign in to use Team Scouter." }, 401);
  render(<OpenSession><Who /></OpenSession>);
  expect(await screen.findByText("signed out")).toBeVisible();
  expect(window.localStorage.getItem("scouter:signed-in")).toBeNull();
});

it("works signed out when the browser blocks storage", () => {
  const service = standIn();
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("Blocked", "SecurityError"); });
  render(<OpenSession><Who /></OpenSession>);
  expect(screen.getByText("signed out")).toBeVisible();
  expect(service.calls).toEqual([]);
});

it("shares one session with little homie's own sign-in", async () => {
  const service = standIn();
  service.on("POST", "/auth/sign-in", coach);
  const signedIn = vi.fn();
  const user = userEvent.setup();
  render(<OpenSession><Who /><AskSignIn signedIn={signedIn} /></OpenSession>);
  await user.type(screen.getByLabelText("Email"), coach.email);
  await user.type(screen.getByLabelText("Password"), "invented password");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByText(`signed in as ${coach.name}`)).toBeVisible();
  expect(signedIn).toHaveBeenCalled();
  expect(window.localStorage.getItem("scouter:signed-in")).toBe("1");
});

it("hears a sign-in made anywhere on the page, and a session that ended", async () => {
  const service = standIn();
  service.on("POST", "/auth/sign-in", coach);
  service.on("GET", "/auth/session", { detail: "Sign in to use Team Scouter." }, 401);
  render(<OpenSession><Who /></OpenSession>);
  await act(() => signIn({ email: coach.email, password: "invented password" }));
  expect(screen.getByText(`signed in as ${coach.name}`)).toBeVisible();
  // Any call that finds the session ended says so to the whole page.
  await act(() => getSession().catch(() => undefined));
  expect(screen.getByText("signed out")).toBeVisible();
});
