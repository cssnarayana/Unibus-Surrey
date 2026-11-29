import { fetchBodsLiveResponse } from '@/lib/server/bodsLiveCache';
import { getBodsApiKey } from '@/lib/server/env';
import { parseSiriVm } from '@/lib/bods/parseSiriVm';
import type { LiveVehicle } from '@/lib/bods/types';
import {
  distanceMeters,
  projectPointToSegmentMetres,
} from '@/lib/geo/geometry';
import { isInsideSurrey } from '@/lib/surrey/boundary';
import { TRANSPORT_DEPLOYMENT } from '@/lib/unibus/deployment';
import {
  addLondonCalendarDays,
  getLondonCalendarDayDifference,
  getLondonServiceClock,
  londonServiceSecondsToEpochMs,
} from '@/lib/time/london';
import { listScheduledDepartures, type ScheduledDeparture } from '@/lib/unibus/journeyEngine';
import { loadStopPlaces, loadTimetable } from '@/lib/unibus/runtime';
import { normaliseServiceDate, serviceRunsOnDate } from '@/lib/unibus/serviceCalendar';
import type { StopPlaceMember, TimetablePattern, TimetableStop, TimetableTrip } from '@/lib/unibus/types';
import {
  getModelCPredictor,
  MODEL_C_ARTIFACT_SHA256,
  MODEL_C_FEATURE_COUNT,
  type ModelCFeatures,
  type ModelCPredictor,
} from '@/lib/unibus/modelC';

const BODS_URL = 'https://data.bus-data.dft.gov.uk/api/v1/datafeed/';
const SURREY_BOUNDING_BOX = TRANSPORT_DEPLOYMENT.bodsBoundingBox;

// Frozen point-in-time matcher envelope used by the dissertation development calibration.
const PIT_FRESHNESS_SECONDS = 90;
const SPATIAL_SCORE_SCALE_METRES = 500;
const TEMPORAL_SCORE_SCALE_SECONDS = 1800;
const CANDIDATE_WINDOW_PADDING_SECONDS = 14_400;
const HIGH_SCORE_MAX = 0.3996;
const HIGH_DISTANCE_MAX_METRES = 95.2387;
const HIGH_ABS_RESIDUAL_MAX_SECONDS = 7.4061 * 60;
const ORIGIN_AIMED_TOLERANCE_SECONDS = 60;
const LIVE_REQUEST_TOLERANCE_MS = 5 * 60_000;
const SNAPSHOT_CACHE_MS = 12_000;
const MODEL_C_HISTORY_WINDOW_SECONDS = 900;
const MODEL_C_CADENCE_SECONDS = 120;
const MODEL_C_SHADOW_MODE = process.env.UNIBUS_MODEL_C_SHADOW === '1';

// These are the operators retained in the frozen ETA experiment. The same B1 logic
// is not presented as validated outside that analytical scope.
const B1_VALIDATED_OPERATORS = new Set<string>(TRANSPORT_DEPLOYMENT.validatedOperators);

export type EtaMethod = 'Model C' | 'B1 current-delay persistence';

export interface TrustedDeparture extends ScheduledDeparture {
  /** Estimated fields describe target arrival; the published departure remains separate. */
  informationStatus: 'Estimated' | 'Scheduled';
  estimatedDepartureTime: string | null;
  estimatedAt: string | null;
  minutesUntil: number | null;
  scheduledDepartureTime: string;
  delaySeconds: number | null;
  liveEvidence: null | {
    method: EtaMethod;
    confidence: 'high';
    journeyId: string;
    vehicleKey: string;
    vehicleRef: string;
    freshness: LiveVehicle['freshness'];
    ageSeconds: number;
    recordedAt: string;
    currentProgressRatio: number;
    currentSegmentIndex: number;
    spatialDistanceM: number;
    scheduleResidualSeconds: number;
    predictedTargetDelaySeconds: number;
    matchScore: number;
    routeEvidence: 'operator+line+destination+service+origin-aimed-time';
    model: null | {
      modelId: 'C';
      artifactSha256: typeof MODEL_C_ARTIFACT_SHA256;
      featureCount: typeof MODEL_C_FEATURE_COUNT;
      historyAvailable: boolean;
      historyCount900s: number;
    };
  };
}

export interface TrustedDeparturesResult {
  place: { placeId: string; name: string } | null;
  departures: TrustedDeparture[];
  liveEligibleNow: boolean;
  estimatedCount: number;
  matchedVehicleCount: number;
  note: string;
}

export interface LiveJourneySelector {
  vehicleKey?: string | null;
  patternId?: string | null;
  tripId?: string | null;
  serviceDate?: string | null;
}

export interface LiveJourneyState {
  departures: TrustedDeparture[];
  status: 'matched';
  journeyId: string;
  generatedAt: string;
  identity: {
    vehicleKey: string;
    vehicleRef: string;
    vehicleJourneyRef: string | null;
    operatorRef: string;
    operatorName: string | null;
    lineRef: string;
    patternId: string;
    routeId: string;
    tripId: string;
    serviceDate: string;
  };
  observation: {
    recordedAt: string;
    receivedAt: string;
    ageSeconds: number;
    freshness: LiveVehicle['freshness'];
    latitude: number;
    longitude: number;
    bearing: number | null;
    destinationName: string | null;
    directionRef: string | null;
  };
  progress: {
    segmentIndex: number;
    segmentFraction: number;
    progressRatio: number;
    distanceFromPatternM: number;
    scheduledProgressSeconds: number;
    scheduleResidualSeconds: number;
  };
  evidence: {
    confidence: 'high';
    matchScore: number;
    routeEvidence: 'operator+line+destination+service+origin-aimed-time';
  };
}

interface Projection {
  distanceM: number;
  segmentIndex: number;
  fraction: number;
  progressRatio: number;
}

interface MatchCandidate {
  vehicle: LiveVehicle;
  pattern: TimetablePattern;
  trip: TimetableTrip;
  serviceDate: string;
  projection: Projection;
  scheduledProgressSeconds: number;
  residualSeconds: number;
  score: number;
  originDeltaSeconds: number;
}

interface ModelCHistoryFeatures {
  historyAvailable: 0 | 1;
  historyCount900s: number;
  historySpanSeconds: number | null;
  secondsSincePreviousSnapshot: number | null;
  previousDelaySeconds: number | null;
  delayChangePreviousSeconds: number | null;
  delayRatePreviousSecPerMin: number | null;
  priorDelayMean900s: number | null;
  priorDelaySd900s: number | null;
  delayTrend900sSecPerMin: number | null;
  progressChangePrevious: number | null;
  progressRatePreviousPerMin: number | null;
  progressTrend900sPerMin: number | null;
  gpsDistancePreviousM: number | null;
  gpsSpeedPreviousMps: number | null;
  bearingChangePreviousDegrees: number | null;
}

