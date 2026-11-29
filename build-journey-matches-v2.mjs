#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const TIME_ZONE = 'Europe/London';

const args = parseArgs(process.argv.slice(2));
const maxAgeSeconds = positiveNumber(args.maxAgeSeconds, 300);
const splitGapMinutes = positiveNumber(args.splitGapMinutes, 20);
const minimumObservations = positiveInt(args.minimumObservations, 3);

const historyDirectory = path.resolve(
  ROOT,
  'data/history/vehicle-observations',
);

const date = args.date ?? await latestObservationDate(historyDirectory);

const observationFile = path.join(
  historyDirectory,
  `${date}.ndjson`,
);

const gtfsIndexFile = path.resolve(
  ROOT,
  'data/derived/surrey-service-stop-index/index.json.gz',
);

const outputDirectory = path.resolve(
  ROOT,
  'data/derived/journey-matches-v2',
);

const outputFile = path.join(
  outputDirectory,
  `${date}.ndjson`,
);

const summaryFile = path.join(
  outputDirectory,
  `${date}-summary.json`,
);

const [observationText, compressedIndex] = await Promise.all([
  fs.readFile(observationFile, 'utf8'),
  fs.readFile(gtfsIndexFile),
]);

const gtfs = JSON.parse(
  zlib.gunzipSync(compressedIndex).toString('utf8'),
);

const observations = observationText
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line, lineNumber) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new Error(
        `Invalid JSON on line ${lineNumber + 1}: ${error.message}`,
      );
    }
  })
  .filter((observation) =>
    isUsableObservation(observation, maxAgeSeconds),
  );

const fragments = buildJourneyFragments(
  observations,
  splitGapMinutes * 60,
).filter(
  (fragment) =>
    fragment.observations.length >= minimumObservations,
);

const matches = fragments.map((fragment) =>
  matchJourneyFragment(fragment, gtfs, date),
);

await fs.mkdir(outputDirectory, { recursive: true });

await fs.writeFile(
  outputFile,
  matches.map((match) => JSON.stringify(match)).join('\n') +
    (matches.length ? '\n' : ''),
  'utf8',
);

const conflicts = matches.filter(
  (match) =>
    match.matchStatus === 'matched' &&
    (
      match.validation.temporalConflict ||
      match.validation.destinationConflict
    ),
);

const summary = {
  schemaVersion: 2,
  generatedAt: new Date().toISOString(),
  date,
  configuration: {
    maxAgeSeconds,
    splitGapMinutes,
    minimumObservations,
  },
  source: {
    observationFile: path.relative(ROOT, observationFile),
    gtfsIndexFile: path.relative(ROOT, gtfsIndexFile),
    usableObservationCount: observations.length,
    journeyFragmentCount: fragments.length,
  },
  results: {
    outputFile: path.relative(ROOT, outputFile),
    total: matches.length,
    byMethod: countBy(matches, (match) => match.matchMethod),
    byConfidence: countBy(
      matches,
      (match) => match.matchConfidence,
    ),
    byStatus: countBy(matches, (match) => match.matchStatus),
    matchedConflictCount: conflicts.length,
    byOperator: operatorSummary(matches),
  },
};

await fs.writeFile(
  summaryFile,
  `${JSON.stringify(summary, null, 2)}\n`,
  'utf8',
);

console.log('UniBus hybrid journey matcher v2');
console.log(`Date: ${date}`);
console.log(`Usable observations: ${observations.length}`);
console.log(`Journey fragments: ${fragments.length}`);
console.log(`Matches written: ${matches.length}`);
console.log(
  `Methods: ${JSON.stringify(summary.results.byMethod)}`,
);
console.log(
  `Confidence: ${JSON.stringify(
    summary.results.byConfidence,
  )}`,
);
console.log(
  `Status: ${JSON.stringify(summary.results.byStatus)}`,
);
console.log(
  `Matched rows with temporal/destination conflict: ${conflicts.length}`,
);
console.log(`Output: ${outputFile}`);
console.log(`Summary: ${summaryFile}`);

