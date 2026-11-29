# UniBus P0–P6 issue register — 2 September 2026

“Closed” means fixed and verified within the local reference-app scope. It does not mean that every production topology, real device or future data revision has been certified. Evidence paths and limits are in the [certification report](UNIBUS-HARDENING-CERTIFICATION-2026-09-02.md).

## Implemented and verified

| ID | Priority | Systemic issue | Disposition / verification |
| --- | --- | --- | --- |
| C01 | P0 | Local timezone/day arithmetic corrupts DST and overnight chronology | Closed: shared London epoch conversion, service calendar, DST/extended-day/timezone tests. |
| C02 | P0 | Pathological next-day transfer presented as a usable connection | Closed: existing 120-minute transfer ceiling and minimum same-stop connection retained; tested including final walks. |
| C03 | P0 | Repeated stop occurrence resolved by first ATCO match | Closed: exact board/alight indices and unambiguous forward-leg validation; loop tests. |
| C04 | P0 | Boarding/alighting where published restrictions disallow ordinary use | Closed: regular pickup/dropoff only; request-only stops are not silently treated as ordinary boarding. |
| C05 | P0 | Accessibility preference does not influence real planning | Closed/preserved: less-walking ranking and no-inter-stop-walk filter reach the engine; no unproven step-free claim. |
| C06 | P0 | ETA and Catch-It use separate progress/time interpretations | Closed: canonical live trip resolver and shared trip forecast; deterministic and observed HTTP identity tests. |
| C07 | P0 | Ambiguous looping geometry or multiple vehicles can produce arbitrary match | Closed: nonadjacent segment ambiguity and conflicting trip matches withhold guidance; no threshold widening. |
| C08 | P0 | Stale/future observations continue to qualify as live | Closed: exact 90-second elapsed boundary and future rejection; regression at 90,001 ms. |
| C09 | P0 | Model delay added to departure after dwell instead of target arrival | Closed: forecast uses published target arrival plus delay; published departure remains separate; dwell regression. |
| C10 | P0 | Independent target predictions contradict route order | Closed: trip-wide coherent B1/Scheduled fallback, not clamping or modifying frozen outputs. |
| C11 | P0 | Late buses disappear because scheduled departure already passed | Closed: existing residual/freshness envelope used to retrieve candidates, enrich, then limit/filter. |
| C12 | P0 | Busy stop result limit removes requested exact trip | Closed: exact identity filtering precedes limits. |
| C13 | P0 | Catch-It trusts client vehicle snapshots or stale/inaccurate passenger GPS | Closed: server vehicle identity only; GPS age/accuracy required, uncertainty included in walking distance. |
| C14 | P0 | Catch-It margin disagrees with displayed bus/walk/buffer values | Closed: one explicit margin equation and downstream pickup validation. |
| C15 | P0 | Get-Off triggers on straight-line proximity without exact ride progress | Closed as a foreground reminder: exact leg path, progression/ambiguity checks and two consistent fixes. Native delivery remains outside certification. |
| C16 | P0 | Same-name places or Chat numbers silently choose wrong stop | Closed: canonical IDs, unique contextual labels, pending clarification re-resolved on server; exhaustive identity and HTTP tests. |
| C17 | P0 | Chat selected-bus questions are mistaken for bare place names | Closed: selected-bus intent precedes clarification parsing and calls canonical services. |
| C18 | P0 | Guessed fare scope, passenger category, reverse direction or conflicting amount | Closed/preserved: exact FareTable/product/passenger/line/date/direction rules; unavailable/ambiguous instead of invented price. |
| C19 | P1 | Geometry, chronology and walking policy drift across consumers | Closed for active transport decisions: shared helpers/policy; Map distance delegates; calibrated projection reference preserved. Dormant legacy UI is not a second exposed journey engine. |
| C20 | P1 | Home, Plan and Chat maintain incompatible journey/passenger context | Closed: shared IDs, date, passenger, accessibility and selected journey; revision guards and browser continuity tests. |
| C21 | P1 | Retired/preview endpoints expose separate passenger truth | Closed/preserved: redirects/retirement and production development-route guards pass. |
| C22 | P2 | Fixes apply only to known stop/route examples | Closed as an audit method: no new route/stop-specific production patches; seeded 192-pair and whole-stop identity tests. Generalisation beyond Surrey not claimed. |
| C23 | P2 | Incomplete search is indistinguishable from absence of service | Closed: resource/candidate/frontier pruning reported explicitly; verified partial options are not called exhaustive. |
| C24 | P3 | Broad search exhausts Node heap | Closed: bounded candidates, deduplication, bounded frontier/concurrent unique searches, cooperative yielding; formerly failing suite passes. |
| C25 | P3 | Old/out-of-order search response overwrites newer state | Closed: cancellation plus request-key guards in active planner/autocomplete; stale selections not reused for fare identity. |
| C26 | P3 | Response deadline ends at headers, stalled body hangs UI | Closed: deadline remains active through body delivery; actual stalled HTTP-body regression. |
| C27 | P3 | Refresh timeout leaves previous live ETA visible | Closed: timeout clears evidence; browser synthetic-estimate/stalled-refresh test proves removal. |
| C28 | P3 | Map requests overlap or lack deadlines | Closed: bounded requests, in-flight guard and unmount cancellation. |
| C29 | P3 | GPS expiry/revocation leaves nearest-stop guidance current | Closed: invalid/stale fixes withheld, nearest state expires/clears, stale lookup completion ignored. |
| C30 | P3 | Tab switches discard clarification or stop an armed reminder | Closed: retained view state; browser tests verify no duplicate GPS watches. |
| C31 | P3 | Delayed Get-Off setup starts a watcher after unmount | Closed: generation/abort guards; delayed-response browser test. |
| C32 | P3 | Revoked permission/background return leaves misleading reminder phase | Closed within foreground scope: disarm on location error, resume requires fresh fixes, background warnings and no background guarantees. |
| C33 | P3 | Corrupt or blocked local storage crashes profile | Closed: typed bounded defaults and visible save failure; browser injection tests. |
| C34 | P4 | Public passenger endpoints share one global limiter bucket | Closed: signed anonymous identity or explicitly trusted proxy identity; unchanged endpoint quotas; real HTTP isolation test. |
| C35 | P4 | Spoofed forwarding headers or identity churn reset active buckets | Closed within process: configured single-IP validation, HMAC identity, bounded map with no active eviction; distributed abuse remains R01. |
| C36 | P4 | Oversized/malformed input, impossible dates or unsafe coordinate parsing | Closed: streaming JSON limits, strict query/instant checks, numeric coordinate bounds and 400/413/415 responses. |
| C37 | P4 | Clients expand BODS scope/cache keys through provider filters | Closed: canonical deployment box, local operator/line filtering, public box expansion rejected. |
| C38 | P4 | Unbounded provider bodies/concurrent misses | Closed: streamed BODS 16 MiB/weather 1 MiB caps, 8/16 concurrent miss limits, success-only cache and coalescing tests. |
| C39 | P4 | Public provider failures disclose sensitive diagnostics | Closed for audited passenger routes: generic errors; provider response body withheld from production-facing diagnostics. |
| C40 | P5 | Build success substitutes for network/behavior proof | Closed: deterministic runner, raw logs, HTTP contracts, browser failure injection, parity, final trust report and hashes. |
| C41 | P6 | Welcome overlay allows keyboard interaction behind it | Closed: focus containment/inert background; actual Chromium accessibility-tree assertion. |
| C42 | P6 | Stop suggestions lack keyboard selection/unique labels | Closed: combobox/listbox semantics, arrows/Enter/Escape and canonical contextual labels. |
| C43 | P6 | Inline styles suppress visible keyboard focus | Closed: visible high-contrast focus rule; active controls inspected in production browser. |
| C44 | P6 | Chat content can force phone-width overflow | Closed: grid containment/wrapping; all four views tested at 320, 390 and 1280 px. |
| C45 | P6 | Alert wording implies certain boarding or unsafe immediate alighting | Closed: explicit “I’m on board” start and advisory wording, not confirmation of vehicle occupancy or instruction to step into traffic. |

