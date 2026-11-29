import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Treat synchronous effect-state regressions as hard failures.
      "react-hooks/set-state-in-effect": "error",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",

    // Historical repair snapshots and prototype copies are not part of
    // the production source tree. Lint the active application instead.
    "backups/**",
    "manual-backup-after-fix/**",
    "_archive_unused/**",
    "unibus-automatic-nearest-bus/**",
    "unibus-best-nearby-stop/**",
    "unibus-fare-follows-eta/**",
    "unibus-journey-null-fix/**",
    "unibus-live-eta-all-buses-fix/**",
    "unibus-selected-bus-timetable-fallback/**",
    "unibus-surrey-journey-planner/**",
    "unibus-surrey-stop-picker/**",
    "unibus-transfer-aware-journey-planner/**",
    "unibus-universal-surrey-fares/**",
  ]),
]);

export default eslintConfig;
