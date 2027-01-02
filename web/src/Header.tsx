import { useContext, useState, type Ref } from "react";
import { signOut } from "./api/client";
import { About } from "./About";
import { SessionContext } from "./auth/session";
import { Link, NavLink, useMatch } from "react-router-dom";
import { Icon } from "./games/Icon";

interface HeaderProps {
  /** A page can show its own details here, after the logo (the game review shows the match). */
  contextSlot?: Ref<HTMLDivElement>;
  /** Where the open game puts the people in it and its Share button. */
  peopleSlot?: Ref<HTMLDivElement>;
  sampleDataLoaded: boolean;
  hosted: boolean;
}

// Team Scouter's mark: a diamond inside a diamond.
export function AppMark() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true">
      <path d="M11 1.6 20.4 11 11 20.4 1.6 11z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M11 6.4 15.6 11 11 15.6 6.4 11z" fill="currentColor" />
    </svg>
  );
}

export function Header({ contextSlot, peopleSlot, sampleDataLoaded, hosted }: HeaderProps) {
  const libraryPage = useMatch("/library");

  // The hosted sample site opens signed out, and someone signs in there only to share a game or ask little homie (D-068).
  const session = useContext(SessionContext);
  const coach = session?.coach;
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState("");

  async function leave() {
    setLeaving(true);
    setError("");
    try {
      await signOut();
      session?.setCoach(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign out. Try again.");
    } finally {
      // The hosted site keeps its top bar, and someone can sign in again under it.
      setLeaving(false);
    }
  }

  return (
    <header className="app-header">
      <div className="app-header-start">
        <Link to={coach?.guest ? "/library" : "/my-team"} className="app-mark" aria-label="Team Scouter home">
          <AppMark />
        </Link>
        <div className="app-header-context" ref={contextSlot} />
      </div>

      <nav className="app-nav" aria-label="Main">
        {!coach?.guest && (
          <NavLink to="/my-team" end className="app-nav-link">
            <Icon name="team" />
            My team
          </NavLink>
        )}
        <NavLink
          to="/library"
          aria-current={libraryPage ? "page" : "location"}
          className="app-nav-link"
        >
          <Icon name="library" />
          Library
        </NavLink>
      </nav>

      <div className="app-account">
        <div className="app-header-people" ref={peopleSlot} />
        {(sampleDataLoaded || hosted) && <About hosted={hosted} />}
        {coach && (
          <>
            <span className="app-coach" title={coach.name}>{coach.name}</span>
            <button type="button" className="app-sign-out" disabled={leaving} onClick={leave}>{leaving ? "Signing out..." : "Sign out"}</button>
          </>
        )}
      </div>
      {error && <p className="app-account-error" role="alert">{error}</p>}
    </header>
  );
}