interface ModelCHistoryState {
  predictionEpoch: number;
  cadenceBucket: number;
  latitude: number;
  longitude: number;
  bearing: number | null;
  progress: number;
  delay: number;
}

interface LiveTripMatch {
  vehicle: LiveVehicle;
  patternId: string;
  routeId: string;
  tripId: string;
  serviceDate: string;
  projection: Projection;
  scheduledProgressSeconds: number;
  residualSeconds: number;
  score: number;
  predictionEpoch: number;
  observationAgeSeconds: number;
  modelCHistory: ModelCHistoryFeatures;
}

interface MatchSnapshot {
  generatedAtMs: number;
  matches: Map<string, LiveTripMatch>;
}

let snapshotCache: MatchSnapshot | null = null;
let snapshotInFlight: Promise<MatchSnapshot> | null = null;
const modelCHistoryByGroup = new Map<string, Map<number, ModelCHistoryState>>();

export async function resolveLiveJourneyState(
  selector: LiveJourneySelector,
): Promise<LiveJourneyState | null> {
  const vehicleKey =
    selector.vehicleKey?.trim() ?? '';

  const patternId =
    selector.patternId?.trim() ?? '';

  const tripId =
    selector.tripId?.trim() ?? '';

  const serviceDate =
    selector.serviceDate ? normaliseServiceDate(selector.serviceDate) ?? '' : '';
  if (selector.serviceDate && !serviceDate) return null;

  const hasExactTrip =
    Boolean(
      patternId &&
      tripId &&
      /^\d{8}$/.test(serviceDate),
    );

  if (!vehicleKey && !hasExactTrip) {
    return null;
  }

  const snapshot =
    await getMatchSnapshot();

  const candidates =
    Array.from(
      snapshot.matches.values(),
    )
      .filter((match) => {
        if (patternId && match.patternId !== patternId) return false;
        if (tripId && match.tripId !== tripId) return false;
        if (serviceDate && match.serviceDate !== serviceDate) return false;
        if (
          vehicleKey &&
          match.vehicle.vehicleKey !== vehicleKey
        ) return false;
        if (
          hasExactTrip &&
          (
            match.patternId !== patternId ||
            match.tripId !== tripId ||
            match.serviceDate !== serviceDate
          )
        ) return false;
        return true;
      })
      .sort((left, right) =>
        left.score - right.score ||
        left.vehicle.vehicleKey.localeCompare(
          right.vehicle.vehicleKey,
        ),
      );

  if (candidates.length !== 1) {
    return null;
  }

  const match =
    candidates[0];

  const recordedAtMs =
    Date.parse(
      match.vehicle.recordedAt ?? '',
    );

  if (!Number.isFinite(recordedAtMs)) {
    return null;
  }

  const ageSeconds =
    Math.max(
      0,
      Math.round(
        (Date.now() - recordedAtMs) /
          1000,
      ),
    );

  if (Date.now() < recordedAtMs || Date.now() - recordedAtMs > PIT_FRESHNESS_SECONDS * 1000) {
    return null;
  }

  const journeyId =
    [
      match.vehicle.vehicleKey,
      match.patternId,
      match.tripId,
      match.serviceDate,
    ].join('|');

  const timetable = await loadTimetable();
  const pattern = timetable.patterns[match.patternId];
  const trip = pattern?.trips.find(row => row.tripId === match.tripId);
  if (!pattern || !trip) return null;
  const modelC = await getModelCPredictor().catch(() => null);

  return {
    departures: predictTripDepartures(match, pattern, trip, modelC),
    status: 'matched',
    journeyId,
    generatedAt:
      new Date(
        snapshot.generatedAtMs,
      ).toISOString(),
    identity: {
      vehicleKey:
        match.vehicle.vehicleKey,
      vehicleRef:
        match.vehicle.vehicleRef,
      vehicleJourneyRef:
        match.vehicle.vehicleJourneyRef ?? null,
      operatorRef:
        match.vehicle.operatorRef,
      operatorName:
        match.vehicle.operatorName ?? null,
      lineRef:
        match.vehicle.publishedLineName ??
        match.vehicle.lineRef ??
        '',
      patternId:
        match.patternId,
      routeId:
        match.routeId,
      tripId:
        match.tripId,
      serviceDate:
        match.serviceDate,
    },
    observation: {
      recordedAt:
        match.vehicle.recordedAt ??
        new Date(recordedAtMs).toISOString(),
      receivedAt:
        match.vehicle.receivedAt,
      ageSeconds,
      freshness:
        match.vehicle.freshness,
      latitude:
        match.vehicle.latitude,
      longitude:
        match.vehicle.longitude,
      bearing:
        finiteBearing(
          match.vehicle.bearing,
        ),
      destinationName:
        match.vehicle.destinationName ?? null,
      directionRef:
        match.vehicle.directionRef ?? null,
    },
    progress: {
      segmentIndex:
        match.projection.segmentIndex,
      segmentFraction:
        round(
          match.projection.fraction,
          4,
        ),
      progressRatio:
        round(
          match.projection.progressRatio,
          4,
        ),
      distanceFromPatternM:
        round(
          match.projection.distanceM,
          1,
        ),
      scheduledProgressSeconds:
        match.scheduledProgressSeconds,
      scheduleResidualSeconds:
        Math.round(
          match.residualSeconds,
        ),
    },
    evidence: {
      confidence: 'high',
      matchScore:
        round(
          match.score,
          4,
        ),
      routeEvidence:
        'operator+line+destination+service+origin-aimed-time',
    },
  };
}

