#!/usr/bin/env node

import fs from 'node:fs';
import zlib from 'node:zlib';

const DATE = process.argv[2] ?? '2026-07-24';

const matchFile =
  `data/derived/journey-matches-v2-2/${DATE}.ndjson`;

const observationFile =
  `data/history/vehicle-observations/${DATE}.ndjson`;

const gtfsFile =
  'data/derived/surrey-service-stop-index/index.json.gz';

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
    row.validation?.destinationConflict === false
  )
  .sort((a, b) =>
    Number(b.observationCount) - Number(a.observationCount)
  );

const selected = matches[0];

if (!selected) {
  throw new Error('No high-confidence journey was found.');
}

const startMs = new Date(selected.observedStart).getTime();
const endMs = new Date(selected.observedEnd).getTime();

const observations = fs
  .readFileSync(observationFile, 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map(JSON.parse)
  .filter((row) => {
    const time = new Date(row.recordedAt).getTime();

    return (
      row.operatorRef === selected.operatorRef &&
      row.lineRef === selected.lineRef &&
      row.vehicleRef === selected.vehicleRef &&
      row.vehicleJourneyRef === selected.vehicleJourneyRef &&
      time >= startMs &&
      time <= endMs &&
      Number(row.ageSeconds) <= 300
    );
  })
  .sort(
    (a, b) =>
      new Date(a.recordedAt).getTime() -
      new Date(b.recordedAt).getTime()
  );

const gtfs = JSON.parse(
  zlib.gunzipSync(
    fs.readFileSync(gtfsFile)
  ).toString('utf8')
);

const trip = (
  gtfs.routeTrips[selected.matchedRouteId] ?? []
).find((row) => row.tripId === selected.matchedTripId);

if (!trip) {
  throw new Error('The matched GTFS trip could not be found.');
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

function localTime(value) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(value));
}

function scheduleTime(seconds) {
  const numeric = Number(seconds);

  if (!Number.isFinite(numeric)) {
    return null;
  }

  const hours = Math.floor(numeric / 3600);
  const minutes = Math.floor((numeric % 3600) / 60);

  return (
    String(hours).padStart(2, '0') +
    ':' +
    String(minutes).padStart(2, '0')
  );
}

const stopResults = trip.stopTimes.map((tuple) => {
  const [stopId, sequence, arrivalSeconds] = tuple;
  const stop = gtfs.stops[stopId];

  let nearest = null;

  for (const observation of observations) {
    const distance = distanceMetres(
      Number(observation.latitude),
      Number(observation.longitude),
      Number(stop.latitude),
      Number(stop.longitude)
    );

    if (!nearest || distance < nearest.distance) {
      nearest = {
        distance,
        recordedAt: observation.recordedAt,
      };
    }
  }

  return {
    sequence,
    stopId,
    stopName: stop.stopName,
    scheduled: scheduleTime(arrivalSeconds),
    minimumDistanceMetres:
      nearest ? Math.round(nearest.distance) : null,
    nearestObservation:
      nearest ? localTime(nearest.recordedAt) : null,
  };
});

console.log('\n===== SELECTED JOURNEY =====');
console.log({
  operator: selected.operatorName,
  route: selected.lineRef,
  vehicle: selected.vehicleRef,
  destination: selected.destinationName,
  observedStart: selected.observedStartLocal,
  observedEnd: selected.observedEndLocal,
  observations: observations.length,
  matchedTripId: selected.matchedTripId,
});

console.log('\n===== STOP DISTANCE CALIBRATION =====');
console.table(stopResults);

for (const radius of [100, 150, 250]) {
  console.log(
    `Stops within ${radius}m:`,
    stopResults.filter(
      (row) =>
        Number.isFinite(row.minimumDistanceMetres) &&
        row.minimumDistanceMetres <= radius
    ).length
  );
}

console.log('Total scheduled stops:', stopResults.length);
