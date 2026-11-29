# UniBus transport architecture and API contract

## One source of transport decisions

| Domain | Authoritative implementation | Consumers |
| --- | --- | --- |
| Stop identity/ambiguity | `lib/unibus/stopPlaces.ts`, runtime Stop Places, contextual labels | Home nearest stops, Plan, Chat, departures, fare matching |
| Time/calendar | `lib/time/london.ts`, `serviceCalendar.ts` | Timetable, journey scheduling, live residuals, Chat temporal input, presentation |
| Geometry/walking policy | `lib/geo/geometry.ts`, `mobilityPolicy.ts` | Live projection, Catch-It, reminder geometry, active Map distances, Home walking estimate |
| Published journeys | `journeyEngine.ts` + exact runtime pattern/trip/calendar | Plan and Chat; exact legs feed fares, first-bus ETA and Get-Off setup |
| Live trip and forecasts | `liveEta.ts` canonical resolver and `predictTripDepartures` | ETA, Catch-It and selected-bus Chat |
| Frozen inference | `modelC.ts` and byte-verified runtime export | Eligible canonical forecasts only; B1/Scheduled fallback |
| Fares | `fareEngine.ts` + strict V3 catalogue | Plan/Chat/tickets API; no independent price guessing |
| Ride reminder setup | `exactTripLeg.ts` and Get-Off API | Browser reminder; exact occurrence path, not a live vehicle occupancy assertion |
| Device reminder decision | Pure `rideReminder.ts` | Foreground browser GPS adapter; reusable policy module for a future approved native client |

The Map's public vehicle feed is an observation/display service. Its route-label match is not sufficient authority for an ETA or Catch-It recommendation. Selecting a marker provides a vehicle key; the backend must prove its exact trip independently. A fresh marker is not automatically a Model C-qualified vehicle.

Browser presentation owns navigation, rendering, user-entered draft state and browser capabilities. Server/domain services own stop/trip/pattern/date identity, schedule applicability, forecast provenance and fare authority. No client submits a replacement vehicle coordinate snapshot as transport truth.

## Canonical identity and provenance

A live journey identity binds vehicle key, exact pattern ID, trip ID and service date. A reminder leg additionally binds board/alight ATCOs **and occurrence indices**. Repeated stops are not interchangeable. Stop Place IDs group validated stop points; equal display names never authorize merging places.

Forecast rows retain published timetable values separately from estimated values and carry method, high-confidence matching evidence, observation timestamp/age and model provenance when applicable. Model C and B1 forecasts use target **arrival** chronology. For backward compatibility, the existing field `estimatedDepartureTime` is currently an arrival-clock alias; `estimatedAt` is the corresponding absolute arrival instant. Do not treat the alias as the scheduled end of a dwell. A future versioned DTO should name this explicitly `estimatedArrivalAt`; clients must not silently reinterpret existing fields.

`scheduledAt` and scheduled departure text remain published departure values. Service date is the operating-day identity; travel date can differ for extended-day trips. Departure API instants require a timezone; GPS timestamps should likewise be sent as timezone-qualified ISO instants. Calendar dates are validated rather than accepted through JavaScript rollover. London DST ambiguity/gap behavior is deterministic and covered by tests; do not reimplement it using the phone's local timezone.

## Public API semantics

| Endpoint | Inputs / purpose | Important output interpretation |
| --- | --- | --- |
| `GET /api/stops` | Query or paired valid coordinates | Canonical places, members and contextual labels; clarify ambiguous names. |
| `GET /api/journey-planner` | `fromPlace/toPlace` or `fromAtco/toAtco`, departure instant, accessibility | Structural/exact scheduled options; `searchLimited` discloses incomplete work. No proven route is not proof of absent service. |
| `GET /api/eta` | Stop plus optional exact pattern/trip/service date | Estimated only with qualifying evidence; otherwise Scheduled or unavailable. Future requests cannot borrow today's live vehicle. |
| `POST /api/catchability` | Server-resolved journey selector; passenger lat/lng, accuracy and recordedAt | Verified canonical forecast or unavailable; downstream regular boarding, approximate walk and explicit margin. |
| `GET /api/get-off-alert` | Exact trip/date/board/alight and indices | Validated path and `Device location reminder`, never “you are on this live bus.” |
| `GET /api/fares/calculate` | Canonical places, exact route context, passenger/date | Official only with exact published scope; ambiguous/unavailable withheld. |
| `POST /api/chat` | Bounded message/history/context | Orchestrates the same services; context IDs/numbered choices are revalidated, not trusted client assertions. |
| `GET /api/vehicles` | Optional local operator/line filters | Bounded configured Surrey snapshot, explicit observation freshness; clients cannot expand provider coverage. |
| `GET /api/weather` | Real location | Location-specific observation or unavailable, never a fabricated zero/default town. |

