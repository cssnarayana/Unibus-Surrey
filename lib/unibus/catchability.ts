import { distanceMeters } from '@/lib/geo/geometry';
import { formatLondonClock } from '@/lib/time/london';
import type { LiveJourneyState } from '@/lib/unibus/liveEta';
import {
  estimateWalkingJourney,
  MAX_CATCH_UP_WALK_DISTANCE_M,
  MIN_CATCH_MARGIN_MINUTES,
  PREFERRED_CATCH_MARGIN_MINUTES,
} from '@/lib/unibus/mobilityPolicy';
import { loadStopPlaces, loadTimetable } from '@/lib/unibus/runtime';

export interface CatchabilityUserInput {
  lat: number;
  lng: number;
  accuracyM: number;
  recordedAt: string;
  currentStopAtco?: string | null;
  currentStopName?: string | null;
}

export interface CatchabilityStopEstimate {
  placeId: string;
  atco: string;
  name: string;
  busEtaMinutes: number;
  estimatedArrivalTime: string;
  walkDistanceM: number;
  walkMinutes: number;
  safetyBufferMinutes: number;
  catchMarginMinutes: number;
  catchable: boolean;
  isCurrentStop: boolean;
  routeOrder: number;
  timetableSamples: 1;
}

export interface CatchabilityResult {
  status: 'ready' | 'unavailable';
  informationStatus: 'Verified live journey' | 'Unavailable';
  method: 'canonical_trip_forecast' | null;
  generatedAt: string;
  journeyId: string;
  vehicle: {
    vehicleKey: string;
    vehicleRef: string;
    operatorRef: string;
    lineRef: string;
    destinationName: string;
    ageSeconds: number;
  };
  routeEvidence: {
    gtfsRouteId: string;
    patternId: string;
    tripId: string;
    serviceDate: string;
    plausiblePatternCount: 1;
    distanceFromPatternM: number;
    confidence: 'high';
  };
  currentStop: CatchabilityStopEstimate | null;
  recommendation: CatchabilityStopEstimate | null;
  bestBackup: CatchabilityStopEstimate | null;
  alternatives: CatchabilityStopEstimate[];
  note: string;
}

const MAX_OBSERVATION_AGE_SECONDS = 90;
const BACKUP_MARGIN_ADVANTAGE_MINUTES = 1;

