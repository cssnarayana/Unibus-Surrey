#!/usr/bin/env node

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const DATE = process.env.SNAPSHOT_DATE ?? '2026-07-24';
const WEATHER_LOOKBACK_MINUTES = positiveNumber(
  process.env.WEATHER_LOOKBACK_MINUTES,
  30,
);

const EXPECTED_LOCATIONS = [
  'guildford',
  'woking',
  'camberley',
  'epsom',
  'redhill',
  'gatwick',
];

const VEHICLE_FILE = path.resolve(
  ROOT,
  `data/history/vehicle-observations/${DATE}.ndjson`,
);

const WEATHER_FILE = path.resolve(
  ROOT,
  `data/history/weather-observations/${DATE}.ndjson`,
);

const GTFS_INDEX_FILE = path.resolve(
  ROOT,
  'data/derived/surrey-service-stop-index/index.json.gz',
);

const SCHEDULE_SNAPSHOT_FILE = path.resolve(
  ROOT,
  'data/derived/surrey-service-stop-index/schedule-snapshot.json',
);

const vehicleRows = await readNdjson(VEHICLE_FILE);
const weatherRows = await readNdjson(WEATHER_FILE);

const weatherByLocation = new Map();

for (const row of weatherRows) {
  const locationId = String(row.locationId ?? 'unknown');

  if (!weatherByLocation.has(locationId)) {
    weatherByLocation.set(locationId, []);
  }

  weatherByLocation.get(locationId).push(row);
}

const locationWindows = [];

for (const locationId of EXPECTED_LOCATIONS) {
  const rows = weatherByLocation.get(locationId) ?? [];

  const retrievedTimes = rows
    .map((row) => parseTime(row.retrievedAt))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);

  if (retrievedTimes.length === 0) {
    throw new Error(
      `No weather observations found for required location: ${locationId}`,
    );
  }

  locationWindows.push({
    locationId,
    firstRetrievedMs: retrievedTimes[0],
    lastRetrievedMs: retrievedTimes.at(-1),
  });
}

const startMs = Math.max(
  ...locationWindows.map((row) => row.firstRetrievedMs),
);

const vehicleTimes = vehicleRows
  .map((row) => extractVehicleTime(row))
  .filter(Number.isFinite);

if (vehicleTimes.length === 0) {
  throw new Error('No usable vehicle timestamps were found.');
}

const lastVehicleMs = vehicleTimes.reduce(
  (maximum, value) => Math.max(maximum, value),
  -Infinity,
);

const commonWeatherEndMs = Math.min(
  ...locationWindows.map((row) => row.lastRetrievedMs),
);

const endMs = Math.min(
  lastVehicleMs,
  commonWeatherEndMs,
);

if (!(endMs > startMs)) {
  throw new Error(
    `Invalid snapshot window: start=${iso(startMs)} end=${iso(endMs)}`,
  );
}

const selectedVehicles = vehicleRows.filter((row) => {
  const timestamp = extractVehicleTime(row);

  return (
    Number.isFinite(timestamp) &&
    timestamp >= startMs &&
    timestamp <= endMs
  );
});

const weatherLookbackStartMs =
  startMs - WEATHER_LOOKBACK_MINUTES * 60_000;

const selectedWeather = weatherRows.filter((row) => {
  const timestamp = parseTime(row.retrievedAt);

  return (
    Number.isFinite(timestamp) &&
    timestamp >= weatherLookbackStartMs &&
    timestamp <= endMs &&
    EXPECTED_LOCATIONS.includes(String(row.locationId ?? ''))
  );
});

const weatherCounts = Object.fromEntries(
  EXPECTED_LOCATIONS.map((locationId) => [
    locationId,
    selectedWeather.filter(
      (row) => row.locationId === locationId,
    ).length,
  ]),
);

