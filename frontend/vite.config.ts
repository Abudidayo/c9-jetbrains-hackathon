import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The synthetic fixtures and the JSON Schemas live outside frontend/. They are reached through these aliases
// (never copied under public/, which the repo's data guard blocks) and bundled by Vite.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@fixtures": here("../fixtures/synthetic"),
      "@schemas": here("../contract"),
      "@": here("./src"),
    },
  },
  server: {
    fs: { allow: [here("."), here("../fixtures/synthetic"), here("../contract")] },
    // Local mode: the scouting lenses read licensed data from the local API (backend/, `uv run motif-api`), which
    // listens on 127.0.0.1 only. A production build has no proxy and no API.
    proxy: { "/api": { target: "http://127.0.0.1:8000", changeOrigin: false } },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.ts"],
    setupFiles: ["./src/test/setup.ts"],
    css: { modules: { classNameStrategy: "non-scoped" } },
  },
});
