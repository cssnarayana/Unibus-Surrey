# UniBus historical collector

This collector polls the local UniBus `/api/vehicles` endpoint separately for every registered operator.

It writes append-only daily NDJSON datasets:

- `data/history/vehicle-observations/YYYY-MM-DD.ndjson`
- `data/history/feed-checks/YYYY-MM-DD.ndjson`

It also keeps the last successful operator snapshot in:

- `data/history/latest/<OPERATOR>.json`

Duplicate observations are skipped using a deterministic observation identifier.

## One-cycle test

Start the Next.js app first:

```powershell
npm run dev
```

In another PowerShell window:

```powershell
node scripts\collect-vehicle-observations.mjs --once
```

## Continuous collection

```powershell
node scripts\collect-vehicle-observations.mjs
```

Stop cleanly with `Ctrl+C`.

## Optional environment variables

```powershell
$env:UNIBUS_BASE_URL = "http://localhost:3000"
$env:COLLECTOR_INTERVAL_SECONDS = "60"
$env:COLLECTOR_CONCURRENCY = "4"
$env:COLLECTOR_TIMEOUT_SECONDS = "20"
```

## Excluding unavailable vehicles

The default is to preserve unavailable observations for data-quality analysis. To exclude them:

```powershell
node scripts\collect-vehicle-observations.mjs --exclude-unavailable
```
