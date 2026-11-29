'use client';

import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type { SelectedLiveVehicle } from '@/components/BusMap';
import { fetchWithDeadline } from '@/lib/clientFetch';
import { browsingLocation, locationFeedback, type PassengerLocationState } from '@/lib/geo/passengerLocation';
import { distanceMeters } from '@/lib/geo/geometry';
import { leaveTime, selectedVehicleArrival, tightenLeaveTime, type ArrivalRow } from '@/lib/passenger/leaveTime';
import { formatLondonClock } from '@/lib/time/london';
import type { TimedCatchResult } from '@/lib/passenger/busArrival';

type CatchabilityResponse = Partial<TimedCatchResult> & { status: 'ready' | 'unavailable' };
type Clock = { wall: number; mono: number };
type Anchor = { server: number; received: Clock };
type CatchabilityState = { key: string; loading: boolean; response: CatchabilityResponse | null; anchor?: Anchor };
type ArrivalState = { key: string; rows: ArrivalRow[]; anchor: Anchor; failed: boolean };
type TimetableStop = { stopId: string; name: string; lat?: number; lon?: number };
const REFRESH_MS = 15_000, REQUEST_TIMEOUT_MS = 10_000;
const readClock = (): Clock => ({ wall: Date.now(), mono: performance.now() });
// The full request duration is added conservatively. Wall-clock rollback cannot extend a decision.
const anchoredNow = (anchor: Anchor | undefined, clock: Clock) => anchor ? anchor.server +
  Math.max(0, clock.mono - anchor.received.mono, clock.wall - anchor.received.wall) : NaN;

