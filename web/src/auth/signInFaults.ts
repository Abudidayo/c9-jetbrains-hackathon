import { ApiError } from "../api/client";

export type SignInField = "team" | "name" | "email" | "password";

interface SignInDetails {
  email: string;
  password: string;
  /** Only when creating an account, which also holds the password to its shortest length. */
  team?: string;
  /** In place of the team, for someone invited to a game. */
  name?: string;
}

const fieldNames: Record<SignInField, string> = {
  team: "team name", name: "name", email: "email address", password: "password",
};

/**
 * What is wrong with an email address, or null. The rule is the service's own (`EMAIL_PATTERN` in
 * service/scouter/auth.py), which takes no letters with accents or from other alphabets, so the one in the way is named.
 */
export function emailFault(email: string) {
  if (/^[!-?A-~]+@[!-?A-~]+\.[!-?A-~]+$/.test(email)) return null;
  const odd = Array.from(email).find((letter) => letter > "~");
  return odd ? `An email address here can't have "${odd}" in it.` : "Check the email address.";
}

/** The fields the service's answer is about. A wrong sign-in can't say which of the two was wrong. */
export function refusedFields(cause: unknown): SignInField[] {
  if (!(cause instanceof ApiError)) return [];
  if (cause.status === 401) return ["email", "password"];
  if (cause.status !== 400 && cause.status !== 422) return [];
  const text = cause.message.toLowerCase();
  if (text.includes("password") && !text.includes("resetting")) return ["password"];
  if (text.includes("team")) return ["team"];
  if (text.includes("a name")) return ["name"];
  return ["email"];
}

/**
 * What is wrong with the details before they are sent, in the page's own red words rather than the browser's grey
 * bubble, and the fields to mark. Null when they can be sent.
 */
export function signInFaults({ email, password, team, name }: SignInDetails): { text: string; fields: SignInField[] } | null {
  const empty: SignInField[] = [];
  if (team !== undefined && !team.trim()) empty.push("team");
  if (name !== undefined && !name.trim()) empty.push("name");
  if (!email.trim()) empty.push("email");
  if (!password) empty.push("password");
  if (empty.length) {
    const names = empty.map((field) => fieldNames[field]);
    const last = names.pop();
    return { text: `Type your ${names.length ? `${names.join(", ")} and ${last}` : last}.`, fields: empty };
  }
  const fault = emailFault(email.trim());
  if (fault) return { text: fault, fields: ["email"] };
  if ((team ?? name) !== undefined && password.length < 8) return { text: "The password needs 8 or more characters.", fields: ["password"] };
  return null;
}