## Explicit open release conditions and deferred scope

| ID | Priority / owner | Condition | Required exit evidence |
| --- | --- | --- | --- |
| R01 | P4 release gate / deployment owner | Process-local fairness is not distributed abuse protection; cookies can be cleared; NAT identities can be shared | Sanitising trusted ingress, distributed quotas, body/time/concurrency caps and multi-instance/NAT/spoofing tests. |
| R02 | P3 release gate / data operations | Runtime refresh, atomic version switching and rollback are not installed production services | Owned refresh schedule, complete-bundle validation/hashes, stale-data alerts, rollback exercise and deployment monitoring. |
| R03 | P3 release gate / deployment owner | No production TLS/proxy/scale/soak certification | Actual hosting smoke, capacity and prolonged degraded-upstream tests; no secrets in logs/bundles. |
| R04 | P0 capability limit / transport data | Missing authoritative accessibility, disruption or complete fare coverage | Licensed authoritative data plus strict ingestion/identity tests; keep unavailable until then. |
| R05 | P2 capability limit / routing | Bounded heuristic route search is not exhaustive or guaranteed earliest-arrival | Timetable-aware algorithm evaluation across broader OD/date/calendar cases; preserve present fail-closed labels. |
| R06 | P0/P6 experimental / product & field testing | Catch-It walking is approximate; Get-Off is foreground device assistance | Safe supervised real-bus trials, GPS ambiguity/urban/tunnel cases and measured false/missed alerts. |
| R07 | P6 device release gate / accessibility QA | Physical Safari/iOS, Android vendors, assistive technology, battery and full contrast not tested here | Device matrix, VoiceOver/TalkBack, zoom/text scaling, focus/touch/contrast and background/termination testing. |
| R08 | P3/P6 roadmap / client team | No persistent armed ride across reload/termination; no certified offline/PWA/push implementation | Versioned draft persistence and revalidation, explicit stale/offline states, update/recovery and notification tests. |
| R09 | P4 hardening follow-on / security | Existing CSP has inline allowances; external map tiles require production arrangements | Nonce/hash CSP design, independent security review and tile-provider capacity/usage decision. |
| R10 | P1/P5 release hygiene / repository owner | Existing staged/untracked work and legacy code remain; one pre-existing whitespace failure | Reviewed release manifest/commit, no accidental secrets/backups, clean-checkout artifact inclusion test. |
| R11 | P2 expansion gate / research | No UK-wide or new-operator Model C validation | Coverage audits, held-out operator/region evaluation, independent fare/calendar checks and field evidence. Do not change frozen Model C. |
| R12 | Future platform scope / product owner | Native implementation explicitly not authorised in this pass | Choose platform after scoped device prototypes and roadmap approval; no Android/iOS project was created. |

