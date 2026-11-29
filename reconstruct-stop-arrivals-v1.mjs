#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const TIME_ZONE = 'Europe/London';

const SNAPSHOT_ROOT = path.join(ROOT, 'data/analysis-snapshots');
const snapshotName = fs
  .readdirSync(SNAPSHOT_ROOT)
  .filter((name) => name.startsWith('pilot-'))
  .sort()
  .at(-1);

if (!snapshotName) {
  throw new Error('No frozen pilot snapshot was found.');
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

const outputDirectory = path.join(
  snapshot,
  'stop-arrivals-v1',
);

fs.mkdirSync(outputDirectory, { recursive: true });

const matches = fs
  .readFileSync(matchFile, 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map(JSON.parse)
  .filter((row) =>
    row.matchStatus === 'matched' &&
    ['high', 'medium'].includes(row.matchConfidence) &&
    row.validation?.temporalConflict === false &&
    row.validation?.destinationConflict === false &&
    row.validation?.durationConflict === false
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
    row.recordedAt &&
    Number.isFinite(Number(row.latitude)) &&
    Number.isFinite(Number(row.longitude))
  );

const gtfs = JSON.parse(
  zlib.gunzipSync(
    fs.readFileSync(gtfsFile)
  ).toString('utf8')
);

function journeyKey(row) {
  return [
    row.operatorRef,
    row.lineRef,
    row.vehicleRef,
    row.vehicleJourneyRef ?? '',
  ].join('::');
}

const observationsByJourney = new Map();

for (const observation of observations) {
  const key = journeyKey(observation);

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

function localDateTime(value) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(value))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value])
  );

  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    seconds:
      Number(parts.hour) * 3600 +
      Number(parts.minute) * 60 +
      Number(parts.second),
  };
}

