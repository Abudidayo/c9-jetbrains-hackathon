import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// The local match service's port. Set SCOUTER_API_PORT to run a second copy beside the usual one.
const apiPort = process.env.SCOUTER_API_PORT || "8000";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The browser checks run two dev servers from one checkout; each gets its own dependency cache.
  cacheDir: process.env.SCOUTER_VITE_CACHE || undefined,
  server: {
    proxy: {
      // `ws` carries the live connection too: /api/live reaches the service's /live (docs/LIVE_SHARING.md).
      "^/api(?:/|$)": {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
        ws: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
  test: {
    environment: "jsdom",
    // The browser checks in e2e/ run under Playwright (`npm run e2e`).
    exclude: ["**/node_modules/**", "**/dist/**", "e2e/**"],
  },
});
