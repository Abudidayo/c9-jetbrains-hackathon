import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-500.css";
import "@fontsource/barlow/latin-600.css";
import "@fontsource/barlow-condensed/latin-600.css";
import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource/barlow-semi-condensed/latin-500.css";
import "@fontsource/barlow-semi-condensed/latin-600.css";
import "@fontsource/barlow-semi-condensed/latin-700.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { focusPressedControls } from "./focusPressed";
import { GameListHistory } from "./games/gameListAddress";
import "./theme.css";

const sampleDataLoaded = import.meta.env.VITE_SCOUTER_DEMO === "1";
const hosted = import.meta.env.VITE_SCOUTER_HOSTED === "1";

focusPressedControls();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <GameListHistory value={new Map()}>
        <App sampleDataLoaded={sampleDataLoaded} hosted={hosted} />
      </GameListHistory>
    </BrowserRouter>
  </StrictMode>,
);
