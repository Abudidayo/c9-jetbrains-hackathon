import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, getSession, personLeft, signedInEvent, signedOutEvent } from "../api/client";
import { remembered, rememberCoach, SessionContext, type Coach } from "./session";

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
  const channel = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    if (coach !== undefined) return;
    const controller = new AbortController();
    getSession(controller.signal).then(
      (found) => {
        hint(true);
        setCoach(found);
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) hint(false);
        setCoach(null);
      },
    );
    return () => controller.abort();
  }, [coach]);

  useEffect(() => {
    const signedIn = (event: Event) => {
      hint(true);
      setCoach((event as CustomEvent<Coach>).detail);
    };
    const signedOut = () => {
      hint(false);
      rememberCoach(null);
      setCoach(null);
    };
    window.addEventListener(signedInEvent, signedIn);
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
      window.removeEventListener(signedInEvent, signedIn);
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

  const session = useMemo(() => ({ coach: coach ?? null, checking: coach === undefined, setCoach: change }), [coach, change]);
  return (
    <SessionContext.Provider value={session}>
      {children}
    </SessionContext.Provider>
  );
}