function formatSeconds(value) {
  const numeric = Number(value);

  if (!Number.isFinite(numeric)) {
    return null;
  }

  const wrapped = ((numeric % 86400) + 86400) % 86400;
  const hours = Math.floor(wrapped / 3600);
  const minutes = Math.floor((wrapped % 3600) / 60);
  const seconds = Math.floor(wrapped % 60);

  return [
    String(hours).padStart(2, '0'),
    String(minutes).padStart(2, '0'),
    String(seconds).padStart(2, '0'),
  ].join(':');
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

function pointToSegmentDistance(
  stopLat,
  stopLon,
  startLat,
  startLon,
  endLat,
  endLon
) {
  const metresPerDegreeLatitude = 110540;
  const metresPerDegreeLongitude =
    111320 * Math.cos(stopLat * Math.PI / 180);

  const startX =
    (startLon - stopLon) * metresPerDegreeLongitude;
  const startY =
    (startLat - stopLat) * metresPerDegreeLatitude;

  const endX =
    (endLon - stopLon) * metresPerDegreeLongitude;
  const endY =
    (endLat - stopLat) * metresPerDegreeLatitude;

  const deltaX = endX - startX;
  const deltaY = endY - startY;
  const lengthSquared =
    deltaX * deltaX + deltaY * deltaY;

  let fraction = 0;

  if (lengthSquared > 0) {
    fraction = -(
      startX * deltaX +
      startY * deltaY
    ) / lengthSquared;

    fraction = Math.max(0, Math.min(1, fraction));
  }

  const closestX = startX + fraction * deltaX;
  const closestY = startY + fraction * deltaY;

  return {
    distanceMetres: Math.sqrt(
      closestX * closestX +
      closestY * closestY
    ),
    fraction,
  };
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

function round(value, digits = 2) {
  if (!Number.isFinite(value)) {
    return null;
  }

  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function candidateConfidence(candidate) {
  if (
    candidate.method === 'segment_interpolation' &&
    candidate.distanceMetres <= 75 &&
    candidate.sourceGapSeconds <= 120
  ) {
    return 'high';
  }

  if (
    candidate.method === 'direct_observation' &&
    candidate.distanceMetres <= 75
  ) {
    return 'high';
  }

  if (
    candidate.distanceMetres <= 150
  ) {
    return 'medium';
  }

  if (candidate.distanceMetres <= 250) {
    return 'low';
  }

  return 'none';
}

function candidateCost(candidate, scheduledSeconds) {
  const timeDifference = Math.abs(
    candidate.estimatedSeconds - scheduledSeconds
  );

  const methodPenalty =
    candidate.method === 'segment_interpolation'
      ? 0
      : 8;

  return (
    candidate.distanceMetres +
    timeDifference / 15 +
    methodPenalty
  );
}

const stopEvents = [];
const journeySummaries = [];

for (const match of matches) {
  const trip = (
    gtfs.routeTrips[match.matchedRouteId] ?? []
  ).find((row) => row.tripId === match.matchedTripId);

  if (!trip) {
    continue;
  }

  const startMs = new Date(match.observedStart).getTime();
  const endMs = new Date(match.observedEnd).getTime();

  const journeyObservations = (
    observationsByJourney.get(journeyKey(match)) ?? []
  )
    .filter((row) => {
      const timestamp = new Date(row.recordedAt).getTime();

      return timestamp >= startMs && timestamp <= endMs;
    })
    .map((row) => {
      const local = localDateTime(row.recordedAt);

      return {
        ...row,
        localDate: local.date,
        localSeconds: local.seconds,
      };
    });

  if (journeyObservations.length < 3) {
    continue;
  }

  const scheduledStart = Number(
    trip.stopTimes?.[0]?.[3]
  );

  const scheduledEnd = Number(
    trip.stopTimes?.at(-1)?.[2]
  );

  for (const observation of journeyObservations) {
    observation.alignedSeconds = alignSeconds(
      observation.localSeconds,
      scheduledStart,
      scheduledEnd
    );
  }

  const observedWindowStart =
    Math.min(
      ...journeyObservations.map(
        (row) => row.alignedSeconds
      )
    );

  const observedWindowEnd =
    Math.max(
      ...journeyObservations.map(
        (row) => row.alignedSeconds
      )
    );

  const eligibleStops = trip.stopTimes.filter((tuple) => {
    const scheduledArrival = Number(tuple[2]);

    return (
      Number.isFinite(scheduledArrival) &&
      scheduledArrival >= observedWindowStart - 10 * 60 &&
      scheduledArrival <= observedWindowEnd + 10 * 60
    );
  });

  let previousArrival = Number.NEGATIVE_INFINITY;
  let high = 0;
  let medium = 0;
  let low = 0;
  let missed = 0;

  for (const tuple of eligibleStops) {
    const [
      stopId,
      stopSequence,
      scheduledArrivalSeconds,
      scheduledDepartureSeconds,
    ] = tuple;

    const stop = gtfs.stops[stopId];

    if (!stop) {
      continue;
    }

    const candidates = [];

    for (const observation of journeyObservations) {
      const distance = distanceMetres(
        Number(observation.latitude),
        Number(observation.longitude),
        Number(stop.latitude),
        Number(stop.longitude)
      );

      if (distance <= 250) {
        candidates.push({
          method: 'direct_observation',
          estimatedSeconds: observation.alignedSeconds,
          distanceMetres: distance,
          sourceGapSeconds: 0,
          sourceStart: observation.recordedAt,
          sourceEnd: observation.recordedAt,
        });
      }
    }

    for (
      let index = 1;
      index < journeyObservations.length;
      index += 1
    ) {
      const previous = journeyObservations[index - 1];
      const current = journeyObservations[index];

      const gapSeconds =
        current.alignedSeconds -
        previous.alignedSeconds;

      if (gapSeconds <= 0 || gapSeconds > 180) {
        continue;
      }

      const displacement = distanceMetres(
        Number(previous.latitude),
        Number(previous.longitude),
        Number(current.latitude),
        Number(current.longitude)
      );

      const speedMetresPerSecond =
        displacement / gapSeconds;

      if (
        displacement > 3500 ||
        speedMetresPerSecond > 40
      ) {
        continue;
      }

      const projection = pointToSegmentDistance(
        Number(stop.latitude),
        Number(stop.longitude),
        Number(previous.latitude),
        Number(previous.longitude),
        Number(current.latitude),
        Number(current.longitude)
      );

      if (projection.distanceMetres <= 120) {
        candidates.push({
          method: 'segment_interpolation',
          estimatedSeconds:
            previous.alignedSeconds +
            projection.fraction * gapSeconds,
          distanceMetres: projection.distanceMetres,
          sourceGapSeconds: gapSeconds,
          sourceStart: previous.recordedAt,
          sourceEnd: current.recordedAt,
        });
      }
    }

    const plausible = candidates
      .filter((candidate) =>
        candidate.estimatedSeconds >=
          previousArrival + 5 &&
        Math.abs(
          candidate.estimatedSeconds -
          Number(scheduledArrivalSeconds)
        ) <= 90 * 60
      )
      .map((candidate) => ({
        ...candidate,
        confidence: candidateConfidence(candidate),
        cost: candidateCost(
          candidate,
          Number(scheduledArrivalSeconds)
        ),
      }))
      .filter((candidate) =>
        candidate.confidence !== 'none'
      )
      .sort((a, b) => a.cost - b.cost);

    const selected = plausible[0] ?? null;

    if (!selected) {
      missed += 1;

      stopEvents.push({
        schemaVersion: 1,
        snapshot: snapshotName,
        serviceDate: match.serviceDate,
        journeyKey: match.journeyKey,
        operatorRef: match.operatorRef,
        operatorName: match.operatorName,
        lineRef: match.lineRef,
        vehicleRef: match.vehicleRef,
        vehicleJourneyRef: match.vehicleJourneyRef,
        matchedRouteId: match.matchedRouteId,
        matchedTripId: match.matchedTripId,
        journeyMatchConfidence: match.matchConfidence,
        stopId,
        stopSequence,
        stopName: stop.stopName,
        scheduledArrivalSeconds:
          Number(scheduledArrivalSeconds),
        scheduledDepartureSeconds:
          Number(scheduledDepartureSeconds),
        scheduledArrivalLocal:
          formatSeconds(scheduledArrivalSeconds),
        arrivalStatus: 'not_detected',
        arrivalConfidence: 'none',
        arrivalMethod: null,
        estimatedArrivalSeconds: null,
        estimatedArrivalLocal: null,
        delaySeconds: null,
        delayMinutes: null,
        distanceMetres: null,
        sourceGapSeconds: null,
      });

      continue;
    }

    previousArrival = selected.estimatedSeconds;

    if (selected.confidence === 'high') {
      high += 1;
    } else if (selected.confidence === 'medium') {
      medium += 1;
    } else {
      low += 1;
    }

    const delaySeconds =
      selected.estimatedSeconds -
      Number(scheduledArrivalSeconds);

    stopEvents.push({
      schemaVersion: 1,
      snapshot: snapshotName,
      serviceDate: match.serviceDate,
      journeyKey: match.journeyKey,
      operatorRef: match.operatorRef,
      operatorName: match.operatorName,
      lineRef: match.lineRef,
      vehicleRef: match.vehicleRef,
      vehicleJourneyRef: match.vehicleJourneyRef,
      matchedRouteId: match.matchedRouteId,
      matchedTripId: match.matchedTripId,
      journeyMatchConfidence: match.matchConfidence,
      stopId,
      stopSequence,
      stopName: stop.stopName,
      scheduledArrivalSeconds:
        Number(scheduledArrivalSeconds),
      scheduledDepartureSeconds:
        Number(scheduledDepartureSeconds),
      scheduledArrivalLocal:
        formatSeconds(scheduledArrivalSeconds),
      arrivalStatus: 'detected',
      arrivalConfidence: selected.confidence,
      arrivalMethod: selected.method,
      estimatedArrivalSeconds: round(
        selected.estimatedSeconds,
        1
      ),
      estimatedArrivalLocal:
        formatSeconds(selected.estimatedSeconds),
      delaySeconds: round(delaySeconds, 1),
      delayMinutes: round(delaySeconds / 60, 2),
      distanceMetres: round(
        selected.distanceMetres,
        1
      ),
      sourceGapSeconds: round(
        selected.sourceGapSeconds,
        1
      ),
      sourceStart: selected.sourceStart,
      sourceEnd: selected.sourceEnd,
    });
  }

  const total = high + medium + low + missed;

  journeySummaries.push({
    journeyKey: match.journeyKey,
    operatorRef: match.operatorRef,
    operatorName: match.operatorName,
    lineRef: match.lineRef,
    vehicleRef: match.vehicleRef,
    destinationName: match.destinationName,
    matchedTripId: match.matchedTripId,
    journeyMatchConfidence: match.matchConfidence,
    observationCount: journeyObservations.length,
    eligibleStops: total,
    high,
    medium,
    low,
    missed,
    reliableStops: high + medium,
    reliableCoveragePercent:
      total
        ? round(100 * (high + medium) / total, 1)
        : 0,
  });
}

const reliableEvents = stopEvents.filter((row) =>
  row.arrivalStatus === 'detected' &&
  ['high', 'medium'].includes(row.arrivalConfidence)
);

const summaryByOperator = new Map();

for (const row of journeySummaries) {
  if (!summaryByOperator.has(row.operatorRef)) {
    summaryByOperator.set(row.operatorRef, {
      operatorRef: row.operatorRef,
      operatorName: row.operatorName,
      journeys: 0,
      eligibleStops: 0,
      high: 0,
      medium: 0,
      low: 0,
      missed: 0,
    });
  }

  const summary = summaryByOperator.get(row.operatorRef);

  summary.journeys += 1;
  summary.eligibleStops += row.eligibleStops;
  summary.high += row.high;
  summary.medium += row.medium;
  summary.low += row.low;
  summary.missed += row.missed;
}

const operatorRows = [...summaryByOperator.values()]
  .map((row) => ({
    ...row,
    reliableStops: row.high + row.medium,
    reliableCoveragePercent:
      row.eligibleStops
        ? round(
            100 *
            (row.high + row.medium) /
            row.eligibleStops,
            1
          )
        : 0,
  }))
  .sort(
    (a, b) =>
      b.reliableStops - a.reliableStops
  );

const delays = reliableEvents.map(
  (row) => row.delayMinutes
);

const summary = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  snapshot: path.relative(ROOT, snapshot),
  rules: {
    directHighRadiusMetres: 75,
    directMediumRadiusMetres: 150,
    fallbackRadiusMetres: 250,
    interpolatedMaximumDistanceMetres: 120,
    maximumSegmentGapSeconds: 180,
    maximumArrivalScheduleDifferenceMinutes: 90,
  },
  journeys: {
    inputMatchedJourneys: matches.length,
    processedJourneys: journeySummaries.length,
  },
  stops: {
    total: stopEvents.length,
    detected: stopEvents.filter(
      (row) => row.arrivalStatus === 'detected'
    ).length,
    high: stopEvents.filter(
      (row) => row.arrivalConfidence === 'high'
    ).length,
    medium: stopEvents.filter(
      (row) => row.arrivalConfidence === 'medium'
    ).length,
    low: stopEvents.filter(
      (row) => row.arrivalConfidence === 'low'
    ).length,
    missed: stopEvents.filter(
      (row) => row.arrivalStatus === 'not_detected'
    ).length,
    reliable: reliableEvents.length,
    reliableCoveragePercent:
      stopEvents.length
        ? round(
            100 * reliableEvents.length / stopEvents.length,
            1
          )
        : 0,
  },
  reliableDelayMinutes: {
    p10: round(percentile(delays, 0.1), 2),
    median: round(percentile(delays, 0.5), 2),
    p90: round(percentile(delays, 0.9), 2),
  },
  byOperator: operatorRows,
};

fs.writeFileSync(
  path.join(outputDirectory, 'stop-arrivals.ndjson'),
  stopEvents
    .map((row) => JSON.stringify(row))
    .join('\n') + '\n'
);

fs.writeFileSync(
  path.join(outputDirectory, 'journey-summary.ndjson'),
  journeySummaries
    .map((row) => JSON.stringify(row))
    .join('\n') + '\n'
);

fs.writeFileSync(
  path.join(outputDirectory, 'summary.json'),
  `${JSON.stringify(summary, null, 2)}\n`
);

console.log('UniBus stop-arrival reconstruction v1');
console.log(`Snapshot: ${path.relative(ROOT, snapshot)}`);
console.log(`Input matched journeys: ${matches.length}`);
console.log(`Processed journeys: ${journeySummaries.length}`);
console.log(`Stop events: ${stopEvents.length}`);
console.log(
  `Arrival confidence: ${JSON.stringify({
    high: summary.stops.high,
    medium: summary.stops.medium,
    low: summary.stops.low,
    missed: summary.stops.missed,
  })}`
);
console.log(
  `Reliable stop coverage: ${summary.stops.reliableCoveragePercent}%`
);
console.log(
  `Reliable delay minutes: ${JSON.stringify(
    summary.reliableDelayMinutes
  )}`
);

console.log('\nOperator summary:');
console.table(operatorRows);

console.log(
  `\nOutput: ${path.relative(ROOT, outputDirectory)}`
);
