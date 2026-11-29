# UniBus reproducible certification gates — 2 September 2026

This is the evidence index for build `4-Pv4wrsK2LLwofDvWBGx`. Results below are the saved 2 September run, not a claim that each command was rerun during documentation closure. Production source, runtime and evidence hashes were rechecked at closure. No production code changed after the final build/gates; only documentation and manifest tooling changed. The expensive network/browser/live suites were therefore not repeated.

## Environment and output roots

Run commands from the repository root. This run used Node 24.18.0, Python, Next.js 16.3.3 and Edge/Chromium 152.0.4191.53. Windows runner logs record Node as node.exe; portable commands below use node. Set TEMP, TMP and npm_config_cache to workspace locations when reproducing E:-only execution, and PYTHONDONTWRITEBYTECODE=1 for Python.

- **S:** [static suite](../reports/certification/2026-09-02T22-44-38-912Z-static/results.json), completed 22:45:28 UTC; 14 gates, all exit 0.
- **H:** [HTTP suite](../reports/certification/2026-09-02T22-45-35-943Z-http/results.json), completed 22:45:45 UTC; 6 gates, all exit 0.
- **B:** [browser suite](../reports/browser/2026-09-02T22-45-49-678Z/results.json), completed 22:46:37 UTC.
- **L:** [real live Model C observation](../reports/live-observation-2026-09-02T22-45-45-391Z.json), 22:45:46 UTC.
- S/name.log and H/name.log below mean the named raw log beside the corresponding results.json. Each result records the actual arguments and exit code.

## Gate / command / purpose / result / metric / evidence

