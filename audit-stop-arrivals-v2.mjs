#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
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
const inputFile = path.join(
  snapshot,
  'stop-arrivals-v2',
  'stop-arrivals.ndjson',
);
const outputDirectory = path.join(
  snapshot,
  'stop-arrivals-v2',
  'audit',
);

if (!fs.existsSync(inputFile)) {
  throw new Error(`Required file not found: ${inputFile}`);
}

const rows = fs
  .readFileSync(inputFile, 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map(JSON.parse);

const detected = rows.filter(
  (row) =>
    row.arrivalStatus === 'detected' &&
    Number.isFinite(Number(row.estimatedArrivalSeconds)),
);

const reliable = detected.filter((row) =>
  ['high', 'medium'].includes(row.arrivalConfidence),
);

function percentile(values, proportion) {
  const sorted = values
    .map(Number)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);

  if (!sorted.length) {
    return null;
  }

  const index = Math.min(
    sorted.length - 1,
    Math.max(
      0,
      Math.round((sorted.length - 1) * proportion),
    ),
  );

  return sorted[index];
}

function round(value, digits = 2) {
  if (!Number.isFinite(Number(value))) {
    return null;
  }

  const factor = 10 ** digits;
  return Math.round(Number(value) * factor) / factor;
}

function countBy(values, selector) {
  const counts = {};

  for (const value of values) {
    const key = selector(value) ?? 'unknown';
    counts[key] = (counts[key] ?? 0) + 1;
  }

  return counts;
}

const byJourney = new Map();

for (const row of detected) {
  if (!byJourney.has(row.journeyKey)) {
    byJourney.set(row.journeyKey, []);
  }

  byJourney.get(row.journeyKey).push(row);
}

const integrityIssues = [];
let nonIncreasingPairs = 0;
let nearSimultaneousPairs = 0;
let veryLongAdjacentGaps = 0;

for (const [journeyKey, journeyRows] of byJourney.entries()) {
  journeyRows.sort(
    (a, b) =>
      Number(a.stopSequence) - Number(b.stopSequence),
  );

  for (let index = 1; index < journeyRows.length; index += 1) {
    const previous = journeyRows[index - 1];
    const current = journeyRows[index];

    const gapSeconds =
      Number(current.estimatedArrivalSeconds) -
      Number(previous.estimatedArrivalSeconds);

    let issueType = null;

    if (gapSeconds <= 0) {
      nonIncreasingPairs += 1;
      issueType = 'non_increasing_arrival';
    } else if (gapSeconds < 5) {
      nearSimultaneousPairs += 1;
      issueType = 'adjacent_stops_under_5_seconds';
    } else if (gapSeconds > 30 * 60) {
      veryLongAdjacentGaps += 1;
      issueType = 'adjacent_stops_over_30_minutes';
    }

    if (issueType && integrityIssues.length < 200) {
      integrityIssues.push({
        issueType,
        journeyKey,
        operatorRef: current.operatorRef,
        lineRef: current.lineRef,
        vehicleRef: current.vehicleRef,
        previousStopSequence: previous.stopSequence,
        previousStopName: previous.stopName,
        previousArrivalLocal: previous.estimatedArrivalLocal,
        currentStopSequence: current.stopSequence,
        currentStopName: current.stopName,
        currentArrivalLocal: current.estimatedArrivalLocal,
        gapSeconds: round(gapSeconds, 1),
        previousConfidence: previous.arrivalConfidence,
        currentConfidence: current.arrivalConfidence,
      });
    }
  }
}

const reliableDelays = reliable
  .map((row) => Number(row.delayMinutes))
  .filter(Number.isFinite);

const extremeEarly = reliable.filter(
  (row) => Number(row.delayMinutes) < -15,
);

const extremeLate = reliable.filter(
  (row) => Number(row.delayMinutes) > 30,
);

const methodConfidence = new Map();

for (const row of detected) {
  const key = [
    row.arrivalMethod ?? 'unknown',
    row.arrivalConfidence ?? 'unknown',
  ].join('::');

  methodConfidence.set(
    key,
    (methodConfidence.get(key) ?? 0) + 1,
  );
}

const operatorMap = new Map();

for (const row of rows) {
  if (!operatorMap.has(row.operatorRef)) {
    operatorMap.set(row.operatorRef, {
      operatorRef: row.operatorRef,
      operatorName: row.operatorName,
      totalStops: 0,
      detected: 0,
      reliable: 0,
      high: 0,
      medium: 0,
      low: 0,
      missed: 0,
      reliableDelayValues: [],
    });
  }

  const summary = operatorMap.get(row.operatorRef);
  summary.totalStops += 1;

  if (row.arrivalStatus === 'detected') {
    summary.detected += 1;
  } else {
    summary.missed += 1;
  }

  if (row.arrivalConfidence === 'high') {
    summary.high += 1;
    summary.reliable += 1;
  } else if (row.arrivalConfidence === 'medium') {
    summary.medium += 1;
    summary.reliable += 1;
  } else if (row.arrivalConfidence === 'low') {
    summary.low += 1;
  }

  if (
    ['high', 'medium'].includes(row.arrivalConfidence) &&
    Number.isFinite(Number(row.delayMinutes))
  ) {
    summary.reliableDelayValues.push(
      Number(row.delayMinutes),
    );
  }
}

