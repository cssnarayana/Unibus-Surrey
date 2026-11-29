'use client';

import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { fetchWithDeadline } from '@/lib/clientFetch';
import { locationFeedback, type PassengerLocationState } from '@/lib/geo/passengerLocation';

interface LiveEvidence {
  method: 'Model C' | 'B1 current-delay persistence';
  confidence: 'high';
  vehicleRef: string;
  ageSeconds: number;
  recordedAt: string;
  model: null | {
    modelId: 'C';
    artifactSha256: string;
    featureCount: 34;
    historyAvailable: boolean;
    historyCount900s: number;
  };
}

interface TrustedDeparture {
  status: 'Scheduled';
  informationStatus: 'Estimated' | 'Scheduled';
  patternId: string;
  tripId: string;
  serviceDate: string;
  travelDate: string;
  departureTime: string;
  scheduledDepartureTime: string;
  estimatedDepartureTime: string | null;
  estimatedAt: string | null;
  minutesUntil: number | null;
  atco: string;
  routeId: string;
  routeShortName: string;
  operatorRef: string;
  operatorName: string;
  headsign: string;
  delaySeconds: number | null;
  liveEvidence: LiveEvidence | null;
}

interface EtaResponse {
  status?: string;
  informationStatus?: 'Estimated' | 'Scheduled' | 'Schedule unavailable';
  place?: { placeId: string; name: string } | null;
  departures?: TrustedDeparture[];
  note?: string;
  error?: string;
}

const REFRESH_MS = 30_000;
const DEPARTURES_TIMEOUT_MS = 14_000;

