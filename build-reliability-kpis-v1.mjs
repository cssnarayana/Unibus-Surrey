#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const INPUT = path.resolve(
  ROOT,
  process.env.RELIABILITY_INPUT ??
    'data/analysis-snapshots/pilot-20260724T142533Z/stop-arrivals-v2-clean/analysis-ready-stop-arrivals.ndjson',
);
const OUTPUT = path.resolve(
  ROOT,
  process.env.RELIABILITY_OUTPUT ??
    'data/analysis-snapshots/pilot-20260724T142533Z/reliability-kpis-v1',
);

const T = {
  early: num(process.env.RELIABILITY_EARLY_BEFORE_MINUTES, -1),
  onTime: num(process.env.RELIABILITY_ON_TIME_THROUGH_MINUTES, 5),
  severe: num(process.env.RELIABILITY_SEVERE_LATE_AFTER_MINUTES, 10),
  meaningfulGain: num(process.env.RELIABILITY_MEANINGFUL_GAIN_MINUTES, 1),
  majorChange: num(process.env.RELIABILITY_MAJOR_CHANGE_MINUTES, 2),
  stopMinJourneys: posInt(process.env.RELIABILITY_STOP_MIN_JOURNEYS, 10),
  stopMinArrivals: posInt(process.env.RELIABILITY_STOP_MIN_ARRIVALS, 20),
  routeMinJourneys: posInt(process.env.RELIABILITY_ROUTE_MIN_JOURNEYS, 20),
  routeMinArrivals: posInt(process.env.RELIABILITY_ROUTE_MIN_ARRIVALS, 500),
  operatorMinJourneys: posInt(process.env.RELIABILITY_OPERATOR_MIN_JOURNEYS, 20),
  operatorMinArrivals: posInt(process.env.RELIABILITY_OPERATOR_MIN_ARRIVALS, 500),
};

if (!(T.early < T.onTime && T.onTime < T.severe)) {
  throw new Error('Punctuality thresholds must satisfy early < on-time < severe.');
}

console.log('UniBus reliability KPI builder v1');
console.log(`Input: ${path.relative(ROOT, INPUT)}`);
console.log(`Output: ${path.relative(ROOT, OUTPUT)}`);

const source = await readNdjson(INPUT);
const rows = source
  .filter(r => r.analysisEligible === true && Number.isFinite(Number(r.delayMinutes)))
  .map(enrich);

if (!rows.length) throw new Error('No eligible stop-arrival rows were found.');

const journeys = groupBy(rows, r => r.journeyKey);
const journeyKpis = [];
const propagation = [];

for (const [journeyKey, group] of journeys) {
  group.sort((a, b) =>
    a.stopSequence - b.stopSequence ||
    a.estimatedArrivalSeconds - b.estimatedArrivalSeconds
  );
  journeyKpis.push(journeyKpi(journeyKey, group));
  propagation.push(...propagationRows(group));
}

const stopKpis = groupedKpis(
  rows,
  r => [r.operatorRef, r.matchedRouteId, r.lineRef, r.direction, r.stopId].join('::'),
  g => ({
    serviceDate: oneOrMixed(g.map(r => r.serviceDate)),
    operatorRef: g[0].operatorRef,
    operatorName: g[0].operatorName,
    lineRef: g[0].lineRef,
    matchedRouteId: g[0].matchedRouteId,
    direction: g[0].direction,
    stopId: g[0].stopId,
    stopName: g[0].stopName,
    minimumStopSequence: min(g.map(r => r.stopSequence)),
    maximumStopSequence: max(g.map(r => r.stopSequence)),
  }),
  T.stopMinJourneys,
  T.stopMinArrivals,
);

const routeKpis = groupedKpis(
  rows,
  r => [r.operatorRef, r.matchedRouteId, r.lineRef, r.direction].join('::'),
  g => ({
    serviceDate: oneOrMixed(g.map(r => r.serviceDate)),
    operatorRef: g[0].operatorRef,
    operatorName: g[0].operatorName,
    lineRef: g[0].lineRef,
    matchedRouteId: g[0].matchedRouteId,
    direction: g[0].direction,
    uniqueStops: new Set(g.map(r => r.stopId)).size,
  }),
  T.routeMinJourneys,
  T.routeMinArrivals,
);

