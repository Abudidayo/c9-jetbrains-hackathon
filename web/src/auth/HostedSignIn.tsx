import { Navigate, useLocation } from "react-router-dom";
import { AppMark } from "../Header";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { returnPath } from "./returnPath";
import { useSession } from "./session";
import { SignInPage } from "./SignInPage";
import "./sign-in.css";

/** What the page it came from had in the browser's history, such as Share asking for its pop-up to open again. */
function returnState(state: unknown) {
  if (typeof state !== "object" || state === null || !("returnState" in state)) return null;
  const { returnState: kept } = state;
  return typeof kept === "object" ? kept : null;
}

/**
 * The hosted site's sign-in page, for sharing a game. Nothing else there needs it, so it opens only from Share, a shared
 * game or an invite, and goes straight back to where it came from, in the same tab, without reloading it.
 */
export function HostedSignIn() {
  const { coach, checking } = useSession();
  const location = useLocation();
  if (checking) {
    return (
      <div className="sign-in">
        <div className="lg-panel">
          <p className="lg-brand"><AppMark />Team Scouter</p>
          <LoadingPlaceholder variant="rows" label="Checking your session…" />
        </div>
      </div>
    );
  }
  if (coach) return <Navigate to={returnPath(location.state)} state={returnState(location.state)} replace />;
  return <SignInPage serviceError="" />;
}
