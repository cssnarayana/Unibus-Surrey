'use client';

import { useState } from 'react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface JourneyResult {
  from: { atco: string; name: string };
  to: { atco: string; name: string };
  departAt?: string;
  arriveAt?: string;
  durationMins?: number;
  timeBand?: string;
  summary?: string;
  error?: string;
  hint?: string;
}

// ─── Stop list (all Route 1 stops in circular order) ─────────────────────────

const STOPS = [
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

const BAND_COLOUR: Record<string, string> = {
  amPeak: 'text-red-600',
  pmPeak: 'text-orange-600',
  offPeak: 'text-green-600',
  evening: 'text-blue-600',
  earlyMorning: 'text-purple-600',
};

// ─── Component ────────────────────────────────────────────────────────────────

export default function JourneyPlanner() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [result, setResult] = useState<JourneyResult | null>(null);
  const [loading, setLoading] = useState(false);

  const canSwap = from && to;

  function swap() {
    setFrom(to);
    setTo(from);
    setResult(null);
  }

  async function plan() {
    if (!from || !to) return;
    setLoading(true);
    setResult(null);
    try {
      const res = await fetch(`/api/journey?from=${from}&to=${to}`);
      const json = await res.json();
      setResult(json);
    } catch {
      setResult({ from: { atco: from, name: '' }, to: { atco: to, name: '' }, error: 'Network error' });
    } finally {
      setLoading(false);
    }
  }

  const isError = result?.error && !result?.departAt;

  return (
    <div className="rounded-2xl border border-gray-100 bg-white shadow-sm p-4 space-y-3">
      <h2 className="font-semibold text-gray-900 text-base">Journey Planner</h2>
      <p className="text-xs text-gray-500">Route 1 — circular (live times based on today)</p>

      {/* From */}
      <div>
        <label className="text-xs text-gray-500 font-medium block mb-1">From</label>
        <select
          value={from}
          onChange={(e) => { setFrom(e.target.value); setResult(null); }}
          className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          <option value="">Select stop…</option>
          {STOPS.map((s) => (
            <option key={s.atco} value={s.atco} disabled={s.atco === to}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      {/* Swap button */}
      <div className="flex justify-center">
        <button
          onClick={swap}
          disabled={!canSwap}
          className="text-gray-400 hover:text-indigo-600 disabled:opacity-30 p-1 transition-colors"
          aria-label="Swap stops"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M7 16V4m0 0L3 8m4-4l4 4M17 8v12m0 0l4-4m-4 4l-4-4" />
          </svg>
        </button>
      </div>

      {/* To */}
      <div>
        <label className="text-xs text-gray-500 font-medium block mb-1">To</label>
        <select
          value={to}
          onChange={(e) => { setTo(e.target.value); setResult(null); }}
          className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          <option value="">Select stop…</option>
          {STOPS.map((s) => (
            <option key={s.atco} value={s.atco} disabled={s.atco === from}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      {/* Plan button */}
      <button
        onClick={plan}
        disabled={!from || !to || loading}
        className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-200 text-white disabled:text-gray-400 rounded-xl py-2.5 text-sm font-semibold transition-colors"
      >
        {loading ? 'Planning…' : 'Plan journey'}
      </button>

      {/* Result */}
      {result && (
        <div className={`rounded-xl p-3 text-sm ${
          isError
            ? 'bg-red-50 border border-red-200'
            : 'bg-indigo-50 border border-indigo-200'
        }`}>
          {isError ? (
            <div>
              <p className="text-red-700 font-medium">{result.error}</p>
              {result.hint && <p className="text-red-500 text-xs mt-1">{result.hint}</p>}
            </div>
          ) : (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-indigo-900 font-semibold">{result.from.name}</span>
                <span className="text-lg font-bold text-indigo-700">{result.departAt}</span>
              </div>
              <div className="flex items-center gap-1 text-indigo-400 text-xs">
                <span>↓</span>
                <span className={`font-medium ${BAND_COLOUR[result.timeBand ?? ''] ?? 'text-gray-600'}`}>
                  {result.durationMins} min
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-indigo-900 font-semibold">{result.to.name}</span>
                <span className="text-lg font-bold text-indigo-700">{result.arriveAt}</span>
              </div>
              <p className="text-indigo-500 text-xs mt-1 pt-1 border-t border-indigo-200">
                {result.summary}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
