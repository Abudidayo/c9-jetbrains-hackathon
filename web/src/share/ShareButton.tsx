import { useContext, useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { changeMember, inviteMember, isHosted, removeMember, shareGame } from "../api/client";
import type { components } from "../api/schema";
import { SessionContext, type Coach } from "../auth/session";
import { signInPath } from "../auth/returnPath";
import { emailFault } from "../auth/signInFaults";
import { Icon } from "../games/Icon";
import { Popover } from "../review/Popover";
import { useRoom, type Room } from "./room";
import { reviewAddress } from "./reviewSpot";
import { addTabWork } from "./tabWork";
import "./share.css";

type Member = components["schemas"]["Member"];
type GivenRole = components["schemas"]["GivenRole"];
/** Someone on the list. An invite on its way has no ID from the service yet. */
type Person = Member & { waiting?: boolean };

const roles: [GivenRole, string][] = [["edit", "Can edit"], ["view", "Can view"]];

// The invite links made in this tab, by person, so the owner can copy one again without sending it again. Memory only.
const links = new Map<string, string>();

/** The coach's own computer: the link opens only there, so the owner is told. */
function opensHereOnly(link: string) {
  try {
    const host = new URL(link).hostname;
    return host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]" || host === "0.0.0.0";
  } catch {
    return false;
  }
}

const copiedWords = (link: string) => opensHereOnly(link) ? "Invite link copied. It opens on this computer only" : "Invite link copied";
const problem = (cause: unknown, fallback: string) => cause instanceof Error && cause.message ? cause.message : fallback;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function ShareIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.5 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM1.5 13.5c.4-2.3 2.4-4 5-4s4.6 1.7 5 4M12.5 5v5M10 7.5h5" />
    </svg>
  );
}

function LinkIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.8.8M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.3 9a2.6 2.6 0 0 0 3.7 3.7l.8-.8" />
    </svg>
  );
}

/** The Share button at the right of the top bar, on an open game. Signed out, it goes to the sign-in page first. */
export function ShareButton({ gameId }: { gameId: string }) {
  const session = useContext(SessionContext);
  const membership = useMembership();
  const coach = session?.coach ?? null;
  const location = useLocation();
  const navigate = useNavigate();
  const button = useRef<HTMLButtonElement>(null);
  // Back from signing in to share: the pop-up opens where the person left off.
  const back = (location.state as { share?: unknown } | null)?.share === true;
  const [open, setOpen] = useState(() => back && coach !== null);
  // The history keeps no note to open it again, so a reload or Back doesn't.
  useEffect(() => {
    if (!back || !coach) return;
    const rest = { ...location.state as Record<string, unknown> };
    delete rest.share;
    navigate({ pathname: location.pathname, search: location.search }, {
      replace: true, state: Object.keys(rest).length ? rest : null,
    });
  }, [back, coach, location, navigate]);

  function click() {
    if (coach) return setOpen(!open);
    if (session?.checking) return;
    navigate(signInPath, {
      state: {
        returnTo: reviewAddress(gameId, location.pathname, location.search),
        returnState: { ...(location.state as object | null), share: true },
      },
    });
  }

  return (
    <>
      <button ref={button} type="button" className="share-button" aria-haspopup="dialog" aria-expanded={open && coach !== null}
        onClick={click}>
        <ShareIcon />
        <span className="share-button-word">Share</span>
      </button>
      {open && coach && (
        <SharePopover membership={membership} anchor={button} gameId={gameId} coach={coach} close={(refocus) => {
          setOpen(false);
          if (refocus) button.current?.focus();
        }} />
      )}
    </>
  );
}

// Keep the order of changes across closing and reopening Share. A reply confirms only the
// person it changed. Its copy of the rest of the list may already be out of date.
function useMembership() {
  const { room, setRoom } = useRoom();
  const latest = useRef(room);
  useEffect(() => { latest.current = room; }, [room]);
  const changes = useRef(new Map<string, { sent: number; confirmed: number }>());

  function begin(email: string) {
    const key = email.toLowerCase();
    const order = changes.current.get(key) ?? { sent: 0, confirmed: 0 };
    changes.current.set(key, order);
    const sent = ++order.sent;
    return {
      current: () => sent === order.sent,
      confirm(member: Member | null) {
        const shared = latest.current;
        if (!shared || sent < order.confirmed) return false;
        order.confirmed = sent;
        const members = [...shared.members];
        const index = members.findIndex(other => same(other.email, email));
        if (index >= 0 && member) members[index] = member;
        else if (index >= 0) members.splice(index, 1);
        else if (member) members.push(member);
        latest.current = { ...shared, members };
        setRoom(latest.current);
        return true;
      },
    };
  }

  return { room, latest, setRoom, begin };
}

