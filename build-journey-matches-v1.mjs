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
  'data/derived/journey-matches-v1',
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
  .map((line, index) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new Error(
        `Invalid JSON on line ${index + 1}: ${error.message}`,
      );
    }
  })
  .filter((observation) =>
    isUsableObservation(observation, maxAgeSeconds),
  );

const journeyFragments = buildJourneyFragments(
  observations,
  splitGapMinutes * 60,
).filter(
  (fragment) =>
    fragment.observations.length >= minimumObservations,
);

const matches = [];

for (const fragment of journeyFragments) {
  matches.push(
    matchJourneyFragment(fragment, gtfs, date),
  );
}

await fs.mkdir(outputDirectory, { recursive: true });

await fs.writeFile(
  outputFile,
  matches.map((match) => JSON.stringify(match)).join('\n') +
    (matches.length ? '\n' : ''),
  'utf8',
);

const summary = {
  schemaVersion: 1,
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
    journeyFragmentCount: journeyFragments.length,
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
    byOperator: operatorSummary(matches),
  },
};

await fs.writeFile(
  summaryFile,
  `${JSON.stringify(summary, null, 2)}\n`,
  'utf8',
);

console.log('UniBus hybrid journey matcher v1');
console.log(`Date: ${date}`);
console.log(`Usable observations: ${observations.length}`);
console.log(`Journey fragments: ${journeyFragments.length}`);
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
console.log(`Output: ${outputFile}`);
console.log(`Summary: ${summaryFile}`);

console.log('\nOperator summary:');
console.table(summary.results.byOperator);

