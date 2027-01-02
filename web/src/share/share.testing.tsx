import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { OpenSession } from "../auth/OpenSession";
import { SessionContext, type Coach } from "../auth/session";
import { HeaderPeopleSlot } from "../headerSlot";
import { coach, gameId } from "./data.testing";
import { GameRoom, InRoom } from "./GameRoom";
import { Library, Where, WorkProbe } from "./probes.testing";

/** Opens the stand-in review in its room, with the header's slot for Share, signed in as `signedIn` or in an open session. */
export function openGame({ entry = `/library/games/${gameId}`, signedIn = coach as Coach | null | "open", extra }: {
  entry?: string | { pathname: string; search?: string; state?: unknown }; signedIn?: Coach | null | "open"; extra?: ReactNode;
} = {}) {
  const slot = document.createElement("div");
  document.body.append(slot);
  const session = (children: ReactNode) => signedIn === "open" ? <OpenSession>{children}</OpenSession> : (
    <SessionContext.Provider value={{ coach: signedIn, setCoach: () => {} }}>{children}</SessionContext.Provider>
  );
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[entry]}>
      {session(
        <HeaderPeopleSlot value={slot}>
          <Routes>
            <Route path="/library/games/:id" element={(
              <GameRoom gameId={gameId}><InRoom>{(copy) => <WorkProbe key={copy} />}</InRoom></GameRoom>
            )} />
            <Route path="/library" element={<Library />} />
            <Route path="/sign-in" element={<Where />} />
          </Routes>
          {extra}
        </HeaderPeopleSlot>,
      )}
    </MemoryRouter>,
  );
  return { slot, user };
}
