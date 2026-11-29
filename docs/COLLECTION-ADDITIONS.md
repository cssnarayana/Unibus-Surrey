# UniBus collection additions

This package adds:

1. `scripts/collect-weather-observations.mjs`
   - Calls OpenWeather directly.
   - Defaults to Guildford.
   - Polls every 15 minutes.
   - Writes normalized observations, feed checks, latest state and deduplication IDs.

2. `scripts/create-schedule-snapshot.mjs`
   - Hashes the compact Surrey GTFS index.
   - Preserves its manifest and validation report.
   - Creates a reproducible schedule snapshot record.

## Install

Copy both `.mjs` files into the project's `scripts` directory.

## Test the schedule snapshot

```powershell
cd E:\unibus-clean
node scripts\create-schedule-snapshot.mjs
Get-Content data\history\metadata\schedule-snapshot.json
```

## Test one weather cycle

The script reads `.env.local` automatically. Do not paste the key into chat.

```powershell
cd E:\unibus-clean
node scripts\collect-weather-observations.mjs --once
```

Expected folders:

```text
data/history/weather-observations/
data/history/weather-feed-checks/
data/history/weather-latest/
data/history/weather-seen/
```

## Run weather continuously

```powershell
$env:WEATHER_INTERVAL_SECONDS = "900"
node scripts\collect-weather-observations.mjs
```

The Google Cloud VM will later run this through `systemd`.