No open condition is disguised as a passed implementation test. R01–R03 and R10 must be resolved for a real public release; R04–R09/R11–R12 constrain claims and future features. Review this register whenever data, dependencies, host topology or client platform changes.

## Record detail: subsystem, impact, root cause and regression evidence

The table above supplies each issue's ID, P0–P6 classification, problem, implemented fix and final disposition. The matching ID below completes the same record with subsystem, impact, root cause and specific regression gates. Gate IDs resolve to exact commands, results and saved logs in the [reproducibility matrix](UNIBUS-CERTIFICATION-GATES-2026-09-02.md). These are programme priority classes, not CVSS scores. Preserved rules/audit controls are identified as such; they are not all newly discovered defects.

| ID | Subsystem | Passenger / production impact | Root cause | Regression evidence |
| --- | --- | --- | --- | --- |
| C01 | London time / calendar | Wrong travel day, negative durations or missed overnight journeys | Clock strings and local-host date arithmetic were used where service-day absolute instants were required | G05, G11, G15 |
| C02 | Journey scheduling | A many-hour/next-day wait can appear to be a practical interchange | Unbounded next-service selection can cross a service day; connection ceilings must apply to elapsed instants | G05, G10 |
| C03 | Exact journey legs | Wrong occurrence on a loop; invalid fares/reminder path | ATCO alone is not an occurrence identity; first-match lookup loses boarding position | G05, G06, G21 |
| C04 | Published boarding rules | Passenger directed to a restricted pickup/dropoff | Treating every pattern stop as ordinary public boarding ignores published restrictions | G05, G06, G10 |
| C05 | Accessibility planning | Preference appears accepted while unsuitable walking options remain | Preference was previously presentation-only instead of an engine input; preceding run's completed fix was retained | G05, G15, G17 |
| C06 | Live journey authority | ETA and Catch-It disagree about the same bus | Separate resolution/projection/forecast paths could choose different chronology or identity | G07, G18, G23 |
| C07 | Live map matching | Wrong branch, loop or vehicle yields confident guidance | Nearest projection or candidate selection lacks uniqueness when geometry/trip evidence conflicts | G07 |
| C08 | Live freshness | Old/future observations presented as current | Rounded age/boundary checks and incomplete future checks admit invalid evidence | G07 |
| C09 | ETA target chronology | Dwell time is counted twice, shifting a predicted arrival | Model's arrival-delay target was applied to scheduled departure rather than arrival | G07, G12, G19 |
| C10 | Trip forecast coherence | Later stops predicted before earlier ones | Independent target estimates were not validated as one chronological trip forecast | G07 |
| C11 | Late-service retrieval | A delayed bus disappears despite qualifying live evidence | Scheduled-time filtering ran before live enrichment/lookback | G07, G18 |
| C12 | Exact ETA selection | A chosen trip appears unavailable at a busy stop | General departure result limit was applied before exact identity selection | G07, G18 |
| C13 | Catch-It evidence | Spoofed bus state or inaccurate passenger position produces advice | Client vehicle snapshots and insufficient GPS age/accuracy validation crossed the trust boundary | G07, G21 |
| C14 | Catch-It arithmetic | Recommendation cannot be reconciled with displayed times | Divergent walk/buffer/time calculations and unvalidated boarding position | G07 |
| C15 | Get-Off progress | Nearby parallel/loop stops can trigger a misleading reminder | Proximity alone is not proof of progress along the selected exact ride | G06, G21, G22; physical delivery remains R06 |
| C16 | Stop identity / Chat | Passenger sent to a different same-name stop | Display names or numbered selections were accepted without canonical context re-resolution | G06, G21 |
| C17 | Chat intent dispatch | Selected-bus query becomes unrelated stop clarification | General place parsing preceded the specific selected-bus intent | G15, G21 |
| C18 | Fares | Incorrect “official” price/category/direction | Looser reference matching can mix products, passengers, reverse directions or conflicting amounts; strict prior rules were retained | G14, G15, G16 |
| C19 | Shared domain policy | Components disagree on distance, date or walking time | Duplicated policy/geometry/time helpers drift independently | G05, G07, G11, G15 |
| C20 | Shared passenger context | Plan and Chat silently use different journeys/preferences | Independent component state lacked a shared canonical revisioned contract | G17, G22 |
| C21 | Exposed legacy features | Alternate routes provide weaker/unreviewed transport truth | Old/preview endpoints can remain callable despite being hidden from navigation; retirement controls retained | G15, G16, G20 |
| C22 | Audit generality | Example-specific fixes mask network failures | Testing only hand-picked routes cannot establish general invariants | G06, G10; audit control, not a claim of UK validation |
| C23 | Search result semantics | “No service” is inferred from exhausted resources | Empty/pruned searches and complete searches shared an undifferentiated result | G10, G15; source checks cover pruning disclosure |
| C24 | Search resources | One difficult query can crash/exhaust the worker | Candidate/frontier growth and concurrent unique work were insufficiently bounded | G10; retained history includes initial 4 GB heap failure |
| C25 | Async planner / fares | Older responses overwrite the current journey or price | Cancellation alone does not prevent all late completions; request identity must also match | G17, G22 plus request-key/abort source review |
| C26 | Client networking | Infinite loading when a body stalls after headers | Deadline was cleared when fetch returned headers, before payload completion | G08, G22 |
| C27 | ETA refresh UI | Expired estimate remains visible after network failure | Timeout/abort path did not invalidate previously displayed live evidence | G22: synthetic estimate then 14-second stalled refresh |
| C28 | Map networking | Overlapping work, obsolete markers and resource waste | Polling lacked complete in-flight/deadline/unmount control | G08, G22 plus lifecycle source review |
| C29 | GPS / nearest stops | Old location remains presented as current | Expiry/revocation and late nearest-lookup results did not share an identity lifecycle | G22 |
| C30 | View lifecycle | Clarification lost or armed reminder stops on tab change | Views unmounted and discarded owned state/watchers | G22: tab continuity and watcher count |
| C31 | Get-Off async setup | Hidden GPS watcher starts after the journey is cancelled | Setup completion outlived the component/arming generation | G22: delayed-response cancellation |
| C32 | Get-Off permission / visibility | Reminder appears active without usable fresh GPS | Permission-error and visibility transitions were not reflected in state/watch ownership | G06, G22; background reliability unproven |
| C33 | Profile persistence | Startup crash or silent failure saving preferences | Unvalidated stored values and storage exceptions escaped UI handling | G22: corrupt and blocked localStorage |
| C34 | Public fairness | One passenger throttles unrelated passengers | Public requests used a constant shared bucket key | G04, G21: real 429 isolation |
| C35 | Limiter identity / memory | Spoofing or capacity churn undermines fairness | Forwarded identity was not an explicit trusted boundary; unsafe active eviction could reset buckets | G04; process-local scope only, R01 remains |
| C36 | Request validation | Resource abuse or impossible transport inputs reach engines | Unbounded body/parsing and permissive rollover/coordinate/instant input | G06, G21 |
| C37 | Provider request scope | Public filters amplify BODS traffic/cache keys beyond Surrey | Client scope was forwarded upstream rather than constrained to deployment scope | G09, G15, final route-source review |
| C38 | Provider resource bounds | Oversized/parallel upstream responses exhaust memory/work | Entry TTL alone does not bound body bytes or concurrent unique misses | G09 |
| C39 | Public diagnostics | Provider/internal response details leak to clients | Upstream errors were relayed too directly in audited passenger paths | G15, G16 plus redacted-error source review |
| C40 | Certification process | Build success is mistaken for trustworthy passenger behavior | Compilation checks types/bundles, not transport invariants or browser failure states | G01–G25; verification programme/control |
| C41 | Welcome accessibility | Keyboard users reach hidden background controls | Visual overlay lacked effective focus containment and inert ancestry | G22: actual Chromium accessibility tree |
| C42 | Stop autocomplete | Keyboard users cannot reliably choose distinct places | Missing combobox/listbox key behavior and ambiguous display labels | G06, G22 |
| C43 | Visible focus | Keyboard position becomes invisible | Inline outline suppression defeated normal focus styling | G22 and production-browser inspection |
| C44 | Responsive Chat | Controls/content become inaccessible off-screen on phones | Grid/flex min-content sizing prevented shrinking/wrapping | G22: four views × three widths |
| C45 | Reminder language | False certainty about boarding/alighting encourages misplaced trust | UI wording exceeded what device location and user confirmation prove | G06, G21, G22; field effectiveness remains R06 |

