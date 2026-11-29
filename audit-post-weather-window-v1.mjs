#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const DATE = process.env.AUDIT_DATE ?? new Date().toISOString().slice(0, 10);

const WEATHER_FILE = path.resolve(
  ROOT,
  `data/history/weather-observations/${DATE}.ndjson`,
);

const VEHICLE_FILE = path.resolve(
  ROOT,
  `data/history/vehicle-observations/${DATE}.ndjson`,
);

const EXPECTED_LOCATIONS = [
  'guildford',
  'woking',
  'camberley',
  'epsom',
  'redhill',
  'gatwick',
];

const weatherRows = await readNdjson(WEATHER_FILE);
const vehicleRows = await readNdjson(VEHICLE_FILE);

const weatherByLocation = new Map();

for (const row of weatherRows) {
  const locationId = String(row.locationId ?? 'unknown');

  if (!weatherByLocation.has(locationId)) {
    weatherByLocation.set(locationId, []);
  }

  weatherByLocation.get(locationId).push(row);
}

const locationSummary = [];

for (const locationId of EXPECTED_LOCATIONS) {
  const rows = weatherByLocation.get(locationId) ?? [];

  const retrieved = rows
    .map((row) => parseTime(row.retrievedAt))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);

  const observed = rows
    .map((row) => parseTime(row.sourceObservedAt))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);

  locationSummary.push({
    locationId,
    observations: rows.length,
    firstRetrievedAt: iso(retrieved[0]),
    lastRetrievedAt: iso(retrieved.at(-1)),
    firstSourceObservedAt: iso(observed[0]),
    lastSourceObservedAt: iso(observed.at(-1)),
    firstRetrievedMs: retrieved[0] ?? null,
  });
}

const missingLocations = locationSummary.filter(
  (row) => !Number.isFinite(row.firstRetrievedMs),
);

if (missingLocations.length > 0) {
  console.error(
    'Missing weather coverage for:',
    missingLocations.map((row) => row.locationId).join(', '),
  );
  process.exit(2);
}

const commonCoverageStartMs = Math.max(
  ...locationSummary.map((row) => row.firstRetrievedMs),
);

const commonCoverageStart = iso(commonCoverageStartMs);

const vehicleTimestamps = vehicleRows
  .map((row) => ({
    row,
    time: extractVehicleTime(row),
  }))
  .filter((item) => Number.isFinite(item.time))
  .sort((a, b) => a.time - b.time);

const vehiclesAfterStart = vehicleTimestamps.filter(
  (item) => item.time >= commonCoverageStartMs,
);

const operatorsAfterStart = new Set(
  vehiclesAfterStart
    .map((item) =>
      item.row.operatorRef ??
      item.row.operatorCode ??
      item.row.operatorName ??
      null
    )
    .filter(Boolean),
);

const vehiclesBeforeStart = vehicleTimestamps.filter(
  (item) => item.time < commonCoverageStartMs,
);

console.log('UniBus post-weather coverage audit v1');
console.log(`Date: ${DATE}`);
console.log('');

console.log('Weather coverage by location:');
console.table(
  locationSummary.map((row) => ({
    locationId: row.locationId,
    observations: row.observations,
    firstRetrievedAt: row.firstRetrievedAt,
    lastRetrievedAt: row.lastRetrievedAt,
    firstSourceObservedAt: row.firstSourceObservedAt,
    lastSourceObservedAt: row.lastSourceObservedAt,
  })),
);

console.log('');
console.log(`Common six-location coverage starts: ${commonCoverageStart}`);

console.log('');
console.log('Vehicle coverage:');
console.log(`  Total vehicle rows: ${vehicleRows.length}`);
console.log(`  Rows with usable timestamp: ${vehicleTimestamps.length}`);
console.log(`  Rows before common weather start: ${vehiclesBeforeStart.length}`);
console.log(`  Rows on/after common weather start: ${vehiclesAfterStart.length}`);
console.log(`  Unique operators after start: ${operatorsAfterStart.size}`);
console.log(
  `  First vehicle timestamp after start: ${
    iso(vehiclesAfterStart[0]?.time)
  }`,
);
console.log(
  `  Last vehicle timestamp after start: ${
    iso(vehiclesAfterStart.at(-1)?.time)
  }`,
);

console.log('');
console.log('Vehicle timestamp fields detected from first usable row:');
console.log(
  Object.keys(vehicleTimestamps[0]?.row ?? {}).sort(),
);

console.log('');
console.log('Recommended engineering-test cutoff:');
console.log(commonCoverageStart);
console.log('');
console.log(
  'Do not use this short post-deployment window for final weather-effect conclusions.',
);

async function readNdjson(filePath) {
  try {
    const content = await fs.readFile(filePath, 'utf8');

    return content
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line, index) => {
        try {
          return JSON.parse(line);
        } catch (error) {
          throw new Error(
            `Invalid JSON in ${filePath} at line ${index + 1}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      });
  } catch (error) {
    if (error?.code === 'ENOENT') {
      console.error(`File not found: ${filePath}`);
      process.exit(1);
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
    row.validUntil,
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
    return value > 10_000_000_000 ? value : value * 1000;
  }

  const parsed = Date.parse(String(value));

  return Number.isFinite(parsed) ? parsed : null;
}

function iso(value) {
  return Number.isFinite(value)
    ? new Date(value).toISOString()
    : null;
}
