#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const SNAPSHOT_ROOT = path.join(ROOT, 'data/analysis-snapshots');

const snapshotName = fs
  .readdirSync(SNAPSHOT_ROOT)
  .filter((name) => name.startsWith('pilot-'))
  .sort()
  .at(-1);

if (!snapshotName) {
  throw new Error('No pilot snapshot was found.');
}

const snapshot = path.join(SNAPSHOT_ROOT, snapshotName);

const matchFile = path.join(
  snapshot,
  'journey-matches-v2-3.ndjson',
);

const observationFile = path.join(
  snapshot,
  'vehicle-observations.ndjson',
);

const gtfsFile = path.join(
  snapshot,
  'gtfs-index.json.gz',
);

for (const file of [matchFile, observationFile, gtfsFile]) {
  if (!fs.existsSync(file)) {
    throw new Error(`Required file not found: ${file}`);
  }
}

const matches = fs
  .readFileSync(matchFile, 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map(JSON.parse)
  .filter((row) =>
    row.matchStatus === 'matched' &&
    row.matchConfidence === 'high' &&
    row.validation?.temporalConflict === false &&
    row.validation?.destinationConflict === false &&
    row.validation?.durationConflict === false &&
    Number(row.observationCount) >= 10
  );

const observations = fs
  .readFileSync(observationFile, 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map(JSON.parse)
  .filter((row) =>
    Number(row.ageSeconds) <= 300 &&
    row.operatorRef &&
    row.lineRef &&
    row.vehicleRef &&
    row.recordedAt
  );

const gtfs = JSON.parse(
  zlib.gunzipSync(
    fs.readFileSync(gtfsFile)
  ).toString('utf8')
);

function keyFor(row) {
  return [
    row.operatorRef,
    row.lineRef,
    row.vehicleRef,
    row.vehicleJourneyRef ?? '',
  ].join('::');
}

const observationsByJourney = new Map();

for (const observation of observations) {
  const key = keyFor(observation);

  if (!observationsByJourney.has(key)) {
    observationsByJourney.set(key, []);
  }

  observationsByJourney.get(key).push(observation);
}

for (const values of observationsByJourney.values()) {
  values.sort(
    (a, b) =>
      new Date(a.recordedAt).getTime() -
      new Date(b.recordedAt).getTime()
  );
}

const matchesByOperator = new Map();

for (const match of matches) {
  if (!matchesByOperator.has(match.operatorRef)) {
    matchesByOperator.set(match.operatorRef, []);
  }

  matchesByOperator.get(match.operatorRef).push(match);
}

function sampleEvenly(values, maximum) {
  if (values.length <= maximum) {
    return values;
  }

  const sorted = [...values].sort(
    (a, b) =>
      new Date(a.observedStart).getTime() -
      new Date(b.observedStart).getTime()
  );

  return Array.from({ length: maximum }, (_, index) => {
    const position = Math.round(
      index * (sorted.length - 1) / (maximum - 1)
    );

    return sorted[position];
  });
}

const selectedMatches = [];

for (const values of matchesByOperator.values()) {
  selectedMatches.push(...sampleEvenly(values, 3));
}

function distanceMetres(lat1, lon1, lat2, lon2) {
  const radius = 6371000;
  const radians = (value) => value * Math.PI / 180;

  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) *
      Math.cos(radians(lat2)) *
      Math.sin(dLon / 2) ** 2;

  return (
    2 *
    radius *
    Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  );
}

function localSeconds(value) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(value))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value])
  );

  return (
    Number(parts.hour) * 3600 +
    Number(parts.minute) * 60 +
    Number(parts.second)
  );
}

function alignSeconds(
  observedSeconds,
  scheduledStart,
  scheduledEnd
) {
  const shifts = [-86400, 0, 86400];
  let best = observedSeconds;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const shift of shifts) {
    const value = observedSeconds + shift;

    const distance =
      value < scheduledStart
        ? scheduledStart - value
        : value > scheduledEnd
          ? value - scheduledEnd
          : 0;

    if (distance < bestDistance) {
      best = value;
      bestDistance = distance;
    }
  }

  return best;
}

function percentile(values, proportion) {
  const sorted = values
    .filter(Number.isFinite)
    .sort((a, b) => a - b);

  if (!sorted.length) {
    return null;
  }

  const index = Math.min(
    sorted.length - 1,
    Math.max(
      0,
      Math.round((sorted.length - 1) * proportion)
    )
  );

  return sorted[index];
}

const radii = [75, 100, 125, 150, 200, 250];
const journeyRows = [];
const stopDistances = [];

