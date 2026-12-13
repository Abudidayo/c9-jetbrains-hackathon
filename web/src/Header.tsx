import { useContext, useState, type Ref } from "react";
import { signOut } from "./api/client";
import { SessionContext } from "./auth/session";
import { Link, NavLink, useMatch } from "react-router-dom";

interface HeaderProps {
  context?: string;
  /** A page can show its own details here, after the logo (the game review shows the match). */
  contextSlot?: Ref<HTMLDivElement>;
  sampleDataLoaded: boolean;
}

export function Header({ context, contextSlot, sampleDataLoaded }: HeaderProps) {
  const libraryPage = useMatch("/library");
  const reviewPage = useMatch("/library/games/:gameId");

  // The hosted sample site has no sign-in, so it has no session (DECISIONS D-030).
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
      setLeaving(false);
    }
  }

  return (
    <header className={reviewPage ? "app-header app-header-review" : "app-header"}>
      <div className="app-header-start">
        <Link to="/my-team" className="app-mark" aria-label="Team Scouter home">
          <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true">
            <path
              d="M11 1.6 20.4 11 11 20.4 1.6 11z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path d="M11 6.4 15.6 11 11 15.6 6.4 11z" fill="currentColor" />
          </svg>
        </Link>
        <div className="app-header-context" ref={contextSlot}>{context}</div>
      </div>

      <nav className="app-nav" aria-label="Main">
        <NavLink to="/my-team" end className="app-nav-link">
          <svg
            width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor"
            strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
          >
            <path d="M2.5 16.2c.4-2.7 2.5-4.2 5-4.2s4.6 1.5 5 4.2" />
            <circle cx="7.5" cy="7" r="2.7" />
            <path d="M13.6 11.9c2 .1 3.6 1.4 3.9 3.8M12.6 4.5a2.5 2.5 0 0 1 0 5" />
          </svg>
          My team
        </NavLink>
        <NavLink
          to="/library"
          aria-current={libraryPage ? "page" : "location"}
          className="app-nav-link"
        >
          <svg
            width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor"
            strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
          >
            <rect x="2.5" y="3.5" width="15" height="13" rx="1.5" />
            <path d="M2.5 7.5h15M8.6 10.1l3.3 2-3.3 2z" />
          </svg>
          Library
        </NavLink>
      </nav>

      <div className="app-account">
        {sampleDataLoaded && <p className="app-sample-note">Sample data, invented results</p>}
        {coach && (
          <>
            <span className="app-coach" title={coach.name}>{coach.name}</span>
            <button type="button" disabled={leaving} onClick={leave}>{leaving ? "Signing out..." : "Sign out"}</button>
          </>
        )}
      </div>
      {error && <p className="app-account-error" role="alert">{error}</p>}
    </header>
  );
}
