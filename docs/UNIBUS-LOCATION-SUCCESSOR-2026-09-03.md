# UniBus location successor — 3 September 2026

## Disposition

PASS for the scoped local web/reference location successor candidate:
`unibus-web-location-successor-tRP6FVT-rt2eZ1_NBEgxK`.

Production build ID: `tRP6FVT-rt2eZ1_NBEgxK`. This is a different build and source baseline, not a byte-identical recertification of `unibus-web-reference-4-Pv4wrsK2LLwofDvWBGx`.

Only the approved general-location, location-feedback and Get-Off presentation work was implemented. No PWA, Vercel, public deployment, native implementation or unrelated transport refactor was performed. All writes, backup copies, browser profiles and evidence remained on E:. No Git reset, checkout, staging or commit was performed; the pre-existing dirty/staged/untracked worktree remains user-owned.

## Predecessor preservation

The [predecessor archive](../backups/unibus-web-reference-4-Pv4wrsK2LLwofDvWBGx/reports/unibus-final-manifest.json) contains the certified source, runtime, production build and evidence, the original manifest/digest, the original checkpoint backup targets and a copy of the frozen original Model C artifact. The unchanged predecessor verifier passes against that archive: 779 records, comprising 230 source files, 10 runtime artifacts, 505 build files, 33 evidence files and one source-comparison record. Its checkpoint verification also passes.

At entry, the only recorded manifest drift was the generated `next-env.d.ts`: a development run had changed its two generated imports to `.next/dev/types/`. The observed file was saved separately in the archive. Only the archive's generated imports were restored to the certified `.next/types/` values, recovering the exact certified hash. The successor production build naturally generates the production imports. No predecessor application source or certified evidence was rewritten to match the successor.

- Predecessor manifest SHA-256: `7053eaeff440a3e53a141bdca8c071c5e5670326e0e382d938cb8acc6bf0d1e7`.
- Predecessor production baseline SHA-256: `b2a904489f9daaaee0ecce8b01cabee096e3c3d51aeff742629f3ccab432fcc2`.
- The original [working release manifest](../reports/unibus-final-manifest.json) and earlier certification documents remain unchanged. Their hashes describe the predecessor, not current successor source. Run the predecessor verifier from its archive, not against changed successor files.

## Exact source/document changes relative to the predecessor

Thirteen files: seven production files, five test/certification files and this handover. Generated build files, timestamped evidence, input snapshot and final manifests are listed separately in the successor manifest.

| File | Change and reason |
| --- | --- |
| [lib/geo/passengerLocation.ts](../lib/geo/passengerLocation.ts) | General usability assessment, independent safety UI eligibility, shared quality/reason labels and fix identity. |
| [hooks/usePassengerLocation.ts](../hooks/usePassengerLocation.ts) — added | One Home/map acquisition owner, bounded low-accuracy fallback, expiry, retry, revocation and late-callback guards. |
| [app/page.tsx](../app/page.tsx) | Consume shared location state; invalidate automatic nearest-stop guidance independently of general map usability; retain no-default-stop assurance. |
| [components/BusMap.tsx](../components/BusMap.tsx) | Remove its separate GPS ownership; render shared marker/uncertainty and reason feedback; offer non-authoritative approximate-place suggestions. |
| [components/CatchabilityCard.tsx](../components/CatchabilityCard.tsx) | Gate client requests using unchanged safety eligibility and show accurate quality/unavailability feedback. |
| [components/TrustedDepartures.tsx](../components/TrustedDepartures.tsx) | Distinguish location quality from a selected departure stop; no invented stop for approximate location. |
| [components/GetOffAlert.tsx](../components/GetOffAlert.tsx) | Clear stale phase/distance/accuracy on uncertainty, expiry and visibility changes; preserve decision policy and notification deduplication. |
| [scripts/test-unibus-location.mjs](../scripts/test-unibus-location.mjs) — added | Deterministic policy/lifecycle regressions and protected-domain hash assertions. |
| [scripts/test-unibus-location-browser.mjs](../scripts/test-unibus-location-browser.mjs) — added | Production-browser location recovery, uncertainty, expiry, cancellation and Get-Off presentation regressions. |
| [scripts/test-unibus-browser.mjs](../scripts/test-unibus-browser.mjs) | Adapt existing revocation/recovery expectations to explicit watch cancellation and retry; retain prior behavioral checks. |
| [scripts/run-unibus-certification.mjs](../scripts/run-unibus-certification.mjs) | Add the location gate and an evidence-recording production-build mode. |
| [scripts/generate-unibus-location-successor.mjs](../scripts/generate-unibus-location-successor.mjs) — added | Preserve predecessor identity; bind final gates to a pre-gate input snapshot; generate and verify successor hashes. |
| [docs/UNIBUS-LOCATION-SUCCESSOR-2026-09-03.md](UNIBUS-LOCATION-SUCCESSOR-2026-09-03.md) — added | This scoped handover, issue disposition and evidence index. |