for (const locationId of EXPECTED_LOCATIONS) {
  if (weatherCounts[locationId] === 0) {
    throw new Error(
      `Snapshot would contain no weather rows for ${locationId}.`,
    );
  }
}

const snapshotName =
  `weather-join-engineering-v2-` +
  `${compactTimestamp(startMs)}-to-${compactTimestamp(endMs)}`;

const outputDir = path.resolve(
  ROOT,
  'data/analysis-snapshots',
  snapshotName,
);

await fs.mkdir(outputDir, { recursive: true });

const vehicleOutput = path.join(
  outputDir,
  'vehicle-observations.ndjson',
);

const weatherOutput = path.join(
  outputDir,
  'weather-observations.ndjson',
);

await writeNdjson(vehicleOutput, selectedVehicles);
await writeNdjson(weatherOutput, selectedWeather);

await copyRequiredFile(
  GTFS_INDEX_FILE,
  path.join(outputDir, 'gtfs-index.json.gz'),
);

await copyRequiredFile(
  SCHEDULE_SNAPSHOT_FILE,
  path.join(outputDir, 'schedule-snapshot.json'),
);

const operatorCounts = {};

for (const row of selectedVehicles) {
  const operator =
    row.operatorRef ??
    row.operatorCode ??
    row.operatorName ??
    'unknown';

  operatorCounts[operator] =
    (operatorCounts[operator] ?? 0) + 1;
}

const manifest = {
  schemaVersion: 1,
  snapshotType: 'weather_join_engineering',
  createdAt: new Date().toISOString(),
  sourceDate: DATE,
  window: {
    startInclusive: iso(startMs),
    endInclusive: iso(endMs),
    weatherLookbackStartInclusive: iso(weatherLookbackStartMs),
    weatherLookbackMinutes: WEATHER_LOOKBACK_MINUTES,
    durationMinutes: round(
      (endMs - startMs) / 60_000,
      2,
    ),
    startRule:
      'Latest first retrievedAt across the six required weather locations',
    endRule:
      'Earlier of latest vehicle timestamp and earliest last retrievedAt across the six weather locations',
    weatherLookbackRule:
      'Weather rows include the configured pre-window lookback so the first arrivals can use a valid past observation',
  },
  requiredWeatherLocations: EXPECTED_LOCATIONS,
  counts: {
    vehicleObservations: selectedVehicles.length,
    weatherObservations: selectedWeather.length,
    weatherObservationsBeforeAnalysisStart: selectedWeather.filter(
      (row) => parseTime(row.retrievedAt) < startMs,
    ).length,
    uniqueOperators: Object.keys(operatorCounts).length,
    weatherByLocation: weatherCounts,
    vehicleByOperator: operatorCounts,
  },
  files: {
    vehicleObservations: 'vehicle-observations.ndjson',
    weatherObservations: 'weather-observations.ndjson',
    gtfsIndex: 'gtfs-index.json.gz',
    scheduleSnapshot: 'schedule-snapshot.json',
    checksums: 'checksums.sha256',
  },
  warnings: [
    'This snapshot includes a weather lookback buffer to avoid start-boundary join losses.',
    'This is a short engineering snapshot for validating the weather join pipeline.',
    'It must not be used for final weather-effect conclusions.',
    'Weather matching must use sourceObservedAt at or before each stop arrival and record both spatial distance and temporal lag.',
  ],
};