export async function listTrustedDepartures({
  stop,
  requestedAt,
  limit = 20,
  patternId,
  tripId,
  serviceDate,
  operatorRef,
  publicLine,
}: {
  stop: string;
  requestedAt?: string | null;
  limit?: number;
  patternId?: string | null;
  tripId?: string | null;
  serviceDate?: string | null;
  operatorRef?: string | null;
  publicLine?: string | null;
}): Promise<TrustedDeparturesResult> {
  const requested = validDate(requestedAt) ?? new Date();
  const liveEligibleNow = Math.abs(requested.getTime() - Date.now()) <= LIVE_REQUEST_TOLERANCE_MS;
  // A delayed bus can still be ahead of the passenger after its scheduled departure.
  // Search back only within the existing validated delay/freshness envelope, then
  // discard past rows unless fresh matching evidence proves an upcoming arrival.
  const lookupAt = liveEligibleNow ? new Date(requested.getTime() - (HIGH_ABS_RESIDUAL_MAX_SECONDS + PIT_FRESHNESS_SECONDS) * 1000).toISOString() : requestedAt;
  const scheduledResult = await listScheduledDepartures({ stop, requestedAt: lookupAt, patternId, tripId, serviceDate, limit: 100 });
  const filtered = scheduledResult.departures.filter((departure) => {
    if (patternId && departure.patternId !== patternId) return false;
    if (tripId && departure.tripId !== tripId) return false;
    if (serviceDate && departure.serviceDate !== serviceDate.replace(/-/g, '')) return false;
    if (operatorRef && normalise(departure.operatorRef) !== normalise(operatorRef)) return false;
    if (publicLine && normalise(departure.routeShortName) !== normalise(publicLine)) return false;
    return true;
  });
  const upcomingScheduled = () => filtered.filter(row=>Date.parse(row.scheduledAt)>=requested.getTime()).slice(0,Math.max(1,Math.min(24,limit))).map(asScheduled);
  if (!liveEligibleNow || filtered.length === 0) {
    return {
      place: scheduledResult.place,
      departures: upcomingScheduled(),
      liveEligibleNow,
      estimatedCount: 0,
      matchedVehicleCount: 0,
      note: liveEligibleNow
        ? 'No applicable verified live ETA was available; published timetable times are shown.'
        : 'Live ETA is only attached to journeys being checked for the current time. Future journeys remain Scheduled.',
    };
  }

  let snapshot: MatchSnapshot;
  try {
    snapshot = await getMatchSnapshot();
  } catch {
    return {
      place: scheduledResult.place,
      departures: upcomingScheduled(),
      liveEligibleNow: true,
      estimatedCount: 0,
      matchedVehicleCount: 0,
      note: 'Live evidence is temporarily unavailable; UniBus has safely fallen back to published timetable times.',
    };
  }

  const timetable = await loadTimetable();
  let modelC: ModelCPredictor | null = null;
  try {
    modelC = await getModelCPredictor();
  } catch {
    // The frozen model is optional at runtime: if its guarded payload cannot be
    // loaded, the validated B1 live estimator remains the fail-safe path.
    modelC = null;
  }

  const forecasts = new Map<string, TrustedDeparture[]>();
  const enriched = filtered.map((departure) => {
    const key = matchKey(departure.tripId, departure.serviceDate);
    const match = snapshot.matches.get(key);
    if (!match || match.patternId !== departure.patternId) return asScheduled(departure);
    let rows = forecasts.get(key);
    if (!rows) {
      const pattern = timetable.patterns[departure.patternId];
      const trip = pattern?.trips.find(candidate => candidate.tripId === departure.tripId);
      if (!pattern || !trip) return asScheduled(departure);
      rows = predictTripDepartures(match, pattern, trip, modelC);
      forecasts.set(key, rows);
    }
    return rows.find(row => row.stopIndex === departure.stopIndex) ?? asScheduled(departure);
  });

  // A delayed live estimate can move behind a later scheduled service. Rank by the best
  // passenger-facing time we can currently prove, not by timetable order alone.
  enriched.sort((a, b) => departureSortEpoch(a) - departureSortEpoch(b));

  const departures = enriched.filter(row=>row.informationStatus==='Estimated' || Date.parse(row.scheduledAt)>=requested.getTime()).slice(0, Math.max(1, Math.min(24, limit)));
  const estimatedCount = departures.filter((row) => row.informationStatus === 'Estimated').length;

  return {
    place: scheduledResult.place,
    departures,
    liveEligibleNow: true,
    estimatedCount,
    matchedVehicleCount: snapshot.matches.size,
    note: estimatedCount > 0
      ? departureMethodNote(departures)
      : 'No high-confidence live vehicle match currently qualifies for these departures, so UniBus is showing the published timetable.',
  };
}

export function predictTripDepartures(
  match: LiveTripMatch, pattern: TimetablePattern, trip: TimetableTrip,
  modelC: ModelCPredictor | null, nowMs = Date.now(),
): TrustedDeparture[] {
  const scheduled = trip.stops.flatMap((stop, stopIndex): ScheduledDeparture[] => {
    const seconds = stopDepartureSeconds(stop);
    if (seconds === null) return [];
    const epoch = londonServiceSecondsToEpochMs(match.serviceDate, seconds);
    const date = new Date(epoch);
    return [{ status: 'Scheduled', scheduledAt: date.toISOString(), stopIndex,
      patternId: pattern.patternId, tripId: trip.tripId, serviceDate: match.serviceDate,
      travelDate: getLondonServiceClock(date).dateKey, departureTime: londonClockLabel(date),
      atco: stop.atco, routeId: pattern.routeId, routeShortName: pattern.routeShortName,
      operatorRef: pattern.operatorRef, operatorName: pattern.operatorName, headsign: trip.headsign }];
  });
  const forecast = (predictor: ModelCPredictor | null) => scheduled.map(row => enrichDeparture(row, match, trip, predictor, nowMs));
  const monotonic = (rows: TrustedDeparture[]) => {
    let previous = -Infinity;
    return rows.every(row => {
      if (!row.estimatedAt) return true;
      const next = Date.parse(row.estimatedAt);
      if (next < previous) return false;
      previous = next;
      return true;
    });
  };
  const primary = forecast(modelC);
  if (monotonic(primary)) return primary;
  // Independent target predictions can contradict route order. Never clamp the frozen
  // output: fall back coherently for the entire trip, identically for every consumer.
  const fallback = forecast(null);
  return monotonic(fallback) ? fallback : scheduled.map(asScheduled);
}