export async function estimateCatchability(
  journey: LiveJourneyState,
  user: CatchabilityUserInput,
  now = new Date(),
): Promise<CatchabilityResult> {
  const base =
    baseResult(journey, now);
  const passengerAgeMs = now.getTime() - Date.parse(user.recordedAt);
  if (!Number.isFinite(user.lat) || !Number.isFinite(user.lng) || Math.abs(user.lat)>90 || Math.abs(user.lng)>180) return unavailable(base, 'A valid passenger location is required.');
  if (!Number.isFinite(passengerAgeMs) || passengerAgeMs < 0 || passengerAgeMs > 30_000 ||
      !Number.isFinite(user.accuracyM) || user.accuracyM < 0 || user.accuracyM > 100) {
    return unavailable(base, 'A recent passenger location accurate to within 100 m is needed. UniBus will not recommend chasing a bus from an uncertain location.');
  }

  const recordedAtMs =
    Date.parse(
      journey.observation.recordedAt,
    );

  const ageSeconds =
    Number.isFinite(recordedAtMs)
      ? Math.max(
          0,
          Math.round(
            (now.getTime() - recordedAtMs) / 1000,
          ),
        )
      : Number.POSITIVE_INFINITY;

  if (
    !Number.isFinite(recordedAtMs) || recordedAtMs > now.getTime() ||
    now.getTime() - recordedAtMs > MAX_OBSERVATION_AGE_SECONDS * 1000
  ) {
    return unavailable(
      base,
      'The verified vehicle observation is too old for Catch-It guidance.',
    );
  }

  const [stopPlaces, timetable] =
    await Promise.all([
      loadStopPlaces(),
      loadTimetable(),
    ]);

  const pattern =
    timetable.patterns[
      journey.identity.patternId
    ];

  const trip =
    pattern?.trips.find(
      (candidate) =>
        candidate.tripId ===
        journey.identity.tripId,
    );

  if (
    !pattern ||
    !trip ||
    pattern.routeId !== journey.identity.routeId
  ) {
    return unavailable(
      base,
      'The exact verified live trip is no longer present in the published timetable.',
    );
  }

  const memberByAtco =
    new Map(
      stopPlaces.places.flatMap(
        (place) =>
          place.members.map(
            (member) =>
              [
                member.atco,
                {
                  ...member,
                  placeId: place.placeId,
                  placeName: place.name,
                },
              ] as const,
          ),
      ),
    );

  const currentPlaceId =
    user.currentStopAtco
      ? stopPlaces.byAtco[
          user.currentStopAtco
        ] ?? null
      : null;

  const safetyBufferMinutes =
    ageSeconds <= 45 ? 2 : 3;

  const estimates:
    CatchabilityStopEstimate[] = [];

  for (
    let routeOrder =
      journey.progress.segmentIndex + 1;
    routeOrder < trip.stops.length;
    routeOrder += 1
  ) {
    const stop =
      trip.stops[routeOrder];

    if (stop.pickupType !== null && stop.pickupType !== 0) continue;
    const prediction = journey.departures.find(row => row.stopIndex === routeOrder);
    if (!prediction?.estimatedAt || prediction.liveEvidence?.journeyId !== journey.journeyId) continue;
    const estimatedArrivalEpoch = Date.parse(prediction.estimatedAt);
    if (!Number.isFinite(estimatedArrivalEpoch) || estimatedArrivalEpoch < now.getTime()) continue;


    const member =
      memberByAtco.get(stop.atco);

    if (!member) continue;

    const placeId =
      stopPlaces.byAtco[stop.atco] ??
      member.placeId;

    if (
      !placeId ||
      estimates.some(
        (estimate) =>
          estimate.placeId === placeId,
      )
    ) continue;

    const busEtaMinutes = Math.max(0, Math.ceil((estimatedArrivalEpoch - now.getTime()) / 60_000));


    const walking =
      estimateWalkingJourney(
        distanceMeters(
          {
            lat: user.lat,
            lon: user.lng,
          },
          {
            lat: member.lat,
            lon: member.lon,
          },
        ) + user.accuracyM,
      );

    const catchMarginMinutes =
      busEtaMinutes -
      walking.minutes -
      safetyBufferMinutes;

    estimates.push({
      placeId,
      atco: stop.atco,
      name:
        member.placeName ||
        member.name,
      busEtaMinutes,
      estimatedArrivalTime:
        formatLondonClock(
          new Date(estimatedArrivalEpoch),
        ),
      walkDistanceM:
        walking.distanceM,
      walkMinutes:
        walking.minutes,
      safetyBufferMinutes,
      catchMarginMinutes,
      catchable:
        walking.distanceM <=
          MAX_CATCH_UP_WALK_DISTANCE_M &&
        catchMarginMinutes >=
          MIN_CATCH_MARGIN_MINUTES,
      isCurrentStop:
        currentPlaceId !== null &&
        placeId === currentPlaceId,
      routeOrder,
      timetableSamples: 1,
    });
  }

  for (
    let index = 1;
    index < estimates.length;
    index += 1
  ) {
    if (
      estimates[index].busEtaMinutes <
      estimates[index - 1].busEtaMinutes
    ) {
      return unavailable(
        base,
        'The exact trip produced an impossible downstream ETA order, so UniBus withheld Catch-It.',
      );
    }
  }

  const currentStop =
    estimates.find(
      (estimate) =>
        estimate.isCurrentStop,
    ) ?? null;

  const decisionEstimates = estimates;


  const recommendation =
    chooseRecommendation(
      decisionEstimates,
      currentStop,
    );

  if (!recommendation) {
    return {
      ...base,
      status: 'ready',
      informationStatus:
        'Verified live journey',
      method:
        'canonical_trip_forecast',
      currentStop,
      recommendation: null,
      bestBackup: null,
      alternatives:
        decisionEstimates.slice(0, 4),
      note:
        'This exact bus trip is verified live, but no downstream stop has enough walking-time margin to recommend chasing it safely.',
    };
  }

  const bestBackup =
    chooseBestBackup(
      decisionEstimates,
      recommendation,
      currentStop,
    );

  const alternatives =
    decisionEstimates
      .filter(
        (estimate) =>
          estimate.routeOrder >
            recommendation.routeOrder &&
          estimate.catchable &&
          estimate.placeId !==
            bestBackup?.placeId,
      )
      .slice(0, 3);

  const currentTooTight =
    currentStop !== null &&
    !currentStop.catchable &&
    recommendation.placeId !==
      currentStop.placeId;

  const note =
    currentTooTight
      ? `${currentStop.name} looks too tight. ${recommendation.name} is the first safer downstream stop on this exact live trip.`
      : recommendation.isCurrentStop && bestBackup
        ? `${recommendation.name} is still reachable. ${bestBackup.name} is a safer downstream backup on this exact live trip.`
        : recommendation.isCurrentStop
          ? `${recommendation.name} is still reachable using this exact live trip and the walking safety buffer.`
          : `${recommendation.name} is the earliest downstream stop currently reachable for this exact live trip.`;

  return {
    ...base,
    status: 'ready',
    informationStatus:
      'Verified live journey',
    method:
      'canonical_trip_forecast',
    currentStop,
    recommendation,
    bestBackup,
    alternatives,
    note,
  };
}

