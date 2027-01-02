import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { PageTitle } from "../PageTitle";
import { AppMark } from "../Header";
import { createAccount, forgotPassword, signIn } from "../api/client";
import { KineticType } from "./KineticType";
import { useSession } from "./session";
import { emailFault, refusedFields, signInFaults, type SignInField as Field } from "./signInFaults";
import "./sign-in.css";

const offlineMessage = "No internet connection. Connect and try again.";

// What the page says under the form. A problem is red, and so are the fields it is about, until the coach types in
// them. A plain note, such as that a reset link is on its way, is not.
type Notice = { text: string; error: boolean; fields: Field[] };
const fieldIds: Record<Field, string> = { team: "lg-team", name: "lg-team", email: "lg-email", password: "lg-pw" };
const noNotice: Notice = { text: "", error: false, fields: [] };

function problem(text: string, ...fields: Field[]): Notice {
  return { text, error: true, fields };
}

function subscribeOnline(update: () => void) {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

export function SignInPage({ serviceError, heading, email: invited = "" }: {
  /** Why the session check could not reach the local service; SessionGate clears it once it answers. */
  serviceError: string;
  /** In place of the usual heading, such as who sent an invite. */
  heading?: ReactNode;
  /** The email an invite is for, to start with. Someone invited gives their name, which the others see, not a team. */
  email?: string;
}) {
  const { setCoach } = useSession();
  const [creating, setCreating] = useState(false);
  const who: Field = invited ? "name" : "team";
  const [called, setCalled] = useState("");
  const [email, setEmail] = useState(invited);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"submit" | "reset" | null>(null);
  const [notice, setNotice] = useState(noNotice);
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  // The field to type in again once a refused try is over: the fields are off while it is on its way.
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (busy || !refocus.current) return;
    document.getElementById(refocus.current)?.focus();
    refocus.current = null;
  }, [busy]);

  function switchTab(create: boolean) {
    if (creating === create) return;
    setCreating(create);
    setPassword("");
    setNotice(noNotice);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !online) return;
    const faults = signInFaults({ email, password, ...(creating && { [who]: called }) });
    if (faults) {
      setNotice(problem(faults.text, ...faults.fields));
      document.getElementById(fieldIds[faults.fields[0]])?.focus();
      return;
    }
    setNotice(noNotice);
    setBusy("submit");
    try {
      const details = { email: email.trim(), password };
      setCoach(creating ? await createAccount({ ...details, [who]: called.trim() }) : await signIn(details));
    } catch (cause) {
      const fields = refusedFields(cause);
      setNotice(problem(cause instanceof Error ? cause.message : creating ? "Could not create the account. Try again." : "Could not sign in. Try again.",
        ...fields));
      // As in Ask: a refused password is emptied and takes the keyboard, or the one field at fault does.
      if (!creating || fields.includes("password")) setPassword("");
      refocus.current = fields.length && !fields.includes("password") ? fieldIds[fields[0]] : "lg-pw";
    } finally {
      setBusy(null);
    }
  }

  async function resetPassword() {
    const fault = email.trim() ? emailFault(email.trim()) : "Type your email address first.";
    if (fault) {
      setNotice(problem(fault, "email"));
      document.getElementById("lg-email")?.focus();
      return;
    }
    setNotice(noNotice);
    setBusy("reset");
    try {
      setNotice({ text: (await forgotPassword({ email: email.trim() })).message, error: false, fields: [] });
    } catch (cause) {
      setNotice(problem(cause instanceof Error ? cause.message : "Could not send the reset link. Try again.",
        ...refusedFields(cause)));
    } finally {
      setBusy(null);
    }
  }

  const action = creating ? "Create account" : "Sign in";
  const shown = serviceError ? problem(serviceError) : online ? notice : problem(offlineMessage);
  // Each field at fault is marked and points at the words that say why.
  const fault = (field: Field) => shown.fields.includes(field)
    ? { "aria-invalid": true, "aria-describedby": "lg-notice" } : {};
  // Typing in a field takes its red away; the words stay until the next try.
  function typed(field: Field) {
    if (notice.fields.includes(field)) setNotice({ ...notice, fields: notice.fields.filter((name) => name !== field) });
  }
  return (
    <main className="sign-in">
      <PageTitle>{action}</PageTitle>
      <KineticType />
      <section className="lg-panel" aria-labelledby="lg-heading">
        <p className="lg-brand"><AppMark />Team Scouter</p>
        <h1 className="lg-h" id="lg-heading">{heading ?? <>Review any<br /> pro game.</>}</h1>
        <div className="lg-tabs">
          {[true, false].map((create) => (
            <button key={String(create)} type="button" className="lg-tab" aria-pressed={create === creating}
              disabled={!!busy} onClick={() => switchTab(create)}>{create ? "Create account" : "Sign in"}</button>
          ))}
          <span className={`lg-bar${creating ? " up" : ""}`} aria-hidden="true" />
        </div>
        <form className="lg-form" noValidate onSubmit={submit}>
          <div className={`lg-team${creating ? " on" : ""}`} inert={!creating} aria-hidden={!creating}>
            <div><div className="lg-f">
              <div className="lg-lr"><label htmlFor="lg-team">{invited ? "Your name" : "Team name"}</label></div>
              <input id="lg-team" className="field lg-in"
                autoComplete={invited ? "name" : "organization"} placeholder={invited ? "First and last name" : "Your team"}
                required={creating} disabled={!creating || !!busy} maxLength={80} value={called} {...fault(who)}
                onChange={(event) => { setCalled(event.target.value); typed(who); }} />
            </div></div>
          </div>
          <div className="lg-f">
            <div className="lg-lr"><label htmlFor="lg-email">Email</label></div>
            <input id="lg-email" className="field lg-in" type="email" autoComplete="email" placeholder="you@team.gg"
              required maxLength={254} disabled={!!busy} value={email} {...fault("email")}
              onChange={(event) => { setEmail(event.target.value); typed("email"); }} />
          </div>
          <div className="lg-f">
            <div className="lg-lr">
              <label htmlFor="lg-pw">Password</label>
              {creating ? <span className="lg-aside" id="lg-hint">8 or more characters</span> :
                <button type="button" className="text-link lg-link" disabled={!!busy || !online} onClick={resetPassword}>
                  {busy === "reset" ? "Sending link..." : "Forgot password?"}
                </button>}
            </div>
            <input id="lg-pw" className="field lg-in" type="password" required disabled={!!busy}
              minLength={creating ? 8 : undefined} autoComplete={creating ? "new-password" : "current-password"}
              value={password} {...fault("password")}
              aria-describedby={[creating && "lg-hint", shown.fields.includes("password") && "lg-notice"]
                .filter(Boolean).join(" ") || undefined}
              onChange={(event) => { setPassword(event.target.value); typed("password"); }} />
          </div>
          {shown.text && (
            <p id="lg-notice" className={`form-notice lg-notice${shown.error ? " form-error" : ""}`} role="alert">
              {shown.text}
            </p>
          )}
          <button type="submit" className="button-main lg-go" disabled={!!busy || !online}>
            {busy === "submit" ? (creating ? "Creating account..." : "Signing in...") : action}
            <svg width="16" height="12" viewBox="0 0 16 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true">
              <path d="M1 6h12M9 1.5 13.5 6 9 10.5" />
            </svg>
          </button>
        </form>
      </section>
    </main>
  );
}
