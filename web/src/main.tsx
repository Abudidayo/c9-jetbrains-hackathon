import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-500.css";
import "@fontsource/barlow/latin-600.css";
import "@fontsource/barlow-condensed/latin-600.css";
import "@fontsource/barlow-condensed/latin-700.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import "./theme.css";

const sampleDataLoaded = import.meta.env.DEV && import.meta.env.VITE_SCOUTER_DEMO === "1";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App sampleDataLoaded={sampleDataLoaded} />
    </BrowserRouter>
  </StrictMode>,
);