console.log('\nOperator summary:');
console.table(summary.results.byOperator);

console.log('\nSample reliable matches:');
console.table(
  matches
    .filter((match) =>
      ['high', 'medium'].includes(match.matchConfidence),
    )
    .slice(0, 20)
    .map(compactMatch),
);

console.log('\nSample ambiguous/unmatched rows:');
console.table(
  matches
    .filter((match) =>
      ['low', 'none'].includes(match.matchConfidence),
    )
    .slice(0, 20)
    .map(compactMatch),
);

function compactMatch(match) {
  return {
    operatorRef: match.operatorRef,
    lineRef: match.lineRef,
    vehicleRef: match.vehicleRef,
    destination: match.destinationName,
    observations: match.observationCount,
    observedStart: match.observedStartLocal,
    observedEnd: match.observedEndLocal,
    method: match.matchMethod,
    confidence: match.matchConfidence,
    matchedHeadsign: match.matchedHeadsign,
    scheduledStart: match.scheduledStartLocal,
    scheduledEnd: match.scheduledEndLocal,
    score: match.matchScore,
    margin: match.scoreMargin,
  };
}

function isUsableObservation(observation, maximumAgeSeconds) {
  const ageSeconds = Number(observation.ageSeconds);
  const latitude = Number(observation.latitude);
  const longitude = Number(observation.longitude);

  return (
    observation &&
    typeof observation === 'object' &&
    observation.gtfsMatchStatus === 'matched' &&
    Array.isArray(observation.gtfsRouteIds) &&
    observation.gtfsRouteIds.length > 0 &&
    Boolean(observation.operatorRef) &&
    Boolean(observation.vehicleRef) &&
    Boolean(observation.lineRef) &&
    Boolean(observation.recordedAt) &&
    Number.isFinite(ageSeconds) &&
    ageSeconds >= 0 &&
    ageSeconds <= maximumAgeSeconds &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude)
  );
}

function buildJourneyFragments(input, splitGapSeconds) {
  const groups = new Map();

  for (const observation of input) {
    const serviceDate = localDateTime(
      observation.recordedAt,
    ).date;

    const routeIds = unique(
      observation.gtfsRouteIds ??
        [observation.gtfsRouteId],
    ).sort();

    const key = [
      serviceDate,
      observation.operatorRef,
      routeIds.join(','),
      normaliseRoute(observation.lineRef),
      observation.vehicleRef,
      cleanId(observation.vehicleJourneyRef),
      canonicalDestination(observation.destinationName),
      normaliseText(observation.directionRef),
    ].join('::');

    if (!groups.has(key)) {
      groups.set(key, {
        key,
        serviceDate,
        routeIds,
        observations: [],
      });
    }

    groups.get(key).observations.push(observation);
  }

  const fragments = [];

  for (const group of groups.values()) {
    group.observations.sort(
      (left, right) =>
        new Date(left.recordedAt).getTime() -
        new Date(right.recordedAt).getTime(),
    );

    let current = [];

    for (const observation of group.observations) {
      if (!current.length) {
        current.push(observation);
        continue;
      }

      const previous = current[current.length - 1];
      const gapSeconds =
        (
          new Date(observation.recordedAt).getTime() -
          new Date(previous.recordedAt).getTime()
        ) / 1000;

      if (gapSeconds > splitGapSeconds || gapSeconds < -5) {
        fragments.push({
          ...group,
          observations: deduplicate(current),
        });
        current = [observation];
      } else {
        current.push(observation);
      }
    }

    if (current.length) {
      fragments.push({
        ...group,
        observations: deduplicate(current),
      });
    }
  }

  return fragments;
}

