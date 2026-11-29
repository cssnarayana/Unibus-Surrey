import type { CatchabilityResult, CatchabilityStopEstimate, CatchabilityUserInput } from '@/lib/unibus/catchability';
import type { LiveJourneyState, TrustedDeparture } from '@/lib/unibus/liveEta';
import { loadStopPlaces, loadTimetable } from '@/lib/unibus/runtime';
import { PREFERRED_CATCH_MARGIN_MINUTES } from '@/lib/unibus/mobilityPolicy';
import { leaveByEpoch } from '@/lib/passenger/leaveTime';

const VEHICLE_MAX_AGE_MS = 90_000;
const PRESENTATION_MAX_AGE_MS = 20_000;

export type BusArrival = {
  atco: string; placeId: string; name: string; routeOrder: number;
  estimatedAt: string; estimatedArrivalTime: string; method: string;
};

function sameTrip(row: TrustedDeparture, journey: LiveJourneyState) {
  return row.informationStatus === 'Estimated' && row.liveEvidence?.confidence === 'high' &&
    row.liveEvidence.journeyId === journey.journeyId && row.liveEvidence.vehicleKey === journey.identity.vehicleKey &&
    row.liveEvidence.recordedAt === journey.observation.recordedAt &&
    row.patternId === journey.identity.patternId && row.tripId === journey.identity.tripId &&
    row.serviceDate === journey.identity.serviceDate && row.routeId === journey.identity.routeId &&
    row.operatorRef === journey.identity.operatorRef;
}

/** Public transit ETA only: no passenger coordinates and no walking/boarding decision. */
export async function busArrivals(journey: LiveJourneyState, now: number): Promise<BusArrival[]> {
  const observed = Date.parse(journey.observation.recordedAt);
  if (journey.status !== 'matched' || journey.evidence.confidence !== 'high' ||
      !Number.isFinite(now) || !Number.isFinite(observed) || observed > now || now - observed > VEHICLE_MAX_AGE_MS ||
      !Number.isInteger(journey.progress.segmentIndex)) return [];
  const [places, timetable] = await Promise.all([loadStopPlaces(), loadTimetable()]);
  const pattern = timetable.patterns[journey.identity.patternId];
  const trip = pattern?.trips.find(item => item.tripId === journey.identity.tripId);
  if (!trip || pattern.routeId !== journey.identity.routeId || pattern.operatorRef !== journey.identity.operatorRef) return [];
  const members = new Map(places.places.flatMap(place => place.members.map(member =>
    [member.atco, { placeId: place.placeId, name: place.name }] as const)));
  const counts = new Map<number, number>();
  for (const row of journey.departures) counts.set(row.stopIndex, (counts.get(row.stopIndex) ?? 0) + 1);
  const arrivals: BusArrival[] = [];
  for (const row of [...journey.departures].sort((a, b) => a.stopIndex - b.stopIndex)) {
    const stop = trip.stops[row.stopIndex], member = members.get(row.atco);
    const estimated = Date.parse(row.estimatedAt ?? '');
    if (!stop || !member || counts.get(row.stopIndex) !== 1 || row.stopIndex <= journey.progress.segmentIndex ||
        row.atco !== stop.atco || (stop.pickupType !== null && stop.pickupType !== 0) || !sameTrip(row, journey) ||
        !Number.isFinite(estimated) || estimated < now || !row.estimatedDepartureTime) continue;
    if (arrivals.length && estimated < Date.parse(arrivals[arrivals.length - 1].estimatedAt)) return [];
    arrivals.push({ ...member, atco: row.atco, routeOrder: row.stopIndex, estimatedAt: row.estimatedAt!,
      estimatedArrivalTime: row.estimatedDepartureTime, method: row.liveEvidence!.method });
  }
  return arrivals;
}

export type TimedCatchStop = CatchabilityStopEstimate & { estimatedAt: string | null; leaveByAt: string | null };
export type TimedCatchResult = Omit<CatchabilityResult, 'currentStop' | 'recommendation' | 'bestBackup' | 'alternatives'> & {
  expiresAt: string; walkingMethod: 'distance_estimate';
  currentStop: TimedCatchStop | null; recommendation: TimedCatchStop | null;
  bestBackup: TimedCatchStop | null; alternatives: TimedCatchStop[];
};

/** Presentation refinement only: a protected-engine rejection can never become a positive. */
export async function addCatchDeadlines(result: CatchabilityResult, journey: LiveJourneyState, user: CatchabilityUserInput, now = Date.now()): Promise<TimedCatchResult> {
  const arrivals = await busArrivals(journey, now);
  const passengerAge = now - Date.parse(user.recordedAt);
  const eligible = result.status === 'ready' && result.journeyId === journey.journeyId &&
    result.vehicle.vehicleKey === journey.identity.vehicleKey && Number.isFinite(passengerAge) && passengerAge >= 0 && passengerAge <= 30_000 &&
    Number.isFinite(user.accuracyM) && user.accuracyM >= 0 && user.accuracyM <= 100;
  const expiry = Math.min(now + PRESENTATION_MAX_AGE_MS, Date.parse(user.recordedAt) + 30_000,
    Date.parse(journey.observation.recordedAt) + VEHICLE_MAX_AGE_MS);
  const map = (stop: CatchabilityStopEstimate | null): TimedCatchStop | null => {
    if (!stop) return null;
    const arrival = arrivals.find(row => row.atco === stop.atco && row.routeOrder === stop.routeOrder && row.placeId === stop.placeId);
    const deadline = leaveByEpoch(arrival?.estimatedAt ?? null, stop.walkMinutes, stop.safetyBufferMinutes);
    return { ...stop, estimatedAt: arrival?.estimatedAt ?? null, leaveByAt: Number.isFinite(deadline) ? new Date(deadline).toISOString() : null,
      busEtaMinutes: arrival ? Math.max(0, Math.ceil((Date.parse(arrival.estimatedAt) - now) / 60_000)) : stop.busEtaMinutes,
      catchable: eligible && stop.catchable && Number.isFinite(expiry) && expiry > now && deadline >= now };
  };
  const currentStop = map(result.currentStop), original = map(result.recommendation), backup = map(result.bestBackup);
  const alternatives = result.alternatives.map(stop => map(stop)!);
  const candidates = [currentStop, original, backup, ...alternatives].filter((stop): stop is TimedCatchStop => !!stop?.catchable)
    .filter((stop, index, all) => all.findIndex(item => item.placeId === stop.placeId) === index).sort((a, b) => a.routeOrder - b.routeOrder);
  const recommendation = original?.catchable ? original : candidates.find(stop =>
    (Date.parse(stop.estimatedAt!) - now) / 60_000 - stop.walkMinutes - stop.safetyBufferMinutes >= PREFERRED_CATCH_MARGIN_MINUTES) ?? candidates[0] ?? null;
  return { ...result, generatedAt: new Date(now).toISOString(), expiresAt: new Date(Number.isFinite(expiry) ? expiry : now).toISOString(),
    walkingMethod: 'distance_estimate', currentStop, recommendation,
    bestBackup: backup?.catchable && backup.placeId !== recommendation?.placeId ? backup : null,
    alternatives: alternatives.filter(stop => stop.catchable && stop.placeId !== recommendation?.placeId && stop.placeId !== backup?.placeId),
    note: !recommendation && result.status === 'ready' ? 'No stop in the current check has enough time remaining. Check the next departures.' : result.note };
}