const operatorKpis = groupedKpis(
  rows,
  r => r.operatorRef,
  g => ({
    serviceDate: oneOrMixed(g.map(r => r.serviceDate)),
    operatorRef: g[0].operatorRef,
    operatorName: g[0].operatorName,
    uniqueRoutes: new Set(g.map(r => r.matchedRouteId)).size,
    uniqueLines: new Set(g.map(r => r.lineRef)).size,
    uniqueStops: new Set(g.map(r => r.stopId)).size,
  }),
  T.operatorMinJourneys,
  T.operatorMinArrivals,
);

sortBy(stopKpis, ['operatorName', 'lineRef', 'direction', 'stopName']);
sortBy(routeKpis, ['operatorName', 'lineRef', 'direction']);
sortBy(operatorKpis, ['operatorName']);
journeyKpis.sort((a, b) => String(a.firstEstimatedArrivalIso).localeCompare(String(b.firstEstimatedArrivalIso)));
propagation.sort((a, b) =>
  String(a.journeyKey).localeCompare(String(b.journeyKey)) ||
  a.fromStopSequence - b.fromStopSequence
);

const summary = {
  schemaVersion: 1,
  builderVersion: 'reliability_kpis_v1',
  generatedAt: new Date().toISOString(),
  inputFile: path.relative(ROOT, INPUT),
  outputDirectory: path.relative(ROOT, OUTPUT),
  thresholds: {
    early: `delay < ${T.early} minutes`,
    onTime: `${T.early} <= delay <= ${T.onTime} minutes`,
    late: `${T.onTime} < delay <= ${T.severe} minutes`,
    severelyLate: `delay > ${T.severe} minutes`,
    meaningfulDelayGainMinutes: T.meaningfulGain,
    majorDelayChangeMinutes: T.majorChange,
  },
  counts: {
    inputRows: source.length,
    analysisReadyRows: rows.length,
    excludedRows: source.length - rows.length,
    duplicateStopEventKeys: duplicateCount(rows),
    journeys: journeyKpis.length,
    propagationSegments: propagation.length,
    stopKpiGroups: stopKpis.length,
    routeKpiGroups: routeKpis.length,
    operatorKpiGroups: operatorKpis.length,
    uniqueOperators: new Set(rows.map(r => r.operatorRef)).size,
    uniqueRoutes: new Set(rows.map(r => r.matchedRouteId)).size,
    uniqueStops: new Set(rows.map(r => r.stopId)).size,
  },
  globalReliability: {
    ...distribution(rows.map(r => r.delayMinutes)),
    ...punctuality(rows),
    highArrivalConfidencePercent: pct(rows.filter(r => r.arrivalConfidence === 'high').length, rows.length),
    mediumArrivalConfidencePercent: pct(rows.filter(r => r.arrivalConfidence === 'medium').length, rows.length),
    segmentInterpolationPercent: pct(rows.filter(r => r.arrivalMethod === 'segment_interpolation').length, rows.length),
  },
  journeyRecovery: {
    recoveryStatusCounts: countBy(journeyKpis, r => r.recoveryStatus),
    meaningfulGainJourneys: journeyKpis.filter(r => r.recoveryStatus !== 'insufficient_delay_gain').length,
    medianDelayGainedMinutes: rnd(q(journeyKpis.map(r => r.delayGainedMinutes), 0.5), 3),
    medianDelayRecoveredMinutes: rnd(q(journeyKpis.map(r => r.delayRecoveredMinutes), 0.5), 3),
    medianCappedRecoveryRate: rnd(q(journeyKpis.map(r => r.recoveryRateCapped).filter(Number.isFinite), 0.5), 4),
  },
  warnings: [
    'These outputs describe the frozen one-day pilot only.',
    'Operator and route comparisons are descriptive and are not adjusted for route mix, frequency, time, weather, or geography.',
    'Punctuality thresholds are configurable analytical definitions, not an asserted official standard.',
    'Recovery rates are calculated only when delay gained reaches the configured meaningful-gain threshold.',
  ],
};