function SharePopover({ anchor, gameId, coach, close, membership }: {
  anchor: RefObject<HTMLButtonElement | null>; gameId: string; coach: Coach; close: (refocus: boolean) => void;
  membership: ReturnType<typeof useMembership>;
}) {
  const { room, latest, setRoom, begin } = membership;
  // Sharing starts with the first invite. Two invites sent quickly share the game once.
  const sharing = useRef<Promise<Room> | null>(null);
  // The list is the room's, kept up by the service also when the owner changes it in another tab. On top of it, what
  // this pop-up is doing shows at once until the service answers: invites on their way, access being changed, people
  // being removed.
  const [waiting, setWaiting] = useState<Person[]>([]);
  const [changing, setChanging] = useState<ReadonlyMap<string, GivenRole>>(new Map());
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const [email, setEmail] = useState("");
  // Null until the owner picks: Can edit for someone new, and the access they have for someone already on the list.
  const [picked, setPicked] = useState<GivenRole | null>(null);
  const [fieldError, setFieldError] = useState("");
  const [rowError, setRowError] = useState<{ email: string; text: string; access?: boolean } | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean; link?: string } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  // The pop-up takes the focus when it opens; the email field is where the person starts.
  useEffect(() => {
    const moveIn = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target === field.current?.closest("[role='dialog']")) field.current?.focus();
    };
    document.addEventListener("focusin", moveIn);
    return () => document.removeEventListener("focusin", moveIn);
  }, []);

  const members = room?.members.filter((member) => member.role !== "owner") ?? [];
  const listed: Person[] = [
    ...members.filter((member) => !removing.has(member.id))
      .map((member) => changing.has(member.id) ? { ...member, role: changing.get(member.id)! } : member),
    ...waiting.filter((person) => !members.some((member) => same(member.email, person.email))),
  ];
  const withChange = (id: string, role: GivenRole | null) => setChanging((now) => {
    const next = new Map(now);
    if (role === null) next.delete(id);
    else next.set(id, role);
    return next;
  });
  const withRemoving = (id: string, on: boolean) => setRemoving((now) => {
    const next = new Set(now);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  });

  function ownRoom() {
    if (latest.current) return Promise.resolve(latest.current);
    sharing.current ??= shareGame(gameId).then(async (shared) => {
      // A game they shared before keeps its own work, so what the tab has beyond it is added. A new one has it all.
      if (isHosted()) await addTabWork(gameId, shared.id);
      latest.current = shared;
      setRoom(shared);
      return shared;
    }).finally(() => { sharing.current = null; });
    return sharing.current;
  }

  const onList = (address: string) => members.find((person) => same(person.email, address));
  /** What an invite gives: what the owner picked, else what someone on the list already has, else Can edit. */
  function roleFor(address: string): GivenRole {
    const known = onList(address);
    return picked ?? (known && known.role !== "owner" ? known.role : "edit");
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setNotice({ text: copiedWords(link), error: false });
    } catch {
      // Nothing else gives the link, so it is there to copy by hand, as in the evaluation.
      setNotice({ text: "Couldn't copy. Copy it from here:", error: true, link });
    }
  }

  async function invite(event: FormEvent) {
    event.preventDefault();
    const address = email.trim();
    setNotice(null);
    setRowError(null);
    if (!address) return;
    const fault = emailFault(address);
    if (fault) return setFieldError(fault);
    if (same(address, coach.email)) return setFieldError("That's your own email.");
    setFieldError("");
    // Inviting someone already on the list sends their invite again. Their access changes only when one was picked.
    const known = onList(address);
    const role = roleFor(address);
    const request = begin(address);
    const placeholder: Person = { id: `waiting:${address}`, email: address, name: null, role, joined: false, waiting: true };
    if (known) withChange(known.id, role);
    else setWaiting((shown) => [...shown, placeholder]);
    setEmail("");
    field.current?.focus();
    try {
      const shared = await ownRoom();
      const sent = await inviteMember(shared.id, address, role, { keep: picked === null });
      if (!request.confirm(sent.member)) return;
      links.set(sent.member.id, sent.link);
      if (!sent.sent) await copy(sent.link);
      else if (known) setNotice({ text: "Invite sent again", error: false });
    } catch (cause) {
      if (!request.current()) return;
      const words = problem(cause, "The invite could not be sent. Try again.");
      if (field.current?.value.trim()) {
        // The next address is being typed by now, and nothing is wrong with that one.
        setNotice({ text: `${address}: ${words}`, error: true });
      } else {
        setEmail(address);
        setFieldError(words);
        field.current?.focus();
      }
    } finally {
      if (known && request.current()) withChange(known.id, null);
      setWaiting((shown) => shown.filter((person) => person !== placeholder));
    }
  }

  async function change(person: Person, next: GivenRole) {
    const shared = latest.current;
    if (!shared || person.role === next) return;
    setRowError(null);
    const request = begin(person.email);
    withChange(person.id, next);
    try {
      const changed = await changeMember(shared.id, person.id, next);
      request.confirm(changed.members.find(member => member.id === person.id) ?? null);
    } catch (cause) {
      if (!request.current()) return;
      setRowError({ email: person.email, text: problem(cause, "Could not change that. Try again."), access: true });
    } finally {
      if (request.current()) withChange(person.id, null);
    }
  }

  async function remove(person: Person, index: number) {
    const shared = latest.current;
    if (!shared) return;
    setRowError(null);
    setNotice(null);
    // The focus moves on to the next person, or back to the field.
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>(".share-remove");
    (buttons?.[index + 1] ?? buttons?.[index - 1] ?? field.current)?.focus();
    const request = begin(person.email);
    withChange(person.id, null);
    withRemoving(person.id, true);
    try {
      await removeMember(shared.id, person.id);
      if (request.confirm(null)) links.delete(person.id);
    } catch (cause) {
      if (!request.current()) return;
      setRowError({ email: person.email, text: problem(cause, "Could not remove them. Try again.") });
    } finally {
      withRemoving(person.id, false);
    }
  }

  async function copyAgain(person: Person) {
    const shared = latest.current;
    if (!shared) return;
    setNotice(null);
    setRowError(null);
    const kept = links.get(person.id);
    if (kept) return copy(kept);
    // A link made before this tab opened is asked for again, without sending another email.
    try {
      const sent = await inviteMember(shared.id, person.email, person.role === "owner" ? "edit" : person.role,
        { keep: true, send: false });
      links.set(sent.member.id, sent.link);
      await copy(sent.link);
    } catch (cause) {
      setRowError({ email: person.email, text: problem(cause, "Could not copy the invite link.") });
    }
  }

  return (
    <Popover anchor={anchor} side="down" label="Share" className="share-pop" close={close}>
      <form className="share-invite" noValidate onSubmit={invite}>
        <input ref={field} className="field share-email" type="email" autoComplete="off" spellCheck={false}
          aria-label="Invite by email" placeholder="Invite by email" maxLength={254} value={email}
          aria-invalid={fieldError ? true : undefined} aria-describedby={fieldError ? "share-field-error" : undefined}
          onChange={(event) => { setEmail(event.target.value); setFieldError(""); }} />
        <select className="share-role" aria-label="Access" value={roleFor(email.trim())} onChange={(event) => setPicked(event.target.value as GivenRole)}>
          {roles.map(([value, words]) => <option key={value} value={value}>{words}</option>)}
        </select>
      </form>
      {fieldError && <p id="share-field-error" className="form-notice form-error share-message" role="alert">{fieldError}</p>}
      {listed.length > 0 && (
        <ul ref={list} className="share-people" aria-label="People in this game">
          {listed.map((person, index) => {
            const name = person.name || person.email;
            const fault = rowError && same(rowError.email, person.email) ? rowError.text : "";
            return (
              <li key={person.waiting ? person.id : person.email} className="share-person">
                <span className="share-person-words">
                  <span className="share-person-name" title={person.email}>{name}</span>
                  {!person.joined && <span className="share-person-state">Invited</span>}
                </span>
                {person.role === "owner" ? <span className="share-person-state">Owner</span> : (
                  <select className="share-role" aria-label={`Access for ${name}`} value={person.role}
                    disabled={person.waiting} aria-invalid={fault && rowError?.access ? true : undefined}
                    onChange={(event) => change(person, event.target.value as GivenRole)}>
                    {roles.map(([value, words]) => <option key={value} value={value}>{words}</option>)}
                  </select>
                )}
                {!person.joined && (
                  <button type="button" className="share-icon" aria-label={`Copy invite link for ${name}`}
                    disabled={person.waiting} onClick={() => copyAgain(person)}><LinkIcon /></button>
                )}
                <button type="button" className="share-icon share-remove" aria-label={`Remove ${name}`}
                  disabled={person.waiting} onClick={() => remove(person, index)}><Icon name="close" /></button>
                {fault && <p className="form-notice form-error share-message share-person-error" role="alert">{fault}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {/* Always there, so a screen reader hears each new notice. */}
      <p className={`form-notice share-message share-notice${notice?.error ? " form-error" : ""}`}
        role={notice?.error ? "alert" : "status"}>{notice?.text}</p>
      {notice?.link && (
        <input className="field share-link" readOnly aria-label="Invite link" value={notice.link} autoFocus={!email}
          onFocus={(event) => event.currentTarget.select()} />
      )}
    </Popover>
  );
}
