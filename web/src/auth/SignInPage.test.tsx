import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../App";
import { recheckAfter } from "./SessionGate";

const coach = { name: "Invented Coach", email: "coach@example.test" };
const denied = () => Response.json({ detail: "Sign in to use Team Scouter." }, { status: 401 });
const offline = "No internet connection. Signing in needs the internet. Connect and try again.";
const resetMessage = "If there is an account for this email, we sent a link to reset the password.";
const fetchApi = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchApi.mockReset().mockImplementation(async (path) => {
    if (path === "/api/auth/session") return denied();
    if (path === "/api/auth/sign-in" || path === "/api/auth/create-account") return Response.json(coach);
    if (path === "/api/auth/sign-out") return new Response(null, { status: 204 });
    if (path === "/api/auth/forgot-password") return Response.json({ message: resetMessage });
    if (path === "/api/work/my-team") return Response.json({ detail: "No saved work here yet." }, { status: 404 });
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.stubGlobal("fetch", fetchApi);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function CurrentPath() {
  return <output data-testid="path">{useLocation().pathname}</output>;
}

function openApp(path: string) {
  render(<MemoryRouter initialEntries={[path]}><App sampleDataLoaded /><CurrentPath /></MemoryRouter>);
  return userEvent.setup();
}

it.each(["/", "/my-team", "/library", "/library/add", "/library/games/practice", "/unknown", "/sign-in"])(
  "shows only the sign-in screen when signed out at %s", async (path) => {
    openApp(path);
    expect(screen.queryByRole("main")).toBeNull();
    expect(screen.getByText("Checking your session…").closest('[role="status"]')).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Review any pro game." })).toBeVisible();
    expect(screen.queryByText("Checking your session…")).toBeNull();
    expect(screen.getByTestId("path")).toHaveTextContent("/sign-in");
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByText("Sample data, invented results")).toBeNull();
    expect(fetchApi.mock.calls.map(([url]) => url)).toEqual(["/api/auth/session"]);
  },
);

it.each([false, true])("authenticates and opens My team (create account = %s), then signs out", async (create) => {
  const user = openApp("/library");
  const signInTab = await screen.findByRole("button", { name: "Sign in", pressed: true });
  expect(signInTab).toBeVisible();
  if (create) {
    await user.click(screen.getByRole("button", { name: "Create account", pressed: false }));
    await user.type(screen.getByRole("textbox", { name: "Team name" }), "Practice Blue");
    expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByText("8 or more characters")).toBeVisible();
  } else {
    expect(screen.queryByRole("textbox", { name: "Team name" })).toBeNull();
    expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
  }
  await user.type(screen.getByLabelText("Email"), coach.email);
  await user.type(screen.getByLabelText("Password"), "practice password{Enter}");
  await waitFor(() => expect(screen.getByRole("heading", { name: "My team" })).toBeVisible());
  expect(screen.getByTestId("path")).toHaveTextContent("/my-team");
  const body = { email: coach.email, password: "practice password" };
  expect(fetchApi).toHaveBeenCalledWith(create ? "/api/auth/create-account" : "/api/auth/sign-in", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(create ? { ...body, team: "Practice Blue" } : body),
  });
  const header = within(screen.getByRole("banner"));
  expect(header.getByText(coach.name)).toBeVisible();
  await user.click(header.getByRole("button", { name: "Sign out" }));
  expect(await screen.findByRole("heading", { name: "Review any pro game." })).toBeVisible();
  expect(screen.getByTestId("path")).toHaveTextContent("/sign-in");
  expect(screen.queryByRole("banner")).toBeNull();
  expect(fetchApi).toHaveBeenCalledWith("/api/auth/sign-out", { method: "POST" });
});

it("redirects a signed-in coach away from sign-in", async () => {
  fetchApi.mockResolvedValueOnce(Response.json(coach));
  openApp("/sign-in");
  await waitFor(() => expect(screen.getByRole("heading", { name: "My team" })).toBeVisible());
  expect(screen.getByTestId("path")).toHaveTextContent("/my-team");
});

