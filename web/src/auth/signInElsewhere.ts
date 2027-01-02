import { useEffect, useEffectEvent } from "react";
import { signedInEvent } from "../api/client";
import type { Coach } from "./session";

/**
 * All tabs of a browser share one session. When someone signs in in another tab, a page that still shows someone else
 * asks the service again who is here, so nothing is shown or sent as the wrong person.
 */
export function useSignInElsewhere(coach: Coach | null | undefined, askAgain: () => void) {
  const signedIn = useEffectEvent((email: unknown) => {
    if (coach && typeof email === "string" && email.toLowerCase() !== coach.email.toLowerCase()) askAgain();
  });
  useEffect(() => {
    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel(signedInEvent);
    } catch {
      return;
    }
    const tell = (event: Event) => channel.postMessage((event as CustomEvent<Coach>).detail.email);
    window.addEventListener(signedInEvent, tell);
    channel.onmessage = ({ data }) => signedIn(data);
    return () => {
      window.removeEventListener(signedInEvent, tell);
      channel.close();
    };
  }, []);
}
