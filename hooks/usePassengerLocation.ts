'use client';

import { useEffect, useState } from 'react';
import {
  assessPassengerLocation, CATCH_LOCATION_MAX_AGE_MS, GENERAL_LOCATION_MAX_AGE_MS,
  INITIAL_LOCATION_STATE, type PassengerLocation, type PassengerLocationState,
} from '@/lib/geo/passengerLocation';

export const PRIMARY_LOCATION_OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: 10_000, maximumAge: 5_000 };
export const FALLBACK_LOCATION_OPTIONS: PositionOptions = { enableHighAccuracy: false, timeout: 60_000, maximumAge: 30_000 };
export const REFRESH_LOCATION_OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 };
type LocationProvider = Pick<Geolocation, 'watchPosition' | 'clearWatch' | 'getCurrentPosition'>;
type LocationClock = { now: () => number; set: (callback: () => void, delay: number) => unknown; clear: (id: unknown) => void };
const browserClock: LocationClock = {
  now: () => Date.now(),
  set: (callback, delay) => window.setTimeout(callback, delay),
  clear: id => window.clearTimeout(id as number),
};

// One owner for acquisition, late callbacks and both eligibility/marker expiry.
// The injected provider/clock allow deterministic lifecycle tests without real GPS.
export function startPassengerLocation(
  provider: LocationProvider | undefined,
  publish: (state: PassengerLocationState) => void,
  clock: LocationClock = browserClock,
): () => void {
  let active = true, denied = false, fallbackPending = false;
  let watchId: number | null = null, expiry: unknown = null, refreshTimer: unknown = null;
  let latest: PassengerLocation | null = null;
  let latestTimestamp = -Infinity;
  const clearExpiry = () => { if (expiry !== null) clock.clear(expiry); expiry = null; };
  const clearWatch = () => { if (watchId !== null) provider?.clearWatch(watchId); watchId = null; };
  const unavailable = (status: PassengerLocationState['status']) => {
    latest = null; clearExpiry(); publish({ status, location: null, catchEligible: false });
  };
  const update = () => {
    if (!active || denied || !latest) return;
    clearExpiry();
    const state = assessPassengerLocation(latest, clock.now());
    publish(state);
    if (!state.location) { latest = null; return; }
    const timestamp = Date.parse(latest.recordedAt);
    const boundary = timestamp + (state.catchEligible ? CATCH_LOCATION_MAX_AGE_MS : GENERAL_LOCATION_MAX_AGE_MS) + 1;
    expiry = clock.set(update, Math.max(1, boundary - clock.now()));
  };
  const accept: PositionCallback = position => {
    if (!active || denied) return;
    // Do not let an older, delayed fallback replace a newer observation.
    if (Number.isFinite(position.timestamp) && position.timestamp <= latestTimestamp) return;
    const location: PassengerLocation = {
      lat: position.coords.latitude, lng: position.coords.longitude, accuracyM: position.coords.accuracy,
      recordedAt: Number.isFinite(new Date(position.timestamp).getTime()) ? new Date(position.timestamp).toISOString() : '',
    };
    const state = assessPassengerLocation(location, clock.now());
    if (!state.location) { unavailable(state.status); return; }
    latestTimestamp = position.timestamp; latest = location; update();
  };
  const handleError = (error: Pick<GeolocationPositionError, 'code'>, allowFallback: boolean) => {
    if (!active || denied) return;
    if (error.code === 1) { denied = true; clearWatch(); unavailable('denied'); return; }
    // A delayed fallback error must not erase a newer successful watch fix.
    if (!latest) unavailable(error.code === 3 ? 'timeout' : 'unavailable');
    if (allowFallback && !latest && !fallbackPending && provider) {
      fallbackPending = true;
      try {
        provider.getCurrentPosition(
          position => { fallbackPending = false; accept(position); },
          nextError => { fallbackPending = false; handleError(nextError, false); },
          FALLBACK_LOCATION_OPTIONS,
        );
      } catch { fallbackPending = false; if (!latest) unavailable('unavailable'); }
    }
  };
  const refresh = () => {
    if (!active || denied || !provider) return;
    if (!fallbackPending && clock.now() - latestTimestamp >= 20_000) {
      fallbackPending = true;
      try {
        provider.getCurrentPosition(
          position => { fallbackPending = false; accept(position); },
          error => { fallbackPending = false; handleError(error, true); },
          REFRESH_LOCATION_OPTIONS,
        );
      } catch { fallbackPending = false; handleError({ code: 2 }, true); }
    }
    refreshTimer = clock.set(refresh, 20_000);
  };
  // Subscription notifications are asynchronous, including unsupported devices.
  queueMicrotask(() => {
    if (!active) return;
    publish(INITIAL_LOCATION_STATE);
    if (!provider) { unavailable('unavailable'); return; }
    try { watchId = provider.watchPosition(accept, error => handleError(error, true), PRIMARY_LOCATION_OPTIONS); }
    catch { unavailable('unavailable'); }
    refreshTimer = clock.set(refresh, 20_000);
  });
  return () => { active = false; latest = null; clearExpiry(); clearWatch(); if (refreshTimer !== null) clock.clear(refreshTimer); };
}

export function usePassengerLocation() {
  const [state, setState] = useState<PassengerLocationState>(INITIAL_LOCATION_STATE);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => startPassengerLocation(navigator.geolocation, next => {
    setState(previous => ({ ...next, lastKnown: next.status === 'denied' ? null : next.location ?? previous.lastKnown ?? null }));
  }), [attempt]);
  return { state, retry: () => setAttempt(previous => previous + 1) };
}
