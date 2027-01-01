import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { signIn } from "../../api/client";

/** Signs a judge in on the hosted sample site, in the place of the question that needs it. */
export function AskSignIn({ refused = "", signedIn }: {
  /** Why the login that asked can't, when there was one. */
  refused?: string;
  /** Told once the judge is signed in, unless the form has gone by then. */
  signedIn: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(refused);
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const shown = useRef(false);

  /** The judge can be typing the next question meanwhile, which isn't cut off. */
  const focusOn = useCallback((field: HTMLInputElement | null) => {
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && active.value && !form.current?.contains(active)) return;
    field?.focus();
  }, []);

  // The message makes the form longer, and in a short window its button is the part that is left out of sight.
  useEffect(() => {
    // Not returned: newer browsers give a promise back, which React would take for the effect's clean-up.
    form.current?.lastElementChild?.scrollIntoView?.({ block: "nearest" });
  }, [message]);
  useEffect(() => {
    shown.current = true;
    focusOn(emailField.current);
    return () => { shown.current = false; };
  }, [focusOn]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setMessage("");
    setBusy(true);
    try {
      await signIn({ email: email.trim(), password });
      if (shown.current) signedIn();
    } catch (cause) {
      if (!shown.current) return;
      setMessage(cause instanceof Error ? cause.message : "Could not sign in. Try again.");
      setPassword("");
      setBusy(false);
      focusOn(passwordField.current);
    }
  }

  return (
    <form ref={form} className="ask-sign-in" aria-labelledby={`${id}-title`} onSubmit={submit}>
      <p id={`${id}-title`}>Sign in to ask little homie</p>
      <label htmlFor={`${id}-email`}>Email</label>
      <input ref={emailField} id={`${id}-email`} type="email" autoComplete="email" required maxLength={254}
        readOnly={busy} value={email} onChange={event => setEmail(event.target.value)} />
      <label htmlFor={`${id}-password`}>Password</label>
      <input ref={passwordField} id={`${id}-password`} type="password" autoComplete="current-password" required
        readOnly={busy} value={password} onChange={event => setPassword(event.target.value)} />
      {message && <p role="alert" className="form-notice form-error">{message}</p>}
      <button type="submit" className="ask-sign-in-go" disabled={busy}>{busy ? "Signing in..." : "Sign in"}</button>
    </form>
  );
}
