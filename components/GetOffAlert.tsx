'use client';

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { fetchWithDeadline } from '@/lib/clientFetch';
import { evaluateRideReminder, type RideReminderStop } from '@/lib/unibus/rideReminder';

type AlertStop = {
  placeId: string;
  atco: string;
  name: string;
  lat: number;
  lon: number;
};

type AlertSetupResponse = {
  status: 'ready' | 'unavailable';
  stops?: RideReminderStop[];
  target?: AlertStop;
  previousStops?: AlertStop[];
  error?: string;
  note?: string;
};

type AlertPhase = 'idle' | 'arming' | 'armed' | 'prepare' | 'next' | 'arriving' | 'error';

const REQUEST_TIMEOUT_MS = 4_000;

export default function GetOffAlert({
  patternId,
  tripId,
  serviceDate,
  boardAtco,
  alightAtco,
  boardIndex,
  alightIndex,
  alightName,
  routeLabel,
  operatorName,
}: {
  patternId: string;
  tripId: string;
  serviceDate: string;
  boardAtco: string;
  alightAtco: string;
  boardIndex: number;
  alightIndex: number;
  alightName: string;
  routeLabel: string;
  operatorName: string;
}) {
  const [phase, setPhase] = useState<AlertPhase>('idle');
  const [isArmed, setIsArmed] = useState(false);
  const [distanceM, setDistanceM] = useState<number | null>(null);
  const [accuracyM, setAccuracyM] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const setupRef = useRef<AlertSetupResponse | null>(null);
  const prepareFiredRef = useRef(false);
  const nextFiredRef = useRef(false);
  const arrivingFiredRef = useRef(false);
  const progressRef = useRef<number | null>(null);
  const consistentFixesRef = useRef(0);
  const lastFixRef = useRef<number | null>(null);
  const attemptRef = useRef(0);
  const requestRef = useRef<AbortController | null>(null);
  const fixExpiryRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    attemptRef.current += 1;
    requestRef.current?.abort();
    if (fixExpiryRef.current !== null) clearTimeout(fixExpiryRef.current);
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
  }, []);

  useEffect(() => {
    const recheck = () => {
      if (watchIdRef.current === null) return;
      consistentFixesRef.current = 0;
      setPhase('armed');
      setDistanceM(null);
      setAccuracyM(null);
      if (fixExpiryRef.current !== null) clearTimeout(fixExpiryRef.current);
      setMessage(document.visibilityState === 'visible'
        ? 'UniBus resumed. Waiting for fresh location before showing another reminder.'
        : 'UniBus is in the background. Reminders are paused; keep checking the bus display.');
    };
    document.addEventListener('visibilitychange', recheck);
    return () => document.removeEventListener('visibilitychange', recheck);
  }, []);

  async function arm() {
    if (phase === 'arming') return;
    if (watchIdRef.current !== null) {
      disarm();
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setPhase('error');
      setMessage('Live location is not available on this device.');
      return;
    }

    setPhase('arming');
    setMessage(null);
    const attempt = ++attemptRef.current;
    const controller = new AbortController();
    requestRef.current = controller;

    try {
      const params = new URLSearchParams({
        patternId,
        tripId,
        serviceDate,
        boardAtco,
        alightAtco,
        boardIndex: String(boardIndex),
        alightIndex: String(alightIndex),
      });
      const response = await fetchWithDeadline(
        `/api/get-off-alert?${params.toString()}`,
        { cache: 'no-store', signal: controller.signal },
        REQUEST_TIMEOUT_MS,
      );
      const setup = await response.json() as AlertSetupResponse;
      if (attempt !== attemptRef.current) return;
      if (!response.ok || setup.status !== 'ready' || !setup.target) {
        setPhase('error');
        setMessage(setup.error || 'UniBus could not prove the route sequence for this alert.');
        return;
      }

      setupRef.current = setup;
      prepareFiredRef.current = false;
      nextFiredRef.current = false;
      arrivingFiredRef.current = false;
      progressRef.current = null;
      consistentFixesRef.current = 0;
      lastFixRef.current = null;

      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        try {
          await Notification.requestPermission();
        } catch {
          // On-screen alerts still work when notification permission cannot be requested.
        }
      }

      if (attempt !== attemptRef.current) return;
      const id = navigator.geolocation.watchPosition(
        (position) => { if (attempt === attemptRef.current) handlePosition(position, setup); },
        (error) => {
          if (attempt !== attemptRef.current) return;
          disarm();
          setPhase('error');
          setMessage(error.code === 1 ? 'Location permission is needed for ride alerts.' : 'Live location was lost. Try arming the alert again.');
        },
        { enableHighAccuracy: true, maximumAge: 4_000, timeout: 15_000 },
      );

      watchIdRef.current = id;
      setIsArmed(true);
      setPhase('armed');
      setMessage(`Ride alert armed for ${alightName}.`);
    } catch {
      if (attempt !== attemptRef.current) return;
      setPhase('error');
      setMessage('Get-off alert setup is unavailable right now.');
    }
  }

  function disarm() {
    attemptRef.current += 1;
    requestRef.current?.abort();
    if (fixExpiryRef.current !== null) clearTimeout(fixExpiryRef.current);
    fixExpiryRef.current = null;
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    watchIdRef.current = null;
    setIsArmed(false);
    setupRef.current = null;
    prepareFiredRef.current = false;
    nextFiredRef.current = false;
    arrivingFiredRef.current = false;
    setDistanceM(null);
    setAccuracyM(null);
    setMessage(null);
    setPhase('idle');
  }

  function handlePosition(position: GeolocationPosition, setup: AlertSetupResponse) {
    if (document.visibilityState !== 'visible') { consistentFixesRef.current = 0; return; }
    if (!setup.stops || position.timestamp === lastFixRef.current) return;
    lastFixRef.current = position.timestamp;
    if (fixExpiryRef.current !== null) clearTimeout(fixExpiryRef.current);
    const result = evaluateRideReminder(setup.stops, {
      lat: position.coords.latitude, lng: position.coords.longitude,
      accuracyM: position.coords.accuracy, recordedAt: Number.isFinite(new Date(position.timestamp).getTime()) ? new Date(position.timestamp).toISOString() : '',
    }, progressRef.current);
    if (result.status === 'uncertain') {
      consistentFixesRef.current = 0;
      setPhase('armed');
      setDistanceM(null);
      setAccuracyM(null);
      setMessage('Location or route progress is uncertain. Check the bus display; UniBus is withholding the reminder.');
      return;
    }
    const attempt = attemptRef.current;
    fixExpiryRef.current = setTimeout(() => {
      if (attempt !== attemptRef.current) return;
      consistentFixesRef.current = 0;
      setPhase('armed');
      setDistanceM(null);
      setAccuracyM(null);
      setMessage('Location expired. Waiting for fresh fixes; check the bus display.');
    }, Math.max(1, 15_001 - (Date.now() - position.timestamp)));
    setAccuracyM(Math.round(position.coords.accuracy));
    progressRef.current = result.progress;
    consistentFixesRef.current += 1;
    setDistanceM(Math.round(result.distanceM));
    if (consistentFixesRef.current < 2) {
      setMessage('Checking your progress along this exact ride. Keep UniBus open.');
      return;
    }
    const phases = { prepare: prepareFiredRef, next: nextFiredRef, arriving: arrivingFiredRef };
    if (result.phase === 'armed') {
      setPhase('armed');
      setMessage('Tracking your progress along this exact ride. Keep checking the bus display.');
      return;
    }
    const alreadyFired = phases[result.phase].current;
    phases[result.phase].current = true;
    if (result.phase === 'arriving') { nextFiredRef.current = true; prepareFiredRef.current = true; }
    if (result.phase === 'next') prepareFiredRef.current = true;
    setPhase(result.phase);
    const text = result.phase === 'arriving' ? `${alightName} is approaching. Check the bus display and alight only when the bus stops safely.`
      : result.phase === 'next' ? `Your location is near the final part of the ride to ${alightName}. Check the next-stop display.`
      : `Start getting ready for ${alightName}.`;
    setMessage(text);
    if (!alreadyFired) fireDeviceAlert(`Reminder: ${alightName}`, text, 'unibus-get-off', [180, 90, 180]);
  }



  const activeTone = phase === 'arriving' ? styles.alertNow : phase === 'next' ? styles.alertNext : phase === 'prepare' ? styles.alertPrepare : {};

  return (
    <div style={{ ...styles.card, ...activeTone }}>
      <div style={styles.topRow}>
        <div>
          <span style={styles.kicker}>Get-off alert</span>
          <strong style={styles.title}>{alightName}</strong>
          <span style={styles.route}>{operatorName} · {routeLabel}</span>
        </div>
        <button type="button" onClick={() => { void arm(); }} style={{ ...styles.button, ...(isArmed ? styles.buttonArmed : {}) }}>
          {phase === 'arming' ? 'Arming…' : isArmed ? 'Turn off' : 'I’m on board · start'}
        </button>
      </div>

      {message ? <div style={styles.message}>{message}</div> : <div style={styles.help}>Start only after boarding this bus. UniBus can remind you when your device approaches the selected stop.</div>}

      {isArmed && distanceM !== null && (
        <div style={styles.metrics}>
          <span>{formatDistance(distanceM)} to stop</span>
          {accuracyM !== null && <span>GPS ±{accuracyM} m</span>}
        </div>
      )}

      <div style={styles.trust}>Keep UniBus open and check the bus display.</div>
      <details style={styles.trust}><summary>About this reminder</summary>This location reminder follows the selected trip and stop sequence. It does not confirm which bus you boarded. Background and locked-screen alerts are not guaranteed. Location, sound and vibration depend on device support and permission.</details>
    </div>
  );
}

