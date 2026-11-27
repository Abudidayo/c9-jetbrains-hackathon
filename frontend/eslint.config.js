import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    // src/contract/{match-timeline,board-doc}.ts are generated (npm run gen:types) and checked for staleness instead.
    ignores: [
      "dist",
      "playwright-report",
      "test-results",
      "coverage",
      "src/contract/match-timeline.ts",
      "src/contract/board-doc.ts",
    ],
  },
  js.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    extends: [tseslint.configs.recommendedTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: {
        project: ["./tsconfig.app.json", "./tsconfig.node.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { varsIgnorePattern: "^_", argsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
    languageOptions: { globals: globals.browser },
  },
  {
    // Registry modules (`*.tool.tsx`, `*.layer.tsx`, `*.scrubber.tsx`) default-export a definition object and keep its components in
    // the same file; they are never hot-reload boundaries.
    files: ["src/**/*.tool.tsx", "src/**/*.layer.tsx", "src/**/*.scrubber.tsx"],
    rules: { "react-refresh/only-export-components": "off" },
  },
  {
    files: ["vite.config.ts", "playwright.config.ts", "scripts/**/*.ts", "e2e/**/*.ts", "eslint.config.js"],
    languageOptions: { globals: globals.node },
  },
  { files: ["**/*.js"], extends: [tseslint.configs.disableTypeChecked] },
  prettier,
);
