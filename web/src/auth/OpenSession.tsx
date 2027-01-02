import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ApiError, getSession, peopleHere, personLeft, signedInEvent, signedOutEvent } from "../api/client";
import { remembered, rememberCoach, SessionContext, type Coach } from "./session";
import { useSignInElsewhere } from "./signInElsewhere";

// Set once someone signs in on the hosted site, so a later visit knows to ask whether the session is still there. The
// session itself is the service's cookie; this only saves a visitor who never signed in a call that would fail.
const signedInHint = "scouter:signed-in";

function hinted() {
  try {
    return window.localStorage.getItem(signedInHint) === "1";
  } catch {
    return false;
  }
}

function hint(signedIn: boolean) {
  try {
    if (signedIn) window.localStorage.setItem(signedInHint, "1");
    else window.localStorage.removeItem(signedInHint);
  } catch {
    // Without storage the next visit starts signed out, as the hosted site did before it had accounts.
  }
}

/**
 * A session that pages can be used without: the hosted site, where anyone can look around and signing in is only for
 * sharing and for little homie, and the invite page, which sits in front of the coach's sign-in. `always` asks the
 * service straight away; otherwise it asks only when this browser signed in before.
 */
export function OpenSession({ always = false, children }: { always?: boolean; children: ReactNode }) {
  // undefined: not known yet.
  const [coach, setCoach] = useState<Coach | null | undefined>(() => remembered() ?? (always || hinted() ? undefined : null));
  const [people, setPeople] = useState(peopleHere);
  const [asks, setAsks] = useState(0);
  const channel = useRef<BroadcastChannel | null>(null);
  useSignInElsewhere(coach, () => {
    rememberCoach(null);
    setCoach(undefined);
    setAsks((count) => count + 1);
  });

  // At once for someone else, so the page they don't belong on is gone before anything more is done as them.
  const arrive = useCallback((found: Coach) => {
    hint(true);
    const show = () => {
      setPeople(peopleHere());
      setCoach(found);
    };
    if (people === peopleHere()) show();
    else flushSync(show);
  }, [people]);

  useEffect(() => {
    if (coach !== undefined) return;
    const controller = new AbortController();
    getSession(controller.signal).then(
      arrive,
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) hint(false);
        setCoach(null);
      },
    );
    return () => controller.abort();
  }, [coach, asks, arrive]);

  useEffect(() => {
    const signedIn = (event: Event) => arrive((event as CustomEvent<Coach>).detail);
    window.addEventListener(signedInEvent, signedIn);
    return () => window.removeEventListener(signedInEvent, signedIn);
  }, [arrive]);

  useEffect(() => {
    const signedOut = () => {
      hint(false);
      rememberCoach(null);
      setCoach(null);
    };
    window.addEventListener(signedOutEvent, signedOut);
    let opened: BroadcastChannel | null = null;
    try {
      opened = new BroadcastChannel(signedOutEvent);
      opened.onmessage = () => {
        personLeft();
        signedOut();
      };
      channel.current = opened;
    } catch {
      // Other tabs then find out on their next call.
    }
    return () => {
      window.removeEventListener(signedOutEvent, signedOut);
      channel.current = null;
      opened?.close();
    };
  }, []);

  const change = useCallback((next: Coach | null) => {
    hint(next !== null);
    if (next === null) {
      rememberCoach(null);
      channel.current?.postMessage(null);
    }
    setCoach(next);
  }, []);

  const session = useMemo(() => ({
    coach: coach ?? null, checking: coach === undefined, setCoach: change, people,
  }), [coach, change, people]);
  return (
    <SessionContext.Provider value={session}>
      {children}
    </SessionContext.Provider>
  );
}