No API route, `lib/unibus/` implementation, time/geometry engine, runtime transport dataset, fare/routing/trip-matching policy, trust-gate script, package dependency or Model C artifact changed from the predecessor. The final generator verifies the protected hashes and rejects other existing-source changes. `next-env.d.ts` has no final difference from its certified production contents.

## Old versus new location policy

Accuracy is a maximum reported uncertainty, not proof of actual error. Age limits are inclusive; invalid/non-finite/out-of-range coordinates, negative accuracy, invalid timestamps and future fixes are rejected.

| Purpose | Predecessor | Successor |
| --- | --- | --- |
| General Home/map/nearby usability | At most 100 m uncertainty and 30 s old; shared with the stricter gate | At most 250 m uncertainty and 60 s old, for bounded general orientation only |
| Approximate fix | A fresh 106 m fix was rejected by the map gate | Greater than 100 m through 250 m is labelled **Approximate location**, with reported uncertainty, map circle and non-authoritative nearby-place suggestions |
| Automatic nearest-stop/boarding-related guidance | Fine, fresh location required | Still requires at most 100 m / 30 s; general-only eligibility does not establish an exact nearest stop, boarding bay or automatic departure stop |
| Catch-It eligibility | At most 100 m / 30 s, plus independent transport evidence checks | Unchanged; the server policy remains the final authority |
| Get-Off eligibility | At most 100 m / 15 s, plus route-progress and consecutive-fix checks | Unchanged; uncertain fixes withhold reminders and now also clear old presentation |

The 250 m / 60 s general bounds allow neighbourhood orientation without accepting kilometre-scale or long-expired fixes. They are not new safety thresholds or an assertion that a particular stop is reachable. A fine fix older than 30 s can remain visible for general orientation until 60 s, but cannot keep automatic nearest-stop/Catch-It eligibility.

Acquisition options:

| Request | `enableHighAccuracy` | `timeout` | `maximumAge` |
| --- | --- | --- | --- |
| Home/map primary `watchPosition` — unchanged | `true` | 10,000 ms | 5,000 ms |
| New fallback `getCurrentPosition`, after primary timeout/provider failure without a usable fix | `false` | 60,000 ms | 30,000 ms |
| Get-Off `watchPosition` — unchanged | `true` | 15,000 ms | 4,000 ms |

Browser request `maximumAge` is not the application's acceptance threshold: returned fixes are independently validated. Only one Home/map watcher and at most one pending fallback per active attempt are owned. A separate Get-Off watcher exists only while a reminder is armed. Cleanup/retry ignores late callbacks; error-code-1 denial/revocation clears the active watcher and location. The browser's one-shot API has no cancellation handle, so an abandoned fallback's callback is ignored rather than claimed to be physically cancelled.

Location status is independent of vehicle-feed status. Finding, timeout, provider unavailable, denied/revoked, approximate, expired, invalid and insufficient-accuracy states are distinguishable. One shared expiry state clears the Home guidance, map marker, uncertainty circle and approximate-place suggestions after silent-watch expiry. The existing nearest lookup's 20 s / 60 m reuse bounds are retained; asynchronous results are tied to the fix and cannot restore expired authority.

Get-Off presentation expiry occurs immediately after the unchanged 15 s acceptance boundary. Uncertain fixes, expiry and visibility transitions clear old distance/accuracy and strong phase presentation. Recovery still needs the existing consistent fixes; already-fired device alerts are not duplicated. No safety evaluator was edited.

