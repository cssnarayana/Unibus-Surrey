# UniBus passenger-flow successor — 3 September 2026

## Disposition

Candidate: `unibus-web-passenger-flow-o74Rz5wWKdY3W5kLiARTb`.

The scoped software gates pass on this local web/reference candidate. **Real laptop geolocation remains unresolved:** isolated Chrome returned timeout errors both through UniBus and through the browser API directly. This is not a certificate of working physical GPS, guaranteed catchability, production load capacity, or a completed public deployment.

The server is left running at [http://127.0.0.1:3210/](http://127.0.0.1:3210/). This loopback address works only on the same laptop while the process is running. Restart if needed from `E:\unibus-clean` with `npm run start -- -p 3210 -H 127.0.0.1`. Rebuilding creates a new build identifier; preserve this candidate before doing that.

## What changed for passengers

- Home timetables no longer require Catch-It-quality GPS. A fresh approximately 106 m fix can show nearby timetable stops and an approximate map position.
- The selected operator and route filter the departure request. The passenger can choose a timetable stop, and that choice survives new GPS coordinates. Without GPS, manual stop search still works.
- A previously accepted location stays available for map/timetable browsing during the current app session. Once old, it is labelled **Last known location**, not live. Permission denial clears it.
- Acquisition keeps one Home watcher and periodically requests a new observation when the watch is silent; there is at most one pending one-shot request in an active attempt.
- Operator display names come from unambiguous published metadata. Internal references are not treated as passenger-facing operator names when a reliable name is available.
- Catch guidance states the current-stop result and can display a reachable downstream alternative. It never invents an alternative to fill the card.
- Repeated policy paragraphs are collapsed into details. Primary text shows the result and next action. Journey cards now expose the boarding stop/access walk so different boarding choices are visible.

A retained general position does **not** maintain Catch-It/Get-Off eligibility. Code cannot turn a browser timeout into real coordinates, or turn reported 105 m uncertainty into a precise fix by changing the label.

## Preservation and scope

The immediately preceding location successor is preserved at [its archive](../backups/unibus-web-location-successor-tRP6FVT-rt2eZ1_NBEgxK/reports/unibus-location-successor-manifest.json). All **785** manifested source/runtime/build/evidence records are verified against their original hashes. At entry, only dev-generated `next-env.d.ts` differed; the observed dev file was saved separately and the archive contains its exact certified production bytes.

The original [reference archive](../backups/unibus-web-reference-4-Pv4wrsK2LLwofDvWBGx/reports/unibus-final-manifest.json) independently passes its unchanged verifier: **779** records, plus the original checkpoint checks. Neither predecessor manifest was overwritten.

- Original baseline: `unibus-web-reference-4-Pv4wrsK2LLwofDvWBGx`.
- Original manifest SHA-256: `7053eaeff440a3e53a141bdca8c071c5e5670326e0e382d938cb8acc6bf0d1e7`.
- Immediate predecessor: `unibus-web-location-successor-tRP6FVT-rt2eZ1_NBEgxK`.
- Immediate predecessor manifest SHA-256: `524b4fccc313bd94b6bc88cbda633d052b188b37a7e46096f1f8b9bc3f0861e5`.

Backup preceded meaningful edits. The final continuity edit also has a [separate working-copy backup](../backups/passenger-flow-pre-final-20260903/NearbyDepartures.tsx). All project writes, browser profiles, temporary files and evidence stayed on E:. No destructive Git, staging, commit, environment-secret change, PWA/Vercel deployment or native implementation was performed.

All `lib/unibus/`, `lib/time/`, `lib/geo/geometry.ts`, runtime transport artifacts and frozen Model C remain hash-identical to the predecessor. Routing, fares, trip matching, trust thresholds and safety decision engines were not weakened.

## Exact changed source/document files

Seventeen files relative to the location successor: eleven production files, five tests/certification scripts and this document. Generated build/evidence inventories are separate in the manifest.

| File | Change |
| --- | --- |
| [app/api/stops/route.ts](../app/api/stops/route.ts) | Add exact operator/line service pairs from canonical stop metadata for nearby timetable filtering. |
| [app/api/vehicles/route.ts](../app/api/vehicles/route.ts) | Add an operator display name only when published metadata is unambiguous; retain feed operation if metadata cannot load. |
| [app/page.tsx](../app/page.tsx) | Share selected service filters with nearby timetables; remove the redundant location banner; keep safety nearest-stop flow separate. |
| [components/BusMap.tsx](../components/BusMap.tsx) | Publish operator/route selection, clear mismatched selected buses, show shared fresh/last-known location and uncertainty, shorten feedback. |
| [components/CatchabilityCard.tsx](../components/CatchabilityCard.tsx) | Show the current-stop result and alternative clearly, use “Start walking now”, and distinguish unavailable evidence from a live estimate. |
| [components/GetOffAlert.tsx](../components/GetOffAlert.tsx) | Shorten primary explanatory copy and retain details; previous uncertainty/expiry clearing and safety policy unchanged. |
| [components/JourneyTicketsPlanner.tsx](../components/JourneyTicketsPlanner.tsx) | Simplify copy and expose boarding stop/access walking on option cards; preserve scheduled/search-limited information. |
| [components/NearbyDepartures.tsx](../components/NearbyDepartures.tsx) — new | Browse nearby/manual timetable stops independently of safety GPS; service-pair filtering, bounded/cancelled requests, explicit selection continuity. |
| [components/TrustedDepartures.tsx](../components/TrustedDepartures.tsx) | Pass exact operator/route filters to the existing ETA endpoint; include them in request identity; collapse provenance text. |
| [hooks/usePassengerLocation.ts](../hooks/usePassengerLocation.ts) | Retain session browsing context and request fresh observations during watch silence; preserve cancellation/denial guards. |
| [lib/geo/passengerLocation.ts](../lib/geo/passengerLocation.ts) | Add browsing-only last-known context and concise feedback; all accuracy/freshness thresholds unchanged from the location successor. |
| [scripts/test-unibus-passenger-flow.mjs](../scripts/test-unibus-passenger-flow.mjs) — new | Actual-engine downstream-stop, negative safety, retained browsing and refresh/cancellation regressions; protected-source hashes. |
| [scripts/test-unibus-location-browser.mjs](../scripts/test-unibus-location-browser.mjs) | Expand to filtered real timetables, selected-stop continuity, retained last-known marker and alternative-stop presentation. |
| [scripts/test-unibus-browser.mjs](../scripts/test-unibus-browser.mjs) | Exercise collapsed details and shared location status while retaining previous behavioral assertions. |
| [scripts/run-unibus-certification.mjs](../scripts/run-unibus-certification.mjs) | Add the passenger-flow gate; record sixteen static gates. |
| [scripts/generate-unibus-passenger-flow-manifest.mjs](../scripts/generate-unibus-passenger-flow-manifest.mjs) — new | Preserve/verify predecessor; bind code/runtime/build to a unique pre-gate snapshot; generate and independently verify successor hashes. |
| [This handover](UNIBUS-PASSENGER-FLOW-2026-09-03.md) — new | Issue disposition, full evidence, limitations and reproduction instructions. |

The Next/React review guided single-owner subscriptions, cleanup and stable effect dependencies. The browser verification workflow checked the complete visible passenger flow, not merely a successful build. The prescribed browser CLI was unavailable, so the installed E: Playwright runtime and installed Chrome were used.

## Old versus new policy

“Accuracy” below means maximum reported uncertainty, not measured ground-truth error. Inclusive boundaries and validation of coordinates, timestamps, future fixes and non-finite values are unchanged.

| Purpose | Previous location successor | This candidate |
| --- | --- | --- |
| Fresh general location | At most 250 m / 60 s | Unchanged |
| Fresh 106 m fix | Approximate map/place suggestions; Home departure selection still depended on stricter location | Approximate map plus nearby timetable browsing for the selected service |
| Silent watch after 60 s | General marker/context cleared | Last accepted point retained for session browsing, explicitly last-known; not refreshed by inventing a timestamp |
| Exact nearest/boarding authority | At most 100 m / 30 s plus existing checks | Unchanged; timetable browsing choice is not an exact boarding recommendation |
| Catch-It | At most 100 m / 30 s plus independent live-trip evidence | Unchanged |
| Get-Off | At most 100 m / 15 s plus existing route-progress/consecutive-fix rules | Unchanged |
| No location | Live feed available; no automatic timetable stop | Live feed and manual timetable search available; no fabricated location |
| Permission revoked | Clear location and active watch | Also clear retained browsing location; late callbacks cannot restore it |

| Browser request | High accuracy | Timeout | Maximum cached age |
| --- | --- | --- | --- |
| Home primary watch, unchanged | true | 10 s | 5 s |
| Lower-accuracy fallback, unchanged | false | 60 s | 30 s |
| New refresh one-shot, checked every 20 s when the observation is old | true | 20 s | 0 |
| Get-Off watch, unchanged | true | 15 s | 4 s |

Browser cache options do not bypass application validation. One-shot geolocation has no physical cancellation handle; cleanup ignores abandoned callbacks. Closing/reloading the page ends session-only retained context. Background browser timer scheduling and notification delivery are not guaranteed.

Nearby candidates are searched within a bounded 1.5 km neighbourhood, filtered using operator/line pairs. Their distances and ordering are browsing aids under approximate GPS, not measured walking routes, exact nearest-stop assertions or permission to board.

## Location diagnosis on the laptop

The [real-provider diagnostic](../reports/browser/2026-09-03T13-09-35-764Z-location/real-provider-diagnostic.json) is separate from simulated passing location tests.

Observed in isolated Chrome on this laptop:

1. App returned HTTP 200 and no page JavaScript errors.
2. Browser permission was granted. Windows machine, user and desktop location settings read Allow; the location service was running.
3. The actual high-accuracy watch returned error 3 after its timeout.
4. The actual low-accuracy fallback also returned error 3.
5. A separate direct browser request, with no UniBus location hook, using `enableHighAccuracy:false, timeout:60000, maximumAge:300000` also timed out.

The [isolated Edge comparison](../reports/browser/2026-09-03T13-09-35-764Z-location/edge-real-provider-diagnostic.json) also returned error 3 for the same direct low-accuracy request. No working alternate-browser provider was established.

No coordinates reached UniBus in those checks. That reproduces acquisition failure independently of the app; it does not identify the underlying OS/network/profile cause. Headless isolated Chrome is not the user's existing interactive profile. The user's screenshot also shows timeout, but a physical recovered fix is still needed to establish normal operation in that profile.

The earlier approximately 106 m browser success does not prove every later request will succeed. If the provider returns such a fresh fix again, the software/browser regressions show that general location/timetables accept it while Catch-It and Get-Off reject it as before. No old home coordinates, IP-derived position or synthetic fixture was injected into production to simulate recovery.

[Chrome location guidance](https://support.google.com/chrome/answer/142065?co=GENIE.Platform%3DDesktop&hl=en) and [Edge location guidance](https://support.microsoft.com/en-us/edge/location-and-privacy-in-microsoft-edge) describe browser/provider dependencies. Permission grants access; this audit does not establish that a provider can currently supply a valid fix.

## Added regressions

- Granted permission, primary timeout, low-accuracy recovery and exact acquisition options.
- Fresh 106 m acceptance for general location with zero Catch-It requests and actual unchanged Catch-It/Get-Off rejection.
- Inclusive accuracy/age boundaries, cached/expired/future/invalid fixes and older fallback ordering.
- Stationary silence: marker/timetable retained as last-known while safety presentation expires.
- Revocation, retry, late callbacks, tab changes and no duplicate Home watchers.
- Real HTTP nearby/ETA requests filtered to Stagecoach South / 1; chosen Nursery timetable persists when synthetic GPS moves.
- Catch alternative UI plus the actual unchanged engine on the published Veterinary School → Nursery sequence.
- No alternative when all candidates are too tight; no decision for 105 m or stale fixes.
- Get-Off uncertain-fix withholding, metric clearing, silent 15 s expiry, recovery, no duplicate alert and disarming.

The actual-engine fixture uses controlled arrivals: Veterinary School in one minute, Nursery in ten minutes, a precise synthetic point between the stops. It yields Nursery with 316 m / four minutes walking and four minutes margin. This is evidence of algorithm behavior, **not a claim that a real current bus can be caught at Nursery**. Production does not contain a Nursery-specific override. Browser positive catch/reminder payloads are explicitly synthetic; timetable responses are real local data.

## Final gates and retained failure

The [input snapshot](../reports/unibus-passenger-flow-inputs-o74Rz5wWKdY3W5kLiARTb.json) binds all code/runtime/compiled bytes before the final gates. Documentation and evidence are added afterward and included in the final manifest.

| Gate | Result and evidence |
| --- | --- |
| Production build | PASS — [build](../reports/certification/2026-09-03T13-09-02-204Z-build/results.json), Next 16.3.3 |
| TypeScript and zero-warning lint | PASS — [static aggregate](../reports/certification/2026-09-03T13-09-39-573Z-static/results.json) |
| Static/passenger/live/deadline/network/trust aggregate | PASS — all 16 gates, same aggregate |
| Location policy/lifecycle | PASS — [54 counted checks](../reports/certification/2026-09-03T13-09-39-573Z-static/location.log) |
| New passenger flow | PASS — [actual engine and lifecycle log](../reports/certification/2026-09-03T13-09-39-573Z-static/passenger-flow.log) |
| Network invariants | PASS — 192 pairs, 870 structural options, 536 scheduled options, 1,283 legs, 611 walking steps, 355 patterns, 22 operators; 18 empty bounded searches — [log](../reports/certification/2026-09-03T13-09-39-573Z-static/network.log) |
| HTTP aggregate, run alone | PASS — all six gates — [results](../reports/certification/2026-09-03T13-12-33-144Z-http/results.json) |
| Expanded location browser | PASS — six scenario groups, no page errors — [Chrome results](../reports/browser/2026-09-03T13-09-35-764Z-location/results.json) |
| Full passenger browser | PASS — nine scenario groups, no page errors — [Chrome results](../reports/browser/2026-09-03T13-10-24-983Z/results.json) |
| Manual timetable without GPS | PASS — real Chrome controls/API, six Nursery departures matching Stagecoach South / 1, no coordinates supplied — [supplemental result](../reports/browser/2026-09-03T13-09-35-764Z-location/manual-timetable-no-gps-verified-results.json) |
| Final trust gate | PASS — [report](../data/runtime/unibus-trust-gate-report.json): 4,923 stop points, 2,729 places, 1,882 fare entries, 97 freshness-checked caches, 909 patterns, 36,260 published trips |
| Frozen Model C | PASS — [1,024 oracle cases](../reports/certification/2026-09-03T13-09-39-573Z-static/model-c-parity.log), 34 features, maximum difference 0, unchanged tolerance 1e-10 |
| Predecessor preservation | PASS — immediate predecessor 785 records; original reference 779 records and checkpoint verification |
| Real laptop/provider acquisition | **NOT PASSED** — granted permission but actual Chrome requests timed out; not combined with the controlled PASS result |

Chrome version: 152.0.7977.75. Browser suites cover 320/390/1280 px widths and reduced motion. The final [alternative-stop screen](../reports/browser/2026-09-03T13-09-35-764Z-location/catch-alternative-phone.png) was visually inspected. The full suite's offline console error is deliberately induced; Node module-reparsing warnings remain in raw test logs.

The supplemental manual-flow check initially used a combobox locator for a control implemented as a dialog button. That [harness failure](../reports/browser/2026-09-03T13-09-35-764Z-location/manual-timetable-no-gps-results.json) is retained. Driving the actual existing dialog passed without an application change or a relaxed behavioral assertion. For use without GPS: select Stagecoach South / Route 1, expand **Choose another stop**, click **Choose a place**, search Nursery and select its published stop.

**A failed attempt is preserved:** [the parallel HTTP run](../reports/certification/2026-09-03T13-12-33-144Z-http/prior-parallel-attempt-results.json) failed passenger-quality because Veterinary School → Alderstead Heath returned `search_limited` with no options. Its [raw failure](../reports/certification/2026-09-03T13-12-33-144Z-http/prior-parallel-passenger-quality-smoke.log) is hashed alongside the passing run. Running the unchanged suite alone passed without any code, test, trust or search-limit change. The initial run coincided with other tests; timing/load is not proven to be the sole cause. Bounded-search reliability under contention remains a limitation. The successful rerun is not load certification.

## Issue register and remaining limitations

| ID | Disposition |
| --- | --- |
| PF01 — approximate location suppresses timetables | Closed in software scope: independent nearby/manual timetable browsing, actual filtered HTTP/browser coverage. |
| PF02 — operator/route selections do not reach departures | Closed: exact service filters shared and forwarded before existing ETA limiting. |
| PF03 — raw operator codes and repetitive wording | Improved: unambiguous published display names and concise action-led copy; technical details remain available. |
| PF04 — silent GPS clears useful passenger context | Closed in software scope: session-only last-known browsing plus fresh acquisition; safety state expires independently. |
| PF05 — alternative stop presentation unclear | Closed in software scope: actual-engine positive/negative tests and explicit alternative UI. Conditional on usable GPS and live-trip evidence. |
| PF06 — real Chrome location still times out | OPEN: reproduced without UniBus; actual interactive-profile recovery/device trial required. No location availability guarantee. |
| PF07 — unnecessary first access walk / apparently duplicated options | OPEN and protected: same-bus boarding alternatives can rank an earlier boarding time above less walking. UI now exposes the distinction; ranker unchanged. |
| PF08 — bounded search sometimes omits a known route | OPEN: one concurrent-run HTTP failure retained; unchanged isolated run passes. No claim of reliable exhaustive search or load capacity. |

The earlier [production issue register](UNIBUS-ISSUE-REGISTER-2026-09-02.md) remains applicable. No source-quality, physical ETA, true pedestrian path, full accessibility, dataset-refresh, release-packaging or regional-coverage issue is closed by this UI/location change. Published destination/headsign and canonical stop names are not forcibly merged without authoritative identity evidence. Scheduled times are not presented as live predictions; fares stay tied to the actual chosen boarding leg.

A physical phone may have different location capabilities, but Android/iPhone/Safari, background/locked-screen behavior and real journeys were not certified here. The [mobile roadmap](UNIBUS-MOBILE-ROADMAP-2026-09-02.md) remains architectural planning only. No PWA, public link, Vercel or native work began.

## Hashes and reproduction

- Original Model C SHA-256: `41c2348858b01c0fc09dc746fe02082211a2350daba262ff7bb0dbbde3c15f44`.
- Runtime Model C gzip SHA-256: `7a319374d786ca073d0f817a05272bdad1d3af9cc33376cdfeed62ca9e32b1f7`.
- [Successor manifest](../reports/unibus-passenger-flow-manifest.json) contains individual hashes, exact changed-file inventory, source/production/build set hashes and all gate evidence.
- Manifest digest is written beside it as `reports/unibus-passenger-flow-manifest.json.sha256`.

Read-only verification:

```powershell
node scripts/generate-unibus-passenger-flow-manifest.mjs --verify
node backups/unibus-web-reference-4-Pv4wrsK2LLwofDvWBGx/scripts/generate-unibus-final-manifest.mjs --verify
```

Reproduction uses the existing build/static/HTTP runner and the two browser scripts in this report. Keep all temporary/browser paths on E:, and run the HTTP suite without competing network/browser test jobs when reproducing the isolated result. Do not describe that execution mode as a concurrency benchmark.

Stopping point: the scoped successor software changes and evidence are complete once manifest verification passes. The unresolved real-location and bounded-search conditions above prevent a claim that every requested passenger scenario is reliably working on this laptop today.