| Gate | Reproduction command | Purpose | Saved result | Important count / metric | Evidence / output |
| --- | --- | --- | --- | --- | --- |
| G01 Build | npm run build | Compile the production application and route bundle | PASS | Build ID 4-Pv4wrsK2LLwofDvWBGx; BUILD_ID written 22:44:35 UTC | .next/BUILD_ID, .next/trace-build, generated route/build manifests; build files hashed at closure. The prior console build output was not saved as a separate local .log. |
| G02 TypeScript | node node_modules/typescript/bin/tsc --noEmit --incremental false | Static type consistency | PASS | Exit 0; 2,639 ms | S/typescript.log |
| G03 Lint | node node_modules/eslint/bin/eslint.js --max-warnings=0 | Source lint gate | PASS | Exit 0; zero lint warnings; 6,678 ms | S/lint.log |
| G04 Limiter | node scripts/test-unibus-rate-limit.mjs | Client identity, expiry, bounded memory, proxy spoofing, Retry-After | PASS | Isolation and capacity contracts | S/rate-limit.log |
| G05 Chronology / geometry | node scripts/test-unibus-chronology.mjs | DST elapsed time, overnight rejection, first service, final walk, interchange, repeated occurrence | PASS | 1,024 calibrated geometry-parity cases in addition to chronology cases | S/chronology.log |
| G06 Passenger contracts | node scripts/test-unibus-passenger-contracts.mjs | Canonical identities/labels, exact legs, boarding, GPS/progress, malformed JSON | PASS | 2,729 places; 4,923 stop memberships; 589 ambiguous-name places | S/passenger-contracts.log |
| G07 Live invariants | node scripts/test-unibus-live-invariants.mjs | One forecast hierarchy and exact downstream Catch-It margins, arrival/dwell, freshness/ambiguity | PASS | Model C → B1 → Scheduled; 4 fixture candidates | S/live-invariants.log |
| G08 Deadline | node scripts/test-unibus-deadline.mjs | Timeout remains active through response body delivery | PASS | Stalled-body fault injection; 236 ms | S/deadline.log |
| G09 Upstream bounds | node scripts/test-unibus-upstream-bounds.mjs | Byte bounds, coalescing, success-only caching and bounded misses | PASS | BODS 16 MiB / 8 unique misses; weather 1 MiB / 16 unique misses are implementation caps, not measured throughput | S/upstream-bounds.log; hashed provider/route helpers |
| G10 Network workload | node scripts/test-unibus-network.mjs | Seeded diverse OD search and leg/walk/schedule invariants | PASS | 192 pairs; 870 structural options; 536 scheduled; 1,283 ride legs; 611 walks; 355 patterns; 22 operators; p95 394 ms; max 565 ms | S/network.log; seed 20260902 |
| G11 Host timezone | node scripts/test-unibus-timezone.mjs UTC | Prove transport behavior is not the host's local timezone | PASS | Compares UTC and America/New_York results | S/timezone-utc.log |
| G12 Model C parity | node --import ./scripts/unibus-test-loader.mjs scripts/test-unibus-model-c-parity.ts | Compare TypeScript inference with frozen oracle outputs | PASS | 1,024 cases; 34 features; float32; max difference 0; tolerance 1e-10; oracle seed 120612 | S/model-c-parity.log |
| G13 Model runtime | python scripts/unibus-model-c-runtime-smoke.py | Export structure, provenance and runtime integrity | PASS | Model C; 240 trees | S/unibus-model-c-runtime-smoke.log |
| G14 Fare parser | python scripts/test-unibus-fare-v3-parser.py | Strict fare scope and conflict/category regressions | PASS | No fabricated price/passenger/direction fallback | S/fare-v3-parser.log |
| G15 Final trust | python scripts/unibus-trust-gate.py | Runtime/source contract, freshness and authoritative transport gates | PASS | 909 patterns; 36,260 trips; 1,882 strict fare entries; 97 source caches; fare runtime age 45.5 hours at the saved pass | S/unibus-trust-gate.log and [trust report](../data/runtime/unibus-trust-gate-report.json) |
| G16 Production HTTP | python scripts/unibus-production-smoke.py --base-url http://127.0.0.1:3210 | Active/retired routes, production behavior, headers, canonical service wiring | PASS | Exit 0; 3,507 ms | H/unibus-production-smoke.log |
| G17 Interaction HTTP | python scripts/unibus-interaction-smoke.py --base-url http://127.0.0.1:3210 | Shared passenger context and service interactions | PASS | Exit 0; 1,449 ms | H/unibus-interaction-smoke.log |
| G18 Live ETA HTTP | python scripts/unibus-live-eta-smoke.py --base-url http://127.0.0.1:3210 | Estimate/schedule/provenance contracts | PASS | Exit 0; 1,314 ms; not an arrival-accuracy evaluation | H/unibus-live-eta-smoke.log |
| G19 Model integration HTTP | python scripts/unibus-model-c-integration-smoke.py --base-url http://127.0.0.1:3210 | Frozen inference integration/fallback fields | PASS | Exit 0; 236 ms | H/unibus-model-c-integration-smoke.log |
| G20 Passenger quality HTTP | python scripts/unibus-passenger-quality-smoke.py --base-url http://127.0.0.1:3210 | Passenger-facing trust/retirement rules | PASS | Exit 0; 386 ms | H/unibus-passenger-quality-smoke.log |
| G21 HTTP contracts / fairness | node scripts/test-unibus-http-contracts.mjs | Input rejection, Chat clarification, exact reminder occurrence, independent clients | PASS | 90-request allowance exercise, 429 with Retry-After for one client; another unaffected | H/http-contracts.log |
| G22 Browser | node scripts/test-unibus-browser.mjs | Keyboard/AX tree, layouts, shared state, offline/stale/GPS/storage/reminder lifecycle | PASS | Four views × 320/390/1280 px; no page errors; 14-second stalled ETA refresh; synthetic GPS | B/results.json and home-phone.png, plan-phone.png, chat-phone.png, home-desktop.png |
| G23 Live observation | node scripts/test-unibus-live-observation.mjs | Observe actual ETA/Catch-It/Get-Off identity consistency | PASS, time-specific | High-confidence Model C; age 17 seconds; 4 Catch-It candidates; 5 attempts | L; earlier B1 record also retained in reports/ |
| G24 Dependency audit | npm audit --json | Known dependency advisories at audit time | PASS | 0 vulnerabilities; 463 dependencies | [saved npm audit](../reports/unibus-npm-audit-final.json); lockfile unchanged |
| G25 Closure / hashes | node scripts/generate-unibus-final-manifest.mjs then node scripts/generate-unibus-final-manifest.mjs --verify | Validate saved gate status/counts, unchanged production baseline and complete release/evidence digests | PASS only after successful final verification | Original 19 checkpoint targets; both frozen hashes; source/style/public/runtime/build/log/document inventory | [final manifest](../reports/unibus-final-manifest.json), [closure proof](../reports/unibus-certification-closure.json), [source comparison](../reports/unibus-source-comparison.json) |