function matchJourneyFragment(fragment, index, fallbackDate) {
  const observations = fragment.observations;
  const first = observations[0];
  const last = observations[observations.length - 1];

  const serviceDate =
    fragment.serviceDate ?? fallbackDate;

  const localStart = localDateTime(first.recordedAt);
  const localEnd = localDateTime(last.recordedAt);

  const candidates = activeTripCandidates({
    observation: first,
    routeIds: fragment.routeIds,
    serviceDate,
    index,
  }).map((candidate) => ({
    ...candidate,
    ...scoreCandidate({
      candidate,
      observations,
      destinationName: first.destinationName,
      observedStartSeconds: localStart.seconds,
      observedEndSeconds: localEnd.seconds,
      liveJourneyRef: first.vehicleJourneyRef,
      index,
    }),
  }));

  const temporallyPlausible = candidates.filter(
    (candidate) =>
      candidate.temporalScore >= 0.12 &&
      candidate.medianNearestStopDistanceMetres <= 3500,
  );

  const liveIdentifier = normaliseIdentifier(
    first.vehicleJourneyRef,
  );

  const exactIdentifierDestination = temporallyPlausible.filter(
    (candidate) =>
      liveIdentifier &&
      liveIdentifier ===
        normaliseIdentifier(
          candidate.trip.vehicleJourneyCode,
        ) &&
      candidate.destinationScore >= 0.72 &&
      candidate.progressScore >= 0.35,
  );

  if (exactIdentifierDestination.length === 1) {
    return formatMatch({
      fragment,
      first,
      last,
      localStart,
      localEnd,
      candidate: exactIdentifierDestination[0],
      method: 'validated_exact_gtfs_identifier',
      confidence: 'high',
      status: 'matched',
      score: Math.max(
        0.92,
        exactIdentifierDestination[0].totalScore,
      ),
      margin: 1,
      candidateCount: candidates.length,
    });
  }

  const referenceSeconds = parseDepartureTimeReference(
    first.vehicleJourneyRef,
  );

  const exactTimeDestination = temporallyPlausible.filter(
    (candidate) =>
      referenceSeconds !== null &&
      Number(candidate.trip.stopTimes?.[0]?.[3]) ===
        referenceSeconds &&
      candidate.destinationScore >= 0.72 &&
      candidate.progressScore >= 0.30,
  );

  if (exactTimeDestination.length === 1) {
    return formatMatch({
      fragment,
      first,
      last,
      localStart,
      localEnd,
      candidate: exactTimeDestination[0],
      method: 'validated_departure_time_destination',
      confidence: 'high',
      status: 'matched',
      score: Math.max(
        0.92,
        exactTimeDestination[0].totalScore,
      ),
      margin: 1,
      candidateCount: candidates.length,
    });
  }

  const scored = temporallyPlausible.sort(
    (left, right) =>
      right.totalScore - left.totalScore,
  );

  const best = scored[0] ?? null;
  const second = scored[1] ?? null;
  const margin = best
    ? best.totalScore - (second?.totalScore ?? 0)
    : 0;

  let confidence = 'none';
  let status = 'unmatched';

  if (
    best &&
    best.totalScore >= 0.84 &&
    margin >= 0.10 &&
    best.destinationScore >= 0.65 &&
    best.temporalScore >= 0.50 &&
    best.progressScore >= 0.50 &&
    best.spatialScore >= 0.25
  ) {
    confidence = 'high';
    status = 'matched';
  } else if (
    best &&
    best.totalScore >= 0.74 &&
    margin >= 0.05 &&
    best.destinationScore >= 0.45 &&
    best.temporalScore >= 0.35 &&
    best.progressScore >= 0.35 &&
    best.spatialScore >= 0.20
  ) {
    confidence = 'medium';
    status = 'matched';
  } else if (
    best &&
    best.totalScore >= 0.62 &&
    best.temporalScore >= 0.20 &&
    best.spatialScore >= 0.15
  ) {
    confidence = 'low';
    status = 'ambiguous';
  }

  return formatMatch({
    fragment,
    first,
    last,
    localStart,
    localEnd,
    candidate: best,
    method: best
      ? 'strict_spatiotemporal_fallback'
      : 'no_plausible_candidate',
    confidence,
    status,
    score: best?.totalScore ?? 0,
    margin,
    candidateCount: candidates.length,
    alternatives: scored.slice(1, 4).map((candidate) => ({
      routeId: candidate.routeId,
      tripId: candidate.trip.tripId,
      headsign: candidate.trip.headsign,
      scheduledStartSeconds:
        candidate.trip.stopTimes?.[0]?.[3] ?? null,
      scheduledEndSeconds:
        candidate.trip.stopTimes?.at(-1)?.[2] ?? null,
      score: round(candidate.totalScore, 4),
    })),
  });
}

