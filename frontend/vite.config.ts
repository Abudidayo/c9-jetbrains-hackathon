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
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.ts"],
    setupFiles: ["./src/test/setup.ts"],
    css: { modules: { classNameStrategy: "non-scoped" } },
  },
});