export default function CatchabilityCard({
  locationState, vehicle, userLat, userLng, accuracyM, locationRecordedAt, currentStopAtco, timetableStop,
}: {
  locationState: PassengerLocationState; vehicle: SelectedLiveVehicle | null;
  userLat: number | null; userLng: number | null; accuracyM: number | null;
  locationRecordedAt: string | null; currentStopAtco: string | null; timetableStop: TimetableStop | null;
}) {
  const [state, setState] = useState<CatchabilityState>({ key: '', loading: false, response: null });
  const [arrivals, setArrivals] = useState<ArrivalState | null>(null);
  const [clock, setClock] = useState<Clock>(readClock);
  const vehicleKey = vehicle?.vehicleKey ?? '';
  const stopId = timetableStop?.stopId ?? '';
  const operatorRef = vehicle?.operatorRef ?? '', lineRef = vehicle?.lineRef ?? '';
  const arrivalKey = vehicleKey && stopId ? `${vehicleKey}|${stopId}|${operatorRef}|${lineRef}` : '';
  const requestKey = useMemo(() => locationState.catchEligible && vehicleKey && userLat !== null && userLng !== null
    ? `${vehicleKey}|${userLat.toFixed(5)}|${userLng.toFixed(5)}|${currentStopAtco ?? ''}|${accuracyM}|${locationRecordedAt}`
    : '', [vehicleKey, userLat, userLng, currentStopAtco, accuracyM, locationRecordedAt, locationState.catchEligible]);

  useEffect(() => {
    if (!vehicleKey) return;
    const tick = () => setClock(readClock());
    const timer = window.setInterval(tick, 1_000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [vehicleKey]);

  useEffect(() => {
    if (!arrivalKey) return;
    const controller = new AbortController();
    let inFlight = false;
    async function refresh() {
      if (inFlight || controller.signal.aborted) return;
      inFlight = true;
      const start = performance.now();
      try {
        const params = new URLSearchParams({ stop: stopId, limit: '24', operatorRef, lineRef });
        const response = await fetchWithDeadline(`/api/eta?${params}`, { cache: 'no-store', signal: controller.signal }, REQUEST_TIMEOUT_MS);
        if (!response.ok) throw new Error('Arrival unavailable');
        const body = await response.json();
        if (!Array.isArray(body.departures) || !Number.isFinite(Date.parse(body.updatedAt))) throw new Error('Arrival unavailable');
        const anchor = { server: Date.parse(body.updatedAt) + performance.now() - start, received: readClock() };
        if (!controller.signal.aborted) setArrivals({ key: arrivalKey, rows: body.departures, anchor, failed: false });
      } catch {
        if (!controller.signal.aborted) setArrivals({ key: arrivalKey, rows: [], anchor: { server: NaN, received: readClock() }, failed: true });
      } finally { inFlight = false; }
    }
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, REFRESH_MS);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [arrivalKey, stopId, operatorRef, lineRef]);

  useEffect(() => {
    if (!requestKey || userLat === null || userLng === null) return;
    const controller = new AbortController();
    let inFlight = false;
    async function refresh() {
      if (inFlight || controller.signal.aborted) return;
      inFlight = true;
      const start = performance.now();
      setState(previous => ({ ...previous, key: requestKey, loading: previous.response === null || previous.key !== requestKey,
        response: previous.key === requestKey ? previous.response : null }));
      try {
        const response = await fetchWithDeadline('/api/catchability', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', signal: controller.signal,
          body: JSON.stringify({ journey: { vehicleKey }, user: { lat: userLat, lng: userLng, accuracyM, recordedAt: locationRecordedAt, currentStopAtco } }),
        }, REQUEST_TIMEOUT_MS);
        if (!response.ok) throw new Error('Bus check unavailable');
        const data = await response.json() as CatchabilityResponse;
        const anchor = { server: Date.parse(data.generatedAt ?? '') + performance.now() - start, received: readClock() };
        if (!controller.signal.aborted) setState({ key: requestKey, loading: false, response: data, anchor });
      } catch {
        if (!controller.signal.aborted) setState({ key: requestKey, loading: false, response: { status: 'unavailable', note: 'The bus check could not refresh. Try again shortly.' } });
      } finally { inFlight = false; }
    }
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, REFRESH_MS);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [vehicleKey, userLat, userLng, currentStopAtco, requestKey, accuracyM, locationRecordedAt]);

  if (!vehicle) return <section style={styles.card}>
    <div style={styles.kicker}>Catch this bus</div><strong style={styles.title}>Can you still catch that bus?</strong>
    <p style={styles.muted}>Select a bus to check where you can reach it on foot.</p>
  </section>;

  const currentArrivals = arrivals?.key === arrivalKey ? arrivals : null;
  const arrivalNow = anchoredNow(currentArrivals?.anchor, clock);
  const selectedArrival = currentArrivals && !currentArrivals.failed && arrivalNow - currentArrivals.anchor.server < 20_000
    ? selectedVehicleArrival(currentArrivals.rows, vehicleKey, arrivalNow) : null;
  const location = browsingLocation(locationState);
  const distance = location && Number.isFinite(timetableStop?.lat) && Number.isFinite(timetableStop?.lon)
    ? Math.round(distanceMeters({ lat: location.lat, lon: location.lng }, { lat: timetableStop!.lat!, lon: timetableStop!.lon! })) : null;
  const safetyEligible = locationState.catchEligible && userLat !== null && userLng !== null;
  const response = safetyEligible && state.key === requestKey ? state.response : null;
  const now = anchoredNow(state.anchor, clock);
  const expiry = response?.expiresAt ?? null;
  const fresh = Number.isFinite(now) && now < Date.parse(expiry ?? '');
  const loading = safetyEligible && (state.key !== requestKey || state.loading);
  const original = response?.recommendation ?? null;
  const candidates = [original, response?.bestBackup, ...(response?.alternatives ?? [])]
    .map(stop => stop && selectedArrival?.atco === stop.atco && selectedArrival.liveEvidence?.journeyId === response?.journeyId
      ? tightenLeaveTime(stop, selectedArrival.estimatedAt) : stop)
    .filter(stop => !!stop && leaveTime(stop, now, expiry));
  const recommendation = fresh ? candidates[0] ?? null : null;
  const departure = recommendation ? leaveTime(recommendation, now, expiry) : null;
  const currentStop = fresh ? response?.currentStop ?? null : null;
  const backups = candidates.filter(stop => stop && stop.placeId !== recommendation?.placeId);
  const sharedArrival = recommendation && selectedArrival?.atco === recommendation.atco && selectedArrival.liveEvidence?.journeyId === response?.journeyId;
  const displayArrival = sharedArrival ? recommendation.estimatedAt : selectedArrival?.estimatedAt;
  const busMinutes = displayArrival ? Math.max(0, Math.ceil((Date.parse(displayArrival) - (sharedArrival ? now : arrivalNow)) / 60_000)) : null;

  return (
    <section style={styles.card} aria-label="Catch this bus">
      <div style={styles.kicker}>Catch this bus</div>
      <div style={styles.infoBox}>
        <strong style={styles.title}>{timetableStop ? `Bus arrival at ${timetableStop.name}` : 'Choose a stop to see this bus’s arrival'}</strong>
        {selectedArrival ? <><strong style={styles.stopName}>{busMinutes === 0 ? 'Due now' : `About ${busMinutes} min`}</strong>
          <span>Estimated {formatLondonClock(new Date(displayArrival!))}</span></> : timetableStop &&
          <span style={styles.muted}>{currentArrivals ? 'No current arrival estimate for this bus at this stop. Check the timetable below.' : 'Checking this bus’s arrival…'}</span>}
        {distance !== null && <span data-testid="selected-stop-distance">About {distance} m {locationState.location ? 'from you' : 'from your last known location'} · straight-line distance</span>}
      </div>

      {!safetyEligible ? <>
        <strong style={styles.title}>{locationState.status === 'approximate' ? 'Waiting for a more precise location' : locationState.status === 'expired' || locationState.status === 'available' ? 'Refreshing your location' : locationFeedback(locationState).title}</strong>
        <p style={styles.muted}>{locationState.location ? `Your device reports ±${Math.ceil(locationState.location.accuracyM)} m. ` : ''}Bus arrivals and timetables do not need precise GPS.</p>
        <details style={styles.trustText}><summary>Why is the bus check waiting?</summary>A catch decision needs a location within 100 m and no more than 30 seconds old, plus a verified live trip. UniBus keeps requesting fresh location.</details>
      </> : <>
        {loading && !response && <p style={styles.muted}>Comparing the bus arrival with your walking time…</p>}
        {!loading && response?.status === 'unavailable' && <div style={styles.infoBox}>
          <strong>Waiting for a live trip match</strong><span style={styles.muted}>Check the timetable below while this bus is being matched.</span>
          <details style={styles.trustText}><summary>Details</summary>{response.note}</details>
        </div>}
        {response?.status === 'ready' && !fresh && <p style={styles.muted}>Updating your leave time…</p>}
        {response?.status === 'ready' && fresh && recommendation && departure && <>
          {currentStop && (!currentStop.catchable || !leaveTime(currentStop, now, expiry)) && !recommendation.isCurrentStop && <div style={styles.warningBox}>
            <strong>You may not reach {currentStop.name} in time</strong>
            <span>{currentStop.estimatedAt ? `Bus ~${Math.max(0, Math.ceil((Date.parse(currentStop.estimatedAt) - now) / 60_000))} min · ` : ''}you ~{currentStop.walkMinutes} min walk + {currentStop.safetyBufferMinutes} min buffer</span>
          </div>}
          <div style={styles.recommendation}>
            <span style={styles.recommendationLabel}>{recommendation.isCurrentStop ? 'Catch it here' : 'Try this stop instead'}</span>
            <strong style={styles.stopName}>{recommendation.name}</strong>
            <strong style={styles.leaveNow}>{departure.kind === 'wait' ? `Leave in about ${departure.minutes} min` : 'Leave now'}</strong>
            <div style={styles.metrics}>
              <Metric label="Bus" value={`~${Math.max(0, Math.ceil((Date.parse(recommendation.estimatedAt!) - now) / 60_000))} min`} />
              <Metric label="Walk estimate" value={`~${recommendation.walkMinutes} min`} />
              <Metric label="Buffer" value={`${recommendation.safetyBufferMinutes} min`} />
            </div>
            <span style={styles.arrival}>Bus due around {formatLondonClock(new Date(recommendation.estimatedAt!))} · estimated walking distance {recommendation.walkDistanceM} m</span>
          </div>
          {backups.slice(0, 2).map(stop => stop && <div key={stop.placeId} style={styles.backupBox}>
            <span style={styles.backupLabel}>Another stop for this bus</span>
            <strong style={styles.backupName}>{stop.name}</strong>
            <span style={styles.backupMeta}>Estimated walking distance {stop.walkDistanceM} m · ~{stop.walkMinutes} min walk · bus around {stop.estimatedArrivalTime}</span>
          </div>)}
          <details style={styles.trustText}><summary>How this is calculated</summary>Leave time uses the live arrival, estimated walking time, the buffer and the existing 1-minute catch margin. Walking distance is an allowance based on straight-line distance and location uncertainty, not a measured pedestrian route. Allow time to cross roads safely.</details>
        </>}
        {response?.status === 'ready' && fresh && !recommendation && <div style={styles.infoBox}>
          <strong>No stop in this check has enough time remaining</strong><span style={styles.muted}>Check the next departures below.</span>
        </div>}
      </>}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div style={styles.metric}><span style={styles.metricLabel}>{label}</span><strong style={styles.metricValue}>{value}</strong></div>;
}

const styles: Record<string, CSSProperties> = {
  card: { borderRadius: 22, border: '1px solid rgba(255,255,255,.08)', background: '#111915', padding: 16, display: 'grid', gap: 12 },
  header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  kicker: { color: '#22C97A', fontSize: 10, fontWeight: 900, letterSpacing: '.14em', textTransform: 'uppercase' },
  title: { display: 'block', marginTop: 3, color: '#F5F7F5', fontSize: 16, lineHeight: 1.25 },
  livePill: { borderRadius: 999, background: 'rgba(34,201,122,.13)', color: '#54E39B', padding: '5px 8px', fontSize: 9, fontWeight: 900, whiteSpace: 'nowrap' },
  muted: { color: '#9CA79F', fontSize: 12, lineHeight: 1.5, margin: 0 },
  infoBox: { borderRadius: 15, background: 'rgba(255,255,255,.035)', padding: 13, display: 'grid', gap: 5, color: '#F3F5F3', fontSize: 12 },
  warningBox: { borderRadius: 15, border: '1px solid rgba(242,140,40,.26)', background: 'rgba(242,140,40,.08)', padding: 12, display: 'grid', gap: 4, color: '#FFD0A0', fontSize: 11 },
  recommendation: { borderRadius: 18, border: '1px solid rgba(34,201,122,.28)', background: 'rgba(34,201,122,.07)', padding: 14, display: 'grid', gap: 8 },
  recommendationLabel: { color: '#54E39B', fontSize: 9, fontWeight: 900, letterSpacing: '.12em' },
  stopName: { color: '#F7F9F7', fontSize: 20, lineHeight: 1.15 },
  leaveNow: { color: '#FFD36B', fontSize: 13, fontWeight: 900 },
  metrics: { display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 8, marginTop: 2 },
  metric: { borderRadius: 12, background: 'rgba(0,0,0,.18)', padding: '9px 8px', display: 'grid', gap: 2 },
  metricLabel: { color: '#8E9A92', fontSize: 9, fontWeight: 800, textTransform: 'uppercase' },
  metricValue: { color: '#F1F4F2', fontSize: 12 },
  arrival: { color: '#B9C2BC', fontSize: 10, lineHeight: 1.4 },
  backupBox: { borderRadius: 15, border: '1px solid rgba(255,211,107,.22)', background: 'rgba(255,211,107,.055)', padding: 12, display: 'grid', gap: 4 },
  backupLabel: { color: '#FFD36B', fontSize: 9, fontWeight: 900, letterSpacing: '.1em' },
  backupName: { color: '#F7F9F7', fontSize: 14 },
  backupMeta: { color: '#B9C2BC', fontSize: 10, lineHeight: 1.45 },
  alternatives: { display: 'grid', gap: 6 },
  smallLabel: { color: '#8E9A92', fontSize: 9, fontWeight: 900, textTransform: 'uppercase', letterSpacing: '.08em' },
  alternativeRow: { display: 'flex', justifyContent: 'space-between', gap: 10, color: '#C8D0CB', fontSize: 10, borderTop: '1px solid rgba(255,255,255,.05)', paddingTop: 7 },
  trustText: { color: '#77827B', fontSize: 9, lineHeight: 1.5, margin: 0 },
};
