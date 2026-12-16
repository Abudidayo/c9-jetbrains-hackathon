import { useState, type ReactNode } from "react";
import { Navigate, Outlet, Route, Routes, useMatch } from "react-router-dom";
import { AddGamePage } from "./games/AddGamePage";
import { LibraryPage } from "./games/GamePages";
import { MyTeamPage } from "./games/MyTeamPage";
import { SessionGate } from "./auth/SessionGate";
import { Header } from "./Header";
import { HeaderSlot } from "./headerSlot";
import { hostedStartPath } from "./hostedStart";
import { GameReview } from "./review/GameReview";

interface AppProps {
  sampleDataLoaded?: boolean;
  hosted?: boolean;
}

function AppShell({ sampleDataLoaded = false, hosted = false }: AppProps) {
  const addGame = useMatch("/library/add");
  // The game review puts its match in the header slot instead of a page name.
  const context = addGame ? "Add a game" : undefined;
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <Header context={context} contextSlot={setHeaderSlot} sampleDataLoaded={sampleDataLoaded} />
      {hosted && (
        <aside aria-label="Demo notices" className="app-notices">
          <p>Changes you make here are temporary.</p>
          <p>
            Team Scouter was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by
            Riot Games. Riot Games does not endorse or sponsor this project.
          </p>
        </aside>
      )}
      <main id="main-content" tabIndex={-1} className="app-main px-gutter pt-section pb-gutter">
        <HeaderSlot value={headerSlot}>
          <Outlet />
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
      <title>{`${title} | Team Scouter`}</title>
      <h1 className="page-title">{title}</h1>
      <p className="mt-2 text-muted">{description}</p>
      {children}
    </>
  );
}

export function App({ sampleDataLoaded = false, hosted = false }: AppProps) {
  const canAddGames = !hosted && !sampleDataLoaded;
  const routes = (
    <Routes>
      <Route element={<AppShell sampleDataLoaded={sampleDataLoaded} hosted={hosted} />}>
        <Route index element={<Navigate to={hosted ? hostedStartPath : "/my-team"} replace />} />
        <Route path="my-team" element={<MyTeamPage sampleDataLoaded={sampleDataLoaded} canAddGames={canAddGames} />} />
        <Route path="library">
          <Route index element={<LibraryPage sampleDataLoaded={sampleDataLoaded} canAddGames={canAddGames} />} />
          <Route
            path="add"
            element={canAddGames ? <AddGamePage /> : <Navigate to="/library" replace />}
          />
          <Route path="games/:gameId" element={<GameReview />} />
        </Route>
        <Route
          path="*"
          element={
            <Page title="Page not found" description="Choose My team or Library to keep going." />
          }
        />
      </Route>
    </Routes>
  );

  // The hosted sample site opens straight away, without signing in (DECISIONS D-030).
  return hosted ? routes : <SessionGate>{routes}</SessionGate>;
}