function activeTripCandidates({
  observation,
  routeIds,
  serviceDate,
  index,
}) {
  const output = [];

  for (const routeId of routeIds) {
    const route = index.routes?.[routeId];
    const agency = route
      ? index.agencies?.[route.agencyId]
      : null;

    if (!route || !agency) {
      continue;
    }

    if (
      agency.agencyNoc &&
      String(agency.agencyNoc).toUpperCase() !==
        String(observation.operatorRef).toUpperCase()
    ) {
      continue;
    }

    for (const trip of index.routeTrips?.[routeId] ?? []) {
      const service = index.services?.[trip.serviceId];

      if (!service || !isServiceActive(service, serviceDate)) {
        continue;
      }

      output.push({
        routeId,
        route,
        agency,
        trip,
      });
    }
  }

  return output;
}

function scoreCandidate({
  candidate,
  observations,
  destinationName,
  observedStartSeconds,
  observedEndSeconds,
  liveJourneyRef,
  index,
}) {
  const stopPoints = (candidate.trip.stopTimes ?? [])
    .map((tuple) => {
      const stop = index.stops?.[tuple[0]];

      if (!stop) {
        return null;
      }

      return {
        stopId: tuple[0],
        sequence: Number(tuple[1]),
        arrivalSeconds: Number(tuple[2]),
        departureSeconds: Number(tuple[3]),
        latitude: Number(stop.latitude),
        longitude: Number(stop.longitude),
        stopName: stop.stopName,
      };
    })
    .filter(
      (stop) =>
        stop &&
        Number.isFinite(stop.latitude) &&
        Number.isFinite(stop.longitude),
    );

  const sampled = sampleEvenly(observations, 30);

  const nearest = sampled.map((observation) => {
    let best = null;

    for (const stop of stopPoints) {
      const distanceMetres = haversineMetres(
        Number(observation.latitude),
        Number(observation.longitude),
        stop.latitude,
        stop.longitude,
      );

      if (!best || distanceMetres < best.distanceMetres) {
        best = {
          distanceMetres,
          sequence: stop.sequence,
          recordedAt: observation.recordedAt,
        };
      }
    }

    return best ?? {
      distanceMetres: Number.POSITIVE_INFINITY,
      sequence: null,
      recordedAt: observation.recordedAt,
    };
  });

  const distances = nearest
    .map((item) => item.distanceMetres)
    .filter(Number.isFinite);

  const sequences = nearest
    .map((item) => item.sequence)
    .filter(Number.isFinite);

  const medianNearestStopDistanceMetres = distances.length
    ? median(distances)
    : 999999;

  const maximumNearestStopDistanceMetres = distances.length
    ? Math.max(...distances)
    : 999999;

  const terminalStopName =
    stopPoints.at(-1)?.stopName ?? '';

  const destinationScore = Math.max(
    textSimilarity(destinationName, candidate.trip.headsign),
    textSimilarity(destinationName, terminalStopName),
  );

  const scheduledStart =
    Number(candidate.trip.stopTimes?.[0]?.[3]) || 0;

  const scheduledEnd =
    Number(candidate.trip.stopTimes?.at(-1)?.[2]) ||
    scheduledStart;

  const alignedObserved = alignObservedInterval(
    observedStartSeconds,
    observedEndSeconds,
    scheduledStart,
    scheduledEnd,
  );

  const temporalScore = temporalOverlapScore(
    alignedObserved.start,
    alignedObserved.end,
    scheduledStart,
    scheduledEnd,
  );

  const spatialScore = Math.exp(
    -medianNearestStopDistanceMetres / 850,
  );

  const monotonicityScore =
    forwardSequenceCompatibility(sequences);

  const progressErrors = nearest
    .map((item) => {
      if (!Number.isFinite(item.sequence)) {
        return null;
      }

      const local = localDateTime(item.recordedAt).seconds;
      const aligned = alignObservedSeconds(
        local,
        scheduledStart,
        scheduledEnd,
      );

      const expectedSequence = expectedStopSequence(
        candidate.trip.stopTimes,
        aligned,
      );

      return Number.isFinite(expectedSequence)
        ? Math.abs(item.sequence - expectedSequence)
        : null;
    })
    .filter(Number.isFinite);

  const medianProgressErrorStops = progressErrors.length
    ? median(progressErrors)
    : 999;

  const progressScore = Math.exp(
    -medianProgressErrorStops / 3,
  );

  const identifierScore =
    normaliseIdentifier(liveJourneyRef) &&
    normaliseIdentifier(liveJourneyRef) ===
      normaliseIdentifier(candidate.trip.vehicleJourneyCode)
      ? 1
      : 0;

  const departureReference =
    parseDepartureTimeReference(liveJourneyRef);

  const departureReferenceScore =
    departureReference !== null &&
    Number(candidate.trip.stopTimes?.[0]?.[3]) ===
      departureReference
      ? 1
      : 0;

  const totalScore =
    0.20 * destinationScore +
    0.22 * temporalScore +
    0.25 * progressScore +
    0.13 * spatialScore +
    0.08 * monotonicityScore +
    0.07 * identifierScore +
    0.05 * departureReferenceScore;

  return {
    totalScore,
    destinationScore,
    temporalScore,
    progressScore,
    spatialScore,
    monotonicityScore,
    identifierScore,
    departureReferenceScore,
    medianProgressErrorStops,
    medianNearestStopDistanceMetres,
    maximumNearestStopDistanceMetres,
  };
}

