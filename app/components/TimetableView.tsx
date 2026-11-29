'use client';

import { useEffect, useState } from 'react';

interface TimetableEntry {
  time: string;
  timeSecs: number;
  timeBand: string;
}

interface StopOption {
  atco: string;
  name: string;
}

const STOPS: StopOption[] = [
  { atco: '40004407985C', name: '🚌 Friary Bus Station' },
  { atco: '40004407133B', name: '🚉 Guildford Station' },
  { atco: '40004407999A', name: '🏛️ Duke of Kent' },
  { atco: '40004407418A', name: '🏢 AX Building' },
  { atco: '40004407997B', name: '🏫 Senate Square' },
  { atco: '40004407929A', name: '🎓 Austin Pearce U1' },
  { atco: '40004407929C', name: '🎓 Austin Pearce U2' },
  { atco: '40004407364A', name: '🏘️ Twyford Court' },
  { atco: '40004407118A', name: '🛒 Tesco' },
  { atco: '40004407462B', name: '🏥 Royal Surrey Hospital' },
  { atco: '40004407616A', name: '🔬 Francis Crick Road' },
  { atco: '40004412042B', name: '🐾 Veterinary School' },
  { atco: '40004407472A', name: '⚽ Surrey Sports Park' },
  { atco: '40004407470A', name: '🏠 Nursery Stop' },
  { atco: '40004406957A', name: '🎭 School of Acting' },
  { atco: '40004407137A', name: '🏥 Health Centre' },
];

const BAND_BG: Record<string, string> = {
  amPeak: 'bg-red-50 text-red-700',
  pmPeak: 'bg-orange-50 text-orange-700',
  offPeak: 'bg-green-50 text-green-700',
  evening: 'bg-blue-50 text-blue-700',
  earlyMorning: 'bg-purple-50 text-purple-700',
};

const BAND_LABEL: Record<string, string> = {
  amPeak: 'AM peak',
  pmPeak: 'PM peak',
  offPeak: 'Off-peak',
  evening: 'Evening',
  earlyMorning: 'Early',
};

export default function TimetableView() {
  const [selectedStop, setSelectedStop] = useState('40004407985C');
  const [entries, setEntries] = useState<TimetableEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [scheduleInfo, setScheduleInfo] = useState('');

  useEffect(() => {
    const controller = new AbortController();

    const timer = window.setTimeout(() => {
      setLoading(true);

      void fetch(
        `/api/timetable?stop=${selectedStop}&limit=100`,
        { signal: controller.signal },
      )
        .then((response) => response.json())
        .then((data) => {
          if (controller.signal.aborted) return;

          setEntries(data.departures ?? []);
          setScheduleInfo(
            data.departures?.[0]?.scheduleLabel ?? '',
          );
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setEntries([]);
            setScheduleInfo('');
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoading(false);
          }
        });
    }, 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selectedStop]);

  // Group by time band section
  const grouped: Record<string, TimetableEntry[]> = {};
  for (const e of entries) {
    const g = e.timeBand;
    if (!grouped[g]) grouped[g] = [];
    grouped[g].push(e);
  }

  const nowSecs = (() => {
    const n = new Date();
    return n.getHours() * 3600 + n.getMinutes() * 60;
  })();

  return (
    <div className="rounded-2xl border border-gray-100 bg-white shadow-sm p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-gray-900 text-base">{"Today's Timetable"}</h2>
        {scheduleInfo && (
          <span className="text-xs text-gray-400 bg-gray-50 rounded-full px-2 py-0.5">{scheduleInfo}</span>
        )}
      </div>

      <select
        value={selectedStop}
        onChange={(e) => setSelectedStop(e.target.value)}
        className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
      >
        {STOPS.map((s) => (
          <option key={s.atco} value={s.atco}>{s.name}</option>
        ))}
      </select>

      {loading ? (
        <div className="space-y-1 animate-pulse">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="h-8 rounded bg-gray-50" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <p className="text-sm text-gray-400 text-center py-4">No service at this stop today</p>
      ) : (
        <div className="space-y-3">
          {Object.entries(grouped).map(([band, times]) => (
            <div key={band}>
              <div className={`text-xs font-semibold px-2 py-0.5 rounded-full inline-block mb-1 ${BAND_BG[band] ?? 'bg-gray-50 text-gray-600'}`}>
                {BAND_LABEL[band] ?? band}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {times.map((e) => {
                  const isPast = e.timeSecs < nowSecs;
                  return (
                    <span
                      key={e.time}
                      className={`text-sm font-mono px-2 py-1 rounded-lg ${
                        isPast
                          ? 'bg-gray-50 text-gray-300'
                          : 'bg-gray-100 text-gray-800 font-semibold'
                      }`}
                    >
                      {e.time}
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="text-xs text-gray-400 text-center">
        Grayed times have already departed · Route 1 circular service
      </p>
    </div>
  );
}
