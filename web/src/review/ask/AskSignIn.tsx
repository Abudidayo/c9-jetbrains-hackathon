import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { signIn } from "../../api/client";
import { refusedFields, signInFaults, type SignInField } from "../../auth/signInFaults";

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
  // The fields the message is about, red until the judge types in them.
  const [faulty, setFaulty] = useState<SignInField[]>([]);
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
    const faults = signInFaults({ email, password });
    setFaulty(faults?.fields ?? []);
    setMessage(faults?.text ?? "");
    if (faults) {
      (faults.fields[0] === "email" ? emailField : passwordField).current?.focus();
      return;
    }
    setBusy(true);
    try {
      await signIn({ email: email.trim(), password });
      if (shown.current) signedIn();
    } catch (cause) {
      if (!shown.current) return;
      setMessage(cause instanceof Error ? cause.message : "Could not sign in. Try again.");
      const fields = refusedFields(cause);
      setFaulty(fields);
      setPassword("");
      setBusy(false);
      focusOn((fields.length === 1 && fields[0] === "email" ? emailField : passwordField).current);
    }
  }

  const fault = (field: SignInField) => faulty.includes(field)
    ? { "aria-invalid": true, "aria-describedby": `${id}-message` } : {};
  const typed = (field: SignInField) => setFaulty(fields => fields.filter(name => name !== field));
  return (
    <form ref={form} className="ask-sign-in" aria-labelledby={`${id}-title`} noValidate onSubmit={submit}>
      <p id={`${id}-title`}>Sign in to ask little homie</p>
      <label htmlFor={`${id}-email`}>Email</label>
      <input ref={emailField} id={`${id}-email`} className="field" type="email" autoComplete="email" required maxLength={254}
        readOnly={busy} value={email} {...fault("email")}
        onChange={event => { setEmail(event.target.value); typed("email"); }} />
      <label htmlFor={`${id}-password`}>Password</label>
      <input ref={passwordField} id={`${id}-password`} className="field" type="password" autoComplete="current-password"
        required readOnly={busy} value={password} {...fault("password")}
        onChange={event => { setPassword(event.target.value); typed("password"); }} />
      {message && <p id={`${id}-message`} role="alert" className="form-notice form-error">{message}</p>}
      <button type="submit" className="button-main ask-sign-in-go" disabled={busy}>{busy ? "Signing in..." : "Sign in"}</button>
    </form>
  );
}