console.log('\nSample matches:');
console.table(
  matches.slice(0, 20).map((match) => ({
    operatorRef: match.operatorRef,
    lineRef: match.lineRef,
    vehicleRef: match.vehicleRef,
    destination: match.destinationName,
    observations: match.observationCount,
    observedStart: match.observedStartLocal,
    observedEnd: match.observedEndLocal,
    matchMethod: match.matchMethod,
    confidence: match.matchConfidence,
    matchedHeadsign: match.matchedHeadsign,
    scheduledStart: match.scheduledStartLocal,
    scheduledEnd: match.scheduledEndLocal,
    score: match.matchScore,
  })),
);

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
      normaliseText(observation.destinationName),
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
  });

  const liveJourneyId = normaliseIdentifier(
    first.vehicleJourneyRef,
  );

  const exactIdentifierDestination = candidates.filter(
    (candidate) =>
      liveJourneyId &&
      liveJourneyId ===
        normaliseIdentifier(
          candidate.trip.vehicleJourneyCode,
        ) &&
      normaliseText(first.destinationName) ===
        normaliseText(candidate.trip.headsign),
  );

  if (exactIdentifierDestination.length === 1) {
    return formatMatch({
      fragment,
      first,
      last,
      localStart,
      localEnd,
      candidate: exactIdentifierDestination[0],
      method: 'exact_gtfs_identifier_destination',
      confidence: 'high',
      status: 'matched',
      score: 1,
      margin: 1,
      candidateCount: candidates.length,
    });
  }

  const referenceSeconds = parseDepartureTimeReference(
    first.vehicleJourneyRef,
  );

  const exactTimeDestination = candidates.filter(
    (candidate) =>
      referenceSeconds !== null &&
      Number(candidate.trip.stopTimes?.[0]?.[3]) ===
        referenceSeconds &&
      normaliseText(first.destinationName) ===
        normaliseText(candidate.trip.headsign),
  );

  if (exactTimeDestination.length === 1) {
    return formatMatch({
      fragment,
      first,
      last,
      localStart,
      localEnd,
      candidate: exactTimeDestination[0],
      method: 'exact_departure_time_destination',
      confidence: 'high',
      status: 'matched',
      score: 0.99,
      margin: 0.99,
      candidateCount: candidates.length,
    });
  }

  const exactIdentifierOnly = candidates.filter(
    (candidate) =>
      liveJourneyId &&
      liveJourneyId ===
        normaliseIdentifier(
          candidate.trip.vehicleJourneyCode,
        ),
  );

  if (exactIdentifierOnly.length === 1) {
    return formatMatch({
      fragment,
      first,
      last,
      localStart,
      localEnd,
      candidate: exactIdentifierOnly[0],
      method: 'unique_gtfs_identifier_only',
      confidence: 'medium',
      status: 'matched',
      score: 0.88,
      margin: 0.5,
      candidateCount: candidates.length,
    });
  }

  const exactTimeOnly = candidates.filter(
    (candidate) =>
      referenceSeconds !== null &&
      Number(candidate.trip.stopTimes?.[0]?.[3]) ===
        referenceSeconds,
  );

  if (exactTimeOnly.length === 1) {
    return formatMatch({
      fragment,
      first,
      last,
      localStart,
      localEnd,
      candidate: exactTimeOnly[0],
      method: 'unique_departure_time_only',
      confidence: 'medium',
      status: 'matched',
      score: 0.86,
      margin: 0.45,
      candidateCount: candidates.length,
    });
  }

  const scored = candidates
    .map((candidate) => ({
      ...candidate,
      ...scoreCandidate({
        candidate,
        observations,
        destinationName: first.destinationName,
        observedStartSeconds: localStart.seconds,
        observedEndSeconds: localEnd.seconds,
        index,
      }),
    }))
    .sort(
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

  if (best && best.totalScore >= 0.82 && margin >= 0.08) {
    confidence = 'high';
    status = 'matched';
  } else if (
    best &&
    best.totalScore >= 0.68 &&
    margin >= 0.03
  ) {
    confidence = 'medium';
    status = 'matched';
  } else if (best && best.totalScore >= 0.55) {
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
      ? 'spatiotemporal_fallback'
      : 'no_candidate',
    confidence,
    status,
    score: best?.totalScore ?? 0,
    margin,
    candidateCount: candidates.length,
    diagnostics: best
      ? {
          headsignScore: round(best.headsignScore, 4),
          timeScore: round(best.timeScore, 4),
          spatialScore: round(best.spatialScore, 4),
          monotonicityScore: round(
            best.monotonicityScore,
            4,
          ),
          medianNearestStopDistanceMetres: round(
            best.medianNearestStopDistanceMetres,
            1,
          ),
          maximumNearestStopDistanceMetres: round(
            best.maximumNearestStopDistanceMetres,
            1,
          ),
        }
      : null,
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
  index,
}) {
  const stopPoints = (candidate.trip.stopTimes ?? [])
    .map((tuple) => {
      const stop = index.stops?.[tuple[0]];

      if (!stop) {
        return null;
      }

      return {
        sequence: Number(tuple[1]),
        latitude: Number(stop.latitude),
        longitude: Number(stop.longitude),
      };
    })
    .filter(
      (stop) =>
        stop &&
        Number.isFinite(stop.latitude) &&
        Number.isFinite(stop.longitude),
    );

  const sampled = sampleEvenly(observations, 25);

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
        };
      }
    }

    return best ?? {
      distanceMetres: Number.POSITIVE_INFINITY,
      sequence: null,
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

  const headsignScore = textSimilarity(
    destinationName,
    candidate.trip.headsign,
  );

  const scheduledStart =
    Number(candidate.trip.stopTimes?.[0]?.[3]) || 0;

  const scheduledEnd =
    Number(candidate.trip.stopTimes?.at(-1)?.[2]) ||
    scheduledStart;

  const timeScore = intervalCompatibilityScore(
    observedStartSeconds,
    observedEndSeconds,
    scheduledStart,
    scheduledEnd,
  );

  const spatialScore = Math.exp(
    -medianNearestStopDistanceMetres / 900,
  );

  const monotonicityScore =
    forwardSequenceCompatibility(sequences);

  const totalScore =
    0.38 * headsignScore +
    0.30 * timeScore +
    0.22 * spatialScore +
    0.10 * monotonicityScore;

  return {
    totalScore,
    headsignScore,
    timeScore,
    spatialScore,
    monotonicityScore,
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
  diagnostics = null,
  alternatives = [],
}) {
  return {
    schemaVersion: 1,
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

    scheduledStartSeconds:
      candidate?.trip.stopTimes?.[0]?.[3] ?? null,
    scheduledEndSeconds:
      candidate?.trip.stopTimes?.at(-1)?.[2] ?? null,
    scheduledStartLocal: formatSeconds(
      candidate?.trip.stopTimes?.[0]?.[3],
    ),
    scheduledEndLocal: formatSeconds(
      candidate?.trip.stopTimes?.at(-1)?.[2],
    ),

    diagnostics,
    alternatives,
  };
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

function normaliseText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[_/,-]+/g, ' ')
    .replace(/\b(the|terminal|station|bus)\b/g, ' ')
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

function intervalCompatibilityScore(
  observedStart,
  observedEnd,
  scheduledStart,
  scheduledEnd,
) {
  if (
    !Number.isFinite(observedStart) ||
    !Number.isFinite(observedEnd) ||
    !Number.isFinite(scheduledStart) ||
    !Number.isFinite(scheduledEnd)
  ) {
    return 0;
  }

  const expandedStart = scheduledStart - 20 * 60;
  const expandedEnd = scheduledEnd + 20 * 60;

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
          (2.5 * 60 * 60),
      0.35,
      1,
    );
  }

  const gap =
    observedEnd < expandedStart
      ? expandedStart - observedEnd
      : observedStart - expandedEnd;

  return Math.exp(-gap / (45 * 60));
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
  const a = normaliseText(left);
  const b = normaliseText(right);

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