function formatMatch({
  fragment,
  first,
  last,
  localStart,
  localEnd,
  candidate,
  method,
  confidence,
  status,
  score,
  margin,
  candidateCount,
  alternatives = [],
}) {
  const scheduledStart =
    candidate?.trip.stopTimes?.[0]?.[3] ?? null;

  const scheduledEnd =
    candidate?.trip.stopTimes?.at(-1)?.[2] ?? null;

  const temporalConflict = candidate
    ? candidate.temporalScore < 0.20
    : true;

  const destinationConflict = candidate
    ? candidate.destinationScore < 0.45
    : true;

  return {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    serviceDate: fragment.serviceDate,

    journeyKey: [
      fragment.key,
      first.recordedAt,
      last.recordedAt,
    ].join('::'),

    operatorRef: first.operatorRef,
    operatorName: first.operatorName ?? null,
    lineRef: first.lineRef,
    publishedLineName: first.publishedLineName ?? null,
    vehicleRef: first.vehicleRef,
    vehicleJourneyRef: first.vehicleJourneyRef ?? null,
    blockRef: first.blockRef ?? null,
    directionRef: first.directionRef ?? null,
    destinationName: first.destinationName ?? null,

    observedStart: first.recordedAt,
    observedEnd: last.recordedAt,
    observedStartLocal: formatSeconds(localStart.seconds),
    observedEndLocal: formatSeconds(localEnd.seconds),
    observationCount: fragment.observations.length,
    medianAgeSeconds: round(
      median(
        fragment.observations.map(
          (observation) => Number(observation.ageSeconds),
        ),
      ),
      1,
    ),

    candidateRouteIds: fragment.routeIds,
    candidateTripCount: candidateCount,

    matchStatus: status,
    matchConfidence: confidence,
    matchMethod: method,
    matchScore: round(score, 4),
    scoreMargin: round(margin, 4),

    matchedRouteId: candidate?.routeId ?? null,
    matchedTripId: candidate?.trip.tripId ?? null,
    matchedServiceId: candidate?.trip.serviceId ?? null,
    matchedHeadsign: candidate?.trip.headsign ?? null,
    matchedDirectionId:
      candidate?.trip.directionId ?? null,
    matchedVehicleJourneyCode:
      candidate?.trip.vehicleJourneyCode ?? null,

    scheduledStartSeconds: scheduledStart,
    scheduledEndSeconds: scheduledEnd,
    scheduledStartLocal: formatSeconds(scheduledStart),
    scheduledEndLocal: formatSeconds(scheduledEnd),

    componentScores: candidate
      ? {
          destination: round(candidate.destinationScore, 4),
          temporal: round(candidate.temporalScore, 4),
          progress: round(candidate.progressScore, 4),
          spatial: round(candidate.spatialScore, 4),
          monotonicity: round(
            candidate.monotonicityScore,
            4,
          ),
          identifier: candidate.identifierScore,
          departureReference:
            candidate.departureReferenceScore,
        }
      : null,

    diagnostics: candidate
      ? {
          medianProgressErrorStops: round(
            candidate.medianProgressErrorStops,
            2,
          ),
          medianNearestStopDistanceMetres: round(
            candidate.medianNearestStopDistanceMetres,
            1,
          ),
          maximumNearestStopDistanceMetres: round(
            candidate.maximumNearestStopDistanceMetres,
            1,
          ),
        }
      : null,

    validation: {
      temporalConflict,
      destinationConflict,
    },

    alternatives,
  };
}

