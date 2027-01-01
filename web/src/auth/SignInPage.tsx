import { useState, useSyncExternalStore, type FormEvent } from "react";
import { AppMark } from "../Header";
import { createAccount, forgotPassword, signIn } from "../api/client";
import { KineticType } from "./KineticType";
import { useSession } from "./session";
import "./sign-in.css";

const offlineMessage = "No internet connection. Signing in needs the internet. Connect and try again.";

function subscribeOnline(update: () => void) {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

// serviceError: why the session check could not reach the local service; SessionGate clears it once it answers.
export function SignInPage({ serviceError }: { serviceError: string }) {
  const { setCoach } = useSession();
  const [creating, setCreating] = useState(false);
  const [team, setTeam] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"submit" | "reset" | null>(null);
  const [message, setMessage] = useState("");
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine);

  function switchTab(create: boolean) {
    if (creating === create) return;
    setCreating(create);
    setPassword("");
    setMessage("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !online) return;
    setMessage("");
    setBusy("submit");
    try {
      const details = { email: email.trim(), password };
      setCoach(creating ? await createAccount({ ...details, team: team.trim() }) : await signIn(details));
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not sign in. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function resetPassword() {
    if (!email.trim()) {
      setMessage("Type your email address first.");
      document.getElementById("lg-email")?.focus();
      return;
    }
    setMessage("");
    setBusy("reset");
    try {
      setMessage((await forgotPassword({ email: email.trim() })).message);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not send the reset link. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const action = creating ? "Create account" : "Sign in";
  const notice = serviceError || (online ? message : offlineMessage);
  return (
    <main className="sign-in">
      <title>{action} | Team Scouter</title>
      <KineticType />
      <section className="lg-panel" aria-labelledby="lg-heading">
        <p className="lg-brand"><AppMark />Team Scouter</p>
        <h1 className="lg-h" id="lg-heading">Review any<br /> pro game.</h1>
        <p className="lg-sub">Find what a team does again and again.</p>
        <div className="lg-tabs">
          {[true, false].map((create) => (
            <button key={String(create)} type="button" className="lg-tab" aria-pressed={create === creating}
              disabled={!!busy} onClick={() => switchTab(create)}>{create ? "Create account" : "Sign in"}</button>
          ))}
          <span className={`lg-bar${creating ? " up" : ""}`} aria-hidden="true" />
        </div>
        <form className="lg-form" onSubmit={submit}>
          <div className={`lg-team${creating ? " on" : ""}`} inert={!creating} aria-hidden={!creating}>
            <div><div className="lg-f">
              <div className="lg-lr"><label htmlFor="lg-team">Team name</label></div>
              <input id="lg-team" className="field lg-in" autoComplete="organization" placeholder="Your team"
                required={creating} disabled={!creating || !!busy} maxLength={80} value={team}
                onChange={(event) => setTeam(event.target.value)} />
            </div></div>
          </div>
          <div className="lg-f">
            <div className="lg-lr"><label htmlFor="lg-email">Email</label></div>
            <input id="lg-email" className="field lg-in" type="email" autoComplete="email" placeholder="you@team.gg"
              required maxLength={254} disabled={!!busy} value={email} onChange={(event) => setEmail(event.target.value)} />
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
              minLength={creating ? 8 : undefined} aria-describedby={creating ? "lg-hint" : undefined}
              autoComplete={creating ? "new-password" : "current-password"} value={password}
              onChange={(event) => setPassword(event.target.value)} />
          </div>
          {notice && <p className="form-notice lg-notice" role="alert">{notice}</p>}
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