await fs.mkdir(OUTPUT, { recursive: true });
await writeCsv(path.join(OUTPUT, 'stop-kpis.csv'), stopKpis);
await writeCsv(path.join(OUTPUT, 'journey-kpis.csv'), journeyKpis);
await writeCsv(path.join(OUTPUT, 'route-kpis.csv'), routeKpis);
await writeCsv(path.join(OUTPUT, 'operator-kpis.csv'), operatorKpis);
await writeCsv(path.join(OUTPUT, 'delay-propagation.csv'), propagation);
await fs.writeFile(path.join(OUTPUT, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);

console.log('\nReliability KPI build complete');
console.log(`Analysis-ready arrivals: ${rows.length}`);
console.log(`Journeys: ${journeyKpis.length}`);
console.log(`Propagation segments: ${propagation.length}`);
console.log(`Stop KPI groups: ${stopKpis.length}`);
console.log(`Route KPI groups: ${routeKpis.length}`);
console.log(`Operator KPI groups: ${operatorKpis.length}`);
console.log(`Duplicate stop-event keys: ${summary.counts.duplicateStopEventKeys}`);
console.log(`Global median delay: ${summary.globalReliability.medianMinutes} minutes`);
console.log(`Global P90 delay: ${summary.globalReliability.p90Minutes} minutes`);
console.log(`On-time percentage: ${summary.globalReliability.onTimePercent}%`);
console.log(`Files written to: ${path.relative(ROOT, OUTPUT)}`);

function enrich(r) {
  const parts = String(r.journeyKey ?? '').split('::');
  const x = { ...r };
  x.delayMinutes = Number(r.delayMinutes);
  x.delaySeconds = Number(r.delaySeconds);
  x.stopSequence = Number(r.stopSequence);
  x.estimatedArrivalSeconds = Number(r.estimatedArrivalSeconds);
  x.scheduledArrivalSeconds = Number(r.scheduledArrivalSeconds);
  x.scheduledDepartureSeconds = Number(r.scheduledDepartureSeconds);
  x.distanceMetres = nullable(r.distanceMetres);
  x.sourceGapSeconds = nullable(r.sourceGapSeconds);
  x.selectionCost = nullable(r.selectionCost);
  x.destination = parts.length >= 7 ? parts[6] : null;
  x.direction = parts.length >= 8 ? parts[7] : 'unknown';
  x.estimatedArrivalIso = secondsToIso(x.serviceDate, x.estimatedArrivalSeconds);
  x.scheduledArrivalIso = secondsToIso(x.serviceDate, x.scheduledArrivalSeconds);
  x.punctualityClass = classPunctuality(x.delayMinutes);
  x.timeBand = classTimeBand(x.scheduledArrivalSeconds);
  return x;
}

function journeyKpi(journeyKey, g) {
  const first = g[0], last = g.at(-1);
  const delays = g.map(r => r.delayMinutes);
  const initial = first.delayMinutes;
  const final = last.delayMinutes;
  const maximum = max(delays);
  const minimum = min(delays);
  const gained = maximum - initial;
  const recovered = maximum - final;
  const changes = g.slice(1).map((r, i) => r.delayMinutes - g[i].delayMinutes);
  const worst = g[delays.indexOf(maximum)];

  let recoveryRateRaw = null;
  let recoveryRateCapped = null;
  let recoveryStatus = 'insufficient_delay_gain';

  if (gained >= T.meaningfulGain) {
    recoveryRateRaw = recovered / gained;
    recoveryRateCapped = Math.min(1, Math.max(0, recoveryRateRaw));
    recoveryStatus =
      recovered <= 0 ? 'no_recovery' :
      recovered >= gained ? 'full_recovery' :
      'partial_recovery';
  }

  return {
    serviceDate: first.serviceDate,
    journeyKey,
    operatorRef: first.operatorRef,
    operatorName: first.operatorName,
    lineRef: first.lineRef,
    matchedRouteId: first.matchedRouteId,
    matchedTripId: first.matchedTripId,
    direction: first.direction,
    destination: first.destination,
    vehicleRef: first.vehicleRef,
    vehicleJourneyRef: first.vehicleJourneyRef,
    journeyMatchConfidence: first.journeyMatchConfidence,
    observedStops: g.length,
    firstStopSequence: first.stopSequence,
    lastStopSequence: last.stopSequence,
    firstStopId: first.stopId,
    firstStopName: first.stopName,
    lastStopId: last.stopId,
    lastStopName: last.stopName,
    firstEstimatedArrivalIso: first.estimatedArrivalIso,
    lastEstimatedArrivalIso: last.estimatedArrivalIso,
    initialDelayMinutes: rnd(initial, 3),
    finalDelayMinutes: rnd(final, 3),
    minimumDelayMinutes: rnd(minimum, 3),
    maximumDelayMinutes: rnd(maximum, 3),
    medianDelayMinutes: rnd(q(delays, 0.5), 3),
    p90DelayMinutes: rnd(q(delays, 0.9), 3),
    netDelayChangeMinutes: rnd(final - initial, 3),
    delayGainedMinutes: rnd(gained, 3),
    delayRecoveredMinutes: rnd(recovered, 3),
    recoveryRateRaw: rnd(recoveryRateRaw, 4),
    recoveryRateCapped: rnd(recoveryRateCapped, 4),
    recoveryStatus,
    worstStopId: worst.stopId,
    worstStopName: worst.stopName,
    worstStopSequence: worst.stopSequence,
    majorDelayIncreaseCount: changes.filter(v => v >= T.majorChange).length,
    majorRecoveryCount: changes.filter(v => v <= -T.majorChange).length,
    maximumAdjacentDelayIncreaseMinutes: rnd(changes.length ? max(changes) : null, 3),
    maximumAdjacentRecoveryMinutes: rnd(changes.length ? Math.abs(min(changes)) : null, 3),
    meanAbsoluteDelayChangeMinutes: rnd(changes.length ? mean(changes.map(Math.abs)) : null, 3),
    earlyStops: g.filter(r => r.punctualityClass === 'early').length,
    onTimeStops: g.filter(r => r.punctualityClass === 'on_time').length,
    lateStops: g.filter(r => r.punctualityClass === 'late').length,
    severelyLateStops: g.filter(r => r.punctualityClass === 'severely_late').length,
    highConfidenceStops: g.filter(r => r.arrivalConfidence === 'high').length,
    mediumConfidenceStops: g.filter(r => r.arrivalConfidence === 'medium').length,
    averageSourceGapSeconds: rnd(mean(g.map(r => r.sourceGapSeconds).filter(Number.isFinite)), 2),
  };
}

function propagationRows(g) {
  const out = [];
  for (let i = 1; i < g.length; i += 1) {
    const a = g[i - 1], b = g[i];
    const observed = positiveDiff(a.estimatedArrivalSeconds, b.estimatedArrivalSeconds);
    const scheduled = positiveDiff(a.scheduledArrivalSeconds, b.scheduledArrivalSeconds);
    const change = b.delayMinutes - a.delayMinutes;
    out.push({
      serviceDate: a.serviceDate,
      journeyKey: a.journeyKey,
      operatorRef: a.operatorRef,
      operatorName: a.operatorName,
      lineRef: a.lineRef,
      matchedRouteId: a.matchedRouteId,
      matchedTripId: a.matchedTripId,
      direction: a.direction,
      destination: a.destination,
      vehicleRef: a.vehicleRef,
      vehicleJourneyRef: a.vehicleJourneyRef,
      fromStopId: a.stopId,
      fromStopName: a.stopName,
      fromStopSequence: a.stopSequence,
      toStopId: b.stopId,
      toStopName: b.stopName,
      toStopSequence: b.stopSequence,
      stopSequenceGap: b.stopSequence - a.stopSequence,
      fromArrivalIso: a.estimatedArrivalIso,
      toArrivalIso: b.estimatedArrivalIso,
      fromDelayMinutes: rnd(a.delayMinutes, 3),
      toDelayMinutes: rnd(b.delayMinutes, 3),
      delayChangeMinutes: rnd(change, 3),
      propagationClass: classPropagation(change),
      scheduledSegmentSeconds: rnd(scheduled, 1),
      observedSegmentSeconds: rnd(observed, 1),
      segmentDeviationSeconds: rnd(observed - scheduled, 1),
      segmentDeviationMinutes: rnd((observed - scheduled) / 60, 3),
      fromArrivalConfidence: a.arrivalConfidence,
      toArrivalConfidence: b.arrivalConfidence,
      fromArrivalMethod: a.arrivalMethod,
      toArrivalMethod: b.arrivalMethod,
      fromSourceGapSeconds: a.sourceGapSeconds,
      toSourceGapSeconds: b.sourceGapSeconds,
      bothHighConfidence: a.arrivalConfidence === 'high' && b.arrivalConfidence === 'high',
    });
  }
  return out;
}

function groupedKpis(rows, keyFn, identityFn, minJourneys, minArrivals) {
  const out = [];
  for (const g of groupBy(rows, keyFn).values()) {
    const journeys = new Set(g.map(r => r.journeyKey)).size;
    out.push({
      ...identityFn(g),
      arrivals: g.length,
      uniqueJourneys: journeys,
      comparisonEligible: journeys >= minJourneys && g.length >= minArrivals,
      ...distribution(g.map(r => r.delayMinutes)),
      ...punctuality(g),
      highArrivalConfidencePercent: pct(g.filter(r => r.arrivalConfidence === 'high').length, g.length),
      mediumArrivalConfidencePercent: pct(g.filter(r => r.arrivalConfidence === 'medium').length, g.length),
      directObservationPercent: pct(g.filter(r => r.arrivalMethod === 'direct_observation').length, g.length),
      segmentInterpolationPercent: pct(g.filter(r => r.arrivalMethod === 'segment_interpolation').length, g.length),
      averageSourceGapSeconds: rnd(mean(g.map(r => r.sourceGapSeconds).filter(Number.isFinite)), 2),
      averageDistanceMetres: rnd(mean(g.map(r => r.distanceMetres).filter(Number.isFinite)), 2),
    });
  }
  return out;
}

function distribution(values) {
  const v = values.filter(Number.isFinite);
  return {
    meanMinutes: rnd(mean(v), 3),
    standardDeviationMinutes: rnd(sd(v), 3),
    minimumMinutes: rnd(min(v), 3),
    p01Minutes: rnd(q(v, 0.01), 3),
    p10Minutes: rnd(q(v, 0.10), 3),
    p25Minutes: rnd(q(v, 0.25), 3),
    medianMinutes: rnd(q(v, 0.50), 3),
    p75Minutes: rnd(q(v, 0.75), 3),
    p90Minutes: rnd(q(v, 0.90), 3),
    p99Minutes: rnd(q(v, 0.99), 3),
    maximumMinutes: rnd(max(v), 3),
    interquartileRangeMinutes: rnd(q(v, 0.75) - q(v, 0.25), 3),
    medianAbsoluteDeviationMinutes: rnd(mad(v), 3),
  };
}

function punctuality(g) {
  const c = {
    early: g.filter(r => r.punctualityClass === 'early').length,
    onTime: g.filter(r => r.punctualityClass === 'on_time').length,
    late: g.filter(r => r.punctualityClass === 'late').length,
    severe: g.filter(r => r.punctualityClass === 'severely_late').length,
  };
  return {
    earlyCount: c.early,
    onTimeCount: c.onTime,
    lateCount: c.late,
    severelyLateCount: c.severe,
    earlyPercent: pct(c.early, g.length),
    onTimePercent: pct(c.onTime, g.length),
    latePercent: pct(c.late, g.length),
    severelyLatePercent: pct(c.severe, g.length),
    withinFiveMinutesPercent: pct(g.filter(r => Math.abs(r.delayMinutes) <= 5).length, g.length),
  };
}

function classPunctuality(v) {
  return v < T.early ? 'early' :
    v <= T.onTime ? 'on_time' :
    v <= T.severe ? 'late' :
    'severely_late';
}

function classPropagation(v) {
  return v >= T.majorChange ? 'major_delay_gain' :
    v <= -T.majorChange ? 'major_recovery' :
    v > 0 ? 'minor_delay_gain' :
    v < 0 ? 'minor_recovery' :
    'stable';
}

function classTimeBand(seconds) {
  const hour = (((seconds % 86400) + 86400) % 86400) / 3600;
  return hour < 7 ? 'early_morning' :
    hour < 10 ? 'morning_peak' :
    hour < 16 ? 'interpeak' :
    hour < 19 ? 'evening_peak' :
    'evening';
}

function secondsToIso(date, seconds) {
  if (!date || !Number.isFinite(seconds)) return null;
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCSeconds(seconds);
  return value.toISOString();
}

function positiveDiff(a, b) {
  let d = b - a;
  while (d < 0) d += 86400;
  return d;
}

function duplicateCount(rows) {
  const seen = new Set();
  let n = 0;
  for (const r of rows) {
    const key = [r.journeyKey, r.stopId, r.stopSequence].join('::');
    if (seen.has(key)) n += 1;
    else seen.add(key);
  }
  return n;
}

async function readNdjson(file) {
  const text = await fs.readFile(file, 'utf8');
  return text.split(/\r?\n/).filter(Boolean).map((line, index) => {
    try { return JSON.parse(line); }
    catch (error) { throw new Error(`Invalid JSON at line ${index + 1}: ${error.message}`); }
  });
}

async function writeCsv(file, rows) {
  if (!rows.length) return fs.writeFile(file, '');
  const columns = [];
  for (const row of rows) for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key);
  const lines = [
    columns.map(csv).join(','),
    ...rows.map(row => columns.map(column => csv(row[column])).join(',')),
  ];
  await fs.writeFile(file, `${lines.join('\n')}\n`, 'utf8');
}

