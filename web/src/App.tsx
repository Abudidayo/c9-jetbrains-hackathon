import { useState, type ReactNode } from "react";
import { PageTitle } from "./PageTitle";
import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { AddGamePage } from "./games/AddGamePage";
import { LibraryPage } from "./games/GamePages";
import { MyTeamPage } from "./games/MyTeamPage";
import { SessionGate } from "./auth/SessionGate";
import { Header } from "./Header";
import { HeaderPeopleSlot, HeaderSlot } from "./headerSlot";
import { hostedStartPath } from "./hostedStart";
import { SampleWaitingNotice } from "./SampleWaitingNotice";
import { GameReview } from "./review/GameReview";

interface AppProps {
  sampleDataLoaded?: boolean;
  hosted?: boolean;
}

function AppShell({ sampleDataLoaded = false, hosted = false }: AppProps) {
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null);
  const [peopleSlot, setPeopleSlot] = useState<HTMLDivElement | null>(null);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to content</a>
      {/* The game review puts its match in the header slot; other pages leave it empty. */}
      <Header contextSlot={setHeaderSlot} peopleSlot={setPeopleSlot} sampleDataLoaded={sampleDataLoaded} hosted={hosted} />
      {hosted && <SampleWaitingNotice />}
      <main id="main-content" tabIndex={-1} className="app-main px-gutter pt-section pb-gutter">
        <HeaderSlot value={headerSlot}>
          <HeaderPeopleSlot value={peopleSlot}>
            <Outlet />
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
