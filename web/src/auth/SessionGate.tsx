import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPath, Navigate, useLocation, useMatch } from "react-router-dom";
import { AppMark } from "../Header";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { ApiError, getSession, personLeft, signedOutEvent } from "../api/client";
import { SessionContext, remembered, rememberCoach, type Coach } from "./session";
import { returnPath, signInPath } from "./returnPath";
import { useSignInElsewhere } from "./signInElsewhere";
import { SignInPage } from "./SignInPage";

// How long to wait before asking the local service about the session again after it could not be reached.
export const recheckAfter = 3000;

export function SessionGate({ children }: { children: ReactNode }) {
  // undefined: not known yet. A failed check leaves it unknown, so a coach with a valid session gets back in
  // once the local service answers, even offline, without reloading.
  const [coach, setCoach] = useState<Coach | null | undefined>(remembered);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [asks, setAsks] = useState(0);
  const [signedOutHere, setSignedOutHere] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const known = coach !== undefined;
  const location = useLocation();
  const onSignIn = useMatch(signInPath);
  useSignInElsewhere(coach, () => {
    // Signed in again from another tab: a later sign-out there keeps this tab's address, as the button here wasn't used.
    setSignedOutHere(false);
    rememberCoach(null);
    setCoach(undefined);
    setAsks((count) => count + 1);
  });

  useEffect(() => {
    const clear = () => {
      rememberCoach(null);
      setCoach(null);
    };
    window.addEventListener(signedOutEvent, clear);
    return () => window.removeEventListener(signedOutEvent, clear);
  }, []);

  useEffect(() => {
    let opened: BroadcastChannel;
    try {
      opened = new BroadcastChannel(signedOutEvent);
    } catch {
      // A tab can still sign out itself and handle expired sessions when the channel is unavailable.
      return;
    }
    channel.current = opened;
    opened.onmessage = () => {
      personLeft();
      rememberCoach(null);
      setCoach(null);
    };
    return () => {
      channel.current = null;
      opened.close();
    };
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
  }, [known, attempt, asks]);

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
  if (coach && onSignIn) return <Navigate to={returnPath(location.state)} replace />;
  if (coach === null && (!onSignIn || (signedOutHere && location.state))) {
    return <Navigate to={signInPath} state={signedOutHere ? null : { returnTo: createPath(location) }} replace />;
  }
  return (
    <SessionContext.Provider value={{ coach: coach ?? null, setCoach: (next) => {
      // Only the button signs out here. An expired session or a sign-out in another tab keeps this tab's address.
      setSignedOutHere(next === null);
      if (next === null) rememberCoach(null);
      if (next === null) channel.current?.postMessage(null);
      setError("");
      setCoach(next);
    } }}>
      {coach ? children : <SignInPage serviceError={error} />}
    </SessionContext.Provider>
  );
}
