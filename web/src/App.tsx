import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Navigate, Outlet, Route, Routes, useMatch } from "react-router-dom";
import { AddGamePage } from "./games/AddGamePage";
import { LibraryPage } from "./games/GamePages";
import { MyTeamPage } from "./games/MyTeamPage";
import { SessionGate } from "./auth/SessionGate";
import { Header } from "./Header";
import { HeaderSlot } from "./headerSlot";
import { hostedStartPath } from "./hostedStart";
import { NoticePlace } from "./noticePlace";
import { SampleWaitingNotice } from "./SampleWaitingNotice";
import { SiteNotices } from "./SiteNotices";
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
  // A page that fills the window gives the notices a place of its own. Every other page has them in its footer.
  const [noticePlace, setNoticePlace] = useState<HTMLElement | null>(null);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <Header context={context} contextSlot={setHeaderSlot} sampleDataLoaded={sampleDataLoaded} />
      {hosted && <SampleWaitingNotice />}
      <main id="main-content" tabIndex={-1} className="app-main px-gutter pt-section pb-gutter">
        <HeaderSlot value={headerSlot}>
          <NoticePlace value={hosted ? setNoticePlace : null}>
            <Outlet />
          </NoticePlace>
        </HeaderSlot>
      </main>
      {hosted && (noticePlace
        ? createPortal(<SiteNotices />, noticePlace)
        : <footer className="app-footer"><SiteNotices /></footer>)}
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
