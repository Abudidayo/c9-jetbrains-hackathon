// @ts-check
import noServiceRules from "./no-service-rules.js";
import noZeroFallback from "./no-zero-fallback.js";

/** Team Scouter's own lint rules. docs/TESTING.md says what each enforces and how to fix a failure. */
export default {
  meta: { name: "scouter" },
  rules: {
    "no-service-rules": noServiceRules,
    "no-zero-fallback": noZeroFallback,
  },
};
