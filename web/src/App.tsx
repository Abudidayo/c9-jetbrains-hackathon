import { useContext, useState, type ReactNode } from "react";
import { PageTitle } from "./PageTitle";
import { Navigate, Outlet, Route, Routes, useLocation, useParams } from "react-router-dom";
import { AddGamePage } from "./games/AddGamePage";
import { LibraryPage } from "./games/GamePages";
import { MyTeamPage } from "./games/MyTeamPage";
import { HostedSignIn } from "./auth/HostedSignIn";
import { OpenSession } from "./auth/OpenSession";
import { SessionContext } from "./auth/session";
import { SessionGate } from "./auth/SessionGate";
import { Header } from "./Header";
import { HeaderPeopleSlot, HeaderSlot } from "./headerSlot";
import { hostedStartPath } from "./hostedStart";
import { SampleWaitingNotice } from "./SampleWaitingNotice";
import { ViewBoundary } from "./ViewBoundary";
import { GameReview } from "./review/GameReview";
import { GameRoom } from "./share/GameRoom";
import { InvitePage } from "./share/InvitePage";

interface AppProps {
  sampleDataLoaded?: boolean;
  hosted?: boolean;
}

export function AppShell({ sampleDataLoaded = false, hosted = false }: AppProps) {
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null);
  const [peopleSlot, setPeopleSlot] = useState<HTMLDivElement | null>(null);
  const { pathname } = useLocation();

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to content</a>
      {/* The game review puts its match in the header slot; other pages leave it empty. */}
      <Header contextSlot={setHeaderSlot} peopleSlot={setPeopleSlot} sampleDataLoaded={sampleDataLoaded} hosted={hosted} />
      {hosted && <SampleWaitingNotice />}
      <main id="main-content" tabIndex={-1} className="app-main px-gutter pt-section pb-gutter">
        <HeaderSlot value={headerSlot}>
          <HeaderPeopleSlot value={peopleSlot}>
            {/* A page that can't be drawn leaves the top bar, and the way to the other pages. */}
            <ViewBoundary resetKey={pathname}>
              <Outlet />
            </ViewBoundary>
          </HeaderPeopleSlot>
        </HeaderSlot>
      </main>
    </div>
  );
}

interface PageProps {
  title: string;
  description: string;
  children?: ReactNode;
}

function Page({ title, description, children }: PageProps) {
  return (
    <>
      <PageTitle>{title}</PageTitle>
      <h1 className="page-title">{title}</h1>
      <p className="mt-2 text-muted">{description}</p>
      {children}
    </>
  );
}

/** The game review, in the shared game it is open in, if any. Each game is its own, and so is each person's page. */
function GameReviewPage() {
  const { gameId = "" } = useParams();
  const people = useContext(SessionContext)?.people ?? 0;
  return <GameRoom key={`${people} ${gameId}`} gameId={gameId}><GameReview /></GameRoom>;
}

/** What a page shows someone invited to a game on the coach's computer: no adding games, and no team of their own. */
function ForSession({ canAddGames, children }: {
  canAddGames: boolean; children: (session: { canAddGames: boolean; guest: boolean }) => ReactNode;
}) {
  const guest = Boolean(useContext(SessionContext)?.coach?.guest);
  return children({ guest, canAddGames: canAddGames && !guest });
}

export function App({ sampleDataLoaded = false, hosted = false }: AppProps) {
  const canAddGames = !hosted && !sampleDataLoaded;
  const routes = (
    <Routes>
      <Route element={<AppShell sampleDataLoaded={sampleDataLoaded} hosted={hosted} />}>
        <Route index element={<Navigate to={hosted ? hostedStartPath : "/my-team"} replace />} />
        <Route path="my-team" element={<ForSession canAddGames={canAddGames}>
          {({ guest, canAddGames }) => guest ? <Navigate to="/library" replace />
            : <MyTeamPage sampleDataLoaded={sampleDataLoaded} canAddGames={canAddGames} />}
        </ForSession>} />
        <Route path="library">
          <Route index element={<ForSession canAddGames={canAddGames}>
            {({ canAddGames }) => <LibraryPage sampleDataLoaded={sampleDataLoaded} canAddGames={canAddGames} />}
          </ForSession>} />
          <Route
            path="add"
            element={<ForSession canAddGames={canAddGames}>
              {({ canAddGames }) => canAddGames ? <AddGamePage /> : <Navigate to="/library" replace />}
            </ForSession>}
          />
          <Route path="games/:gameId" element={<GameReviewPage />} />
        </Route>
        <Route
          path="*"
          element={
            <ForSession canAddGames={canAddGames}>
              {({ guest }) => <Page title="Page not found" description={`Choose ${guest ? "" : "My team or "}Library to keep going.`} />}
            </ForSession>
          }
        />
      </Route>
    </Routes>
  );

  // The hosted sample site opens straight away, without signing in (DECISIONS D-030). Signing in there is only for
  // sharing a game and for little homie (D-068). The invite page sits in front of the coach's sign-in.
  if (hosted) {
    return (
      <OpenSession>
        <Routes>
          <Route path="sign-in" element={<HostedSignIn />} />
          <Route path="invite" element={<InvitePage />} />
          <Route path="*" element={routes} />
        </Routes>
      </OpenSession>
    );
  }
  return (
    <Routes>
      <Route path="invite" element={<OpenSession always><InvitePage /></OpenSession>} />
      <Route path="*" element={<SessionGate>{routes}</SessionGate>} />
    </Routes>
  );
}
