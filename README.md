# UniBus fixed code pack

This pack fixes the main issues found during review:

- removes hardcoded API keys from client and server files
- adds `.env.example`
- consolidates Route 1 stop names, coordinates, and direction-aware ATCO codes into `lib/route1/stops.ts`
- makes `/api/buses` return parsed JSON instead of raw XML
- moves OpenRouteService calls behind `/api/route-line`
- adds `/api/weather` and `/api/news` so the homepage no longer calls third-party APIs directly
- keeps live ETA polling at 15 seconds without UI flicker
- uses `/api/departures?walk=...` for Smart Departure
- fixes overnight timetable handling by converting yesterday's 24:xx journeys back into today's 00:xx range

## Setup

1. Replace your files with the matching files in this pack.
2. Copy `.env.example` to `.env.local`.
3. Put newly rotated keys in `.env.local`.
4. Run:

```bash
npm install
npm run dev
```

## Important

Rotate the API keys that were previously pasted into code before deploying.

## Personal live ETA update

The app now treats the user's GPS location as the starting point for catchability:

1. `BusMap` finds the nearest boarding stop from the user's live geolocation.
2. `LiveETA` calls `/api/eta?stop=<nearestStop>&walk=<walkingMins>`.
3. `/api/eta` combines live bus GPS ETA with the user's walking time.
4. The UI shows whether to leave now, wait a few minutes, or aim for the following bus.

This is still limited by the BODS/Stagecoach GPS feed update frequency, so it is near real-time rather than second-perfect.
