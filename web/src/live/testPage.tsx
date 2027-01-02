import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-500.css";
import "@fontsource/barlow/latin-600.css";
import "@fontsource/barlow-condensed/latin-600.css";
import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource/barlow-semi-condensed/latin-500.css";
import "@fontsource/barlow-semi-condensed/latin-600.css";
import "@fontsource/barlow-semi-condensed/latin-700.css";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { keepWorkInRoom } from "../api/client";
import { App } from "../App";
import { RoomContext, type Room } from "../share/room";
import "../theme.css";

/**
 * The app as it is in a shared game (docs/LIVE_SHARING.md), for the browser checks of the live page: `?path=` is the
 * page to open and `?role=` is `edit` or `view`. The room is invented; the checks play the service.
 */
const query = new URLSearchParams(location.search);
const path = query.get("path") ?? "/library";
const gameId = decodeURIComponent(path.split("/games/")[1] ?? "");
const start: Room = {
  id: "room-1", game_id: gameId, role: query.get("role") === "view" ? "view" : "edit", owner: "Ann", members: [], grant: "invented",
};
keepWorkInRoom(gameId, start.id);

// A page of its own, opened whole by the checks: nothing here is swapped in place while it runs.
// eslint-disable-next-line react-refresh/only-export-components
function SharedApp() {
  const [room, setRoom] = useState<Room | null>(start);
  return (
    <RoomContext value={{ room, canEdit: room?.role !== "view", setRoom }}>
      <MemoryRouter initialEntries={[path]}>
        <App sampleDataLoaded={import.meta.env.VITE_SCOUTER_DEMO === "1"} hosted={import.meta.env.VITE_SCOUTER_HOSTED === "1"} />
      </MemoryRouter>
    </RoomContext>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><SharedApp /></StrictMode>);
