import { useEffect, useState, type ReactNode } from "react";
import { Navigate, useMatch } from "react-router-dom";
import { ApiError, getSession, signedOutEvent } from "../api/client";
import { SessionContext, type Coach } from "./session";
import { SignInPage } from "./SignInPage";

export function SessionGate({ children }: { children: ReactNode }) {
  const [coach, setCoach] = useState<Coach | null>();
  const [error, setError] = useState("");
  const onSignIn = useMatch("/sign-in");

  useEffect(() => {
    const controller = new AbortController();
    const clear = () => setCoach(null);
    window.addEventListener(signedOutEvent, clear);
    getSession(controller.signal).then(
      (session) => { if (!controller.signal.aborted) setCoach(session); },
      (cause: Error) => {
        if (controller.signal.aborted) return;
        if (!(cause instanceof ApiError && cause.status === 401)) setError(cause.message);
        setCoach(null);
      },
    );
    return () => {
      controller.abort();
      window.removeEventListener(signedOutEvent, clear);
    };
  }, []);

  if (coach === undefined) return null;
  if (coach && onSignIn) return <Navigate to="/my-team" replace />;
  if (!coach && !onSignIn) return <Navigate to="/sign-in" replace />;
  return (
    <SessionContext.Provider value={{ coach, setCoach: (next) => { setError(""); setCoach(next); } }}>
      {coach ? children : <SignInPage initialError={error} />}
    </SessionContext.Provider>
  );
}
