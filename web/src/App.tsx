import type { ReactNode } from "react";
import { Link, Navigate, Outlet, Route, Routes, useMatch } from "react-router-dom";
import { Header } from "./Header";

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

function LibraryPage() {
  return (
    <Page title="Library" description="Your library is empty.">
      <Link to="add" className="add-game-link mt-5">
        <span className="add-game-icon" aria-hidden="true">+</span>
        <span className="font-display text-[22px] font-semibold tracking-[.08em] uppercase">
          Add a game
        </span>
        <span className="text-[13px] text-muted">Pick a team, a map and a year</span>
      </Link>
    </Page>
  );
}

export function App({ sampleDataLoaded }: AppProps) {
  return (
    <Routes>
      <Route element={<AppShell sampleDataLoaded={sampleDataLoaded} />}>
        <Route index element={<Navigate to="/my-team" replace />} />
        <Route
          path="my-team"
          element={<Page title="My team" description="Your team's games will appear here." />}
        />
        <Route path="library">
          <Route index element={<LibraryPage />} />
          <Route
            path="add"
            element={<Page title="Add a game" description="Game selection is coming soon." />}
          />
          <Route
            path="games/:gameId"
            element={
              <Page title="Game review" description="Open a game from the library to review it here." />
            }
          />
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
}