function fireDeviceAlert(title: string, body: string, tag: string, vibration: number[]) {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(vibration);
    } catch {
      // Vibration is optional.
    }
  }

  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(title, { body, tag });
    } catch {
      // The in-app alert remains visible if a browser blocks notifications.
    }
  }
}

function formatDistance(distanceM: number): string {
  if (distanceM < 1_000) return `${Math.max(0, Math.round(distanceM / 10) * 10)} m`;
  return `${(distanceM / 1_000).toFixed(distanceM < 10_000 ? 1 : 0)} km`;
}

const styles: Record<string, CSSProperties> = {
  card: { marginTop: 10, borderRadius: 14, border: '1px solid rgba(255,255,255,.08)', background: 'rgba(255,255,255,.025)', padding: 11, display: 'grid', gap: 8 },
  alertPrepare: { borderColor: 'rgba(255,211,107,.28)', background: 'rgba(255,211,107,.055)' },
  alertNext: { borderColor: 'rgba(242,140,40,.34)', background: 'rgba(242,140,40,.075)' },
  alertNow: { borderColor: 'rgba(34,201,122,.44)', background: 'rgba(34,201,122,.09)' },
  topRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  kicker: { display: 'block', color: '#54E39B', fontSize: 8, fontWeight: 900, letterSpacing: '.12em', textTransform: 'uppercase' },
  title: { display: 'block', color: '#F4F7F5', fontSize: 13, lineHeight: 1.25, marginTop: 2 },
  route: { display: 'block', color: '#8F9B94', fontSize: 9, marginTop: 2 },
  button: { border: '1px solid rgba(84,227,155,.3)', borderRadius: 999, background: 'rgba(84,227,155,.09)', color: '#75E8AD', padding: '7px 10px', fontSize: 9, fontWeight: 900, cursor: 'pointer', whiteSpace: 'nowrap' },
  buttonArmed: { borderColor: 'rgba(255,255,255,.13)', background: 'rgba(255,255,255,.05)', color: '#BDC7C0' },
  help: { color: '#9DA8A1', fontSize: 10, lineHeight: 1.45 },
  message: { borderRadius: 10, background: 'rgba(0,0,0,.16)', padding: '8px 9px', color: '#DDE5E0', fontSize: 10, lineHeight: 1.45 },
  metrics: { display: 'flex', justifyContent: 'space-between', gap: 10, color: '#AEB8B1', fontSize: 9 },
  trust: { color: '#727E77', fontSize: 8, lineHeight: 1.45 },
};