function alignObservedInterval(
  observedStart,
  observedEnd,
  scheduledStart,
  scheduledEnd,
) {
  let end = observedEnd;

  if (end < observedStart) {
    end += 86400;
  }

  const shifts = [-86400, 0, 86400];
  let best = null;

  for (const shift of shifts) {
    const start = observedStart + shift;
    const shiftedEnd = end + shift;
    const distance = intervalDistance(
      start,
      shiftedEnd,
      scheduledStart,
      scheduledEnd,
    );

    if (!best || distance < best.distance) {
      best = {
        start,
        end: shiftedEnd,
        distance,
      };
    }
  }

  return best;
}

function alignObservedSeconds(
  observedSeconds,
  scheduledStart,
  scheduledEnd,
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

function intervalDistance(
  leftStart,
  leftEnd,
  rightStart,
  rightEnd,
) {
  if (leftEnd < rightStart) {
    return rightStart - leftEnd;
  }

  if (leftStart > rightEnd) {
    return leftStart - rightEnd;
  }

  return 0;
}

function temporalOverlapScore(
  observedStart,
  observedEnd,
  scheduledStart,
  scheduledEnd,
) {
  const expandedStart = scheduledStart - 30 * 60;
  const expandedEnd = scheduledEnd + 45 * 60;

  const overlap =
    Math.min(observedEnd, expandedEnd) -
    Math.max(observedStart, expandedStart);

  if (overlap >= 0) {
    const observedMid =
      (observedStart + observedEnd) / 2;
    const scheduledMid =
      (scheduledStart + scheduledEnd) / 2;

    return clamp(
      1 -
        Math.abs(observedMid - scheduledMid) /
          (2.25 * 60 * 60),
      0.35,
      1,
    );
  }

  const gap = intervalDistance(
    observedStart,
    observedEnd,
    expandedStart,
    expandedEnd,
  );

  return Math.exp(-gap / (25 * 60));
}

function expectedStopSequence(stopTimes, observedSeconds) {
  if (!Array.isArray(stopTimes) || !stopTimes.length) {
    return null;
  }

  const points = stopTimes.map((tuple) => ({
    sequence: Number(tuple[1]),
    seconds: Number(tuple[3] ?? tuple[2]),
  }));

  if (observedSeconds <= points[0].seconds) {
    return points[0].sequence;
  }

  if (observedSeconds >= points.at(-1).seconds) {
    return points.at(-1).sequence;
  }

  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];

    if (observedSeconds <= current.seconds) {
      const duration =
        current.seconds - previous.seconds;

      if (duration <= 0) {
        return current.sequence;
      }

      const ratio =
        (observedSeconds - previous.seconds) / duration;

      return (
        previous.sequence +
        ratio * (current.sequence - previous.sequence)
      );
    }
  }

  return points.at(-1).sequence;
}

