import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * Browser checks on invented data only (docs/TESTING.md, "Browser checks"). Two copies of the app run side by side:
 * - hosted: the public sample site (VITE_SCOUTER_HOSTED=1, VITE_SCOUTER_DEMO=1), served by `e2e/hosted_service.py`
 *   with stand-ins for Auth0 and OpenAI;
 * - local: the coach's own app with sign-in, served by `e2e/local_service.py` with a stand-in for Auth0.
 * The ports stay clear of the usual 8000 and 5173, so a running copy of the app is never read.
 */
const port = (name: string, fallback: number) => Number(process.env[name] || fallback);
export const ports = {
  hostedApi: port("E2E_HOSTED_API_PORT", 8791),
  hostedWeb: port("E2E_HOSTED_WEB_PORT", 5791),
  localApi: port("E2E_LOCAL_API_PORT", 8792),
  localWeb: port("E2E_LOCAL_WEB_PORT", 5792),
};
/** Where the local service makes its invented collection, Library and coach work. Wiped on every start. */
export const localRoot = join(tmpdir(), `team-scouter-e2e-${ports.localApi}`);

const vite = (webPort: number, apiPort: number, env: Record<string, string>) => ({
  // Bound to 127.0.0.1, the address the checks wait on: on Linux, "localhost" can resolve to ::1 only.
  command: `npx vite --host 127.0.0.1 --port ${webPort} --strictPort --bypass-lock`,
  url: `http://127.0.0.1:${webPort}/`,
  env: { SCOUTER_API_PORT: String(apiPort), SCOUTER_VITE_CACHE: `node_modules/.vite-e2e-${webPort}`, ...env },
  reuseExistingServer: false,
  timeout: 60_000,
});

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 4 : undefined,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    ...devices["Desktop Chrome"],
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    // The checks themselves, on small invented pages: no app needed.
    { name: "checks", testMatch: /(^|\/)checks\.spec\.ts$/ },
    { name: "hosted", testMatch: /hosted\..*\.spec\.ts/, use: { baseURL: `http://127.0.0.1:${ports.hostedWeb}` } },
    { name: "local", testMatch: /local\..*\.spec\.ts/, use: { baseURL: `http://127.0.0.1:${ports.localWeb}` } },
  ],
  webServer: [
    {
      command: "uv run --locked --directory ../service python ../web/e2e/hosted_service.py",
      url: `http://127.0.0.1:${ports.hostedApi}/games`,
      env: { PORT: String(ports.hostedApi) },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    vite(ports.hostedWeb, ports.hostedApi, { VITE_SCOUTER_HOSTED: "1", VITE_SCOUTER_DEMO: "1" }),
    {
      command: "uv run --locked --directory ../service python ../web/e2e/local_service.py",
      // Any answer means it is up: the session route says 401 until someone signs in.
      url: `http://127.0.0.1:${ports.localApi}/auth/session`,
      env: { SCOUTER_E2E_ROOT: localRoot, PORT: String(ports.localApi) },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    vite(ports.localWeb, ports.localApi, { VITE_SCOUTER_HOSTED: "0", VITE_SCOUTER_DEMO: "0" }),
  ],
});