## Open-condition record details

No release condition below is marked fixed. “Mitigation / required fix” describes the current boundary and the evidence needed to close it, not work already completed. Owners are identified in the preceding open-condition table.

| ID | P0–P6 class | Subsystem | Passenger / production impact | Root cause | Mitigation / required fix | Regression / exit evidence | Final disposition |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R01 | P4 | Production ingress | Abuse, resets or shared-NAT throttling may affect availability | Limiter state is process-local and anonymous identity is resettable | Keep fairness backstop; deploy sanitising distributed ingress with tested quotas | G04/G21 prove local isolation only; deployed multi-instance/NAT/spoofing tests absent | OPEN public-release gate |
| R02 | P3 | Data operations | Mixed/stale datasets or failed refresh could invalidate decisions | No installed owned atomic refresh/rollback service | Validate immutable complete bundles, monitor age, rehearse rollback | G15 proves current snapshot; scheduled promotion/rollback evidence absent | OPEN public-release gate |
| R03 | P3 | Hosting / capacity | Real-origin availability and sustained-load behavior unknown | Tests ran on a loopback production server, not selected public infrastructure | TLS/proxy/secret/soak/fault tests on the actual host | G16–G22 are local, not deployed-origin certification | OPEN public-release gate |
| R04 | P0 | Transport source completeness | Cannot promise accessible journeys, cancellation awareness or universal exact fares | Authoritative source attributes/coverage are missing or ambiguous | Continue withholding unproven claims; ingest authoritative coverage with provenance | G14/G15 verify fail-closed behavior, not missing data truth | OPEN capability limit; no invented accessibility/fare/disruption claims |
| R05 | P2 | Routing completeness | A valid or better route may be missed | Bounded heuristic search deliberately limits exploration | Keep searchLimited disclosure; evaluate stronger timetable-aware search separately | G10: 18 empty bounded queries; no exhaustive/optimality proof | OPEN capability limit |
| R06 | P0 / P6 | Catch-It / Get-Off field behavior | Approximate walking and foreground GPS may miss/mislead in real conditions | No road-level walking proof, vehicle occupancy proof or supervised passenger/device study | Keep advisory foreground scope; measure safe real-bus false/missed alerts before stronger claims | G06/G07/G22/G23 are software/synthetic-GPS contracts, not physical trials | OPEN experimental/field-validation limit |
| R07 | P6 | Devices / accessibility | Untested device, assistive-tech, sunlight, battery or background behavior | Desktop Chromium with phone viewports is not a real-device matrix | Physical Safari/Android/assistive-technology and contrast/lifecycle trials | G22 proves stated Chromium coverage only | OPEN device-release gate |
| R08 | P3 / P6 | Persistence / offline | Reload/termination loses armed state; offline/background behavior limited | No certified persistent ride, offline bundle/update or push architecture is implemented | Restore drafts only after revalidation; design/test offline and notification lifecycle in authorised follow-on | G22 proves tab survival/offline failure handling, not killed-app restoration | DEFERRED capability; no native implementation |
| R09 | P4 | CSP / map supply / security | Inline allowance and provider dependency leave residual exposure | Existing rendering requires inline allowances; tiles depend on third-party service | Review nonce/hash CSP and production tile arrangement; independent security assessment | G16/G24 are headers/dependency checks, not a penetration test | OPEN hardening / deployment follow-on |
| R10 | P1 / P5 | Release hygiene | Clean checkout may omit untracked artifacts or include unintended data | User-owned dirty/staged/untracked tree has not been converted into a reviewed release | Use final manifest for owner-reviewed packaging/commit and clean-checkout verification; preserve current work | G25 verifies local hashes, not committed/packaged release; known prior whitespace remains | OPEN public-release gate |
| R11 | P2 | UK / new-operator expansion | Surrey results do not establish regional/model transferability | Empirical network and current model/data validation are geographically scoped | Audit new source coverage, held-out operators/regions, calendars/fares and field behavior | G10/G12/G23 do not prove UK generalisation; frozen model stays unchanged | OPEN expansion gate |
| R12 | P6 | Mobile platform roadmap | Native reliability cannot be claimed without native implementation/trials | User explicitly deferred Android/iOS development | Retain documentation; obtain future platform/prototype approval before implementation | Architecture and mobile roadmap only; no native test/build claimed | DEFERRED, not authorised in this session |

## P0–P6 closure statement

| Class | Closed / preserved verified records | Remaining conditions carrying this class |
| --- | --- | --- |
| P0 | 18 (C01–C18) | R04 source completeness; R06 physical passenger/reminder validation |
| P1 | 3 (C19–C21) | R10 reviewed release/clean-checkout packaging |
| P2 | 2 (C22–C23) | R05 bounded-search completeness; R11 UK/new-operator validation |
| P3 | 10 (C24–C33) | R02, R03, R08 |
| P4 | 6 (C34–C39) | R01, R09 |
| P5 | 1 (C40) | R10 |
| P6 | 5 (C41–C45) | R06, R07, R08, R12 |

**Yes: unresolved P0, P1 and P2 conditions remain**, specifically those listed above. The 45 implemented/preserved reference-app records are closed within their stated software-test scope; that does not close those source, field, packaging or generalisation conditions. Public production readiness is therefore conditional, not an unconditional “all issues resolved” claim.