function parseDepartureTimeReference(value) {
  const match = String(value ?? '')
    .trim()
    .match(/^(\d{3,4})(?:[A-Za-z]+)?$/);

  if (!match) {
    return null;
  }

  const digits = match[1].padStart(4, '0');
  const hours = Number(digits.slice(0, 2));
  const minutes = Number(digits.slice(2));

  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours > 29 ||
    minutes > 59
  ) {
    return null;
  }

  return hours * 3600 + minutes * 60;
}

function normaliseIdentifier(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/^vj[_-]?/, '')
    .replace(/[^a-z0-9]/g, '');
}

function canonicalDestination(value) {
  return normaliseText(value)
    .replace(/\bfriary\b/g, 'guildford')
    .replace(/\bguildford arrivals\b/g, 'guildford')
    .replace(/\s+/g, ' ')
    .trim();
}

function normaliseText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[_/,-]+/g, ' ')
    .replace(/\b(the|terminal|station|bus|stop|arrivals)\b/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normaliseRoute(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .trim();
}

function cleanId(value) {
  return String(value ?? '').trim().toLowerCase();
}

function localDateTime(value) {
  const date = new Date(value);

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
      .formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );

  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    seconds:
      Number(parts.hour) * 3600 +
      Number(parts.minute) * 60 +
      Number(parts.second),
  };
}

function isServiceActive(service, isoDate) {
  const compactDate = isoDate.replaceAll('-', '');

  const exception = (service.exceptions ?? []).find(
    ([date]) => String(date) === compactDate,
  );

  if (exception) {
    return Number(exception[1]) === 1;
  }

  if (
    String(service.startDate) > compactDate ||
    String(service.endDate) < compactDate
  ) {
    return false;
  }

  return Number(service[weekdayKey(isoDate)]) === 1;
}

function weekdayKey(isoDate) {
  const date = new Date(`${isoDate}T12:00:00Z`);

  return [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
  ][date.getUTCDay()];
}

function forwardSequenceCompatibility(sequences) {
  if (sequences.length < 2) {
    return 0.5;
  }

  let compatible = 0;

  for (let index = 1; index < sequences.length; index += 1) {
    if (sequences[index] - sequences[index - 1] >= -1) {
      compatible += 1;
    }
  }

  return compatible / (sequences.length - 1);
}

function textSimilarity(left, right) {
  const a = canonicalDestination(left);
  const b = canonicalDestination(right);

  if (!a || !b) {
    return 0;
  }

  if (a === b) {
    return 1;
  }

  if (a.includes(b) || b.includes(a)) {
    return 0.9;
  }

  const aTokens = new Set(a.split(' ').filter(Boolean));
  const bTokens = new Set(b.split(' ').filter(Boolean));

  const intersection = [...aTokens].filter((token) =>
    bTokens.has(token),
  ).length;

  const union = new Set([...aTokens, ...bTokens]).size;

  return union ? intersection / union : 0;
}

function haversineMetres(lat1, lon1, lat2, lon2) {
  const radius = 6371000;
  const toRadians = (degrees) =>
    (degrees * Math.PI) / 180;

  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) ** 2;

  return (
    2 *
    radius *
    Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  );
}