export default function TrustedDepartures({
  locationState,
  stop,
  stopName,
  walkingMins,
  operatorRef = '',
  lineRef = '',
}: {
  locationState: PassengerLocationState;
  stop: string | null;
  stopName: string | null;
  walkingMins: number | null;
  operatorRef?: string;
  lineRef?: string;
}) {
  const queryKey = `${stop ?? ''}|${operatorRef}|${lineRef}`;
  const [dataState, setDataState] = useState<{ stop: string; data: EtaResponse } | null>(null);
  const data = stop && dataState?.stop === queryKey ? dataState.data : null;
  const loading = Boolean(stop && dataState?.stop !== queryKey);

  useEffect(() => {
    if (typeof stop !== 'string' || stop.length === 0) return;
    const requestedStop = stop;
    let cancelled = false;
    let controller: AbortController | null = null;

    async function load() {
      controller?.abort();
      controller = new AbortController();
      try {
        const params = new URLSearchParams({
          stop: requestedStop,
          limit: '6',
          departureAt: new Date().toISOString(),
          ...(operatorRef ? { operatorRef } : {}),
          ...(lineRef ? { lineRef } : {}),
        });
        const response = await fetchWithDeadline(`/api/eta?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        }, DEPARTURES_TIMEOUT_MS);
        const body = await response.json() as EtaResponse;
        if (!cancelled) setDataState({ stop: queryKey, data: body });
      } catch {
        // A deadline abort is a failed refresh, not evidence that the old ETA remains live.
        if (!cancelled) {
          setDataState({
            stop: queryKey,
            data: {
              status: 'unavailable',
              informationStatus: 'Schedule unavailable',
              departures: [],
              error: 'Departure information is unavailable right now.',
            },
          });
        }
      }
    }

    void load();
    const timer = window.setInterval(() => { void load(); }, REFRESH_MS);
    return () => {
      cancelled = true;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, [stop, operatorRef, lineRef, queryKey]);

  const departures = useMemo(() => data?.departures ?? [], [data?.departures]);
  const estimatedCount = departures.filter((row) => row.informationStatus === 'Estimated').length;

  if (!stop) {
    return (
      <section style={styles.card} aria-label="Departures near you">
        <div style={styles.topRow}>
          <div>
            <div style={styles.kicker}>Departures near you</div>
            <h2 style={styles.title}>{locationFeedback(locationState).title}</h2>
          </div>
          <Badge text="No stop selected" tone="neutral" />
        </div>
        <p style={styles.note}>{locationFeedback(locationState).detail} UniBus will not assume a stop; choose one in Plan.</p>
      </section>
    );
  }

  const badgeText = estimatedCount > 0
    ? estimatedCount === departures.length ? 'Live estimates' : 'Estimated + Scheduled'
    : departures.length > 0 ? 'Scheduled' : 'Unavailable';
  const badgeTone = estimatedCount > 0 ? 'estimated' : departures.length > 0 ? 'scheduled' : 'neutral';

  return (
    <section style={styles.card} aria-busy={loading} aria-label={`Next departures from ${stopName ?? 'nearest stop'}`}>
      <div style={styles.topRow}>
        <div>
          <div style={styles.kicker}>Next departures</div>
          <h2 style={styles.title}>{stopName ?? data?.place?.name ?? 'Nearest stop'}</h2>
          {walkingMins !== null && <div style={styles.walk}>{walkingMins} min walk</div>}
        </div>
        <Badge text={badgeText} tone={badgeTone} />
      </div>

      {loading && departures.length === 0 ? (
        <div style={styles.empty}>Checking live evidence and the published timetable…</div>
      ) : departures.length === 0 ? (
        <div style={styles.empty}>{data?.note || data?.error || 'No applicable departure was found.'}</div>
      ) : (
        <div style={styles.list}>
          {departures.map((departure, index) => {
            const estimated = departure.informationStatus === 'Estimated' && departure.liveEvidence;
            return (
              <div key={`${departure.tripId}-${departure.serviceDate}-${departure.atco}`} style={styles.row}>
                <div style={styles.route}>{departure.routeShortName || departure.routeId}</div>
                <div style={styles.service}>
                  <strong style={styles.destination}>{departure.headsign || 'Published service'}</strong>
                  <span style={styles.operator}>{departure.operatorName}</span>
                  {estimated ? (
                    <span style={styles.liveLine}>
                      {departure.liveEvidence!.method === 'Model C' ? 'UniBus prediction' : 'Live estimate'} · updated {formatAge(departure.liveEvidence!.ageSeconds)} ago · scheduled {departure.scheduledDepartureTime}
                    </span>
                  ) : (
                    <span style={styles.scheduledLine}>Published timetable</span>
                  )}
                </div>
                <div style={styles.timeWrap}>
                  {estimated ? (
                    <>
                      <div style={styles.countdown}>{countdownLabel(departure.minutesUntil)}</div>
                      <div style={styles.estimateClock}>Est. {departure.estimatedDepartureTime}</div>
                    </>
                  ) : (
                    <>
                      <div style={styles.time}>{departure.departureTime}</div>
                      <div style={styles.day}>{departureDayLabel(departure.travelDate)}</div>
                    </>
                  )}
                  {index === 0 && <div style={styles.nextLabel}>NEXT</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <details style={styles.trust}><summary>About these times</summary><p>
        Estimated = fresh high-confidence live evidence. UniBus uses its prediction model when eligible and a validated live fallback otherwise. Scheduled = published timetable only. UniBus falls back to Scheduled when live evidence is stale, ambiguous or unavailable.
      </p></details>
    </section>
  );
}

function countdownLabel(minutes: number | null): string {
  if (minutes === null) return 'Estimated';
  if (minutes <= 0) return 'Due';
  if (minutes === 1) return '1 min';
  return `${minutes} min`;
}

function formatAge(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return 'recently';
  if (seconds < 60) return `${Math.round(seconds)} sec`;
  return `${Math.floor(seconds / 60)} min`;
}

function departureDayLabel(travelDate: string): string {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' });
  const parts = Object.fromEntries(fmt.formatToParts(now).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  if (travelDate === today) return '';
  const todayUtc = Date.parse(`${today}T00:00:00Z`);
  const travelUtc = Date.parse(`${travelDate}T00:00:00Z`);
  if (Number.isFinite(todayUtc) && Number.isFinite(travelUtc) && travelUtc - todayUtc === 86_400_000) return 'tomorrow';
  const [year, month, day] = travelDate.split('-').map(Number);
  if (!year || !month || !day) return travelDate;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function Badge({ text, tone }: { text: string; tone: 'estimated' | 'scheduled' | 'neutral' }) {
  const toneStyle = tone === 'estimated' ? styles.estimated : tone === 'scheduled' ? styles.scheduled : styles.neutral;
  return <span style={{ ...styles.badge, ...toneStyle }}>{text}</span>;
}

const styles: Record<string, CSSProperties> = {
  card: { background: '#111A16', border: '1px solid rgba(255,255,255,.08)', borderRadius: 22, padding: 16, boxShadow: '0 14px 36px rgba(0,0,0,.18)' },
  topRow: { display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' },
  kicker: { color: '#FFD36B', fontSize: 11, fontWeight: 900, letterSpacing: 1, textTransform: 'uppercase' },
  title: { color: '#F8FAF8', margin: '4px 0 0', fontSize: 18, lineHeight: 1.18 },
  walk: { color: '#A7B1AA', fontSize: 11, marginTop: 4 },
  badge: { display: 'inline-flex', alignItems: 'center', borderRadius: 999, padding: '6px 9px', fontSize: 10, fontWeight: 900, whiteSpace: 'nowrap' },
  estimated: { color: '#A7F3D0', background: 'rgba(16,185,129,.12)', border: '1px solid rgba(52,211,153,.30)' },
  scheduled: { color: '#FFD36B', background: 'rgba(255,194,71,.12)', border: '1px solid rgba(255,194,71,.28)' },
  neutral: { color: '#B6C0BA', background: 'rgba(255,255,255,.06)', border: '1px solid rgba(255,255,255,.10)' },
  list: { display: 'grid', marginTop: 13 },
  row: { display: 'grid', gridTemplateColumns: '44px minmax(0,1fr) auto', gap: 10, alignItems: 'center', padding: '11px 0', borderTop: '1px solid rgba(255,255,255,.07)' },
  route: { display: 'grid', placeItems: 'center', minHeight: 34, borderRadius: 11, background: 'rgba(255,194,71,.12)', color: '#FFD36B', fontSize: 12, fontWeight: 950 },
  service: { minWidth: 0, display: 'grid', gap: 2 },
  destination: { color: '#F8FAF8', fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  operator: { color: '#8F9B94', fontSize: 10, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  liveLine: { color: '#A7F3D0', fontSize: 9, lineHeight: 1.3 },
  scheduledLine: { color: '#7F8A84', fontSize: 9 },
  timeWrap: { textAlign: 'right', minWidth: 70 },
  time: { color: '#F8FAF8', fontSize: 17, fontWeight: 950, fontVariantNumeric: 'tabular-nums' },
  countdown: { color: '#D1FAE5', fontSize: 17, fontWeight: 950, fontVariantNumeric: 'tabular-nums' },
  estimateClock: { color: '#A7F3D0', fontSize: 9, fontWeight: 800 },
  day: { color: '#8F9B94', fontSize: 9, fontWeight: 800, minHeight: 11, textTransform: 'uppercase', letterSpacing: .3 },
  nextLabel: { color: '#FFD36B', fontSize: 8, fontWeight: 950, letterSpacing: .7, marginTop: 2 },
  empty: { marginTop: 13, borderRadius: 14, background: '#17211C', color: '#A7B1AA', padding: 14, fontSize: 12, lineHeight: 1.45 },
  note: { color: '#A7B1AA', fontSize: 12, lineHeight: 1.45, margin: '13px 0 0' },
  trust: { color: '#7F8A84', fontSize: 10, lineHeight: 1.45, margin: '12px 0 0' },
};
