import { MIN_CATCH_MARGIN_MINUTES } from '@/lib/unibus/mobilityPolicy';

const MINUTE_MS = 60_000;

export type LeaveTimeStop = {
  catchable: boolean;
  estimatedAt: string | null;
  leaveByAt: string | null;
  walkMinutes: number;
  safetyBufferMinutes: number;
};

function instant(value: string | null): number {
  return value && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
}

/** Preserve the existing minimum catch margin in addition to the walking buffer. */
export function leaveByEpoch(estimatedAt: string | null, walkMinutes: number, safetyBufferMinutes: number): number {
  const arrival = instant(estimatedAt);
  if (!Number.isFinite(arrival) || !Number.isFinite(walkMinutes) || walkMinutes < 0 ||
      !Number.isFinite(safetyBufferMinutes) || safetyBufferMinutes < 2) return NaN;
  return arrival - (walkMinutes + safetyBufferMinutes + MIN_CATCH_MARGIN_MINUTES) * MINUTE_MS;
}

/** Never derive a departure deadline from a rounded ETA or a date-less HH:mm. */
export function leaveTime(stop: LeaveTimeStop, now: number, expiresAt: string | null) {
  const expiry = instant(expiresAt);
  const deadline = instant(stop.leaveByAt);
  const latest = leaveByEpoch(stop.estimatedAt, stop.walkMinutes, stop.safetyBufferMinutes);
  if (!stop.catchable || !Number.isFinite(now) || !Number.isFinite(expiry) || now >= expiry ||
      !Number.isFinite(deadline) || !Number.isFinite(latest) || deadline > latest || now > deadline) return null;
  const minutes = Math.floor((deadline - now) / MINUTE_MS);
  return { kind: minutes > 0 ? 'wait' as const : 'leave_now' as const, minutes, leaveByAt: stop.leaveByAt };
}

/** An independently refreshed ETA may shorten, but must never extend, this checked deadline. */
export function tightenLeaveTime<T extends LeaveTimeStop>(stop: T, estimatedAt: string | null): T {
  if (!(instant(estimatedAt) < instant(stop.estimatedAt))) return stop;
  const deadline = Math.min(instant(stop.leaveByAt), leaveByEpoch(estimatedAt, stop.walkMinutes, stop.safetyBufferMinutes));
  return { ...stop, estimatedAt, leaveByAt: Number.isFinite(deadline) ? new Date(deadline).toISOString() : null };
}

export type ArrivalRow = {
  informationStatus: string; estimatedAt: string | null; estimatedDepartureTime: string | null;
  atco: string; patternId: string; tripId: string; serviceDate: string;
  liveEvidence: { vehicleKey: string; journeyId: string; confidence: string; recordedAt: string } | null;
};

/** Select this vehicle only, never the first departure for another bus on the same route. */
export function selectedVehicleArrival(rows: ArrivalRow[], vehicleKey: string, now: number): ArrivalRow | null {
  if (!Number.isFinite(now)) return null;
  const matching = rows.filter(row => row.informationStatus === 'Estimated' && row.liveEvidence?.confidence === 'high' &&
    row.liveEvidence.vehicleKey === vehicleKey && !!row.liveEvidence.journeyId && !!row.tripId && !!row.patternId && !!row.serviceDate &&
    instant(row.estimatedAt) >= now && !!row.estimatedDepartureTime &&
    now >= instant(row.liveEvidence.recordedAt) && now - instant(row.liveEvidence.recordedAt) <= 90_000);
  // Ambiguous occurrences are not an arrival for one exact selected trip/stop.
  return matching.length === 1 ? matching[0] : null;
}
