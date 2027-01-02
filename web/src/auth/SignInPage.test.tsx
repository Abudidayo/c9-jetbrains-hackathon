import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation, type InitialEntry } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../App";
import { recheckAfter } from "./SessionGate";

const coach = { name: "Invented Coach", email: "coach@example.test" };
const denied = () => Response.json({ detail: "Sign in to use Team Scouter." }, { status: 401 });
const offline = "No internet connection. Connect and try again.";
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
  const { pathname, search, hash } = useLocation();
  return <output data-testid="path">{pathname}{search}{hash}</output>;
}

function openApp(path: InitialEntry) {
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
  const user = openApp("/sign-in");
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

it("keeps the requested address through a password reset and account creation", async () => {
  const user = openApp("/library?team=blue#games");
  await user.type(await screen.findByRole("textbox", { name: "Email" }), coach.email);
  await user.click(screen.getByRole("button", { name: "Forgot password?" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(resetMessage);
  await user.click(screen.getByRole("button", { name: "Create account", pressed: false }));
  await user.type(screen.getByRole("textbox", { name: "Team name" }), "Practice Blue");
  await user.type(screen.getByLabelText("Password"), "practice password{Enter}");
  await waitFor(() => expect(screen.getByTestId("path")).toHaveTextContent("/library?team=blue#games"));
});

it.each([
  "https://example.test/library", "//example.test/library", "/\\example.test/library",
  "/library/..//example.test/library", "/sign-in?again=1", "/library/../%73IGN-IN/",
])("uses My team when the return address is %s", async (returnTo) => {
  fetchApi.mockResolvedValueOnce(Response.json(coach));
  openApp({ pathname: "/sign-in", state: { returnTo } });
  await waitFor(() => expect(screen.getByTestId("path")).toHaveTextContent("/my-team"));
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

it("shows a wrong sign-in in red on both fields, and typing in a field takes its red away", async () => {
  const user = openApp("/sign-in");
  const email = await screen.findByLabelText("Email");
  const password = screen.getByLabelText("Password");
  await user.type(email, coach.email);
  fetchApi.mockResolvedValueOnce(Response.json({ detail: "Wrong email or password." }, { status: 401 }));
  await user.type(password, "practice password{Enter}");

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Wrong email or password.");
  expect(alert).toHaveClass("form-notice", "form-error");
  for (const field of [email, password]) {
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription("Wrong email or password.");
  }
  await user.type(email, "x");
  expect(email).not.toHaveAttribute("aria-invalid");
  expect(password).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByRole("alert")).toHaveTextContent("Wrong email or password.");
});

it("empties a refused password and gives it the keyboard, as Ask does", async () => {
  const user = openApp("/sign-in");
  const email = await screen.findByLabelText("Email");
  const password = screen.getByLabelText("Password");
  await user.type(email, coach.email);
  fetchApi.mockResolvedValueOnce(Response.json({ detail: "Wrong email or password." }, { status: 401 }));
  await user.type(password, "practice password{Enter}");

  expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password.");
  await waitFor(() => expect(password).toHaveFocus());
  expect(password).toHaveValue("");
  expect(email).toHaveValue(coach.email);
  await user.keyboard("right password{Enter}");
  await waitFor(() => expect(screen.getByRole("heading", { name: "My team" })).toBeVisible());
});

it("keeps the password of a new account when the service refuses only its team name, and puts the keyboard there", async () => {
  const user = openApp("/sign-in");
  await user.click(await screen.findByRole("button", { name: "Create account", pressed: false }));
  const team = screen.getByRole("textbox", { name: "Team name" });
  await user.type(team, "Practice Blue");
  await user.type(screen.getByLabelText("Email"), coach.email);
  fetchApi.mockResolvedValueOnce(Response.json({ detail: "Choose another team name." }, { status: 400 }));
  await user.type(screen.getByLabelText("Password"), "practice password{Enter}");

  expect(await screen.findByRole("alert")).toHaveTextContent("Choose another team name.");
  await waitFor(() => expect(team).toHaveFocus());
  expect(screen.getByLabelText("Password")).toHaveValue("practice password");
});

it("marks only the field the service names when an account can't be created", async () => {
  const user = openApp("/sign-in");
  await user.click(await screen.findByRole("button", { name: "Create account", pressed: false }));
  await user.type(screen.getByRole("textbox", { name: "Team name" }), "Practice Blue");
  await user.type(screen.getByLabelText("Email"), coach.email);
  fetchApi.mockResolvedValueOnce(Response.json({ detail: "Choose a stronger password and try again." }, { status: 400 }));
  await user.type(screen.getByLabelText("Password"), "password{Enter}");

  expect(await screen.findByRole("alert")).toHaveClass("form-error");
  expect(screen.getByLabelText("Password")).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByLabelText("Password")).toHaveAccessibleDescription(
    "8 or more characters Choose a stronger password and try again.",
  );
  expect(screen.getByLabelText("Email")).not.toHaveAttribute("aria-invalid");
  expect(screen.getByRole("textbox", { name: "Team name" })).not.toHaveAttribute("aria-invalid");
});

it("marks the email when a reset needs it, and gives the reset note without red", async () => {
  const user = openApp("/sign-in");
  const reset = await screen.findByRole("button", { name: "Forgot password?" });
  await user.click(reset);
  expect(screen.getByRole("alert")).toHaveClass("form-error");
  expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
  await user.type(screen.getByLabelText("Email"), coach.email);
  await user.click(reset);
  const note = await screen.findByText(resetMessage);
  expect(note).toHaveClass("form-notice");
  expect(note).not.toHaveClass("form-error");
  expect(screen.getByLabelText("Email")).not.toHaveAttribute("aria-invalid");
});

it("gives the offline message in red, with no field marked", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  openApp("/sign-in");
  expect(await screen.findByRole("alert")).toHaveClass("form-error");
  expect(screen.getByLabelText("Email")).not.toHaveAttribute("aria-invalid");
  expect(screen.getByLabelText("Password")).not.toHaveAttribute("aria-invalid");
});

it("marks what is empty or badly typed in red before anything is sent", async () => {
  const user = openApp("/sign-in");
  const email = await screen.findByLabelText("Email");
  const password = screen.getByLabelText("Password");
  const sent = () => fetchApi.mock.calls.filter(([url]) => url !== "/api/auth/session");

  await user.click(screen.getAllByRole("button", { name: "Sign in" }).find((button) => button.getAttribute("type") === "submit")!);
  expect(screen.getByRole("alert")).toHaveTextContent("Type your email address and password.");
  expect(screen.getByRole("alert")).toHaveClass("form-error");
  expect(email).toBeInvalid();
  expect(password).toBeInvalid();
  expect(email).toHaveFocus();

  await user.type(email, "nobody");
  expect(email).not.toHaveAttribute("aria-invalid");
  await user.type(password, "x{Enter}");
  expect(screen.getByRole("alert")).toHaveTextContent("Check the email address.");
  expect(email).toHaveAttribute("aria-invalid", "true");
  expect(password).not.toHaveAttribute("aria-invalid");
  expect(sent()).toEqual([]);
});

it("holds a new account to its team name and an 8-character password, in red", async () => {
  const user = openApp("/sign-in");
  await user.click(await screen.findByRole("button", { name: "Create account", pressed: false }));
  await user.type(screen.getByLabelText("Email"), coach.email);
  await user.type(screen.getByLabelText("Password"), "short{Enter}");
  const team = screen.getByRole("textbox", { name: "Team name" });
  expect(screen.getByRole("alert")).toHaveTextContent("Type your team name.");
  expect(team).toHaveAttribute("aria-invalid", "true");
  await user.type(team, "Practice Blue{Enter}");
  expect(screen.getByRole("alert")).toHaveTextContent("The password needs 8 or more characters.");
  expect(screen.getByLabelText("Password")).toHaveAttribute("aria-invalid", "true");
  expect(fetchApi).not.toHaveBeenCalledWith("/api/auth/create-account", expect.anything());
});