function csv(value) {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function groupBy(values, keyFn) {
  const map = new Map();
  for (const value of values) {
    const key = keyFn(value);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  }
  return map;
}

function countBy(values, keyFn) {
  const out = {};
  for (const value of values) {
    const key = String(keyFn(value));
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

function sortBy(rows, fields) {
  rows.sort((a, b) => {
    for (const field of fields) {
      const cmp = String(a[field] ?? '').localeCompare(String(b[field] ?? ''));
      if (cmp) return cmp;
    }
    return 0;
  });
}

function oneOrMixed(values) {
  const unique = [...new Set(values)];
  return unique.length === 1 ? unique[0] : 'mixed';
}

function mean(values) {
  const v = values.filter(Number.isFinite);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

function sd(values) {
  const v = values.filter(Number.isFinite);
  if (!v.length) return null;
  if (v.length === 1) return 0;
  const m = mean(v);
  return Math.sqrt(v.reduce((sum, x) => sum + (x - m) ** 2, 0) / (v.length - 1));
}

function q(values, p) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const position = (v.length - 1) * p;
  const lo = Math.floor(position), hi = Math.ceil(position), w = position - lo;
  return lo === hi ? v[lo] : v[lo] * (1 - w) + v[hi] * w;
}

function mad(values) {
  const med = q(values, 0.5);
  return med === null ? null : q(values.map(v => Math.abs(v - med)), 0.5);
}

function min(values) {
  const v = values.filter(Number.isFinite);
  return v.length ? Math.min(...v) : null;
}

function max(values) {
  const v = values.filter(Number.isFinite);
  return v.length ? Math.max(...v) : null;
}

function pct(n, d) {
  return d > 0 ? rnd((n / d) * 100, 2) : null;
}

function rnd(value, digits = 3) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function posInt(value, fallback) {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function nullable(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
