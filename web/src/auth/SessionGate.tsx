import { useEffect, useState, type ReactNode } from "react";
import { Navigate, useMatch } from "react-router-dom";
import { AppMark } from "../Header";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { ApiError, getSession, signedOutEvent } from "../api/client";
import { SessionContext, type Coach } from "./session";
import { SignInPage } from "./SignInPage";

// How long to wait before asking the local service about the session again after it could not be reached.
export const recheckAfter = 3000;

export function SessionGate({ children }: { children: ReactNode }) {
  // undefined: not known yet. A failed check leaves it unknown, so a coach with a valid session gets back in
  // once the local service answers, even offline, without reloading.
  const [coach, setCoach] = useState<Coach | null>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const known = coach !== undefined;
  const onSignIn = useMatch("/sign-in");

  useEffect(() => {
    const clear = () => setCoach(null);
    window.addEventListener(signedOutEvent, clear);
    return () => window.removeEventListener(signedOutEvent, clear);
  }, []);

  useEffect(() => {
    if (known) return;
    const controller = new AbortController();
    const check = () => getSession(controller.signal).then(
      (session) => {
        if (controller.signal.aborted) return;
        setError("");
        setCoach(session);
      },
      (cause: Error) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) {
          setError("");
          setCoach(null);
        } else {
          setError(cause.message);
          setAttempt((count) => count + 1);
        }
      },
    );
    const timer = setTimeout(check, attempt ? recheckAfter : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [known, attempt]);

  if (!known && !error) {
    return (
      <div className="sign-in">
        <div className="lg-panel">
          <p className="lg-brand"><AppMark />Team Scouter</p>
          <LoadingPlaceholder variant="rows" label="Checking your session…" />
        </div>
      </div>
    );
  }
  if (coach && onSignIn) return <Navigate to="/my-team" replace />;
  if (coach === null && !onSignIn) return <Navigate to="/sign-in" replace />;
  return (
    <SessionContext.Provider value={{ coach: coach ?? null, setCoach: (next) => { setError(""); setCoach(next); } }}>
      {coach ? children : <SignInPage serviceError={error} />}
    </SessionContext.Provider>
  );
}
