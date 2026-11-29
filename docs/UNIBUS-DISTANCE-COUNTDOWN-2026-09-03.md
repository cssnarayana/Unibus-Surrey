# UniBus distance and leave-time successor — 3 September 2026

Candidate: **unibus-web-distance-countdown-f7PUdlLXf-Lj-3fYOwlHb**.

Status: all required local web/reference gates passed. This is not public deployment, physical-device precision certification or a guaranteed bus connection. The final file hashes are in the [successor manifest](../reports/unibus-distance-countdown-manifest.json); its digest is saved alongside it as unibus-distance-countdown-manifest.json.sha256.

## Scope and preservation

The user's latest clarification cancelled the proposed external pedestrian-routing integration: show distance using existing data, with no new API or walking markers. No provider adapter, account, dependency, endpoint, coordinate transfer to FOSSGIS, PWA, Vercel or native application work was added.

Predecessor **unibus-web-passenger-flow-o74Rz5wWKdY3W5kLiARTb** remains preserved in `backups/unibus-web-passenger-flow-o74Rz5wWKdY3W5kLiARTb`. All 800 manifest records were verified before copying and checked in the archive. Its [manifest](../reports/unibus-passenger-flow-manifest.json) remains unchanged, SHA-256 `656b6a7661d1d8253b0ebba11ed4ccdb58fe585aac78c0eb7c22f5857cbaadd7`.

The earlier location successor and original **unibus-web-reference-4-Pv4wrsK2LLwofDvWBGx** archive/manifests remain present and untouched. No Git staging, commit, reset or removal of user changes was performed.

## Old versus new behaviour

| Area | Predecessor | Successor |
| --- | --- | --- |
| Selected bus and coarse GPS | Entire catch card blocked, including arrival | Existing timetable API supplies the exact selected vehicle's ETA at the chosen stop, independently of passenger GPS eligibility |
| Distance to chosen timetable stop | Primarily embedded in nearby dropdown suggestions | Named-stop card shows approximate straight-line distance from current or clearly labelled last-known position |
| Walking distance | Existing straight-line allowance and GPS uncertainty | Same policy, explicitly labelled estimated walking distance; not a measured footpath |
| Positive catch decision | Always “Start walking now” | “Leave in about X min” or “Leave now”, based on full arrival timestamps |
| Timing | Rounded ETA minutes could overstate time remaining | Actual epoch deadline, rounded-down wait, existing buffer plus minimum catch margin retained |
| Refresh/expiry | No explicit leave deadline | 20-second presentation cap bounded by existing passenger/bus freshness, cancellation, expiry and earlier-ETA tightening |
| Alternative stop | Protected engine's same-trip downstream options | Same approved candidates only; an expired/too-tight candidate cannot be promoted |

Formula: leave deadline = arrival timestamp − estimated walking time − safety buffer − existing minimum catch margin (1 minute). Displayed wait is floored, not rounded up. A later independently refreshed arrival cannot extend a previously checked deadline; an earlier arrival can shorten it.

The selected timetable place and a catch recommendation may be different stops; both are named. Approximate general location does not claim an exact boarding point or safe catchability.

Unchanged policies: general fresh location ≤250 m and ≤60 s; Catch-It ≤100 m and ≤30 s; Get-Off ≤100 m and ≤15 s; verified vehicle observation ≤90 s. Session-only last-known browsing survives watch silence, but not permission revocation. Frozen walking policy remains 80 m/min, 1.25 straight-line allowance, 1,300 m maximum catch walk, 2/3 minute buffer and existing margins.

## Exact files changed

Production files (six):

- [app/api/catchability/route.ts](../app/api/catchability/route.ts): enrich the existing response with conservative presentation deadlines; no new endpoint.
- [app/page.tsx](../app/page.tsx): pass selected bus/current-stop context to the existing nearby block.
- [components/NearbyDepartures.tsx](../components/NearbyDepartures.tsx): share its selected stop and coordinates with the catch card.
- [components/CatchabilityCard.tsx](../components/CatchabilityCard.tsx): distance, independent exact-vehicle ETA, timed leave/alternative presentation and bounded refresh cleanup.
- [lib/passenger/busArrival.ts](../lib/passenger/busArrival.ts): verify forecast identities and attach stricter deadlines outside the frozen engine.
- [lib/passenger/leaveTime.ts](../lib/passenger/leaveTime.ts): pure countdown, exact-vehicle selection and earlier-arrival refinement.

Verification/documentation files (six):

