# UniBus service–trip–stop index

This builder replaces route-level hardcoding with actual GTFS trips and their complete ordered stop sequences.

It deliberately scans the 5.4 GB `stop_times.txt` file twice:

1. Find trips with at least one stop inside Surrey.
2. Retain the complete stop sequence for only those trips.

This is slower than assuming the file is grouped, but it is safer and uses much less memory.

## Install

Copy:

```text
scripts/build-surrey-service-stop-index.mjs
scripts/inspect-service-stop-index.mjs
docs/SERVICE-STOP-INDEX.md
```

## Build

```powershell
cd E:\unibus-clean

node --max-old-space-size=4096 `
  scripts\build-surrey-service-stop-index.mjs
```

The scan can take a substantial amount of time. Progress prints every one million rows.

## Output

```text
data/derived/surrey-service-stop-index/
├── index.json.gz
├── manifest.json
└── validation-report.json
```

## Inspect Route 1

```powershell
node scripts\inspect-service-stop-index.mjs 1
```

This prints every GTFS route record using public route number 1 and one representative full stop sequence for each record.