function enrichDeparture(
  departure: ScheduledDeparture, match: LiveTripMatch, trip: TimetableTrip,
  modelC: ModelCPredictor | null, nowMs: number,
): TrustedDeparture {
  const targetIndex = departure.stopIndex;
  if (targetIndex < 0 || trip.stops[targetIndex]?.atco !== departure.atco) return asScheduled(departure);

  // Do not attach a vehicle that has already passed the boarding stop.
  if (targetIndex < match.projection.segmentIndex) return asScheduled(departure);
  if (targetIndex === match.projection.segmentIndex && match.projection.fraction > 0.05) {
    return asScheduled(departure);
  }

  const targetStop = trip.stops[targetIndex];
  const targetDepartureScheduled = stopDepartureSeconds(targetStop);
  const targetArrivalScheduled = stopArrivalSeconds(targetStop);
  const recordedAtMs = Date.parse(match.vehicle.recordedAt ?? '');
  if (targetDepartureScheduled === null || !Number.isFinite(recordedAtMs)) return asScheduled(departure);

  const targetSeconds = targetArrivalScheduled ?? targetDepartureScheduled;
  const remainingDepartureSeconds = targetSeconds - match.scheduledProgressSeconds;
  if (remainingDepartureSeconds < -60) return asScheduled(departure);

  // B1: propagate the current point-in-time schedule deviation to the downstream stop.
  // Scheduled target arrival + current PIT delay, including DST-safe elapsed time.
  const b1EstimatedAtMs = scheduledDepartureEpochMs(departure.serviceDate, targetSeconds) + match.residualSeconds * 1000;
  if (b1EstimatedAtMs < nowMs - 60_000) return asScheduled(departure);

  const ageSeconds = Math.max(0, Math.round((nowMs - recordedAtMs) / 1000));
  // A cached snapshot must never keep a vehicle eligible after the frozen PIT freshness window expires.
  if (nowMs < recordedAtMs || nowMs - recordedAtMs > PIT_FRESHNESS_SECONDS * 1000) return asScheduled(departure);

  let method: EtaMethod = 'B1 current-delay persistence';
  let predictedTargetDelaySeconds = match.residualSeconds;
  let selectedEstimatedAtMs = b1EstimatedAtMs;
  let modelEvidence: NonNullable<TrustedDeparture['liveEvidence']>['model'] = null;

  // Model C was trained only for strictly downstream targets. The target-delay
  // prediction is added to the published target arrival, not directly to ETA minutes.
  if (
    modelC
    && targetArrivalScheduled !== null
    && modelCTargetMatchesFrozenSelection(trip, match, targetIndex)
  ) {
    const modelFeatures = buildModelCFeatures(
      match,
      targetStop,
      targetArrivalScheduled,
      targetArrivalScheduled - match.scheduledProgressSeconds,
    );

    if (modelFeatures) {
      try {
        const prediction = modelC.predict(modelFeatures);
        const modelEstimatedAtMs = scheduledDepartureEpochMs(
          departure.serviceDate,
          targetArrivalScheduled,
        ) + prediction.targetDelaySeconds * 1000;

        // Fail closed if the frozen model produces a physically impossible
        // downstream arrival for the current observation. Do not clamp or
        // alter the model output: use validated B1 instead.
        if (Number.isFinite(modelEstimatedAtMs)
          && modelEstimatedAtMs >= recordedAtMs
          && modelEstimatedAtMs >= nowMs - 60_000) {
          if (MODEL_C_SHADOW_MODE) {
            console.info('[UNIBUS_MODEL_C_SHADOW]', JSON.stringify({
              serviceDate: departure.serviceDate,
              tripId: departure.tripId,
              targetStop: departure.atco,
              matchConfidence: 'high',
              featureCount: MODEL_C_FEATURE_COUNT,
              historyAvailable: match.modelCHistory.historyAvailable === 1,
              historyCount900s: match.modelCHistory.historyCount900s,
              modelCTargetDelaySeconds: round(prediction.targetDelaySeconds, 3),
              b1TargetDelaySeconds: round(match.residualSeconds, 3),
              scheduledDepartureTime: departure.departureTime,
              modelArtifactSha256: MODEL_C_ARTIFACT_SHA256,
            }));
          } else {
            method = 'Model C';
            predictedTargetDelaySeconds = prediction.targetDelaySeconds;
            selectedEstimatedAtMs = modelEstimatedAtMs;
            modelEvidence = {
              modelId: 'C',
              artifactSha256: MODEL_C_ARTIFACT_SHA256,
              featureCount: MODEL_C_FEATURE_COUNT,
              historyAvailable: match.modelCHistory.historyAvailable === 1,
              historyCount900s: match.modelCHistory.historyCount900s,
            };
          }
        }
      } catch {
        // Exact frozen Model C inference failed for this row. B1 remains the
        // validated live fallback and no Model C claim is exposed.
      }
    }
  }

  const estimatedAt = new Date(selectedEstimatedAtMs);

  return {
    ...departure,
    informationStatus: 'Estimated' as const,
    estimatedDepartureTime: londonClockLabel(estimatedAt),
    estimatedAt: estimatedAt.toISOString(),
    minutesUntil: Math.max(0, Math.ceil((selectedEstimatedAtMs - nowMs) / 60_000)),
    scheduledDepartureTime: departure.departureTime,
    delaySeconds: Math.round(predictedTargetDelaySeconds),
    liveEvidence: {
      method,
      confidence: 'high' as const,
      journeyId: [
        match.vehicle.vehicleKey,
        match.patternId,
        match.tripId,
        match.serviceDate,
      ].join('|'),
      vehicleKey: match.vehicle.vehicleKey,
      vehicleRef: match.vehicle.vehicleRef,
      freshness: match.vehicle.freshness,
      ageSeconds,
      recordedAt: match.vehicle.recordedAt ?? new Date(recordedAtMs).toISOString(),
      currentProgressRatio: round(match.projection.progressRatio, 4),
      currentSegmentIndex: match.projection.segmentIndex,
      spatialDistanceM: round(match.projection.distanceM, 1),
      scheduleResidualSeconds: Math.round(match.residualSeconds),
      predictedTargetDelaySeconds: round(predictedTargetDelaySeconds, 3),
      matchScore: round(match.score, 4),
      routeEvidence: 'operator+line+destination+service+origin-aimed-time' as const,
      model: modelEvidence,
    },
  } satisfies TrustedDeparture;
}

function asScheduled(departure: ScheduledDeparture): TrustedDeparture {
  return {
    ...departure,
    informationStatus: 'Scheduled',
    estimatedDepartureTime: null,
    estimatedAt: null,
    minutesUntil: null,
    scheduledDepartureTime: departure.departureTime,
    delaySeconds: null,
    liveEvidence: null,
  };
}

