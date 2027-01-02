import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskSignIn } from "./AskSignIn";

const judge = { email: "judge@example.test", password: "invented password" };
const wrong = () => Response.json({ detail: "Wrong email or password." }, { status: 401 });

beforeEach(() => vi.stubEnv("VITE_SCOUTER_HOSTED", "1"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function open(reply: () => Response | Promise<Response>, refused?: string) {
  const service = vi.fn<typeof fetch>(() => Promise.resolve(reply()));
  vi.stubGlobal("fetch", service);
  const signedIn = vi.fn();
  const form = render(<AskSignIn refused={refused} signedIn={signedIn} />);
  return { user: userEvent.setup(), service, signedIn, form };
}

it("starts at the email field, and signs in by keyboard alone", async () => {
  const { user, service, signedIn } = open(() => Response.json({ name: "Judge", email: judge.email }));
  const email = screen.getByLabelText("Email");
  expect(email).toHaveFocus();
  expect(email).toHaveAttribute("autocomplete", "email");
  expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
  expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
  await user.keyboard(`${judge.email}{Tab}${judge.password}{Enter}`);
  await waitFor(() => expect(signedIn).toHaveBeenCalledOnce());
  // The password goes in the request's body only.
  expect(service).toHaveBeenCalledExactlyOnceWith("/api/auth/sign-in",
    expect.objectContaining({ method: "POST", body: JSON.stringify(judge) }));
});

it("says why signing in failed, keeps the email and waits for the password again", async () => {
  const { user, signedIn } = open(wrong);
  await user.keyboard(`${judge.email}{Tab}wrong{Enter}`);
  expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password.");
  expect(screen.getByLabelText("Email")).toHaveValue(judge.email);
  expect(screen.getByLabelText("Password")).toHaveValue("");
  expect(screen.getByLabelText("Password")).toHaveFocus();
  expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  expect(signedIn).not.toHaveBeenCalled();
});

it("marks the email, not the password, when the email is what was refused", async () => {
  const { user } = open(() => Response.json({ detail: "Enter a valid email address." }, { status: 422 }));
  await user.keyboard(`${judge.email}{Tab}${judge.password}{Enter}`);
  expect(await screen.findByRole("alert")).toHaveTextContent("Enter a valid email address.");
  expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByLabelText("Email")).toHaveFocus();
  expect(screen.getByLabelText("Password")).not.toHaveAttribute("aria-invalid");
});

it("says why the login that asked can't, until another one is tried", async () => {
  const { user } = open(() => new Promise(() => {}), "This login can't ask little homie.");
  expect(screen.getByRole("alert")).toHaveTextContent("This login can't ask little homie.");
  await user.keyboard(`${judge.email}{Tab}${judge.password}{Enter}`);
  expect(screen.getByRole("button", { name: "Signing in..." })).toBeDisabled();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("asks nothing when the form has gone before the sign-in is done", async () => {
  let give!: (response: Response) => void;
  const { user, signedIn, form } = open(() => new Promise(resolve => { give = resolve; }));
  await user.keyboard(`${judge.email}{Tab}${judge.password}{Enter}`);
  form.unmount();
  give(Response.json({ name: "Judge", email: judge.email }));
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(signedIn).not.toHaveBeenCalled();
});

it("marks both fields in red after a wrong sign-in, and takes a field's red away as it is typed in", async () => {
  const { user } = open(wrong);
  await user.keyboard(`${judge.email}{Tab}wrong{Enter}`);
  const alert = await screen.findByRole("alert");
  const [email, password] = [screen.getByLabelText("Email"), screen.getByLabelText("Password")];
  for (const field of [email, password]) {
    expect(field).toHaveClass("field");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAttribute("aria-describedby", alert.id);
  }
  await user.type(password, "a");
  expect(password).not.toHaveAttribute("aria-invalid");
  expect(email).toHaveAttribute("aria-invalid", "true");
});

it("says what is empty itself, without asking the service", async () => {
  const { user, service } = open(wrong);
  await user.keyboard("{Enter}");
  expect(screen.getByRole("alert")).toHaveTextContent("Type your email address and password.");
  expect(screen.getByLabelText("Email")).toHaveFocus();
  expect(service).not.toHaveBeenCalled();
});