The static aggregate is node scripts/run-unibus-certification.mjs. The HTTP aggregate is node scripts/run-unibus-certification.mjs --http. Both preserve failures and write timestamped reports. Start the production server first with npm run start -- -p 3210 -H 127.0.0.1; UNIBUS_TEST_BASE_URL overrides the HTTP origin. Stop only the test-server process you started.

The browser command requires UNIBUS_PLAYWRIGHT_MODULE (or installed playwright-core) and UNIBUS_BROWSER_EXECUTABLE. In this run the existing automation module was E:/Microsoft VS Code/fc3def6774/resources/app/node_modules/playwright-core/index.mjs; the installed browser executable was C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe, read/executed only. Browser profiles/screenshots/temp output remained under E:/unibus-clean.

Manifest generation requires UNIBUS_FROZEN_MODEL_PATH pointing to the original read-only artifact. The verifier does not regenerate reports, contact providers or change the application. It checks saved hashes, inventory and frozen identity. Generating a later manifest changes the closure timestamp: preserve this release manifest before doing so.

## Counting rules and limits

- 870 means structural returned options/itineraries, not 870 independently verified bus journeys or passenger trials. 536 is the scheduled-options count; 1,283 and 611 count tested ride legs and walking steps.
- 355 is the number of patterns exercised by the network sample; 909 is the entire timetable's indexed pattern count. They measure different things.
- 22 is the length of the operator set in network.log. Surrey is the empirically tested scope.
- 18 queries were empty and bounded in this run. The test's limited counter counts empty bounded cases; it is not the count of every positive partial result. No exhaustive/earliest-arrival guarantee follows.
- 589 counts passenger places needing ambiguous-name handling, not distinct duplicated-name strings.
- 1,024 Model C oracle cases and 1,024 geometry-parity cases are separate tests.
- Test script loaders emit a Node MODULE_TYPELESS_PACKAGE_JSON reparsing warning. It is recorded in raw logs; it is not an eslint warning or hidden test failure. No package-wide module-mode change was made to suppress it.
- Browser console ERR_INTERNET_DISCONNECTED is expected only during deliberate offline injection. The browser report has no page runtime errors.
- A previous narrow three-stop live probe failed because no qualifying live row was available. Its positive-observation assertion remains. G23 subsequently passed with a real high-confidence Model C row. Rerunning it at another time may correctly exit 2 when no eligible observation exists.
- All saved freshness/audit/live results are time-stamped evidence, not perpetual guarantees. Future release/data changes require relevant gates again.

## Proven versus not proven

Proven within the recorded tests: exact identity and chronology invariants, deterministic frozen-model parity, conservative fallback, process-local client isolation, bounded work, and the stated Chromium passenger-state/failure behaviors.

Not proven: universal route completeness, road-level walking safety, correct-bus occupancy, passenger-benefit effectiveness, physical arrival-accuracy improvement, background/killed-app reminder delivery, full WCAG conformance, production multi-instance reliability, atomic deployment rollback, native platforms or UK-wide generalisation.

No Android, iOS, Expo, React Native or Capacitor project was created. The [mobile roadmap](UNIBUS-MOBILE-ROADMAP-2026-09-02.md) remains documentation only.