async function getMatchSnapshot(): Promise<MatchSnapshot> {
  const now = Date.now();
  if (snapshotCache && now - snapshotCache.generatedAtMs <= SNAPSHOT_CACHE_MS) return snapshotCache;
  if (snapshotInFlight) return snapshotInFlight;

  snapshotInFlight = buildMatchSnapshot()
    .then((snapshot) => {
      snapshotCache = snapshot;
      return snapshot;
    })
    .finally(() => {
      snapshotInFlight = null;
    });

  return snapshotInFlight;
}

async function buildMatchSnapshot(): Promise<MatchSnapshot> {
  const [vehicles, timetable, stopPlaces] = await Promise.all([
    fetchFreshVehicles(),
    loadTimetable(),
    loadStopPlaces(),
  ]);

  const stopByAtco = new Map<string, StopPlaceMember>();
  for (const place of stopPlaces.places) {
    for (const member of place.members) stopByAtco.set(member.atco, member);
  }

  const patternsByRoute = new Map<string, TimetablePattern[]>();
  for (const pattern of Object.values(timetable.patterns)) {
    const key = routeKey(pattern.operatorRef, pattern.routeShortName);
    const rows = patternsByRoute.get(key) ?? [];
    rows.push(pattern);
    patternsByRoute.set(key, rows);
  }
  const matches = new Map<string, LiveTripMatch>();
  const conflictedTrips = new Set<string>();

  for (const vehicle of vehicles) {
    if (!B1_VALIDATED_OPERATORS.has(vehicle.operatorRef)) continue;
    if (!vehicle.recordedAt || !vehicle.originAimedDepartureTime) continue;

    const routeLabel = vehicle.publishedLineName ?? vehicle.lineRef ?? '';
    if (!routeLabel) continue;

    const candidates: MatchCandidate[] = [];
    const routePatterns = patternsByRoute.get(routeKey(vehicle.operatorRef, routeLabel)) ?? [];
    for (const pattern of routePatterns) {
      const projection = projectToPattern(vehicle.latitude, vehicle.longitude, pattern, stopByAtco);
      if (!projection) continue;

      for (const serviceOption of serviceOptions(vehicle.originAimedDepartureTime, vehicle.recordedAt)) {
        for (const trip of pattern.trips) {
          if (!serviceRunsOnDate(timetable, trip.serviceId, serviceOption.serviceDate)) continue;
          if (!destinationEvidenceMatches(vehicle, trip, stopByAtco)) continue;

          const originScheduled = stopDepartureSeconds(trip.stops[0]);
          if (originScheduled === null) continue;
          const originDeltaSeconds = Math.abs(serviceOption.aimedSeconds - originScheduled);
          if (originDeltaSeconds > ORIGIN_AIMED_TOLERANCE_SECONDS) continue;

          const start = stopDepartureSeconds(trip.stops[0]);
          const end = stopArrivalSeconds(trip.stops.at(-1) ?? null);
          if (start === null || end === null) continue;
          if (serviceOption.recordedSeconds < start - CANDIDATE_WINDOW_PADDING_SECONDS) continue;
          if (serviceOption.recordedSeconds > end + CANDIDATE_WINDOW_PADDING_SECONDS) continue;

          const scheduledProgressSeconds = scheduleAtProjection(trip, projection.segmentIndex, projection.fraction);
          if (scheduledProgressSeconds === null) continue;
          const residualSeconds = (Date.parse(vehicle.recordedAt) - londonServiceSecondsToEpochMs(serviceOption.serviceDate, scheduledProgressSeconds)) / 1000;
          const score = projection.distanceM / SPATIAL_SCORE_SCALE_METRES
            + Math.abs(residualSeconds) / TEMPORAL_SCORE_SCALE_SECONDS;

          candidates.push({
            vehicle,
            pattern,
            trip,
            serviceDate: serviceOption.serviceDate,
            projection,
            scheduledProgressSeconds,
            residualSeconds,
            score,
            originDeltaSeconds,
          });
        }
      }
    }

    candidates.sort((a, b) =>
      a.score - b.score
      || Math.abs(a.residualSeconds) - Math.abs(b.residualSeconds)
      || a.projection.distanceM - b.projection.distanceM
      || a.trip.tripId.localeCompare(b.trip.tripId));

    const uniqueKeys = new Set(candidates.map((candidate) => matchKey(candidate.trip.tripId, candidate.serviceDate)));
    if (uniqueKeys.size !== 1 || candidates.length === 0) continue;

    const best = candidates[0];
    if (best.score > HIGH_SCORE_MAX) continue;
    if (best.projection.distanceM > HIGH_DISTANCE_MAX_METRES) continue;
    if (Math.abs(best.residualSeconds) > HIGH_ABS_RESIDUAL_MAX_SECONDS) continue;


    const key = matchKey(best.trip.tripId, best.serviceDate);
    const current = matches.get(key);
    if (conflictedTrips.has(key)) continue;
    if (current && current.vehicle.vehicleKey !== vehicle.vehicleKey) {
      matches.delete(key);
      conflictedTrips.add(key);
      continue;
    }
    if (!current || compareMatch(best, current) < 0) {
      matches.set(key, {
        vehicle,
        patternId: best.pattern.patternId,
        routeId: best.pattern.routeId,
        tripId: best.trip.tripId,
        serviceDate: best.serviceDate,
        projection: best.projection,
        scheduledProgressSeconds: best.scheduledProgressSeconds,
        residualSeconds: best.residualSeconds,
        score: best.score,
        predictionEpoch: 0,
        observationAgeSeconds: 0,
        modelCHistory: emptyModelCHistory(),
      });
    }
  }

  attachModelCHistory(matches);
  return { generatedAtMs: Date.now(), matches };
}