Malformed/oversized JSON and query values fail with 400/413/415 as applicable. Rate limiting uses 429 and Retry-After. Missing/conflicting live evidence is unavailable (Catch-It uses 409 for no unique live match), not a guessed successful response. Upstream/internal failures are redacted. Status, evidence and limits must be checked, not merely HTTP 200.

Some legacy aliases still have endpoint-specific DTO/status envelopes; this is an internal documented reference API, not a formally versioned external SDK/OpenAPI release. Before native/public third-party clients, introduce a versioned shared DTO package/schema, generated contract tests and explicit `apiVersion/dataVersion/generatedAt/validUntil/searchComplete` semantics. Keep adapters backward-compatible; do not replace the current authoritative engines.

## Security and resource boundaries

- Anonymous clients work without accounts. A signed, HttpOnly anonymous cookie provides process-local fairness when an explicitly configured trusted proxy identity is absent. This is not an anti-abuse guarantee; deployment must provide distributed ingress enforcement.
- Proxy identity is accepted only from a configured supported single-IP header whose upstream strips client-supplied values. Never auto-trust forwarding chains. Avoid raw IP/precise location retention in logs.
- Public BODS clients share one configured Surrey provider snapshot; operator/line filtering is local. Cached successes and in-flight work are bounded. BODS bodies are capped at 16 MiB, weather-cache bodies at 1 MiB; oversized responses fail closed, never become truncated truth.
- Search retains bounded structural candidates/frontiers, yields cooperatively and limits concurrent unique searches. Pruning is disclosed. None of these budgets widens trust thresholds or alters the scientific model.
- Browser requests have body-inclusive deadlines and cancellation. Unavailable/stale evidence replaces prior estimates; request keys prevent unrelated results being displayed.

## Platform independence and deployment

There is no hard-coded Windows drive or localhost dependency in active production transport services. Runtime loaders resolve from the server application's working directory using Node path APIs; deployment must include the complete `data/runtime` bundle and run from the application root. Filesystem loading, environment secrets and upstream calls stay on the server. A browser/native client must not bundle server loaders, provider credentials or the model artifact as a substitute for shared authority.

Windows paths in evidence and test commands describe this development machine only. Browser automation accepts configurable executable/module/base-URL paths; E:-only work was a safety constraint for this run, not a product requirement.

The current React/DOM/Leaflet UI is browser-specific. `navigator.geolocation`, Notification, vibration, storage, visibility events and timers are client adapters. Pure time/geometry/identity/reminder-policy modules can be extracted into a tested shared TypeScript package; server forecast/fare/search implementations can remain hosted APIs. Native clients must reuse schemas/policy tests rather than fork transport decisions.

Current persistence is local preferences plus in-memory shared journey/conversation/alert state. Tab switches retain state; reload/process death is not an armed-ride restoration contract. Future persistence must restore a draft, revalidate its exact data version/trip/date and obtain permission/fresh GPS before rearming.

## Operational release contract

Deploy a validated immutable data/code bundle; do not update individual runtime files beneath running workers. Run the static trust, fare and frozen-model gates before promotion, then production HTTP/browser smoke against the deployed origin. Compare manifest hashes, test rollback and configure freshness/availability monitoring. The small health endpoint is a liveness/presence signal, not full scientific/data certification.

Regional expansion changes deployment coverage and ingestion validation, not scattered UI stop/route special cases. Keep frozen Model C separate from any future retraining experiment, with independent artifact/version/evaluation records.

See the [certification](UNIBUS-HARDENING-CERTIFICATION-2026-09-02.md), [issue register](UNIBUS-ISSUE-REGISTER-2026-09-02.md) and [mobile roadmap](UNIBUS-MOBILE-ROADMAP-2026-09-02.md).