const operatorRows = [...operatorMap.values()]
  .map((row) => ({
    operatorRef: row.operatorRef,
    operatorName: row.operatorName,
    totalStops: row.totalStops,
    detected: row.detected,
    reliable: row.reliable,
    high: row.high,
    medium: row.medium,
    low: row.low,
    missed: row.missed,
    reliableCoveragePercent: row.totalStops
      ? round(100 * row.reliable / row.totalStops, 1)
      : 0,
    reliableMedianDelayMinutes: round(
      percentile(row.reliableDelayValues, 0.5),
      2,
    ),
    reliableP90DelayMinutes: round(
      percentile(row.reliableDelayValues, 0.9),
      2,
    ),
  }))
  .sort((a, b) => b.reliable - a.reliable);

const summary = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  snapshot: path.relative(ROOT, snapshot),
  inputFile: path.relative(ROOT, inputFile),
  rows: {
    total: rows.length,
    detected: detected.length,
    reliable: reliable.length,
    byConfidence: countBy(
      rows,
      (row) => row.arrivalConfidence,
    ),
    byMethod: countBy(
      detected,
      (row) => row.arrivalMethod,
    ),
  },
  reliableDelayMinutes: {
    p01: round(percentile(reliableDelays, 0.01), 2),
    p10: round(percentile(reliableDelays, 0.1), 2),
    median: round(percentile(reliableDelays, 0.5), 2),
    p90: round(percentile(reliableDelays, 0.9), 2),
    p99: round(percentile(reliableDelays, 0.99), 2),
    extremeEarlierThanMinus15Minutes: extremeEarly.length,
    extremeLaterThan30Minutes: extremeLate.length,
  },
  chronologyAudit: {
    journeysWithDetectedStops: byJourney.size,
    nonIncreasingAdjacentPairs: nonIncreasingPairs,
    adjacentPairsUnder5Seconds: nearSimultaneousPairs,
    adjacentPairsOver30Minutes: veryLongAdjacentGaps,
  },
  methodConfidence: Object.fromEntries(
    [...methodConfidence.entries()].sort(),
  ),
  byOperator: operatorRows,
};

fs.mkdirSync(outputDirectory, { recursive: true });

fs.writeFileSync(
  path.join(outputDirectory, 'summary.json'),
  `${JSON.stringify(summary, null, 2)}\n`,
);

function csv(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

const issueColumns = [
  'issueType',
  'journeyKey',
  'operatorRef',
  'lineRef',
  'vehicleRef',
  'previousStopSequence',
  'previousStopName',
  'previousArrivalLocal',
  'currentStopSequence',
  'currentStopName',
  'currentArrivalLocal',
  'gapSeconds',
  'previousConfidence',
  'currentConfidence',
];

fs.writeFileSync(
  path.join(outputDirectory, 'chronology-issues.csv'),
  [
    issueColumns.join(','),
    ...integrityIssues.map((row) =>
      issueColumns
        .map((column) => csv(row[column]))
        .join(','),
    ),
  ].join('\n') + '\n',
);

const sampleGroups = new Map();

for (const row of reliable) {
  const key = [
    row.operatorRef,
    row.arrivalConfidence,
    row.arrivalMethod,
  ].join('::');

  if (!sampleGroups.has(key)) {
    sampleGroups.set(key, []);
  }

  sampleGroups.get(key).push(row);
}

const validationSample = [];

for (const groupRows of sampleGroups.values()) {
  groupRows.sort((a, b) =>
    String(a.journeyKey).localeCompare(
      String(b.journeyKey),
    ),
  );

  const maximum = Math.min(4, groupRows.length);

  for (let index = 0; index < maximum; index += 1) {
    const position =
      maximum === 1
        ? 0
        : Math.round(
            index *
              (groupRows.length - 1) /
              (maximum - 1),
          );

    validationSample.push(groupRows[position]);
  }
}

const validationColumns = [
  'operatorRef',
  'operatorName',
  'lineRef',
  'vehicleRef',
  'vehicleJourneyRef',
  'matchedTripId',
  'stopSequence',
  'stopName',
  'scheduledArrivalLocal',
  'estimatedArrivalLocal',
  'delayMinutes',
  'arrivalMethod',
  'arrivalConfidence',
  'distanceMetres',
  'sourceGapSeconds',
];

fs.writeFileSync(
  path.join(outputDirectory, 'validation-sample.csv'),
  [
    validationColumns.join(','),
    ...validationSample.map((row) =>
      validationColumns
        .map((column) => csv(row[column]))
        .join(','),
    ),
  ].join('\n') + '\n',
);

console.log('UniBus stop-arrival v2 audit');
console.log(`Snapshot: ${path.relative(ROOT, snapshot)}`);
console.log(`Total stop rows: ${rows.length}`);
console.log(`Reliable stop rows: ${reliable.length}`);
console.log(
  `Reliable delay percentiles: ${JSON.stringify(
    summary.reliableDelayMinutes,
  )}`,
);
console.log(
  `Chronology audit: ${JSON.stringify(
    summary.chronologyAudit,
  )}`,
);
console.log(
  `Method/confidence: ${JSON.stringify(
    summary.methodConfidence,
  )}`,
);

console.log('\nOperator audit:');
console.table(operatorRows);

console.log(
  `\nValidation sample rows: ${validationSample.length}`,
);
console.log(`Output: ${path.relative(ROOT, outputDirectory)}`);