function attachModelCHistory(matches: Map<string, LiveTripMatch>): void {
  const touchedGroups = new Set<string>();

  for (const match of matches.values()) {
    const predictionMs = Date.parse(match.vehicle.receivedAt);
    const recordedMs = Date.parse(match.vehicle.recordedAt ?? '');
    if (!Number.isFinite(predictionMs) || !Number.isFinite(recordedMs)) continue;

    const predictionEpoch = predictionMs / 1000;
    const observationAgeSeconds = Math.max(0, (predictionMs - recordedMs) / 1000);
    const cadenceBucket = Math.floor(predictionEpoch / MODEL_C_CADENCE_SECONDS);
    const groupKey = modelCHistoryGroupKey(match);
    const statesByBucket = modelCHistoryByGroup.get(groupKey) ?? new Map<number, ModelCHistoryState>();
    modelCHistoryByGroup.set(groupKey, statesByBucket);
    touchedGroups.add(groupKey);

    const priorStates = Array.from(statesByBucket.values())
      .filter((state) => state.cadenceBucket < cadenceBucket
        && state.predictionEpoch < predictionEpoch
        && predictionEpoch - state.predictionEpoch <= MODEL_C_HISTORY_WINDOW_SECONDS)
      .sort((left, right) => left.predictionEpoch - right.predictionEpoch);

    match.predictionEpoch = predictionEpoch;
    match.observationAgeSeconds = observationAgeSeconds;
    match.modelCHistory = computeModelCHistory(match, priorStates);

    const state: ModelCHistoryState = {
      predictionEpoch,
      cadenceBucket,
      latitude: match.vehicle.latitude,
      longitude: match.vehicle.longitude,
      bearing: finiteBearing(match.vehicle.bearing),
      progress: match.projection.progressRatio,
      delay: match.residualSeconds,
    };

    const existing = statesByBucket.get(cadenceBucket);
    // The analytical PIT spool retained the earliest snapshot in each absolute
    // 120-second cadence bucket. Preserve that deterministic rule here.
    if (!existing || state.predictionEpoch < existing.predictionEpoch) {
      statesByBucket.set(cadenceBucket, state);
    }

    for (const [bucket, prior] of statesByBucket) {
      if (predictionEpoch - prior.predictionEpoch > MODEL_C_HISTORY_WINDOW_SECONDS) {
        statesByBucket.delete(bucket);
      }
    }
  }

  // Bound memory for vehicle/trip groups that disappeared from the current feed.
  const cutoff = Date.now() / 1000 - MODEL_C_HISTORY_WINDOW_SECONDS;
  for (const [groupKey, statesByBucket] of modelCHistoryByGroup) {
    if (touchedGroups.has(groupKey)) continue;
    for (const [bucket, state] of statesByBucket) {
      if (state.predictionEpoch < cutoff) statesByBucket.delete(bucket);
    }
    if (statesByBucket.size === 0) modelCHistoryByGroup.delete(groupKey);
  }
}

function emptyModelCHistory(): ModelCHistoryFeatures {
  return {
    historyAvailable: 0,
    historyCount900s: 0,
    historySpanSeconds: null,
    secondsSincePreviousSnapshot: null,
    previousDelaySeconds: null,
    delayChangePreviousSeconds: null,
    delayRatePreviousSecPerMin: null,
    priorDelayMean900s: null,
    priorDelaySd900s: null,
    delayTrend900sSecPerMin: null,
    progressChangePrevious: null,
    progressRatePreviousPerMin: null,
    progressTrend900sPerMin: null,
    gpsDistancePreviousM: null,
    gpsSpeedPreviousMps: null,
    bearingChangePreviousDegrees: null,
  };
}

function computeModelCHistory(
  match: LiveTripMatch,
  priorStates: ModelCHistoryState[],
): ModelCHistoryFeatures {
  if (priorStates.length === 0) return emptyModelCHistory();

  const previous = priorStates[priorStates.length - 1];
  const oldest = priorStates[0];
  const previousGap = match.predictionEpoch - previous.predictionEpoch;
  const historySpan = match.predictionEpoch - oldest.predictionEpoch;
  if (!(previousGap > 0) || !(historySpan > 0) || historySpan > MODEL_C_HISTORY_WINDOW_SECONDS) {
    return emptyModelCHistory();
  }

  const delays = priorStates.map((state) => state.delay);
  const delaySum = delays.reduce((sum, value) => sum + value, 0);
  const delayMean = delaySum / delays.length;
  let delaySd: number | null = null;
  if (delays.length >= 2) {
    const sumSquares = delays.reduce((sum, value) => sum + value * value, 0);
    const variance = Math.max(0, (sumSquares - delaySum * delaySum / delays.length) / (delays.length - 1));
    delaySd = Math.sqrt(variance);
  }

  const delayChange = match.residualSeconds - previous.delay;
  const progressChange = match.projection.progressRatio - previous.progress;
  const gpsDistance = distanceMeters(
    {
      lat: previous.latitude,
      lon: previous.longitude,
    },
    {
      lat: match.vehicle.latitude,
      lon: match.vehicle.longitude,
    },
  );
  const currentBearing = finiteBearing(match.vehicle.bearing);

  return {
    historyAvailable: 1,
    historyCount900s: priorStates.length,
    historySpanSeconds: historySpan,
    secondsSincePreviousSnapshot: previousGap,
    previousDelaySeconds: previous.delay,
    delayChangePreviousSeconds: delayChange,
    delayRatePreviousSecPerMin: delayChange / previousGap * 60,
    priorDelayMean900s: delayMean,
    priorDelaySd900s: delaySd,
    delayTrend900sSecPerMin: (match.residualSeconds - oldest.delay) / historySpan * 60,
    progressChangePrevious: progressChange,
    progressRatePreviousPerMin: progressChange / previousGap * 60,
    progressTrend900sPerMin: (match.projection.progressRatio - oldest.progress) / historySpan * 60,
    gpsDistancePreviousM: gpsDistance,
    gpsSpeedPreviousMps: gpsDistance / previousGap,
    bearingChangePreviousDegrees: currentBearing === null || previous.bearing === null
      ? null
      : circularDifferenceDegrees(currentBearing, previous.bearing),
  };
}

function modelCHistoryGroupKey(match: LiveTripMatch): string {
  const vehicle = match.vehicle;
  const segmentIdentity = [
    vehicle.vehicleKey,
    vehicle.vehicleJourneyRef ?? '',
    vehicle.publishedLineName ?? '',
    vehicle.vehicleJourneyRef ? '' : vehicle.directionRef ?? '',
  ];
  return JSON.stringify([...segmentIdentity, match.tripId, match.serviceDate]);
}

