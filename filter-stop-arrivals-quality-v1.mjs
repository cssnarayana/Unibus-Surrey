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
const inputDirectory = path.join(snapshot, 'stop-arrivals-v2');
const inputFile = path.join(inputDirectory, 'stop-arrivals.ndjson');
const outputDirectory = path.join(snapshot, 'stop-arrivals-v2-clean');

if (!fs.existsSync(inputFile)) {
  throw new Error(`Required file not found: ${inputFile}`);
}

const rows = fs
  .readFileSync(inputFile, 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map(JSON.parse);

function round(value, digits = 2) {
  const numeric = Number(value);

  if (!Number.isFinite(numeric)) {
    return null;
  }

  const factor = 10 ** digits;
  return Math.round(numeric * factor) / factor;
}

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

function csv(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

function writeCsv(file, columns, values) {
  fs.writeFileSync(
    file,
    [
      columns.join(','),
      ...values.map((row) =>
        columns
          .map((column) => csv(row[column]))
          .join(','),
      ),
    ].join('\n') + '\n',
  );
}

const detectedByJourney = new Map();

for (const row of rows) {
  if (
    row.arrivalStatus !== 'detected' ||
    !Number.isFinite(Number(row.estimatedArrivalSeconds))
  ) {
    continue;
  }

  if (!detectedByJourney.has(row.journeyKey)) {
    detectedByJourney.set(row.journeyKey, []);
  }

  detectedByJourney.get(row.journeyKey).push(row);
}

/*
  A journey is quarantined when two genuinely consecutive,
  non-origin scheduled stops are reconstructed more than
  30 minutes apart. Large sequence jumps are not treated as
  errors because intermediate stops may simply be undetected.
*/
const progressionAnomalies = [];
const progressionAnomalyJourneys = new Set();

for (const [journeyKey, journeyRows] of detectedByJourney.entries()) {
  journeyRows.sort(
    (left, right) =>
      Number(left.stopSequence) -
      Number(right.stopSequence),
  );

  for (let index = 1; index < journeyRows.length; index += 1) {
    const previous = journeyRows[index - 1];
    const current = journeyRows[index];

    const sequenceGap =
      Number(current.stopSequence) -
      Number(previous.stopSequence);

    const timeGapSeconds =
      Number(current.estimatedArrivalSeconds) -
      Number(previous.estimatedArrivalSeconds);

    if (
      sequenceGap === 1 &&
      Number(previous.stopSequence) !== 0 &&
      timeGapSeconds > 30 * 60
    ) {
      progressionAnomalyJourneys.add(journeyKey);

      progressionAnomalies.push({
        journeyKey,
        operatorRef: current.operatorRef,
        operatorName: current.operatorName,
        lineRef: current.lineRef,
        vehicleRef: current.vehicleRef,
        previousStopSequence: previous.stopSequence,
        previousStopName: previous.stopName,
        previousArrivalLocal: previous.estimatedArrivalLocal,
        currentStopSequence: current.stopSequence,
        currentStopName: current.stopName,
        currentArrivalLocal: current.estimatedArrivalLocal,
        timeGapSeconds: round(timeGapSeconds, 1),
        timeGapMinutes: round(timeGapSeconds / 60, 2),
      });
    }
  }
}

const enriched = rows.map((row) => {
  const reasons = [];

  const reliableDetection =
    row.arrivalStatus === 'detected' &&
    ['high', 'medium'].includes(row.arrivalConfidence) &&
    Number.isFinite(Number(row.delayMinutes));

  if (!reliableDetection) {
    reasons.push('not_high_or_medium_detection');
  }

  /*
    Stop sequence zero represents the trip origin. A bus can
    wait there before departure, so this row must not be used
    as an arrival-punctuality observation. It should later be
    modelled separately as departure reliability.
  */
  if (Number(row.stopSequence) === 0) {
    reasons.push('origin_stop_requires_departure_model');
  }

  const delayMinutes = Number(row.delayMinutes);

  if (
    Number.isFinite(delayMinutes) &&
    (delayMinutes < -15 || delayMinutes > 30)
  ) {
    reasons.push('extreme_delay_quarantine');
  }

  if (progressionAnomalyJourneys.has(row.journeyKey)) {
    reasons.push('journey_progression_anomaly');
  }

  const analysisEligible = reasons.length === 0;

  return {
    ...row,
    qualityFilterVersion: 1,
    analysisEligible,
    quarantineReasons: reasons,
  };
});

const analysisReady = enriched.filter(
  (row) => row.analysisEligible,
);

const quarantine = enriched.filter(
  (row) => !row.analysisEligible,
);

const originRows = enriched.filter(
  (row) =>
    row.quarantineReasons.includes(
      'origin_stop_requires_departure_model',
    ),
);

const eligibleDelayValues = analysisReady.map(
  (row) => Number(row.delayMinutes),
);

const operatorMap = new Map();
const eligibleJourneyMap = new Map();

for (const row of analysisReady) {
  if (!operatorMap.has(row.operatorRef)) {
    operatorMap.set(row.operatorRef, {
      operatorRef: row.operatorRef,
      operatorName: row.operatorName,
      eligibleStops: 0,
      high: 0,
      medium: 0,
      delays: [],
      journeyKeys: new Set(),
    });
  }

  const summary = operatorMap.get(row.operatorRef);
  summary.eligibleStops += 1;
  summary.journeyKeys.add(row.journeyKey);
  summary.delays.push(Number(row.delayMinutes));

  if (row.arrivalConfidence === 'high') {
    summary.high += 1;
  } else if (row.arrivalConfidence === 'medium') {
    summary.medium += 1;
  }

  if (!eligibleJourneyMap.has(row.journeyKey)) {
    eligibleJourneyMap.set(row.journeyKey, row.operatorRef);
  }
}

const operatorRows = [...operatorMap.values()]
  .map((row) => {
    const journeys = row.journeyKeys.size;

    return {
      operatorRef: row.operatorRef,
      operatorName: row.operatorName,
      journeys,
      eligibleStops: row.eligibleStops,
      high: row.high,
      medium: row.medium,
      medianDelayMinutes: round(
        percentile(row.delays, 0.5),
        2,
      ),
      p90DelayMinutes: round(
        percentile(row.delays, 0.9),
        2,
      ),
      /*
        This is a reporting flag, not a deletion rule.
        Smaller operators remain in the dataset but should not
        be placed in a headline comparative ranking.
      */
      headlineBenchmarkEligible:
        journeys >= 20 && row.eligibleStops >= 500,
    };
  })
  .sort(
    (left, right) =>
      right.eligibleStops - left.eligibleStops,
  );

const reasonCounts = {};

for (const row of quarantine) {
  for (const reason of row.quarantineReasons) {
    reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1;
  }
}

const summary = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  snapshot: path.relative(ROOT, snapshot),
  inputFile: path.relative(ROOT, inputFile),
  rules: {
    acceptedArrivalConfidence: ['high', 'medium'],
    excludeOriginStopFromArrivalPunctuality: true,
    extremeDelayLowerMinutes: -15,
    extremeDelayUpperMinutes: 30,
    progressionAnomalyDefinition:
      'consecutive non-origin stop sequences reconstructed more than 30 minutes apart',
    headlineBenchmarkMinimumJourneys: 20,
    headlineBenchmarkMinimumEligibleStops: 500,
  },
  counts: {
    inputRows: rows.length,
    analysisReadyRows: analysisReady.length,
    quarantinedRows: quarantine.length,
    analysisReadyJourneys: eligibleJourneyMap.size,
    originRowsForSeparateDepartureModel: originRows.length,
    progressionAnomalyJourneys:
      progressionAnomalyJourneys.size,
    progressionAnomalyPairs: progressionAnomalies.length,
    quarantineReasonCounts: reasonCounts,
  },
  analysisReadyDelayMinutes: {
    p01: round(percentile(eligibleDelayValues, 0.01), 2),
    p10: round(percentile(eligibleDelayValues, 0.1), 2),
    median: round(percentile(eligibleDelayValues, 0.5), 2),
    p90: round(percentile(eligibleDelayValues, 0.9), 2),
    p99: round(percentile(eligibleDelayValues, 0.99), 2),
  },
  byOperator: operatorRows,
};

fs.mkdirSync(outputDirectory, { recursive: true });

fs.writeFileSync(
  path.join(outputDirectory, 'all-stop-arrivals-with-flags.ndjson'),
  enriched.map((row) => JSON.stringify(row)).join('\n') + '\n',
);

fs.writeFileSync(
  path.join(outputDirectory, 'analysis-ready-stop-arrivals.ndjson'),
  analysisReady.map((row) => JSON.stringify(row)).join('\n') + '\n',
);

fs.writeFileSync(
  path.join(outputDirectory, 'summary.json'),
  `${JSON.stringify(summary, null, 2)}\n`,
);

const analysisColumns = [
  'serviceDate',
  'journeyKey',
  'operatorRef',
  'operatorName',
  'lineRef',
  'vehicleRef',
  'vehicleJourneyRef',
  'matchedRouteId',
  'matchedTripId',
  'journeyMatchConfidence',
  'stopId',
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

writeCsv(
  path.join(outputDirectory, 'analysis-ready-stop-arrivals.csv'),
  analysisColumns,
  analysisReady,
);

const quarantineRows = quarantine.map((row) => ({
  ...row,
  quarantineReasonsText: row.quarantineReasons.join('|'),
}));

writeCsv(
  path.join(outputDirectory, 'quarantine.csv'),
  [
    ...analysisColumns,
    'quarantineReasonsText',
  ],
  quarantineRows,
);

writeCsv(
  path.join(outputDirectory, 'origin-stops-for-departure-model.csv'),
  [
    ...analysisColumns,
    'quarantineReasonsText',
  ],
  originRows.map((row) => ({
    ...row,
    quarantineReasonsText:
      row.quarantineReasons.join('|'),
  })),
);

writeCsv(
  path.join(outputDirectory, 'progression-anomalies.csv'),
  [
    'journeyKey',
    'operatorRef',
    'operatorName',
    'lineRef',
    'vehicleRef',
    'previousStopSequence',
    'previousStopName',
    'previousArrivalLocal',
    'currentStopSequence',
    'currentStopName',
    'currentArrivalLocal',
    'timeGapSeconds',
    'timeGapMinutes',
  ],
  progressionAnomalies,
);

console.log('UniBus stop-arrival quality filter v1');
console.log(`Snapshot: ${path.relative(ROOT, snapshot)}`);
console.log(`Input rows: ${rows.length}`);
console.log(`Analysis-ready rows: ${analysisReady.length}`);
console.log(`Quarantined rows: ${quarantine.length}`);
console.log(
  `Origin rows reserved for departure modelling: ${originRows.length}`,
);
console.log(
  `Progression-anomaly journeys: ${progressionAnomalyJourneys.size}`,
);
console.log(
  `Progression-anomaly pairs: ${progressionAnomalies.length}`,
);
console.log(
  `Quarantine reasons: ${JSON.stringify(reasonCounts)}`,
);
console.log(
  `Clean delay percentiles: ${JSON.stringify(
    summary.analysisReadyDelayMinutes,
  )}`,
);

console.log('\nOperator clean summary:');
console.table(operatorRows);

console.log(`\nOutput: ${path.relative(ROOT, outputDirectory)}`);
