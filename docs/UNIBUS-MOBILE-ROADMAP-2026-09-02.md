# UniBus mobile-platform roadmap — 2 September 2026

This is a follow-on architecture/decision record, written **after** web hardening and certification. It does not authorise or begin Android/iOS implementation. The Windows/E: checkout is a development/demo environment, not the product's platform boundary.

## Platform choice: evidence before commitment

| Option | Useful fit for UniBus | Cost/risk and decision condition |
| --- | --- | --- |
| Mobile web / PWA | Preserve the reference UI, URL-based access and one deployed client; strongest near-term reuse for planning, fares and foreground assistance | Does not establish continuous background GPS. Add an intentional manifest/offline/update/push design only after the web release conditions are met. |
| Wrapper with native plugins, e.g. Capacitor | Reuse much of the DOM/CSS UI while introducing platform permission, lifecycle, notification and location adapters | Next server APIs/filesystem logic must remain hosted. Background location is additional engineering: the official Geolocation plugin does not directly provide it. Plugin maintenance, native bridges, store review and real-device trials are still required. [Capacitor Geolocation](https://capacitorjs.com/docs/apis/geolocation). |
| React Native / Expo or native clients with shared TypeScript contracts | Appropriate candidate when native interaction, reliable lifecycle integration and device capabilities dominate the product | Existing DOM/Leaflet screens are not drop-in native screens. Reuse domain contracts/tests and backend APIs, budget for UI/map work and platform integration. React Native supports native modules/components; library compatibility must be checked against its current architecture. [React Native native platform](https://reactnative.dev/docs/native-platform). |

**Recommendation (engineering judgment, not a framework guarantee):** keep the hardened web client as the reference. Once production prerequisites are met, run a small, explicitly authorised device experiment comparing a wrapper and React Native/Expo on the *same* exact-ride reminder scenario. Choose using measured missed/false alerts, battery use, termination recovery, accessibility and maintenance effort. A wrapper is the economical candidate for UI reuse; a native UI/shared-TypeScript approach is the stronger candidate if deep platform integration becomes the primary product. Neither automatically makes a background reminder reliable.

## 1. Platform-independent architecture

Keep Stop Place/trip/pattern/calendar identity, journey scheduling, fare scope, live matching, Model C/B1/Scheduled selection and Catch-It decisions in the existing hosted services. Extract only genuinely portable DTOs, time/geometry/policy helpers and tests into a shared package if a second client is authorised. All clients must display the same result/provenance and fail-closed reason.

## 2. Browser-specific dependencies

React DOM, inline CSS, Leaflet, browser storage, browser geolocation, Notification, vibration, visibility events and browser timers are adapter/UI dependencies. Replace or wrap those at the client boundary; do not recreate bus matching, fare inference or chronology inside a mobile screen. The Next server cannot simply be embedded as a static WebView bundle.

## 3. Windows-only development dependencies

PowerShell, the local Edge executable, the E:-hosted test runtime, loopback URLs and recorded backup paths are development evidence only. Production runtime uses Node and relative application data paths. A portable deployment must package all hashed runtime assets and validate its working directory/environment on the actual host. Linux/container/macOS deployment was not certified in this run.

## 4. iOS considerations

Design a real native location session, permission explanation, background capability and resume/relaunch handling if the feature merits it. Apple documents that ordinary background apps can be suspended, with queued location updates delivered later; native background location requires deliberate configuration and authorization/session handling. It is not implied by a browser watch or by building an iOS shell. [Apple background location](https://developer.apple.com/documentation/corelocation/handling-location-updates-in-the-background?changes=latest_maj_8__2&language=objc).

## 5. Android considerations

Plan for precise/approximate permission, foreground/background differences, foreground-service policy, battery restrictions, revocation and vendor-specific process behavior. Android documents background location limits and requires background access to be justified by a core user-facing need. Do not request it merely for future convenience. [Android background location](https://developer.android.com/develop/sensors-and-location/location/background?hl=en).

## 6. PWA's role

Use PWA work for convenient access, an explicit offline shell, safe saved drafts and optional consented push—not as proof of continuous location tracking. UniBus currently has no active authored manifest/service-worker offline/update contract or push backend; an unused registration component is not a certified PWA implementation.

Safari 26 lets users open any Home Screen site as a web app, even without a manifest. That OS capability does not add UniBus offline data, native GPS sessions or a tested update policy. [WebKit Safari 26](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/). Web Push on iOS Home Screen apps is supported with user permission; push delivery and continuous GPS are different capabilities. [WebKit Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/).

## 7. API changes before a second client

Publish versioned schemas and stable machine codes for Estimated, Scheduled, unavailable, incomplete, ambiguous and no proven route. Include data version, generated time/expiry, exact occurrence indices and explicit arrival/departure naming. Preserve the current `estimatedDepartureTime` legacy alias until migration is tested. Add contract conformance tests that run without React/browser globals. Introduce capability negotiation only when needed; do not expose provider keys or trust client-computed bus matches.

## 8. Background alerts

Current Get-Off is **foreground-dependent device assistance**. A native follow-on needs a documented alert state machine, stable alert IDs, cancellation, deduplication, stale-data expiry and recovery after suspension/termination. Push and local notifications must not promise exact delivery or a correct onboard state. Capacitor's notification documentation describes permissions, exact-alarm settings and Android power/privacy constraints; these require platform tests, not a blanket “native notifications work” claim. [Capacitor local notifications](https://capacitorjs.com/docs/apis/local-notifications).

## 9. GPS quality and battery

Preserve age, accuracy, monotonic route progress and ambiguity checks. Approximate permission or poor GPS should reduce capability and clearly withhold guidance. Measure frequency/accuracy/battery tradeoffs during a consented active ride; do not run high-accuracy tracking indefinitely. Stop watchers when disarmed. Missing updates must invalidate live guidance even if the app's timers were suspended.

## 10. Native permissions and user control

Ask for foreground location when the passenger uses a location-dependent feature. Ask for background access only during an explained opt-in reminder workflow that requires it. Provide a visible tracking indicator and one-action stop. Handle denied, approximate, one-time, revoked and restricted states without loops. Notification/haptic denial must retain honest on-screen fallback. No account is required to plan or search anonymously.

## 11. Lifecycle and persistent journey state

Persist a versioned *draft* containing canonical place IDs, exact trip/date/occurrence indices, selected fare passenger type, intent and data version. Do not persist a stale live position as current. Restore by revalidating server identity/calendar, permissions and GPS, then ask for explicit rearming if continuity cannot be proved. Current in-app tab persistence is tested; full reload/killed-process restoration is not implemented.

Expo's location support still obeys platform limits; its documentation distinguishes background operation, termination behavior and the need for a development build for iOS background location. A successful Expo Go or foreground demo is not sufficient evidence. [Expo Location](https://docs.expo.dev/versions/latest/sdk/location/).

## 12. Offline and poor connectivity

Offline live predictions and Catch-It are unavailable once evidence expires. A later offline package may show clearly dated Scheduled information only, with explicit stale/expiry labels and bundle-version checks. Cache the app shell separately from transport evidence. Test partial downloads, failed upgrades, service-worker rollback, captive portals and recovery without replaying obsolete notifications.

## 13. Reuse plan

Keep server forecast/fare/search services intact. Share DTOs, identifier validators, London calendar tests, geometry/policy modules, fixture generators and invariant expectations. Share design tokens where helpful. Web DOM/Leaflet views may be reused in a wrapper but native views/maps need deliberate implementation. Do not duplicate policy constants in Kotlin, Swift and TypeScript without one versioned authoritative source and conformance tests.

## 14. Security and privacy

Retain anonymous use. A native HTTP cookie jar can participate in anonymous sessions; cross-origin/WebView cookie behavior must be tested. The process-local cookie limiter is not a security boundary. Preserve sanitised trusted-ingress identity and distributed abuse limits across clients; never trust an app-supplied IP header or permanent hardware ID. Optional accounts later need a separate authorization/privacy design, not ad hoc trust of a client ID.

Use TLS, secure secret handling, minimal location retention, explicit consent and revocable push tokens. Avoid precise passenger coordinates in analytics/logs. Add native secure storage only for data that requires it; do not introduce needless sign-in to solve rate limiting.

## 15. Staged roadmap and UK expansion

1. Promote only a reviewed web/data release after the open deployment gates, clean-checkout validation, actual HTTPS-origin tests and monitoring/rollback setup.
2. Complete physical mobile-browser/accessibility/ride trials of the present foreground experience. Publish its limits.
3. If authorised, establish versioned API/shared-contract packaging and safe draft/offline semantics.
4. Run the small wrapper-vs-native device experiment, with identical trips, scenarios and pass/fail criteria. Choose on evidence.
5. Implement one selected mobile approach incrementally; keep the web reference and cross-client contract tests.
6. Expand geography through data/licensing/operator/calendar/fare audits and held-out evaluation. Treat London-specific services, other UK regions and new operators as separate validation work, not a bounding-box edit.
7. Keep frozen Model C immutable. Any retrained or region-specific successor requires a new named artifact, scientific evaluation and rollout decision; never overwrite Model C to obtain apparent coverage.

## 16. Real-device release matrix

Test supported iOS versions and representative Android vendors/versions with: foreground/background/locked screen; process kill, swipe-away, reboot and update; precise/approximate/denied/one-time/revoked permission; battery saver/Doze/low-power modes; tunnels/urban canyon/parallel roads/loops; GPS clock/accuracy anomalies; offline/flaky network/captive portals; accessibility text scaling, VoiceOver/TalkBack and reduced motion; notification permission/Focus/private-space settings; stale trip/data versions and expired sessions.

Record observed false/missed/late reminders, backend/client identity agreement, battery impact, cancellation and recovery. Agree acceptance thresholds before trials. Neither this roadmap nor the completed Windows browser certification claims native reliability until those tests pass.
