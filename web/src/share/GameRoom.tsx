import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { ApiError, closeRoomWork, isHosted, keepOwnWorkIn, listRooms, openRoomWork, takeRoomWorkHome } from "../api/client";
import { SessionContext } from "../auth/session";
import { signInPath } from "../auth/returnPath";
import { GameListError } from "../games/MoreOnScroll";
import { HeaderPeopleSlot } from "../headerSlot";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { CopyContext, RoomContext, type Room, type RoomState } from "./room";
import { leaveWithNotice } from "./roomNotice";
import { forgetRoom, isKept, keepRoom, keptRooms, onRoomLost, onRoomRefused, onRoomRestored, restoreKept } from "./roomStore";
import { ShareButton } from "./ShareButton";
import { addTabWork } from "./tabWork";

/** Whether the room is known yet, and which copy of the game's work the review shows. */
const Placement = createContext<{ ready: boolean; copy: string; gameId: string }>({ ready: true, copy: "own", gameId: "" });

const lostWords = "That game is no longer shared with you.";

// The person's own work and their own shared game are one copy, so sharing never reloads the review. Someone else's
// shared game is another copy.
const copyOf = (room: Room | null) => (room && room.role !== "owner" ? room.id : "own");

/** Which shared game the review is in: the one the address names, else the game's own (docs/LIVE_SHARING.md). */
function pickRoom(rooms: Room[], gameId: string) {
  // On the coach's own service a game has one shared copy, whoever shared it. On the hosted site each person who
  // shares a sample game has their own.
  return rooms.find((room) => room.game_id === gameId && (!isHosted() || room.role === "owner")) ?? null;
}

// On the hosted site a game shared before a restart is missing from the list until this tab opens it again.
const kept = (id: string | undefined) => (id && isHosted() && isKept(id) ? restoreKept(id) : Promise.resolve(null));

/**
 * The person's own share of the game, if they have one. What they wrote and drew in the tab outside it, as while signed
 * out, goes into it before the review shows it.
 */
async function findOwnRoom(gameId: string, signal: AbortSignal) {
  const rooms = await listRooms(signal);
  if (signal.aborted) return null;
  rooms.forEach(keepRoom);
  const room = pickRoom(rooms, gameId) ?? await kept(pickRoom(keptRooms(), gameId)?.id);
  if (!signal.aborted && room?.role === "owner" && isHosted()) await addTabWork(gameId, room.id);
  return room;
}

/**
 * Puts the open game in its shared room, if it has one, before its evaluation and drawings are first read. With
 * nobody signed in, as on the hosted site at first, the game is the person's alone and nothing is asked.
 */