- [scripts/test-unibus-leave-time.mjs](../scripts/test-unibus-leave-time.mjs)
- [scripts/test-unibus-distance-browser.mjs](../scripts/test-unibus-distance-browser.mjs)
- [scripts/test-unibus-location-browser.mjs](../scripts/test-unibus-location-browser.mjs)
- [scripts/run-unibus-certification.mjs](../scripts/run-unibus-certification.mjs)
- [scripts/generate-unibus-distance-countdown-manifest.mjs](../scripts/generate-unibus-distance-countdown-manifest.mjs)
- This handover document.

Generated build, snapshots, reports, screenshots and manifest are recorded separately. No package or runtime dataset changes. All `lib/unibus/`, `lib/time/` and `lib/geo/geometry.ts` bytes match the predecessor.

## Final gates

| Gate | Result / evidence |
| --- | --- |
| Production build | PASS — [build](../reports/certification/2026-09-03T13-53-48-967Z-build/results.json) |
| TypeScript, lint, passenger/location/leave-time, rate limits, chronology, live invariants, deadlines, upstream bounds, network, timezone, Model C, fares, final trust gate | PASS, all 17 — [static](../reports/certification/2026-09-03T13-54-17-824Z-static/results.json) |
| Production, interaction, live ETA, Model C integration, passenger quality, HTTP contracts | PASS, all six, run without concurrent browser/network suites — [HTTP](../reports/certification/2026-09-03T13-56-52-760Z-http/results.json) |
| Existing location/browser regressions, expanded | PASS, six groups — [location](../reports/browser/2026-09-03T13-54-31-885Z-location/results.json) |
| Distance, exact bus, changing stops, stalls, cancellation, permission revocation | PASS, four groups — [distance](../reports/browser/2026-09-03T13-54-45-596Z-distance/results.json) |
| Full passenger web workflows and responsive layouts | PASS, nine groups — [browser](../reports/browser/2026-09-03T13-55-12-825Z/results.json) |

New regressions cover midnight absolute timestamps, fractional-minute boundaries, flooring waits, invalid/expired data, wrong bus/trip/date/stop, duplicate forecasts, stale/future observations, 106 m withholding, no promotion of rejected candidates, and earlier-arrival tightening. The actual Veterinary School/Nursery stop sequence is tested with explicitly synthetic bus timings, not a claim about a currently running bus.

All original recovery, stationary-silence, revocation, no-duplicate-watchers and Get-Off clearing assertions remain. React review uses primitive effect dependencies, independent arrival/safety refreshes, abort/key guards and interval/listener cleanup. The browser-verification skill used the existing E-drive Playwright setup because agent-browser was unavailable. Chrome 152 rendered Home/Plan/Chat without runtime errors, and the final distance/countdown screenshot was visually inspected.

One preliminary distance-browser run failed because its synthetic stops omitted operator/route service identities. The app correctly filtered them out. The fixture was corrected without weakening assertions; the [failed attempt](../reports/browser/2026-09-03T13-49-58-606Z-distance/results.json) and [corrected preliminary run](../reports/browser/2026-09-03T13-51-28-579Z-distance/results.json) are preserved.

Model C: 1,024 oracle cases, maximum absolute prediction difference 0, tolerance 1e-10. Original artifact SHA-256 `41c2348858b01c0fc09dc746fe02082211a2350daba262ff7bb0dbbde3c15f44`; runtime SHA-256 `7a319374d786ca073d0f817a05272bdad1d3af9cc33376cdfeed62ca9e32b1f7`.

## Scoped issue register and limitations

- D01 closed: coarse GPS no longer hides an independently verified selected-bus ETA.
- D02 closed: chosen-stop distance is visible and distinguishes current from last-known position.
- D03 closed: unconditional “start now”, stale leave presentation and optimistic minute rounding replaced with bounded deadlines.
- D04 closed: wrong-bus arrival substitution prevented; exact identity, cancellation and stale-response tests pass.
- D05 limitation retained by user choice: straight-line distance/allowance cannot measure real footpaths, crossings, barriers, access or walking speed.
- D06 field limitation: Windows/Chrome permission does not guarantee acquisition or ≤100 m accuracy. The user reported a recovered approximately 105 m fix; this is useful for browsing, not eligible for a personal catch/Get-Off decision.
- D07 coverage: an ETA can be absent when this selected vehicle has no fresh exact trip/stop match in the existing result set; published timetables remain separate.
- D08 inherited: bounded planner search/ranking, data coverage, concurrent-load and field-validation limitations remain as documented in the [original issue register](UNIBUS-ISSUE-REGISTER-2026-09-02.md) and [predecessor handover](UNIBUS-PASSENGER-FLOW-2026-09-03.md). This work does not close public-deployment or native-delivery limitations.

Local app remains available at [127.0.0.1:3210](http://127.0.0.1:3210/). Refresh Chrome to load this successor. No physical route, GPS accuracy or guaranteed boarding claim is made.
