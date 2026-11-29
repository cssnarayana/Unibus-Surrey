# UniBus production-hardening certification — 2 September 2026

## Outcome and scope

**PASS: local web/reference-app code certification. Public deployment remains conditional on the release prerequisites below.**

The P0–P6 audit and implementation were continued from the existing dirty working tree, including the completed planner accessibility work and the unfinished public-rate-limit investigation. The project was not restarted. The original 19-file checkpoint remains present, all 19 corresponding working files remain present, and the shared-contract/static gates pass. Changed files are intentionally not byte-identical to their earlier backups.

This certification is for the final source tree and production build `4-Pv4wrsK2LLwofDvWBGx`, using Next.js 16.3.3, React 19.2.4 and Node 24.18.0. Coverage is Surrey, not the whole UK. No Android/iOS project, deployment, account system or new scheduled automation was created.

Baseline identifier: **unibus-web-reference-4-Pv4wrsK2LLwofDvWBGx**. Final documentation closure was completed on 3 September 2026 London time; the underlying test evidence is dated 2 September UTC. No feature or production-code change was made during closure.

At the resumed checkpoint, all 164 existing source records, 9 runtime artifacts and 6 evidence-file hashes matched the saved 22:57 UTC manifest; both frozen Model C hashes matched. No production file was newer than the final build. Closure therefore reuses the passing expensive suites and verifies only documentation, inventory and hashes. The [closure proof](../reports/unibus-certification-closure.json) records this linkage, and the [reproducibility matrix](UNIBUS-CERTIFICATION-GATES-2026-09-02.md) gives gate-by-gate commands, counts and raw evidence locations.

All project edits, backups, browser profiles, caches and evidence were kept on E:. The supplied attachment on C: was read only. No destructive Git, staging, commit, private environment-file edit, frozen-model modification or trust-threshold relaxation was performed. Only the test servers started by this run were stopped/restarted.

## Final evidence

| Gate | Result and evidence |
| --- | --- |
| Production build | PASS; compiled, type checked and generated production routes. Build ID above. |
| TypeScript and lint | PASS; no errors or warnings. |
| Deterministic certification | PASS; [full results](../reports/certification/2026-09-02T22-44-38-912Z-static/results.json), with individual logs beside it. |
| Network invariants | PASS; seed 20260902, 192 OD pairs, 870 structural options, 536 scheduled options, 1,283 ride legs, 611 walks, 355 patterns and 22 operators exercised. p95 394 ms, maximum 565 ms in this local run. |
| Bounded searches | 18 tested OD queries returned empty bounded searches, not proof of no service. Candidate/frontier pruning is disclosed through `searchLimited`, including when verified options exist. No completeness/optimality claim is made. |
| Identity integrity | All 4,923 stop points resolve to exactly one of 2,729 passenger places; 589 places with ambiguous names have distinguishable labels. Timetable integrity covers 909 patterns and 36,260 trips. |
| Time and geometry | PASS; London DST gaps/repeats, extended service days, overnight transfers, repeated boarding occurrences, minimum connection times, final walks and 1,024 geometry-parity cases. UTC and America/New_York host settings give identical transport results. |
| Frozen Model C | PASS; 1,024 oracle cases, 34 features, float32 input parity, maximum absolute prediction difference **0**, existing tolerance 1e-10. Runtime integrity also checks the 240-tree export. |
| Live hierarchy invariants | PASS; Model C → B1 → Scheduled, failed/impossible inference, exact freshness boundary, future evidence rejection, target arrival vs dwell departure, ambiguous loop projection, downstream boarding and exact Catch-It margins. |
| Fare integrity | PASS; 1,882 strict FareTable/product entries, 97 source caches; passenger contamination, line scope, direction, validity and conflicting-price fail-closed checks preserved. |
| HTTP contracts | PASS; [final results](../reports/certification/2026-09-02T22-45-35-943Z-http/results.json). Includes malformed input, strict timezone-qualified timestamps, Chat clarification, exact Get-Off occurrences, retired/development routes and security headers. |
| Rate limits | PASS; pure identity/expiry/capacity/spoofing tests and a real 90-request HTTP test. One client receives 429 with Retry-After; another remains available. |
| Upstream protection | PASS; canonical Surrey provider scope, streamed byte caps, coalesced identical misses, success-only caching and bounded concurrent misses. |
| Browser certification | PASS; [results](../reports/browser/2026-09-02T22-45-49-678Z/results.json). Chromium/Edge 152.0.4191.53, production server, 320/390/1280 px, all four views. No page runtime errors. |
| Browser failure injection | PASS; keyboard/focus/inert welcome, arrow/Enter stop selection, shared Plan/Chat and pending clarification, armed reminder tab survival, no duplicate GPS watches, permission revocation, cancelled delayed setup, corrupt/blocked storage, offline Chat and 14-second stalled ETA refresh removal. |
| Dependency audit | PASS at certification; npm audit reported **0 vulnerabilities**, 463 total dependencies. This is not a penetration test or a permanent assurance. |
| Final trust gate | PASS; [machine report](../data/runtime/unibus-trust-gate-report.json). Fare runtime approximately 45–46 hours old, within the existing unchanged 14-day review gate. |