function finiteBearing(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function circularDifferenceDegrees(left: number, right: number): number {
  return Math.abs(((left - right + 180) % 360 + 360) % 360 - 180);
}

function modelCTargetMatchesFrozenSelection(
  trip: TimetableTrip,
  match: LiveTripMatch,
  targetIndex: number,
): boolean {
  // The frozen analytical row generator retained only the earliest strictly
  // downstream stop in each nominal horizon band for a PIT snapshot. Apply
  // that same target-selection contract in production; otherwise use B1.
  const firstDownstreamIndex = match.projection.segmentIndex + 1;
  if (targetIndex < firstDownstreamIndex) return false;

  const targetScheduled = stopArrivalSeconds(trip.stops[targetIndex]);
  if (targetScheduled === null) return false;
  const targetBand = modelCHorizonBand(
    (targetScheduled - match.scheduledProgressSeconds) / 60,
  );
  if (!targetBand) return false;

  for (let index = firstDownstreamIndex; index < targetIndex; index += 1) {
    const scheduled = stopArrivalSeconds(trip.stops[index]);
    if (scheduled === null) continue;
    const remainingMinutes = (scheduled - match.scheduledProgressSeconds) / 60;
    if (remainingMinutes < 0) continue;
    if (modelCHorizonBand(remainingMinutes) === targetBand) return false;
  }

  return true;
}

function buildModelCFeatures(
  match: LiveTripMatch,
  targetStop: TimetableStop,
  targetScheduledSeconds: number,
  nominalRemainingSeconds: number,
): ModelCFeatures | null {
  if (nominalRemainingSeconds < 0) return null;
  const horizon = modelCHorizonBand(nominalRemainingSeconds / 60);
  if (!horizon) return null;

  const predictionParts = londonParts(new Date(match.vehicle.receivedAt));
  if (!predictionParts) return null;
  const predictionWeekday = weekdayIndex(predictionParts.serviceDate);
  const predictionCycle = hourCyclic(predictionParts.seconds);
  const targetCycle = hourCyclic(targetScheduledSeconds);
  const bearing = finiteBearing(match.vehicle.bearing);
  const bearingAngle = bearing === null ? null : bearing * Math.PI / 180;
  const history = match.modelCHistory;

  return {
    operator: match.vehicle.operatorRef,
    pit_route_id: match.routeId,
    nominal_remaining_minutes: nominalRemainingSeconds / 60,
    horizon_band: horizon,
    target_stop_sequence: targetStop.sequence,
    prediction_weekday_index: predictionWeekday,
    prediction_is_weekend: predictionWeekday >= 5 ? 1 : 0,
    prediction_hour_sin: predictionCycle.sin,
    prediction_hour_cos: predictionCycle.cos,
    target_hour_sin: targetCycle.sin,
    target_hour_cos: targetCycle.cos,
    current_progress_ratio: match.projection.progressRatio,
    pit_current_delay_seconds: match.residualSeconds,
    observation_age_seconds: match.observationAgeSeconds,
    pit_match_confidence: 'high',
    current_bearing_sin: bearingAngle === null ? null : Math.sin(bearingAngle),
    current_bearing_cos: bearingAngle === null ? null : Math.cos(bearingAngle),
    current_bearing_missing: bearingAngle === null ? 1 : 0,
    history_available: history.historyAvailable,
    history_count_900s: history.historyCount900s,
    history_span_seconds: history.historySpanSeconds,
    seconds_since_previous_snapshot: history.secondsSincePreviousSnapshot,
    previous_delay_seconds: history.previousDelaySeconds,
    delay_change_previous_seconds: history.delayChangePreviousSeconds,
    delay_rate_previous_sec_per_min: history.delayRatePreviousSecPerMin,
    prior_delay_mean_900s: history.priorDelayMean900s,
    prior_delay_sd_900s: history.priorDelaySd900s,
    delay_trend_900s_sec_per_min: history.delayTrend900sSecPerMin,
    progress_change_previous: history.progressChangePrevious,
    progress_rate_previous_per_min: history.progressRatePreviousPerMin,
    progress_trend_900s_per_min: history.progressTrend900sPerMin,
    gps_distance_previous_m: history.gpsDistancePreviousM,
    gps_speed_previous_mps: history.gpsSpeedPreviousMps,
    bearing_change_previous_degrees: history.bearingChangePreviousDegrees,
  };
}

function modelCHorizonBand(minutes: number): ModelCFeatures['horizon_band'] | null {
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes < 5) return '0_5';
  if (minutes < 10) return '5_10';
  if (minutes < 15) return '10_15';
  if (minutes < 20) return '15_20';
  return '20_PLUS';
}

function hourCyclic(seconds: number): { sin: number; cos: number } {
  const wrapped = ((seconds % 86_400) + 86_400) % 86_400;
  const angle = 2 * Math.PI * wrapped / 86_400;
  return { sin: Math.sin(angle), cos: Math.cos(angle) };
}

function weekdayIndex(serviceDate: string): number {
  const date = new Date(Date.UTC(
    Number(serviceDate.slice(0, 4)),
    Number(serviceDate.slice(4, 6)) - 1,
    Number(serviceDate.slice(6, 8)),
    12,
  ));
  return (date.getUTCDay() + 6) % 7;
}

function scheduledDepartureEpochMs(serviceDate: string, scheduledSeconds: number): number {
  return londonServiceSecondsToEpochMs(
    serviceDate,
    scheduledSeconds,
  );
}

function departureMethodNote(departures: TrustedDeparture[]): string {
  const methods = new Set(
    departures.flatMap((row) => row.liveEvidence ? [row.liveEvidence.method] : []),
  );
  if (methods.has('Model C')) {
    return methods.has('B1 current-delay persistence')
      ? 'Estimated times use a UniBus live prediction where eligible, with the validated live fallback used when the model is not eligible. Other services remain Scheduled.'
      : 'Estimated times use a UniBus prediction from a fresh, high-confidence live vehicle match. Other services remain Scheduled.';
  }
  return 'Estimated times use a fresh, high-confidence live vehicle match and the validated live fallback when a model prediction is not eligible. Other services remain Scheduled.';
}

async function fetchFreshVehicles(): Promise<LiveVehicle[]> {
  const apiKey = getBodsApiKey();
  if (!apiKey) throw new Error('Missing BODS API key.');

  const url = new URL(BODS_URL);
  url.searchParams.set('api_key', apiKey);
  url.searchParams.set('boundingBox', SURREY_BOUNDING_BOX);

  const response = await fetchBodsLiveResponse(url.toString(), {
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
    headers: { Accept: 'application/xml,text/xml,*/*' },
  });
  if (!response.ok) throw new Error(`BODS returned ${response.status}.`);

  const parsed = parseSiriVm(await response.text());
  const latest = new Map<string, LiveVehicle>();
  for (const vehicle of parsed) {
    const existing = latest.get(vehicle.vehicleKey);
    const incomingMs = Date.parse(vehicle.recordedAt ?? '');
    const existingMs = Date.parse(existing?.recordedAt ?? '');
    if (!existing || !Number.isFinite(existingMs) || incomingMs >= existingMs) latest.set(vehicle.vehicleKey, vehicle);
  }

  return Array.from(latest.values()).filter((vehicle) =>
    isInsideSurrey(vehicle.latitude, vehicle.longitude)
    && Date.parse(vehicle.recordedAt ?? '') <= Date.now()
    && typeof vehicle.ageSeconds === 'number'
    && Number.isFinite(vehicle.ageSeconds)
    && vehicle.ageSeconds <= PIT_FRESHNESS_SECONDS);
}

