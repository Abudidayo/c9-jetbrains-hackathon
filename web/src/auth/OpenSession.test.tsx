import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useContext } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getSession, signIn, signOut } from "../api/client";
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

it.each(["signed out", "signed in"])("asks who is here when someone else signs in in another tab while %s", async (state) => {
  const service = standIn();
  const first = { ...coach, name: "First", email: "first@example.test" };
  const second = { ...coach, name: "Second", email: "second@example.test" };
  service.on("POST", "/auth/sign-in", first);
  service.on("POST", "/auth/sign-out", null);
  service.on("GET", "/auth/session", second);
  render(<OpenSession><Who /></OpenSession>);
  await act(() => signIn({ email: first.email, password: "invented password" }));
  expect(screen.getByText("signed in as First")).toBeVisible();
  if (state === "signed out") await act(() => signOut());
  const elsewhere = new BroadcastChannel("scouter:signed-in");
  const asked = () => service.calls.filter(({ path }) => path === "/auth/session").length;
  // The person themselves signing in again in another tab changes nothing while this one is signed in.
  if (state === "signed in") elsewhere.postMessage(first.email);
  elsewhere.postMessage(second.email);
  expect(await screen.findByText("signed in as Second")).toBeVisible();
  expect(asked()).toBe(1);
  elsewhere.close();
});

it("signs in again when the same person signs in again in another tab", async () => {
  const service = standIn();
  service.on("POST", "/auth/sign-in", coach);
  service.on("POST", "/auth/sign-out", null);
  service.on("GET", "/auth/session", coach);
  function SignOut() {
    const session = useContext(SessionContext);
    return <button onClick={() => void signOut().then(() => session?.setCoach(null))}>Sign out</button>;
  }
  render(<OpenSession><Who /><SignOut /></OpenSession>);
  await act(() => signIn({ email: coach.email, password: "invented password" }));
  await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
  expect(await screen.findByText("signed out")).toBeVisible();
  const elsewhere = new BroadcastChannel("scouter:signed-in");
  elsewhere.postMessage(coach.email);
  expect(await screen.findByText(`signed in as ${coach.name}`)).toBeVisible();
  elsewhere.close();
});

it("doesn't believe an answer about who is here from before someone signed in in another tab", async () => {
  window.localStorage.setItem("scouter:signed-in", "1");
  const second = { ...coach, name: "Second", email: "second@example.test" };
  const service = standIn();
  let answerFirst!: () => void;
  const slow = new Promise<Response>((resolve) => { answerFirst = () => resolve(Response.json(coach)); });
  service.on("GET", "/auth/session", () => service.called("GET", "/auth/session").length === 1 ? slow : Response.json(second));
  render(<OpenSession><Who /></OpenSession>);
  expect(screen.getByText("checking")).toBeVisible();
  const elsewhere = new BroadcastChannel("scouter:signed-in");
  elsewhere.postMessage(second.email);
  expect(await screen.findByText("signed in as Second")).toBeVisible();
  await act(async () => answerFirst());
  expect(screen.getByText("signed in as Second")).toBeVisible();
  elsewhere.close();
});