The network suite is a reproducible diverse sample, not exhaustive enumeration of every OD/date/service combination. The 18 count above describes empty bounded searches, not every positive result marked incomplete. Local timings are measurements, not production latency guarantees.

The [issue register](UNIBUS-ISSUE-REGISTER-2026-09-02.md) records 45 implemented/preserved verified issues and 12 open/deferred conditions, with problem, subsystem, impact, root cause, fix, evidence and disposition. **P0/P1/P2 conditions remain unresolved:** source completeness and physical reminder/passenger validation (P0), reviewed clean-checkout release packaging (P1), bounded-search completeness and UK/new-operator validation (P2). Their presence prevents an unconditional public-production or universal-capability claim.

### Live observation, separate from deterministic proof

The final bounded probe obtained a real high-confidence **Model C** observation for operator FTVA, trip `VJ900e20378ed0011c6b17f112617aae7b7af1da7d`, service date `20260902`, with evidence age 17 seconds. ETA and Catch-It agreed on canonical journey identity; Get-Off setup agreed on exact trip/date and explicitly reported a device-location reminder. [Final observation record](../reports/live-observation-2026-09-02T22-45-45-391Z.json).

An earlier probe also observed a B1-backed SCSO journey. Passenger positions in these probes were **synthetic test coordinates**, not a claim that someone caught or rode the bus. No physical arrival-accuracy, missed-stop, road-crossing safety or background-delivery result is inferred.

A narrow legacy three-stop live probe found no qualifying estimate at 22:36 UTC and failed its positive-observation precondition. Its assertion was not removed. A bounded, network-wide probe subsequently obtained the evidence above. Absence of a qualifying live row remains a correct reason to show Scheduled/unavailable.

## What changed

See the [issue register](UNIBUS-ISSUE-REGISTER-2026-09-02.md), [architecture/API record](UNIBUS-ARCHITECTURE-AND-API.md), and generated [source/runtime hash manifest](../reports/unibus-final-manifest.json).

The continuation fixed per-client public limiting; shared London chronology and geometry; exact live identity and forecast reuse; conservative route-progress ambiguity; repeated stop occurrences and boarding rules; bounded search memory/frontiers; explicit incomplete results; fresh/accurate passenger-location requirements; Get-Off lifecycle and consent wording; canonical Chat clarification and selected-bus routing; stale-response/deadline handling; local-state validation; keyboard/focus/responsive defects; and provider query/memory amplification.

Existing strict fare scope, accessibility behavior, development endpoint guards, retired features, Model C inference and calibrated trust constants were retained. The frozen model was neither retrained nor clamped to conceal contradictory outputs: incoherent trip forecasts fall back consistently.

### Failed attempts retained as engineering evidence

- The first broad network run exhausted a 4 GB Node heap. Root cause was unbounded candidate/frontier growth; bounded retention, deduplication and cooperative yielding fixed it. The same seeded suite now passes.
- Two source-gate literal assertions became stale after adding selected-bus imports and accessibility to shared state. They were updated to the exact new contract, with additional canonical-service checks; no substantive gate was removed.
- An initial strict instant validator rejected valid microsecond ISO timestamps. HTTP regression caught this; timezone-qualified fractional seconds are now accepted while impossible dates and host-local timestamps remain rejected.
- The embedded browser/image tools could not start because the sandbox helper failed. An existing E:-hosted automation runtime and isolated E: browser profiles provided actual production-browser evidence.
- The browser locator treated inert controls as discoverable. Chromium's accessibility tree confirmed the controls were absent; the regression now checks both actual inert ancestry and the accessibility tree.

## Remaining limitations and release prerequisites

