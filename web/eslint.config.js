import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import scouter from "./eslint-rules/index.js";

export default defineConfig(
  globalIgnores(["dist", "coverage"]),
  {
    files: ["**/*.{ts,tsx,js}"],
    extends: [js.configs.recommended],
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [tseslint.configs.recommended],
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
  },
  {
    // The web app shows what the service counted and repeats none of its rules (docs/TESTING.md "Service rules").
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.{ts,tsx}", "src/api/schema.ts", "src/api/limits.ts"],
    plugins: { scouter },
    rules: { "scouter/no-service-rules": "error" },
  },
  {
    // Missing data is shown as missing, never as zero (docs/TESTING.md "Zero fallbacks").
    files: ["src/review/**/*.{ts,tsx}", "src/games/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.{ts,tsx}"],
    plugins: { scouter },
    rules: { "scouter/no-zero-fallback": "error" },
  },
);