export function GameRoom({ gameId, children }: { gameId: string; children: ReactNode }) {
  const session = useContext(SessionContext);
  const coach = session?.coach ?? null;
  const checking = session?.checking ?? false;
  const navigate = useNavigate();
  const location = useLocation();
  // Read once: the address names the room the review opens in.
  const [named] = useState(() => new URLSearchParams(location.search).get("room"));
  const [from] = useState(() => `${location.pathname}${location.search}`);
  const [state, setState] = useState<{ ready: boolean; room: Room | null }>({ ready: false, room: null });
  const current = useRef<Room | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Whether the person here was asked for their shared games since they signed in.
  const looked = useRef(false);

  const place = useCallback((room: Room | null) => {
    current.current = room;
    // The person's own work goes to their own shared game. Someone else's is a copy of its own (`copyOf`).
    keepOwnWorkIn(gameId, room?.role === "owner" ? room.id : null);
    if (room && room.role !== "owner") openRoomWork(room.id);
    if (room) keepRoom(room);
    setState({ ready: true, room });
  }, [gameId]);

  const leave = useCallback(() => {
    const room = current.current;
    if (room) forgetRoom(room.id);
    current.current = null;
    keepOwnWorkIn(gameId, null);
    // Before the review closes, so what it sends as it goes can't land anywhere else.
    if (room && room.role !== "owner") closeRoomWork(gameId, room.id);
    leaveWithNotice(lostWords);
    navigate("/library");
  }, [gameId, navigate]);

  useEffect(() => {
    if (state.ready || checking || problem) return;
    if (!coach) {
      // Only the hosted site gets here signed out: a shared game needs signing in first.
      if (named) navigate(signInPath, { replace: true, state: { returnTo: from } });
      return;
    }
    const controller = new AbortController();
    (async () => {
      let room: Room | null;
      if (named) {
        const rooms = await listRooms(controller.signal);
        if (controller.signal.aborted) return;
        rooms.forEach(keepRoom);
        room = rooms.find(({ id }) => id === named) ?? await kept(named);
        if (controller.signal.aborted) return;
        if (!room || room.game_id !== gameId) return leave();
        if (room.role === "owner" && isHosted()) await addTabWork(gameId, room.id);
      } else room = await findOwnRoom(gameId, controller.signal);
      if (controller.signal.aborted) return;
      looked.current = true;
      place(room);
    })().catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      // Unnamed local games use the same saved work with or without a room. On the hosted site someone whose session
      // ended goes on alone, as anyone signed out does.
      if (!named && (!isHosted() || (cause instanceof ApiError && cause.status === 401))) return place(null);
      // A failed lookup says nothing about whether the person is still in the game.
      setProblem(cause instanceof Error ? cause.message : "Could not open the shared game.");
    });
    return () => controller.abort();
  }, [state.ready, problem, checking, coach, named, from, gameId, navigate, place, leave]);

  useEffect(() => {
    current.current = state.room;
  }, [state.room]);

  // Signed in on the open game, as at little homie's own sign-in: it goes on in the person's shared game of it, if they
  // have one, and the review stays as it is, as when they share it here. When this fails, Share finds it.
  const alone = state.ready && state.room === null;
  useEffect(() => {
    if (!coach) looked.current = false;
    if (!alone || !coach || checking || looked.current || !isHosted()) return;
    const controller = new AbortController();
    findOwnRoom(gameId, controller.signal).then((room) => {
      if (controller.signal.aborted || current.current) return;
      looked.current = true;
      if (room) place(room);
    }, () => undefined);
    return () => controller.abort();
  }, [alone, coach, checking, gameId, place]);
  useEffect(() => onRoomLost((roomId) => {
    if (current.current?.id === roomId) leave();
  }), [leave]);
  useEffect(() => onRoomRestored((room) => {
    if (current.current?.id === room.id) place(room);
  }), [place]);
  // A save refused in someone else's game: changed to Can view, as the live connection would have said had it been up.
  const askingAccess = useRef(false);
  useEffect(() => onRoomRefused((roomId) => {
    const room = current.current;
    if (room?.id !== roomId || room.role === "owner" || askingAccess.current) return;
    askingAccess.current = true;
    listRooms().then((rooms) => {
      const now = rooms.find(({ id }) => id === roomId);
      const still = current.current;
      if (now && still?.id === roomId && now.role !== still.role) place({ ...still, role: now.role });
    }, () => undefined).finally(() => { askingAccess.current = false; });
  }), [place]);

  const setRoom = useCallback((next: Room | null) => {
    const before = current.current;
    if (next === null && before && before.role !== "owner") return leave();
    if (next === null && before) {
      forgetRoom(before.id);
      takeRoomWorkHome(gameId, before.id);
    }
    place(next);
  }, [gameId, leave, place]);

  // Signed out while in a shared game. Someone else's is left for the Library; the person's own carries on as theirs
  // alone, in the tab.
  const signedOut = state.ready && state.room !== null && !coach && !checking;
  useEffect(() => {
    const room = current.current;
    if (!signedOut || !room || room.role === "owner") return;
    current.current = null;
    closeRoomWork(gameId, room.id);
    navigate("/library");
  }, [signedOut, gameId, navigate]);
  if (signedOut && state.room?.role === "owner") {
    takeRoomWorkHome(gameId, state.room.id);
    keepOwnWorkIn(gameId, null);
    setState({ ready: true, room: null });
  }

  // Nobody signed in: the game is the person's own, straight away. Its work is read where it always was, whatever an
  // earlier visit to a shared copy left.
  if (!state.ready && !coach && !checking && !named) {
    keepOwnWorkIn(gameId, null);
    setState({ ready: true, room: null });
  }

  const value = useMemo<RoomState>(() => ({
    room: state.room, canEdit: state.room ? state.room.role !== "view" : true, setRoom,
  }), [state.room, setRoom]);
  const placement = useMemo(() => ({ ready: state.ready, copy: copyOf(state.room), gameId }), [state.ready, state.room, gameId]);
  if (problem) return <GameListError message={problem} onRetry={() => setProblem(null)} />;
  return (
    <RoomContext value={value}>
      <Placement value={placement}>
        <CopyContext value={placement.copy === "own" ? null : placement.copy}>{children}</CopyContext>
      </Placement>
    </RoomContext>
  );
}

/**
 * Shows the review once its room is known, keyed by the copy of the work it shows, and its Share button in the top
 * bar. `children` gets the copy, to key the review by.
 */
export function InRoom({ children }: { children: (copy: string) => ReactNode }) {
  const { ready, copy, gameId } = useContext(Placement);
  const { room } = useContext(RoomContext);
  const slot = useContext(HeaderPeopleSlot);
  if (!ready) return <LoadingPlaceholder label="Loading game..." variant="review" />;
  return (
    <>
      {children(copy)}
      {/* Only the owner invites people, and anyone can share a game nobody has shared yet. */}
      {slot && gameId && (!room || room.role === "owner") && createPortal(<ShareButton gameId={gameId} />, slot)}
    </>
  );
}