## Added regressions and issue disposition

The deterministic location suite reports **54 counted checks**, plus exact request-option and protected-domain hash assertions. The additional production-browser suite reports **five scenario groups**; these are not five physical passenger/device trials.

| ID | Diagnosed issue | Successor disposition / evidence |
| --- | --- | --- |
| L01 | General discovery unnecessarily rejected a fresh approximately 106 m fix | Closed in software scope: general assessment accepts it while actual unchanged Catch-It and Get-Off evaluators reject it. |
| L02 | Granted permission plus timeout was presented like generic location loss | Closed in software scope: bounded lower-accuracy fallback and distinct timeout/provider/permission feedback; later recovery tested with browser permission granted. |
| L03 | Home could expire while the map retained a stationary marker | Closed in software scope: one shared state/expiry owner; browser verifies Home, marker, circle and suggestions clear together. |
| L04 | Old nearest/boarding-related guidance could outlive safety freshness | Closed in software scope: 30 s safety expiry independently withholds it while 60 s general orientation can remain. |
| L05 | Retry, late callbacks or revocation could revive cancelled state | Closed in software scope: cancellation, old fallback ordering, error-after-recovery, denied callbacks and watcher counts tested. |
| L06 | Get-Off retained confident phase/metrics after an uncertain fix or silence | Closed in software scope: 106 m withholding, 15 s presentation expiry, clearing, recovery and alert deduplication tested. |

Boundary coverage includes 0/100/100.0001/106/250/250.0001 m, 15/30/60 s inclusive limits and just-over values, cached/expired/future/out-of-range fixes, NaN/infinite values, stationary silence, unavailable providers, permission revocation and no duplicate watchers. The full browser suite also retains delayed Get-Off setup cancellation on journey change.

No prior open release condition is marked closed by this location change. In particular, the [predecessor issue register](UNIBUS-ISSUE-REGISTER-2026-09-02.md) R01–R12 remains applicable, including unresolved source/field-validation, release-packaging and regional-generalisation conditions.

## Final gate results

All results below are from the final build, not the earlier candidate attempts. The [input snapshot](../reports/unibus-location-successor-inputs.json) was captured after the final build and before the final static/HTTP/browser gates. The manifest verifies unchanged code, runtime and compiled bytes against that snapshot. The documentation was added afterward and is hashed in the final manifest.

| Gate | Result / final evidence |
| --- | --- |
| Production build | PASS — [build results](../reports/certification/2026-09-03T00-22-38-888Z-build/results.json), Next 16.3.3 production build |
| TypeScript | PASS — `tsc --noEmit --incremental false` |
| Lint | PASS — `eslint --max-warnings=0` |
| Static/contract/invariant aggregate | PASS, all **15 gates** — [results and raw-log index](../reports/certification/2026-09-03T00-25-49-478Z-static/results.json) |
| New location unit/lifecycle suite | PASS, **54 counted checks** — [raw log](../reports/certification/2026-09-03T00-25-49-478Z-static/location.log) |
| Passenger, live, deadline, chronology, rate limit, upstream bounds, timezone and fare-parser tests | PASS within the static aggregate; no assertion/trust threshold relaxed |
| Network invariants | PASS — **192 pairs**, 870 returned structural options, 536 scheduled options, 1,283 legs, 611 walking steps, 355 patterns, 22 operators; 18 empty bounded searches — [log](../reports/certification/2026-09-03T00-25-49-478Z-static/network.log) |
| HTTP regression aggregate | PASS, all **6 gates** — production, interaction, live ETA, Model C integration, passenger quality and HTTP contracts — [results](../reports/certification/2026-09-03T00-26-02-054Z-http/results.json) |
| Expanded location browser certification | PASS, **5 scenario groups**, no page errors — [results](../reports/browser/2026-09-03T00-28-52-492Z-location/results.json) |
| Full passenger browser certification | PASS, **9 scenario groups**, no page errors — [results](../reports/browser/2026-09-03T00-29-03-578Z/results.json) |
| Final trust gate | PASS — [report](../data/runtime/unibus-trust-gate-report.json); 4,923 stop points / 2,729 places, 1,882 fare entries, 97 freshness-checked fare caches, 909 patterns and 36,260 published trips |
| Frozen Model C parity/runtime/integrity | PASS — **1,024 oracle cases**, 34 features, maximum absolute difference **0**, unchanged tolerance **1e-10** — [parity log](../reports/certification/2026-09-03T00-25-49-478Z-static/model-c-parity.log) |
| Predecessor archive verification | PASS, 779 records and frozen identity, using its unchanged verifier |
| Successor hashes/inventory | [Successor manifest](../reports/unibus-location-successor-manifest.json); verify with the read-only command below |