for (const match of selectedMatches) {
  const trip = (
    gtfs.routeTrips[match.matchedRouteId] ?? []
  ).find((row) => row.tripId === match.matchedTripId);

  if (!trip) {
    continue;
  }

  const startMs = new Date(match.observedStart).getTime();
  const endMs = new Date(match.observedEnd).getTime();

  const journeyObservations = (
    observationsByJourney.get(keyFor(match)) ?? []
  ).filter((row) => {
    const timestamp = new Date(row.recordedAt).getTime();

    return timestamp >= startMs && timestamp <= endMs;
  });

  if (journeyObservations.length < 10) {
    continue;
  }

  const scheduledStart = Number(
    trip.stopTimes?.[0]?.[3]
  );

  const scheduledEnd = Number(
    trip.stopTimes?.at(-1)?.[2]
  );

  const observedStartSeconds = alignSeconds(
    localSeconds(match.observedStart),
    scheduledStart,
    scheduledEnd
  );

  const observedEndSeconds = alignSeconds(
    localSeconds(match.observedEnd),
    scheduledStart,
    scheduledEnd
  );

  const windowStart =
    Math.min(observedStartSeconds, observedEndSeconds) -
    10 * 60;

  const windowEnd =
    Math.max(observedStartSeconds, observedEndSeconds) +
    10 * 60;

  const eligibleStops = trip.stopTimes.filter((tuple) => {
    const arrivalSeconds = Number(tuple[2]);

    return (
      Number.isFinite(arrivalSeconds) &&
      arrivalSeconds >= windowStart &&
      arrivalSeconds <= windowEnd
    );
  });

  if (eligibleStops.length < 3) {
    continue;
  }

  const distancesForJourney = [];

  for (const tuple of eligibleStops) {
    const [stopId, sequence, arrivalSeconds] = tuple;
    const stop = gtfs.stops[stopId];

    if (!stop) {
      continue;
    }

    let minimumDistance = Number.POSITIVE_INFINITY;

    for (const observation of journeyObservations) {
      const distance = distanceMetres(
        Number(observation.latitude),
        Number(observation.longitude),
        Number(stop.latitude),
        Number(stop.longitude)
      );

      if (distance < minimumDistance) {
        minimumDistance = distance;
      }
    }

    if (!Number.isFinite(minimumDistance)) {
      continue;
    }

    distancesForJourney.push(minimumDistance);

    stopDistances.push({
      operatorRef: match.operatorRef,
      operatorName: match.operatorName,
      lineRef: match.lineRef,
      vehicleRef: match.vehicleRef,
      matchedTripId: match.matchedTripId,
      stopId,
      stopSequence: sequence,
      stopName: stop.stopName,
      scheduledArrivalSeconds: arrivalSeconds,
      minimumDistanceMetres: Math.round(
        minimumDistance * 10
      ) / 10,
    });
  }

  if (!distancesForJourney.length) {
    continue;
  }

  const row = {
    operatorRef: match.operatorRef,
    operatorName: match.operatorName,
    lineRef: match.lineRef,
    vehicleRef: match.vehicleRef,
    destinationName: match.destinationName,
    observationCount: journeyObservations.length,
    evaluatedStops: distancesForJourney.length,
    medianDistanceMetres: Math.round(
      percentile(distancesForJourney, 0.5)
    ),
    p90DistanceMetres: Math.round(
      percentile(distancesForJourney, 0.9)
    ),
  };

  for (const radius of radii) {
    row[`within${radius}m`] = distancesForJourney.filter(
      (distance) => distance <= radius
    ).length;
  }

  journeyRows.push(row);
}

const allDistances = stopDistances.map(
  (row) => row.minimumDistanceMetres
);

const coverage = radii.map((radius) => ({
  radiusMetres: radius,
  stopsWithinRadius: allDistances.filter(
    (distance) => distance <= radius
  ).length,
  totalStops: allDistances.length,
  coveragePercent:
    allDistances.length
      ? Math.round(
          1000 *
          allDistances.filter(
            (distance) => distance <= radius
          ).length /
          allDistances.length
        ) / 10
      : 0,
}));

const outputDirectory = path.join(
  snapshot,
  'stop-radius-calibration'
);

fs.mkdirSync(outputDirectory, { recursive: true });

const summary = {
  generatedAt: new Date().toISOString(),
  snapshot: path.relative(ROOT, snapshot),
  selectedJourneyCount: selectedMatches.length,
  evaluatedJourneyCount: journeyRows.length,
  evaluatedOperatorCount: new Set(
    journeyRows.map((row) => row.operatorRef)
  ).size,
  evaluatedStopCount: allDistances.length,
  distancePercentilesMetres: {
    p50: Math.round(percentile(allDistances, 0.5)),
    p75: Math.round(percentile(allDistances, 0.75)),
    p90: Math.round(percentile(allDistances, 0.9)),
    p95: Math.round(percentile(allDistances, 0.95)),
  },
  coverage,
};

fs.writeFileSync(
  path.join(outputDirectory, 'summary.json'),
  `${JSON.stringify(summary, null, 2)}\n`
);

const journeyColumns = [
  'operatorRef',
  'operatorName',
  'lineRef',
  'vehicleRef',
  'destinationName',
  'observationCount',
  'evaluatedStops',
  'medianDistanceMetres',
  'p90DistanceMetres',
  ...radii.map((radius) => `within${radius}m`),
];

const stopColumns = [
  'operatorRef',
  'operatorName',
  'lineRef',
  'vehicleRef',
  'matchedTripId',
  'stopId',
  'stopSequence',
  'stopName',
  'scheduledArrivalSeconds',
  'minimumDistanceMetres',
];

function csv(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

function writeCsv(file, columns, rows) {
  fs.writeFileSync(
    file,
    [
      columns.join(','),
      ...rows.map((row) =>
        columns.map((column) => csv(row[column])).join(',')
      ),
    ].join('\n') + '\n'
  );
}

writeCsv(
  path.join(outputDirectory, 'journeys.csv'),
  journeyColumns,
  journeyRows
);

writeCsv(
  path.join(outputDirectory, 'stops.csv'),
  stopColumns,
  stopDistances
);

console.log('UniBus multi-journey stop-radius calibration');
console.log(`Snapshot: ${path.relative(ROOT, snapshot)}`);
console.log(`Selected journeys: ${selectedMatches.length}`);
console.log(`Evaluated journeys: ${journeyRows.length}`);
console.log(
  `Evaluated operators: ${summary.evaluatedOperatorCount}`
);
console.log(`Evaluated stops: ${allDistances.length}`);
console.log(
  `Distance percentiles: ${JSON.stringify(
    summary.distancePercentilesMetres
  )}`
);

console.log('\nCoverage by radius:');
console.table(coverage);

console.log('\nJourney sample:');
console.table(journeyRows.slice(0, 20));

console.log(`\nOutput: ${path.relative(ROOT, outputDirectory)}`);
