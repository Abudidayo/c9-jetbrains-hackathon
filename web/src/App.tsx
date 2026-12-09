import type { ReactNode } from "react";
import { Navigate, Outlet, Route, Routes, useMatch } from "react-router-dom";
import { LibraryPage, MyTeamPage } from "./games/GamePages";
import { SessionGate } from "./auth/SessionGate";
import { Header } from "./Header";
import { GameReview } from "./review/GameReview";

interface AppProps {
  sampleDataLoaded?: boolean;
}

function AppShell({ sampleDataLoaded = false }: AppProps) {
  const addGame = useMatch("/library/add");
  const gameReview = useMatch("/library/games/:gameId");
  const context = addGame ? "Add a game" : gameReview ? "Game review" : undefined;

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <Header context={context} sampleDataLoaded={sampleDataLoaded} />
      <main id="main-content" tabIndex={-1} className="px-gutter pt-section pb-gutter">
        <Outlet />
      </main>
    </>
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

export function App({ sampleDataLoaded = false }: AppProps) {
  return (
    <SessionGate>
      <Routes>
        <Route element={<AppShell sampleDataLoaded={sampleDataLoaded} />}>
          <Route index element={<Navigate to="/my-team" replace />} />
          <Route path="my-team" element={<MyTeamPage sampleDataLoaded={sampleDataLoaded} />} />
          <Route path="library">
            <Route index element={<LibraryPage sampleDataLoaded={sampleDataLoaded} />} />
            <Route
              path="add"
              element={<Page title="Add a game" description="Game selection is coming soon." />}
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
    </SessionGate>
  );
}