function chooseRecommendation(
  estimates: CatchabilityStopEstimate[],
  currentStop: CatchabilityStopEstimate | null,
): CatchabilityStopEstimate | null {
  if (currentStop?.catchable) return currentStop;

  const catchable =
    estimates.filter(
      (estimate) =>
        estimate.catchable,
    );

  return catchable.find(
    (estimate) =>
      estimate.catchMarginMinutes >=
      PREFERRED_CATCH_MARGIN_MINUTES,
  ) ?? catchable[0] ?? null;
}

function chooseBestBackup(
  estimates: CatchabilityStopEstimate[],
  recommendation: CatchabilityStopEstimate,
  currentStop: CatchabilityStopEstimate | null,
): CatchabilityStopEstimate | null {
  if (
    !currentStop ||
    recommendation.placeId !==
      currentStop.placeId
  ) {
    return null;
  }

  const preferredMargin =
    Math.max(
      PREFERRED_CATCH_MARGIN_MINUTES,
      recommendation.catchMarginMinutes +
        BACKUP_MARGIN_ADVANTAGE_MINUTES,
    );

  return estimates.find(
    (estimate) =>
      estimate.routeOrder >
        recommendation.routeOrder &&
      estimate.catchable &&
      estimate.catchMarginMinutes >=
        preferredMargin,
  ) ?? null;
}

function baseResult(
  journey: LiveJourneyState,
  now: Date,
): CatchabilityResult {
  return {
    status: 'unavailable',
    informationStatus: 'Unavailable',
    method: null,
    generatedAt: now.toISOString(),
    journeyId: journey.journeyId,
    vehicle: {
      vehicleKey:
        journey.identity.vehicleKey,
      vehicleRef:
        journey.identity.vehicleRef,
      operatorRef:
        journey.identity.operatorRef,
      lineRef:
        journey.identity.lineRef,
      destinationName:
        journey.observation.destinationName ?? '',
      ageSeconds:
        journey.observation.ageSeconds,
    },
    routeEvidence: {
      gtfsRouteId:
        journey.identity.routeId,
      patternId:
        journey.identity.patternId,
      tripId:
        journey.identity.tripId,
      serviceDate:
        journey.identity.serviceDate,
      plausiblePatternCount: 1,
      distanceFromPatternM:
        journey.progress.distanceFromPatternM,
      confidence: 'high',
    },
    currentStop: null,
    recommendation: null,
    bestBackup: null,
    alternatives: [],
    note: '',
  };
}

function unavailable(
  base: CatchabilityResult,
  note: string,
): CatchabilityResult {
  return {
    ...base,
    note,
  };
}