function sampleEvenly(input, maximum) {
  if (input.length <= maximum) {
    return input;
  }

  const output = [];

  for (let index = 0; index < maximum; index += 1) {
    const sourceIndex = Math.round(
      (index * (input.length - 1)) / (maximum - 1),
    );

    output.push(input[sourceIndex]);
  }

  return output;
}

function deduplicate(input) {
  const seen = new Set();
  const output = [];

  for (const observation of input) {
    const key =
      observation.observationId ??
      [
        observation.vehicleRef,
        observation.recordedAt,
        observation.latitude,
        observation.longitude,
      ].join('|');

    if (!seen.has(key)) {
      seen.add(key);
      output.push(observation);
    }
  }

  return output;
}

function median(values) {
  const sorted = values
    .filter(Number.isFinite)
    .sort((left, right) => left - right);

  if (!sorted.length) {
    return 0;
  }

  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function unique(values) {
  return [...new Set(values.filter(Boolean).map(String))];
}

function countBy(values, selector) {
  const counts = {};

  for (const value of values) {
    const key = selector(value) ?? 'unknown';
    counts[key] = (counts[key] ?? 0) + 1;
  }

  return counts;
}

function operatorSummary(matches) {
  const groups = new Map();

  for (const match of matches) {
    if (!groups.has(match.operatorRef)) {
      groups.set(match.operatorRef, {
        operatorRef: match.operatorRef,
        operatorName: match.operatorName,
        total: 0,
        high: 0,
        medium: 0,
        low: 0,
        unmatched: 0,
        conflicts: 0,
      });
    }

    const row = groups.get(match.operatorRef);
    row.total += 1;

    if (match.matchConfidence === 'high') {
      row.high += 1;
    } else if (match.matchConfidence === 'medium') {
      row.medium += 1;
    } else if (match.matchConfidence === 'low') {
      row.low += 1;
    } else {
      row.unmatched += 1;
    }

    if (
      match.matchStatus === 'matched' &&
      (
        match.validation.temporalConflict ||
        match.validation.destinationConflict
      )
    ) {
      row.conflicts += 1;
    }
  }

  return [...groups.values()]
    .map((row) => ({
      ...row,
      reliableRate:
        row.total
          ? `${(
              100 *
              (row.high + row.medium) /
              row.total
            ).toFixed(1)}%`
          : '0.0%',
    }))
    .sort(
      (left, right) =>
        right.high + right.medium -
        (left.high + left.medium),
    );
}

function formatSeconds(value) {
  const seconds = Number(value);

  if (!Number.isFinite(seconds)) {
    return null;
  }

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  return `${String(hours).padStart(2, '0')}:${String(
    minutes,
  ).padStart(2, '0')}`;
}

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function positiveNumber(value, fallback) {
  const numeric = Number(value);

  return Number.isFinite(numeric) && numeric > 0
    ? numeric
    : fallback;
}

function positiveInt(value, fallback) {
  const numeric = Number.parseInt(String(value ?? ''), 10);

  return Number.isInteger(numeric) && numeric > 0
    ? numeric
    : fallback;
}

function parseArgs(input) {
  const output = {};

  for (let index = 0; index < input.length; index += 1) {
    const token = input[index];

    if (!token.startsWith('--')) {
      continue;
    }

    const key = token.slice(2);
    const next = input[index + 1];

    if (next && !next.startsWith('--')) {
      output[key] = next;
      index += 1;
    } else {
      output[key] = true;
    }
  }

  return output;
}

async function latestObservationDate(directory) {
  const files = (await fs.readdir(directory))
    .filter((name) =>
      /^\d{4}-\d{2}-\d{2}\.ndjson$/.test(name),
    )
    .sort();

  const latest = files.at(-1);

  if (!latest) {
    throw new Error(
      `No observation files found in ${directory}`,
    );
  }

  return latest.replace(/\.ndjson$/, '');
}
