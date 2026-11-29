'use client';

import { useEffect, useState, useCallback } from 'react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface DepartureRow {
  time: string;
  minsUntil: number;
  label: string;
  timeBand: string;
  timeBandLabel: string;
  isNightBus: boolean;
  destination: string;
  scheduleLabel: string;
}

interface DepartureBoardData {
  stop: string;
  now: string;
  isTermTime: boolean;
  peakWarning: string | null;
  lastBus: string | null;
  smartDeparture: {
    time: string;
    minsUntil: number;
    label: string;
    catchIfLeaveNow: boolean;
  } | null;
  departures: DepartureRow[];
}

interface Props {
  stopAtco: string;
  stopName: string;
  walkMins?: number;      // walking time in minutes from user's location
  onJourneyPlan?: () => void;
}

// ─── Time band colours ────────────────────────────────────────────────────────

const BAND_COLOUR: Record<string, string> = {
  amPeak: 'bg-red-100 text-red-700',
  pmPeak: 'bg-orange-100 text-orange-700',
  offPeak: 'bg-green-100 text-green-700',
  evening: 'bg-blue-100 text-blue-700',
  earlyMorning: 'bg-purple-100 text-purple-700',
};

// ─── Component ────────────────────────────────────────────────────────────────

export default function DepartureBoard({ stopAtco, stopName, walkMins = 0, onJourneyPlan }: Props) {
  const [data, setData] = useState<DepartureBoardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchDepartures = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        stop: stopAtco,
        limit: '8',
        walk: String(walkMins),
      });
      const res = await fetch(`/api/departures?${params}`);
      if (!res.ok) throw new Error('Failed to fetch departures');
      const json = await res.json();
      setData(json);
      setError(null);
    } catch {
      setError('Could not load departures');
    } finally {
      setLoading(false);
    }
  }, [stopAtco, walkMins]);

  // Initial load + refresh every 30 seconds. Schedule the first request
  // after the effect has committed so state updates happen from the timer
  // callback rather than synchronously inside the effect body.
  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      setLoading(true);
      void fetchDepartures();
    }, 0);

    const interval = window.setInterval(() => {
      void fetchDepartures();
    }, 30_000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [fetchDepartures]);

  if (loading) {
    return (
      <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
        <div className="animate-pulse space-y-2">
          <div className="h-5 w-40 rounded bg-gray-100" />
          <div className="h-4 w-24 rounded bg-gray-100" />
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-10 rounded bg-gray-50" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-600">
        {error ?? 'No departure data'}
        <button onClick={fetchDepartures} className="ml-2 underline">Retry</button>
      </div>
    );
  }

  const { departures, smartDeparture, peakWarning, lastBus, isTermTime } = data;

  return (
    <div className="rounded-2xl border border-gray-100 bg-white shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-4 pt-4 pb-2 flex items-start justify-between">
        <div>
          <h2 className="font-semibold text-gray-900 text-base leading-tight">
            Route 1 — {stopName}
          </h2>
          <div className="flex items-center gap-2 mt-0.5">
            {isTermTime && (
              <span className="text-xs bg-indigo-100 text-indigo-700 rounded-full px-2 py-0.5 font-medium">
                🎓 Term time
              </span>
            )}
            {lastBus && (
              <span className="text-xs text-gray-400">Last bus: {lastBus}</span>
            )}
          </div>
        </div>
        <button
          onClick={fetchDepartures}
          className="text-gray-400 hover:text-gray-600 p-1"
          aria-label="Refresh departures"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
        </button>
      </div>

      {/* Peak warning */}
      {peakWarning && (
        <div className="mx-4 mb-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-700 font-medium">
          ⚠️ {peakWarning}
        </div>
      )}

      {/* Smart departure banner */}
      {smartDeparture && walkMins > 0 && (
        <div className={`mx-4 mb-2 rounded-lg px-3 py-2 text-sm font-medium ${
          smartDeparture.catchIfLeaveNow
            ? 'bg-green-50 border border-green-200 text-green-800'
            : 'bg-red-50 border border-red-200 text-red-800'
        }`}>
          {smartDeparture.catchIfLeaveNow ? (
            <>🚶 Leave now → catch {smartDeparture.time} bus ({smartDeparture.label})</>
          ) : (
            <>⚡ Next catchable bus: {smartDeparture.time} — leave in {smartDeparture.minsUntil - walkMins} min</>
          )}
        </div>
      )}

      {/* Departures list */}
      {departures.length === 0 ? (
        <div className="px-4 pb-4 text-sm text-gray-500 text-center py-4">
          No more buses today
          {lastBus ? ` — last bus was ${lastBus}` : ''}
        </div>
      ) : (
        <ul className="divide-y divide-gray-50">
          {departures.map((dep, i) => (
            <DepartureRow key={`${dep.time}-${i}`} dep={dep} isNext={i === 0} />
          ))}
        </ul>
      )}

      {/* Footer */}
      {onJourneyPlan && (
        <div className="px-4 pb-4 pt-2">
          <button
            onClick={onJourneyPlan}
            className="w-full text-sm text-indigo-600 hover:text-indigo-800 font-medium text-center py-1"
          >
            Plan a journey between stops →
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Departure row ────────────────────────────────────────────────────────────

function DepartureRow({ dep, isNext }: { dep: DepartureRow; isNext: boolean }) {
  const bandClass = BAND_COLOUR[dep.timeBand] ?? 'bg-gray-100 text-gray-600';

  return (
    <li className={`px-4 py-2.5 flex items-center justify-between ${isNext ? 'bg-indigo-50' : ''}`}>
      <div className="flex items-center gap-3">
        {/* Route badge */}
        <div className="flex-shrink-0 w-9 h-9 rounded-xl bg-stagecoach-red flex items-center justify-center"
          style={{ backgroundColor: '#E0131B' }}>
          <span className="text-white text-xs font-bold leading-none">1</span>
        </div>

        <div>
          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-gray-900 text-sm">{dep.time}</span>
            {dep.isNightBus && (
              <span className="text-xs bg-slate-800 text-white rounded px-1.5 py-0.5 font-medium">N</span>
            )}
          </div>
          <div className="text-xs text-gray-500 mt-0.5">{dep.destination}</div>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className={`text-xs rounded-full px-2 py-0.5 font-medium ${bandClass}`}>
          {dep.timeBandLabel}
        </span>
        <span className={`text-sm font-semibold tabular-nums min-w-[3.5rem] text-right ${
          dep.minsUntil <= 2 ? 'text-red-600' :
          dep.minsUntil <= 5 ? 'text-amber-600' :
          'text-gray-700'
        }`}>
          {dep.label}
        </span>
      </div>
    </li>
  );
}
