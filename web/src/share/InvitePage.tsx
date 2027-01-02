import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { acceptInvite, ApiError, openInvite, signOut } from "../api/client";
import { KineticType } from "../auth/KineticType";
import { rememberCoach, SessionContext, useSession, type Coach } from "../auth/session";
import { SignInPage } from "../auth/SignInPage";
import { AppMark } from "../Header";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { PageTitle } from "../PageTitle";
import { keepRoom } from "./roomStore";
import "../auth/sign-in.css";

type Details = Awaited<ReturnType<typeof openInvite>>;
type Step =
  | { step: "reading" }
  | { step: "broken" }
  | { step: "failed"; message: string }
  | { step: "ready"; details: Details };

const brokenWords = "This invite no longer works.";
const isGone = (cause: unknown) => cause instanceof ApiError && cause.fromService && cause.status === 404;

/** The invite's token, from after the `#`. It never goes to a server in the address, and leaves the address at once. */
function readToken(hash: string) {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return "";
  }
}

function Panel({ heading, children }: { heading?: ReactNode; children: ReactNode }) {
  return (
    <main className="sign-in">
      <PageTitle>Invite</PageTitle>
      <KineticType />
      <section className="lg-panel" aria-labelledby={heading ? "invite-heading" : undefined}>
        <p className="lg-brand"><AppMark />Team Scouter</p>
        {heading && <h1 className="lg-h" id="invite-heading">{heading}</h1>}
        {children}
      </section>
    </main>
  );
}

const invitedBy = (owner: string) => `${owner || "Someone"} invited you to a game`;

/**
 * `/invite#token`: who invited the person, and one button to join. Signed out, the sign-in form with the invited email,
 * which lets them in once they sign in. It sits in front of the coach's sign-in, so it has its own session check.
 */
export function InvitePage() {
  const session = useSession();
  const navigate = useNavigate();
  const { hash, search } = useLocation();
  // Read once, then taken out of the address bar and the browser's history. It stays in this page's memory only.
  const [token, setToken] = useState(() => readToken(hash));
  const [step, setStep] = useState<Step>(() => token ? { step: "reading" } : { step: "broken" });
  // Another invite opened in the same tab changes only what is after the `#`.
  if (hash && readToken(hash) !== token) {
    setToken(readToken(hash));
    setStep(readToken(hash) ? { step: "reading" } : { step: "broken" });
  }
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState("");
  const [switching, setSwitching] = useState(false);
  // Signing in here is saying yes to the invite, so it needs no second click.
  const [signedInHere, setSignedInHere] = useState(false);
  const accepting = useRef(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (hash) navigate({ pathname: "/invite", search }, { replace: true });
  }, [hash, search, navigate]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    openInvite(token, controller.signal).then(
      (details) => setStep({ step: "ready", details }),
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        setStep(isGone(cause) ? { step: "broken" } : { step: "failed", message: cause instanceof Error ? cause.message : brokenWords });
      },
    );
    return () => controller.abort();
  }, [token, attempt]);

  // Says yes to the invite and opens the game. It says why not when it can't.
  const accept = useCallback(async (coach: Coach): Promise<Step | string | null> => {
    if (accepting.current) return null;
    accepting.current = true;
    try {
      const room = await acceptInvite(token);
      keepRoom(room);
      // The app behind the coach's sign-in starts from this session instead of checking it again.
      rememberCoach(coach);
      navigate(`/library/games/${encodeURIComponent(room.game_id)}?room=${encodeURIComponent(room.id)}`, { replace: true });
      return null;
    } catch (cause) {
      accepting.current = false;
      return isGone(cause) ? { step: "broken" } : cause instanceof Error ? cause.message : "Could not join. Try again.";
    }
  }, [navigate, token]);

  const failed = useCallback((outcome: Step | string | null) => {
    if (outcome === null) return;
    setJoining(false);
    if (typeof outcome === "string") setJoinError(outcome);
    else setStep(outcome);
  }, []);

  function join(coach: Coach) {
    setJoining(true);
    setJoinError("");
    void accept(coach).then(failed);
  }

  const details = step.step === "ready" ? step.details : null;
  const coach = session.coach;
  const matches = Boolean(details && coach && details.email.trim().toLowerCase() === coach.email.trim().toLowerCase());
  // Already in, or just signed in here with the invited email: straight into the game.
  const straightIn = matches && (details?.joined || signedInHere);
  useEffect(() => {
    if (straightIn && coach) void accept(coach).then(failed);
  }, [straightIn, coach, accept, failed]);

  // The sign-in form says yes to the invite when it signs in.
  const signingIn = useMemo(() => ({
    ...session,
    setCoach: (next: Coach | null) => {
      setSignedInHere(next !== null);
      session.setCoach(next);
    },
  }), [session]);

  async function switchAccount() {
    setSwitching(true);
    setJoinError("");
    try {
      await signOut();
      session.setCoach(null);
    } catch (cause) {
      setJoinError(cause instanceof Error ? cause.message : "Could not sign out. Try again.");
    } finally {
      setSwitching(false);
    }
  }

  if (step.step === "failed") {
    // A reload would lose the invite, which has left the address, so the page tries again itself.
    return (
      <Panel>
        <p className="form-notice form-error lg-notice" role="alert">{step.message}</p>
        <button type="button" className="button-main lg-go" onClick={() => {
          setStep({ step: "reading" });
          setAttempt(attempt + 1);
        }}>Try again</button>
      </Panel>
    );
  }
  if (step.step === "broken") {
    return (
      <Panel>
        <h1 className="form-notice form-error lg-notice">{brokenWords}</h1>
        <Link to="/" className="button-main lg-go">Go to Team Scouter</Link>
      </Panel>
    );
  }
  if (!details || session.checking || (straightIn && !joinError)) {
    return (
      <Panel heading={details && invitedBy(details.owner)}>
        <LoadingPlaceholder variant="rows" label={details ? "Joining…" : "Opening the invite…"} />
      </Panel>
    );
  }
  if (!coach) {
    return (
      <SessionContext.Provider value={signingIn}>
        <SignInPage serviceError="" heading={invitedBy(details.owner)} email={details.email} />
      </SessionContext.Provider>
    );
  }
  if (!matches) {
    return (
      <Panel heading={invitedBy(details.owner)}>
        <p className="form-notice invite-note">This invite is for <strong>{details.email}</strong>.</p>
        {joinError && <p className="form-notice form-error lg-notice" role="alert">{joinError}</p>}
        <button type="button" className="button-main lg-go" disabled={switching} onClick={switchAccount}>
          {switching ? "Signing out..." : "Switch account"}
        </button>
      </Panel>
    );
  }
  return (
    <Panel heading={invitedBy(details.owner)}>
      {joinError && <p className="form-notice form-error lg-notice" role="alert">{joinError}</p>}
      <button type="button" className="button-main lg-go" disabled={joining} onClick={() => join(coach)}>
        {joining ? "Joining..." : "Join"}
      </button>
    </Panel>
  );
}
