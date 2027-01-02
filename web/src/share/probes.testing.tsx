import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { getDrawings } from "../api/client";
import { gameId, room } from "./data.testing";
import { useRoom, useWorkCopy } from "./room";
import { useLeaveNotice } from "./roomNotice";
import { useReviewSpot } from "./reviewSpot";

let mounts = 0;

/** Stands in for the review: reads the drawings when it mounts, as the review does, and counts its mounts. */
export function WorkProbe() {
  const [mount] = useState(() => ++mounts);
  const [read, setRead] = useState("reading");
  const [typed, setTyped] = useState("");
  const { room: shown, canEdit, setRoom } = useRoom();
  const copy = useWorkCopy(gameId);
  useReviewSpot(gameId, 7, 42.25);
  useEffect(() => {
    getDrawings(copy).then(() => setRead("read"), (error: Error) => setRead(error.message));
  }, [copy]);
  return (
    <div>
      <p>mount {mount}</p>
      <p>{read}</p>
      <p>room {shown?.id ?? "none"} {canEdit ? "can edit" : "can view"}</p>
      <input aria-label="Typed" value={typed} onChange={(event) => setTyped(event.target.value)} />
      <button type="button" onClick={() => setRoom(room())}>Share as owner</button>
      <button type="button" onClick={() => setRoom(null)}>Take out</button>
      <button type="button" onClick={() => shown && setRoom({
        ...shown, members: shown.members.map((member) => ({ ...member, joined: true, name: member.name ?? "Invented Guest" })),
      })}>Guest joins</button>
      {/* What the owner's other window did, as the service tells this one. */}
      <button type="button" onClick={() => shown && setRoom({
        ...shown,
        members: [
          ...shown.members.map((member) => member.role === "owner" ? member : { ...member, role: "view" as const }),
          { id: "m-new", email: "new@example.test", name: null, role: "edit", joined: false },
        ],
      })}>Other window changes the list</button>
      <button type="button" onClick={() => shown && setRoom({
        ...shown, members: shown.members.filter((member) => member.role === "owner"),
      })}>Other window removes everyone</button>
    </div>
  );
}

export function Library() {
  return <p>Library {useLeaveNotice()}</p>;
}

export function Where() {
  const location = useLocation();
  return <pre aria-label="Where">{JSON.stringify({ path: location.pathname, search: location.search, state: location.state })}</pre>;
}