export function projectToPattern(
  lat: number,
  lon: number,
  pattern: TimetablePattern,
  stopByAtco: Map<string, StopPlaceMember>,
): Projection | null {
  const coords = pattern.stopAtcos.map((atco) => stopByAtco.get(atco)).filter((row): row is StopPlaceMember => Boolean(row));
  if (coords.length !== pattern.stopAtcos.length || coords.length < 2) return null;

  let best: { distanceM: number; segmentIndex: number; fraction: number } | null = null;
  const projections: Array<{distanceM:number;segmentIndex:number;fraction:number}> = [];

  for (let index = 0; index < coords.length - 1; index += 1) {
    const { distanceM, fraction } = projectPointToSegmentMetres(
      { lat, lon },
      { lat: coords[index].lat, lon: coords[index].lon },
      { lat: coords[index + 1].lat, lon: coords[index + 1].lon },
      TRANSPORT_DEPLOYMENT.matcherReferenceLatitude,
    );
    const candidate = { distanceM, segmentIndex: index, fraction };
    projections.push(candidate);
    if (!best
      || candidate.distanceM < best.distanceM
      || (candidate.distanceM === best.distanceM && candidate.segmentIndex < best.segmentIndex)) {
      best = candidate;
    }
  }

  if (!best) return null;
  const chosen = best;
  if (projections.some(other => Math.abs(other.segmentIndex-chosen.segmentIndex)>1 && other.distanceM<=HIGH_DISTANCE_MAX_METRES)) return null;
  return {
    ...best,
    progressRatio: (best.segmentIndex + best.fraction) / (coords.length - 1),
  };
}

function scheduleAtProjection(trip: TimetableTrip, segmentIndex: number, fraction: number): number | null {
  const left = stopDepartureSeconds(trip.stops[segmentIndex]);
  const right = stopArrivalSeconds(trip.stops[segmentIndex + 1] ?? null);
  if (left === null || right === null) return null;
  return left + fraction * (right - left);
}

function stopDepartureSeconds(stop: TimetableStop | undefined | null): number | null {
  if (!stop) return null;
  return stop.departureSecs ?? stop.arrivalSecs ?? null;
}

function stopArrivalSeconds(stop: TimetableStop | undefined | null): number | null {
  if (!stop) return null;
  return stop.arrivalSecs ?? stop.departureSecs ?? null;
}

function destinationEvidenceMatches(
  vehicle: LiveVehicle,
  trip: TimetableTrip,
  stopByAtco: Map<string, StopPlaceMember>,
): boolean {
  const lastAtco = trip.stops.at(-1)?.atco ?? '';
  if (vehicle.destinationRef && stopRefComparable(vehicle.destinationRef, lastAtco)) return true;
  if (!vehicle.destinationName) return false;
  if (trip.headsign && sameLabel(vehicle.destinationName, trip.headsign)) return true;
  const terminalName = stopByAtco.get(lastAtco)?.name;
  return Boolean(terminalName && sameLabel(vehicle.destinationName, terminalName));
}

function stopRefComparable(left: string, right: string): boolean {
  return normalise(left) === normalise(right);
}

function sameLabel(left: string, right: string): boolean {
  return normalise(left) === normalise(right);
}

function routeKey(operatorRef: string, routeLabel: string): string {
  return `${normalise(operatorRef)}|${canonicalRouteLabel(routeLabel)}`;
}

function canonicalRouteLabel(value: string): string {
  const label = normalise(value);
  if (/^\d+$/.test(label)) return label.replace(/^0+(?=\d)/, '');
  return label;
}

function normalise(value: string): string {
  return value.trim().toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
}

function serviceOptions(originAimed: string, recordedAt: string): Array<{ serviceDate: string; aimedSeconds: number; recordedSeconds: number }> {
  const aimed = londonParts(new Date(originAimed));
  const recorded = londonParts(new Date(recordedAt));
  if (!aimed || !recorded) return [];

  const options: Array<{ serviceDate: string; aimedSeconds: number; recordedSeconds: number }> = [];
  for (const offset of [0, -1]) {
    const serviceDate = shiftServiceDate(aimed.serviceDate, offset);
    const aimedDayDelta = serviceDateDifference(serviceDate, aimed.serviceDate);
    const recordedDayDelta = serviceDateDifference(serviceDate, recorded.serviceDate);
    options.push({
      serviceDate,
      aimedSeconds: aimed.seconds + aimedDayDelta * 86_400,
      recordedSeconds: recorded.seconds + recordedDayDelta * 86_400,
    });
  }
  return options;
}

function londonParts(date: Date): { serviceDate: string; seconds: number } | null {
  if (!Number.isFinite(date.getTime())) return null;
  const clock = getLondonServiceClock(date);
  return {
    serviceDate: clock.dateKey.replace(/-/g, ''),
    seconds: clock.secondsSinceMidnight,
  };
}

function shiftServiceDate(serviceDate: string, offsetDays: number): string {
  return addLondonCalendarDays(
    serviceDate,
    offsetDays,
  ).replace(/-/g, '');
}

function serviceDateDifference(base: string, other: string): number {
  return getLondonCalendarDayDifference(
    base,
    other,
  );
}

function compareMatch(candidate: MatchCandidate, current: LiveTripMatch): number {
  const candidateAge = candidate.vehicle.ageSeconds ?? Number.POSITIVE_INFINITY;
  const currentAge = current.vehicle.ageSeconds ?? Number.POSITIVE_INFINITY;
  return candidate.score - current.score || candidateAge - currentAge;
}

function matchKey(tripId: string, serviceDate: string): string {
  return `${tripId}|${serviceDate.replace(/-/g, '')}`;
}

function validDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function londonClockLabel(date: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

function departureSortEpoch(row: TrustedDeparture): number {
  const epoch = Date.parse(row.estimatedAt ?? row.scheduledAt);
  return Number.isFinite(epoch) ? epoch : Number.MAX_SAFE_INTEGER;
}

function round(value: number, digitsCount: number): number {
  const factor = 10 ** digitsCount;
  return Math.round(value * factor) / factor;
}