Browser: Edge/Chromium `152.0.4191.53`, headless desktop, production server at loopback. Tests cover 320/390/1280 px widths and reduced motion; the final [approximate-location phone-viewport screenshot](../reports/browser/2026-09-03T00-28-52-492Z-location/approximate-phone.png) was also visually inspected. Both browser suites use controlled GPS callbacks; the new Get-Off presentation scenarios use explicitly synthetic setup data, not a claim about an observed bus journey. The full suite's `ERR_INTERNET_DISCONNECTED` is the deliberate offline scenario, not an unexplained page error. Node's pre-existing module-reparsing warning is retained in raw logs; lint has zero warnings.

Earlier failed attempts are retained, not presented as passes: the first new location browser run used a locator dependent on the button still saying “Turn off” after correct disarming; that locator was anchored to the stable Get-off heading without removing its assertion. An intermediate static run failed the unchanged trust script's literal “no default stop assumed” check. The visible assurance was retained in Home feedback, then the production build and all final gates above were rerun. No trust script or safety threshold was altered to force a pass.

## Frozen hashes and reproducibility

- Original read-only Model C artifact SHA-256: `41c2348858b01c0fc09dc746fe02082211a2350daba262ff7bb0dbbde3c15f44`.
- Runtime Model C gzip SHA-256: `7a319374d786ca073d0f817a05272bdad1d3af9cc33376cdfeed62ca9e32b1f7`.
- Successor source, production/runtime, compiled-build and per-file hashes are in the successor manifest; its digest is in `reports/unibus-location-successor-manifest.json.sha256`. Do not rewrite the predecessor manifest or pretend its original verifier describes the changed working tree.

Read-only verification from `E:\unibus-clean`:

```powershell
node scripts/generate-unibus-location-successor.mjs --verify
node backups/unibus-web-reference-4-Pv4wrsK2LLwofDvWBGx/scripts/generate-unibus-final-manifest.mjs --verify
```

Gate runners are `node scripts/run-unibus-certification.mjs --build`, `node scripts/run-unibus-certification.mjs`, and `node scripts/run-unibus-certification.mjs --http`. Browser runners are the two scripts listed above. HTTP/browser gates require a fresh loopback production server (`npm run start -- -p 3210 -H 127.0.0.1`) and the existing browser runtime settings documented in the [earlier gate guide](UNIBUS-CERTIFICATION-GATES-2026-09-02.md). Rebuilding changes the build identifier and is a new candidate; preserve this manifest before doing so. The final temporary server started for this certification was stopped after the gates.

## Remaining limitations and stop point

This passes the requested software successor gates, not physical laptop/phone or public-production certification. It does not prove that the actual Windows provider will return a fix within 60 seconds, nor that Android/iPhone accuracy, Safari, background timers, locked-screen notifications or real-journey reminder performance meet any guarantee. A real provider/device trial remains necessary. Expiry callbacks execute subject to normal browser scheduling; foreground software behavior is what these tests establish.

Approximate place suggestions are orientation aids, not exact nearest-stop/bay selection, pedestrian routing or safe catchability. Catch-It/Get-Off remain advisory and fail closed under their existing rules. Runtime data freshness is time-dependent. Existing deployment ingress, atomic data refresh/rollback, hosting/load, transport coverage, accessibility, clean-checkout packaging and UK expansion limits remain open. No full WCAG conformance, safe-bus occupancy or physical ETA improvement is claimed.

The approved location successor is the stopping point. PWA/Vercel/native work remains deferred pending a separate request.
