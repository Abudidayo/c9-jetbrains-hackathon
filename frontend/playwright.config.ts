import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
const SCHEMATIC_PORT = 4174;
const SCHEMATIC_DIR = "node_modules/.e2e-schematic";

// The tests run against production builds served by `vite preview`, the same thing that ships. Two builds:
//  - the default one, which loads the map art from media.valorant-api.com (the tests answer that host themselves, so
//    nothing leaves the machine), and
//  - one built with VITE_MAP_IMAGES=off, which draws the schematic and must make no external request at all.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: [
    {
      name: "chromium",
      testIgnore: /\.schematic\.spec\.ts$/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        baseURL: `http://127.0.0.1:${PORT}`,
      },
    },
    {
      name: "schematic",
      testMatch: /\.schematic\.spec\.ts$/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        baseURL: `http://127.0.0.1:${SCHEMATIC_PORT}`,
      },
    },
  ],
  webServer: [
    {
      command: `npm run build && npm run preview -- --host 127.0.0.1 --port ${PORT} --strictPort --bypass-lock`,
      url: `http://127.0.0.1:${PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: `vite build --outDir ${SCHEMATIC_DIR} --emptyOutDir && vite preview --outDir ${SCHEMATIC_DIR} --host 127.0.0.1 --port ${SCHEMATIC_PORT} --strictPort --bypass-lock`,
      url: `http://127.0.0.1:${SCHEMATIC_PORT}`,
      env: { VITE_MAP_IMAGES: "off" },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
