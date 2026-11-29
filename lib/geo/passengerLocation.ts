export interface PassengerLocation {
  lat: number;
  lng: number;
  accuracyM: number;
  recordedAt: string;
}

// General discovery is bounded to a neighbourhood, never boarding/catch authority.
export const GENERAL_LOCATION_MAX_ACCURACY_M = 250;
export const GENERAL_LOCATION_MAX_AGE_MS = 60_000;
// UI eligibility mirrors (does not replace) the unchanged server Catch-It policy.
export const CATCH_LOCATION_MAX_ACCURACY_M = 100;
export const CATCH_LOCATION_MAX_AGE_MS = 30_000;
export type LocationStatus = 'locating' | 'available' | 'approximate' | 'denied' | 'timeout' | 'unavailable' | 'expired' | 'invalid' | 'inaccurate';
export interface PassengerLocationState {
  status: LocationStatus;
  location: PassengerLocation | null;
  catchEligible: boolean;
  // Retained for browsing only. Never pass this as fresh safety evidence.
  lastKnown?: PassengerLocation | null;
}
export function browsingLocation(state: PassengerLocationState): PassengerLocation | null {
  return state.status === 'denied' ? null : state.location ?? state.lastKnown ?? null;
}
export const INITIAL_LOCATION_STATE: PassengerLocationState = { status: 'locating', location: null, catchEligible: false };
export function locationKey(location: PassengerLocation | null): string {
  return location ? [location.lat, location.lng, location.accuracyM, location.recordedAt].join('|') : '';
}
export function assessPassengerLocation(location: PassengerLocation, nowMs = Date.now()): PassengerLocationState {
  const age = nowMs - Date.parse(location.recordedAt);
  const invalid = ![location.lat, location.lng, location.accuracyM, age].every(Number.isFinite)
    || Math.abs(location.lat) > 90 || Math.abs(location.lng) > 180 || location.accuracyM < 0 || age < 0;
  const status: LocationStatus = invalid ? 'invalid'
    : age > GENERAL_LOCATION_MAX_AGE_MS ? 'expired'
    : location.accuracyM > GENERAL_LOCATION_MAX_ACCURACY_M ? 'inaccurate'
    : location.accuracyM > CATCH_LOCATION_MAX_ACCURACY_M ? 'approximate' : 'available';
  const usable = status === 'available' || status === 'approximate';
  return {
    status, location: usable ? location : null,
    catchEligible: usable && location.accuracyM <= CATCH_LOCATION_MAX_ACCURACY_M && age <= CATCH_LOCATION_MAX_AGE_MS,
  };
}
export function locationFeedback(state: PassengerLocationState): { title: string; detail: string } {
  const labels: Record<LocationStatus, { title: string; detail: string }> = {
    locating: { title: 'Finding location', detail: 'Waiting for your device. You can browse buses and timetables meanwhile.' },
    available: { title: 'Location available', detail: state.catchEligible ? 'Your device location is updating.' : 'Refreshing your location before checking whether you can catch a bus.' },
    approximate: { title: 'Approximate location', detail: 'Browse nearby stops and timetables. Catching a bus needs a more precise fix.' },
    denied: { title: 'Location permission denied', detail: 'Location access was denied or revoked. Check browser/device permission, then retry.' },
    timeout: { title: 'Location request timed out', detail: 'Still trying to locate you. Buses and timetables remain available.' },
    unavailable: { title: 'Location provider unavailable', detail: 'The browser or device could not provide a position. Vehicle updates remain available.' },
    expired: { title: state.lastKnown ? 'Last known location' : 'Location expired', detail: 'Refreshing your position. Timetables can still use the last known area; catch decisions need a fresh fix.' },
    invalid: { title: 'Invalid location received', detail: 'The device returned invalid coordinates, accuracy or a future timestamp. This fix is not used.' },
    inaccurate: { title: 'Location accuracy insufficient', detail: 'The reported uncertainty exceeds 250 m. UniBus is withholding local suggestions; retry for a better fix.' },
  };
  return labels[state.status];
}
