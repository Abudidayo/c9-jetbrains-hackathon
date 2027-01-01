export type SignInField = "team" | "email" | "password";

interface SignInDetails {
  email: string;
  password: string;
  /** Only when creating an account, which also holds the password to its shortest length. */
  team?: string;
}

const fieldNames: Record<SignInField, string> = { team: "team name", email: "email address", password: "password" };

/**
 * What is wrong with the details before they are sent, in the page's own red words rather than the browser's grey
 * bubble, and the fields to mark. Null when they can be sent.
 */
export function signInFaults({ email, password, team }: SignInDetails): { text: string; fields: SignInField[] } | null {
  const empty: SignInField[] = [];
  if (team !== undefined && !team.trim()) empty.push("team");
  if (!email.trim()) empty.push("email");
  if (!password) empty.push("password");
  if (empty.length) {
    const names = empty.map((field) => fieldNames[field]);
    const last = names.pop();
    return { text: `Type your ${names.length ? `${names.join(", ")} and ${last}` : last}.`, fields: empty };
  }
  // The browser's own rule for an email field, roughly: something on both sides of one @, and no spaces.
  if (!/^[^\s@]+@[^\s@]+$/.test(email.trim())) return { text: "Check the email address.", fields: ["email"] };
  if (team !== undefined && password.length < 8) return { text: "The password needs 8 or more characters.", fields: ["password"] };
  return null;
}