await fs.writeFile(
  path.join(outputDir, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
  'utf8',
);

const checksumFiles = [
  'vehicle-observations.ndjson',
  'weather-observations.ndjson',
  'gtfs-index.json.gz',
  'schedule-snapshot.json',
  'manifest.json',
];

const checksumLines = [];

for (const filename of checksumFiles) {
  const absolute = path.join(outputDir, filename);
  const digest = await sha256File(absolute);

  checksumLines.push(`${digest}  ${filename}`);
}

await fs.writeFile(
  path.join(outputDir, 'checksums.sha256'),
  `${checksumLines.join('\n')}\n`,
  'utf8',
);

console.log('UniBus weather-join engineering snapshot v1');
console.log(`Snapshot: ${snapshotName}`);
console.log(`Window start: ${iso(startMs)}`);
console.log(`Window end:   ${iso(endMs)}`);
console.log(`Weather lookback start: ${iso(weatherLookbackStartMs)}`);
console.log(
  `Duration:     ${manifest.window.durationMinutes} minutes`,
);
console.log('');
console.log(`Vehicle observations: ${selectedVehicles.length}`);
console.log(`Unique operators:      ${manifest.counts.uniqueOperators}`);
console.log(`Weather observations:  ${selectedWeather.length}`);
console.log(
  `Weather rows before analysis start: ` +
  `${manifest.counts.weatherObservationsBeforeAnalysisStart}`,
);
console.log('');
console.table(
  EXPECTED_LOCATIONS.map((locationId) => ({
    locationId,
    observations: weatherCounts[locationId],
  })),
);
console.log('');
console.log(`Files written to: ${path.relative(ROOT, outputDir)}`);
console.log('  vehicle-observations.ndjson');
console.log('  weather-observations.ndjson');
console.log('  gtfs-index.json.gz');
console.log('  schedule-snapshot.json');
console.log('  manifest.json');
console.log('  checksums.sha256');

async function readNdjson(filePath) {
  let content;

  try {
    content = await fs.readFile(filePath, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(`File not found: ${filePath}`);
    }

    throw error;
  }

  const lines = content.split(/\r?\n/);
  const rows = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();

    if (!line) {
      continue;
    }

    try {
      rows.push(JSON.parse(line));
    } catch (error) {
      const isLastNonEmptyLine =
        lines.slice(index + 1).every(
          (candidate) => candidate.trim() === '',
        );

      if (isLastNonEmptyLine) {
        console.warn(
          `Skipping incomplete trailing line in ${filePath}`,
        );
        break;
      }

      throw new Error(
        `Invalid JSON in ${filePath} at line ${index + 1}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  return rows;
}

async function writeNdjson(filePath, rows) {
  const content = rows
    .map((row) => JSON.stringify(row))
    .join('\n');

  await fs.writeFile(
    filePath,
    content ? `${content}\n` : '',
    'utf8',
  );
}

async function copyRequiredFile(source, destination) {
  try {
    await fs.copyFile(source, destination);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(`Required file not found: ${source}`);
    }

    throw error;
  }
}

function extractVehicleTime(row) {
  const candidates = [
    row.recordedAt,
    row.observedAt,
    row.timestamp,
    row.vehicleRecordedAt,
    row.sourceObservedAt,
    row.retrievedAt,
    row.collectedAt,
    row.responseTimestamp,
  ];

  for (const candidate of candidates) {
    const value = parseTime(candidate);

    if (Number.isFinite(value)) {
      return value;
    }
  }

  return null;
}

function parseTime(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 10_000_000_000
      ? value
      : value * 1000;
  }

  const parsed = Date.parse(String(value));

  return Number.isFinite(parsed) ? parsed : null;
}

function iso(value) {
  return Number.isFinite(value)
    ? new Date(value).toISOString()
    : null;
}

function compactTimestamp(value) {
  return new Date(value)
    .toISOString()
    .replaceAll('-', '')
    .replaceAll(':', '')
    .replace('.000Z', 'Z')
    .replace('.', '');
}

function round(value, digits = 2) {
  const factor = 10 ** digits;

  return Math.round(
    (value + Number.EPSILON) * factor,
  ) / factor;
}


function positiveNumber(value, fallback) {
  const number = Number(value);

  return Number.isFinite(number) && number > 0
    ? number
    : fallback;
}

async function sha256File(filePath) {
  const content = await fs.readFile(filePath);

  return crypto
    .createHash('sha256')
    .update(content)
    .digest('hex');
}