it("returns to sign-in when a protected request gets a 401", async () => {
  fetchApi.mockResolvedValueOnce(Response.json(coach)).mockResolvedValueOnce(denied());
  openApp("/my-team");
  expect(await screen.findByRole("heading", { name: "Review any pro game." })).toBeVisible();
  expect(screen.queryByRole("banner")).toBeNull();
  expect(screen.getByTestId("path")).toHaveTextContent("/sign-in");
});

it("announces offline and online changes", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  openApp("/sign-in");
  expect(await screen.findByRole("alert")).toHaveTextContent(offline);
  online.mockReturnValue(true);
  act(() => { window.dispatchEvent(new Event("online")); });
  // The page can start listening a moment after it shows the message, and checks the connection again then.
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  online.mockReturnValue(false);
  act(() => { window.dispatchEvent(new Event("offline")); });
  expect(screen.getByRole("alert")).toHaveTextContent(offline);
});

it.each([[503, offline], [401, "Wrong email or password."]] as const)(
  "disables submission while waiting and shows the service's %s response", async (status, detail) => {
    const user = openApp("/sign-in");
    await user.type(await screen.findByLabelText("Email"), coach.email);
    let resolve!: (response: Response) => void;
    fetchApi.mockReturnValueOnce(new Promise<Response>((done) => { resolve = done; }));
    await user.type(screen.getByLabelText("Password"), "practice password{Enter}");
    expect(screen.getByRole("button", { name: "Signing in..." })).toBeDisabled();
    resolve(Response.json({ detail }, { status }));
    expect(await screen.findByRole("alert")).toHaveTextContent(detail);
    expect(screen.getByTestId("path")).toHaveTextContent("/sign-in");
  },
);

it("explains when the local service itself cannot be reached", async () => {
  fetchApi.mockRejectedValueOnce(new TypeError("connection refused"));
  openApp("/library");
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the local match service.");
});

it("lets an offline coach with a valid session in once the local service starts", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  fetchApi
    .mockRejectedValueOnce(new TypeError("connection refused"))
    .mockRejectedValueOnce(new TypeError("connection refused"))
    .mockResolvedValueOnce(Response.json(coach));
  openApp("/my-team");

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the local match service.");
  expect(screen.getByTestId("path")).toHaveTextContent("/my-team");
  await act(() => vi.advanceTimersByTimeAsync(recheckAfter));
  expect(screen.getByRole("alert")).toHaveTextContent("Could not reach the local match service.");
  await act(() => vi.advanceTimersByTimeAsync(recheckAfter));

  await waitFor(() => expect(screen.getByRole("heading", { name: "My team" })).toBeVisible());
  expect(screen.getByText(coach.name)).toBeVisible();
  expect(screen.getByTestId("path")).toHaveTextContent("/my-team");
  await act(() => vi.advanceTimersByTimeAsync(recheckAfter * 2));
  expect(fetchApi.mock.calls.filter(([url]) => url === "/api/auth/session")).toHaveLength(3);
});

it("shows sign-in without the service message once the service answers that the coach is signed out", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  fetchApi.mockRejectedValueOnce(new TypeError("connection refused"));
  openApp("/library");

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the local match service.");
  await act(() => vi.advanceTimersByTimeAsync(recheckAfter));

  expect(screen.getByTestId("path")).toHaveTextContent("/sign-in");
  expect(screen.getByRole("heading", { name: "Review any pro game." })).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("asks for the email before submitting a password reset", async () => {
  const user = openApp("/sign-in");
  const reset = await screen.findByRole("button", { name: "Forgot password?" });
  await user.click(reset);
  expect(screen.getByRole("alert")).toHaveTextContent("Type your email address first.");
  expect(fetchApi).toHaveBeenCalledTimes(1);
  await user.type(screen.getByLabelText("Email"), coach.email);
  await user.click(reset);
  expect(await screen.findByText(resetMessage)).toBeVisible();
  expect(fetchApi).toHaveBeenCalledWith("/api/auth/forgot-password", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: coach.email }),
  });
});