1. **Internet release / multi-instance abuse control:** the in-process limiter is a fairness backstop, not a distributed security boundary. Cookie deletion, process restart and multiple instances can reset anonymous buckets. Configure a trusted ingress that strips spoofed identity headers, applies distributed quotas/body/time/concurrency limits, and handles shared-NAT fairness. Never trust arbitrary X-Forwarded-For. Test the actual deployment topology before public release.
2. **Operational data freshness:** runtime files are a coherent local snapshot, not an installed production refresh service. Version and atomically deploy complete validated bundles; rerun trust/parity/fare gates before switching releases. Establish refresh ownership, alerts, rollback, availability monitoring and capacity/soak testing. `/api/health` checks required-file presence, not full semantic freshness or upstream health.
3. **Data completeness:** missing/ambiguous fares, accessibility attributes, timetables or live matches remain withheld. Exact fare coverage is not universal; structural routes without applicable trips are not live service promises. No authoritative cancellation/disruption feed is claimed.
4. **Search completeness:** route search is bounded and heuristic; it can miss a better/valid option. Incomplete is distinct from no route/no service. Future expansion needs stronger timetable-aware search and additional empirical network/date tests, without weakening present constraints.
5. **Catch-It:** walking distance/time is an approximation, not an authoritative pedestrian route or crossing/accessibility proof. No guarantee of boarding, running safety, exact vehicle occupancy or service operation is made.
6. **Get-Off:** experimental, foreground device-location assistance for an explicitly selected exact ride. It is not proof of boarding the correct bus. It requires permission and fresh accurate fixes; background/locked/killed-app delivery, notifications and haptics are not certified. Always check the vehicle display and alight only when safely stopped.
7. **Device and accessibility testing:** tested in desktop Chromium with phone viewports and simulated GPS. Physical Safari/iOS, Android vendors, Firefox, real screen-reader use, contrast across all map tiles, sunlight, battery and road trials remain device-release gates. The keyboard/semantic fixes are not a blanket WCAG conformance claim.
8. **Persistence/offline:** Plan/Chat and armed reminders survive in-app tab switches. Full reload/process termination does not restore an armed ride. There is no certified offline timetable/map package, installed service-worker update strategy or push backend. No stale live estimate should be treated as usable offline.
9. **Hosting/security:** no public HTTPS deployment, reverse-proxy verification, secret rotation, penetration test, CSP nonce migration, cross-origin native API policy or production scaling test was performed. Current CSP still permits inline scripts/styles for the existing Next/inline UI architecture; it is defense in depth, not an XSS proof. Third-party map tiles require an appropriate production usage arrangement.
10. **Workspace hygiene:** substantial staged/unstaged/untracked work predates this continuation. It was preserved, not committed. The pre-existing trailing whitespace in `components/JourneyFinder.tsx:529` remains; global `git diff --check` is not certified clean. Prepare a reviewed release from the manifest; do not assume untracked runtime files/backups are already in source control.

These are explicit scope/deployment constraints, not hidden passes. Local reference-app certification is complete; internet-scale availability, native reliability and UK-wide performance are not certified.

## Automation and reproducibility

From the repository root:

```text
npm run build
node scripts/run-unibus-certification.mjs
npm run start -- -p 3210 -H 127.0.0.1
node scripts/run-unibus-certification.mjs --http
node scripts/test-unibus-live-observation.mjs
node scripts/test-unibus-browser.mjs
```

The browser script requires `UNIBUS_PLAYWRIGHT_MODULE` (or installed playwright-core) and `UNIBUS_BROWSER_EXECUTABLE`; set temporary/profile/cache paths to the allowed workspace. This run used the existing Playwright runtime under E: and Edge's installed executable, without installing packages. HTTP base URL is configurable through `UNIBUS_TEST_BASE_URL`. The runner writes timestamped stdout/stderr and JSON results under `reports/`; it does not hide non-zero exits. Live observation exits 2 when no eligible observation is available.

No recurring job was created. Existing collection/build scripts were not run against or allowed to replace the frozen model/data during certification. There is no verified repository CI or production refresh scheduler configured here. Installing scheduled collection/deployment requires the owner's environment and explicit operational setup.

## Frozen hashes and release handoff

- Original Stage-14 Model C joblib: `41c2348858b01c0fc09dc746fe02082211a2350daba262ff7bb0dbbde3c15f44`.
- Runtime gzip: `7a319374d786ca073d0f817a05272bdad1d3af9cc33376cdfeed62ca9e32b1f7`.
- Original verified read-only at `E:/UniBus-Model-C-Guarded-Installer-V3/evidence/files/11_eta_prediction/pit_eta_stage14_final_model_c_v1.joblib`.
- All critical runtime/source/config/document hashes and checkpoint-presence results are in `reports/unibus-final-manifest.json`. That manifest excludes itself to avoid a circular digest.

The final manifest includes critical styles, all public assets, runtime files (including the retained legacy fare catalogue, explicitly not the active V3 authority), compiled server/static build files and raw certification/browser evidence. Its productionBaselineSha256 identifies the code/config/public/runtime set independently of later document edits; sourceSetSha256, buildSetSha256 and individual hashes identify the final documentation/tooling and compiled artifact sets. No private environment values, node_modules contents or browser profiles are included.

This is an evidence-linked local freeze, not a signed Git release: tests did not emit an atomic source digest at their execution time. The link uses the unchanged post-test source manifest, file modification times predating the build, the retained compiled build and passing downstream results. The final hash verifier detects subsequent changes; a clean-checkout/public-deployment test remains R10. All original evidence and the pre-closure manifest are retained. Only this run's loopback test server was stopped after certification.

The [mobile roadmap](UNIBUS-MOBILE-ROADMAP-2026-09-02.md) is an architectural follow-on only. No native implementation was started.

## Dissertation-safe summary

UniBus was hardened as a Surrey reference system with shared exact transport identities, provenance-aware Estimated/Scheduled states, frozen-model inference, bounded search and fail-closed behavior. Reproducible tests demonstrate selected software invariants and one-time live cross-feature identity consistency. They do not establish universal journey completeness, causal passenger benefit, new predictive accuracy, safe road-level walking guidance, native background reliability or generalisation outside the validated data/scope. Model C's scientific artifact and original inference parity were preserved; engineering integration evidence is reported separately from model evaluation.
