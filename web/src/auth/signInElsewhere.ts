import { useEffect, useEffectEvent } from "react";
import { isSomeoneElse, signedInEvent } from "../api/client";
import type { Coach } from "./session";

/**
 * All tabs of a browser share one session. When someone signs in in another tab, a page that still has someone else's
 * work asks the service again who is here, so nothing is shown or sent as the wrong person. So does a page that is
 * signed out, to be signed in again too, and one that was just asking (`coach` is undefined), as its answer can be
 * from before. Asking again sorts out whose work the page holds.
 */
export function useSignInElsewhere(coach: Coach | null | undefined, askAgain: () => void) {
  const signedIn = useEffectEvent((email: unknown) => {
    if (typeof email === "string" && (!coach || isSomeoneElse(email))) askAgain();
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
