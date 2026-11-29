'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { CSSProperties } from 'react';
import { fetchWithDeadline } from '@/lib/clientFetch';

interface SurreyStop {
  label?: string;
  stopId: string;
  stopCode: string | null;
  atcoCode: string;
  name: string;
  lat: number;
  lon: number;
  distanceM?: number;
}

interface StopsResponse {
  stops?: SurreyStop[];
  total?: number;
  error?: string;
}

interface SurreyStopPickerProps {
  label: string;
  value: string;
  fallbackName?: string;
  onChange: (value: string, stop?: SurreyStop) => void;
}

const SEARCH_DELAY_MS = 220;
const RESULT_LIMIT = 30;
const STOP_PICKER_TIMEOUT_MS = 5_000;

export default function SurreyStopPicker({
  label,
  value,
  fallbackName,
  onChange,
}: SurreyStopPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SurreyStop[]>([]);
  const [resolvedSelection, setResolvedSelection] = useState<{ value: string; name: string } | null>(
    value.trim() ? { value, name: fallbackName ?? value } : null,
  );
  const [loading, setLoading] = useState(false);
  const [locationLoading, setLocationLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (fallbackName || !value.trim()) {
      return;
    }

    let cancelled = false;

    async function resolveSelectedStop() {
      try {
        const response = await fetchWithDeadline(
          `/api/stops?q=${encodeURIComponent(value)}&limit=8`,
          { cache: 'no-store' },
          STOP_PICKER_TIMEOUT_MS,
        );

        const data = (await response.json()) as StopsResponse;

        if (cancelled || !response.ok) {
          return;
        }

        const exact =
          data.stops?.find(
            (stop) =>
              normalise(stop.atcoCode) === normalise(value) ||
              normalise(stop.stopId) === normalise(value),
          ) ?? data.stops?.[0];

        if (exact) {
          setResolvedSelection({ value, name: exact.name });
        }
      } catch {
        // Keep the ATCO code as a safe fallback.
      }
    }

    resolveSelectedStop();

    return () => {
      cancelled = true;
    };
  }, [fallbackName, value]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 30);

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }

    window.addEventListener('keydown', closeOnEscape);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const trimmed = query.trim();

    if (trimmed.length < 2) {
      return;
    }

    let cancelled = false;

    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams({
          q: trimmed,
          limit: String(RESULT_LIMIT),
        });

        const response = await fetchWithDeadline(
          `/api/stops?${params.toString()}`,
          { cache: 'no-store' },
          STOP_PICKER_TIMEOUT_MS,
        );

        const data = (await response.json()) as StopsResponse;

        if (cancelled) {
          return;
        }

        if (!response.ok) {
          throw new Error(data.error ?? 'Could not search Surrey stops');
        }

        setResults(data.stops ?? []);
      } catch (searchError) {
        if (!cancelled) {
          setResults([]);
          setError(
            searchError instanceof Error
              ? searchError.message
              : 'Could not search Surrey stops',
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, SEARCH_DELAY_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const selectedName = fallbackName
    ?? (resolvedSelection?.value === value ? resolvedSelection.name : null)
    ?? (value.trim() || 'Choose a place');

  const currentStop = useMemo(
    () =>
      results.find(
        (stop) =>
          normalise(stop.atcoCode) === normalise(value) ||
          normalise(stop.stopId) === normalise(value),
      ) ?? null,
    [results, value],
  );

  function openPicker() {
    setQuery('');
    setResults([]);
    setError(null);
    setOpen(true);
    loadNearbyStops();
  }

  function chooseStop(stop: SurreyStop) {
    setResolvedSelection({ value: stop.stopId, name: stop.name });
    onChange(stop.stopId, stop);
    setOpen(false);
  }

  function loadNearbyStops() {
    if (!('geolocation' in navigator)) {
      return;
    }

    setLocationLoading(true);

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          const params = new URLSearchParams({
            lat: String(position.coords.latitude),
            lng: String(position.coords.longitude),
            limit: '20',
          });

          const response = await fetchWithDeadline(
            `/api/stops?${params.toString()}`,
            { cache: 'no-store' },
            STOP_PICKER_TIMEOUT_MS,
          );

          const data = (await response.json()) as StopsResponse;

          if (!response.ok) {
            throw new Error(data.error ?? 'Could not load nearby stops');
          }

          setResults(data.stops ?? []);
          setError(null);
        } catch (nearbyError) {
          setError(
            nearbyError instanceof Error
              ? nearbyError.message
              : 'Could not load nearby stops',
          );
        } finally {
          setLocationLoading(false);
        }
      },
      () => {
        setLocationLoading(false);
      },
      {
        enableHighAccuracy: false,
        maximumAge: 60_000,
        timeout: 5_000,
      },
    );
  }

  return (
    <div style={styles.field}>
      <span style={styles.label}>{label}</span>

      <button
        type="button"
        onClick={openPicker}
        style={styles.trigger}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <span style={styles.triggerText}>
          {selectedName}
        </span>

        <span aria-hidden="true">⌄</span>
      </button>

      {open && (
        <div
          style={styles.backdrop}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setOpen(false);
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label={`Choose ${label.toLowerCase()} place`}
            style={styles.sheet}
          >
            <div style={styles.sheetHeader}>
              <div>
                <div style={styles.sheetKicker}>Passenger stop places</div>
                <div style={styles.sheetTitle}>
                  Choose a place
                </div>
              </div>

              <button
                type="button"
                onClick={() => setOpen(false)}
                style={styles.closeButton}
                aria-label="Close stop picker"
              >
                ×
              </button>
            </div>

            <label style={styles.searchLabel}>
              <span>Search stop or place</span>

              <input
                ref={searchInputRef}
                value={query}
                onChange={(event) => {
                  const nextQuery = event.target.value;
                  setQuery(nextQuery);

                  if (nextQuery.trim().length < 2) {
                    setError(null);
                    setResults([]);
                  }
                }}
                placeholder="Woking Station"
                style={styles.searchInput}
              />
            </label>

            <div style={styles.helperRow}>
              <span>
                {query.trim().length >= 2
                  ? 'Search results'
                  : 'Near you'}
              </span>

              <button
                type="button"
                onClick={loadNearbyStops}
                style={styles.nearbyButton}
                disabled={locationLoading}
              >
                {locationLoading ? 'Finding…' : 'Near me'}
              </button>
            </div>

            <div style={styles.results}>
              {loading ? (
                <div style={styles.message}>Finding stops…</div>
              ) : error ? (
                <div style={styles.error}>{error}</div>
              ) : results.length === 0 ? (
                <div style={styles.message}>
                  {query.trim().length < 2
                    ? 'Type a stop name or use your location.'
                    : 'No stops found.'}
                </div>
              ) : (
                results.map((stop) => {
                  const selected =
                    normalise(stop.atcoCode) === normalise(value) ||
                    normalise(stop.stopId) === normalise(value);

                  return (
                    <button
                      key={`${stop.stopId}-${stop.atcoCode}`}
                      type="button"
                      onClick={() => chooseStop(stop)}
                      style={{
                        ...styles.resultButton,
                        borderColor: selected
                          ? '#F7CF76'
                          : 'rgba(183,192,186,.18)',
                        background: selected
                          ? 'rgba(244,185,66,.18)'
                          : 'rgba(13,17,16,.74)',
                      }}
                    >
                      <span style={styles.resultMain}>
                        <span style={styles.resultName}>{stop.label ?? stop.name}</span>

                        <span style={styles.resultMeta}>
                          {typeof stop.distanceM === 'number'
                            ? formatDistance(stop.distanceM)
                            : 'Surrey stop'}
                        </span>
                      </span>

                      <span
                        style={{
                          ...styles.check,
                          visibility: selected ? 'visible' : 'hidden',
                        }}
                        aria-hidden="true"
                      >
                        ✓
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {currentStop && (
              <div style={styles.currentLine}>
                Selected: {currentStop.name}
              </div>
            )}

            <div style={styles.coverageNote}>
              Search stops across Surrey. Live ETA appears where supported.
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function normalise(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

function formatDistance(distanceM: number): string {
  if (distanceM < 1_000) {
    return `${Math.round(distanceM)}m away`;
  }

  return `${(distanceM / 1_000).toFixed(1)}km away`;
}

const styles: Record<string, CSSProperties> = {
  field: {
    display: 'grid',
    gap: 7,
  },

  label: {
    color: 'white',
    fontSize: 15,
    fontWeight: 900,
  },

  trigger: {
    width: '100%',
    minHeight: 52,
    padding: '0 16px',
    borderRadius: 15,
    border: '1px solid rgba(183,192,186,.28)',
    background: 'rgba(13,17,16,.76)',
    color: 'white',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    cursor: 'pointer',
    textAlign: 'left',
    fontSize: 16,
    fontWeight: 900,
  },

  triggerText: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },

  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 9999,
    background: 'rgba(13,17,16,.78)',
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'center',
    padding: '16px 12px max(16px, env(safe-area-inset-bottom))',
  },

  sheet: {
    width: 'min(100%, 680px)',
    maxHeight: '76vh',
    display: 'grid',
    gridTemplateRows: 'auto auto auto minmax(0, 1fr) auto auto',
    gap: 12,
    overflow: 'hidden',
    padding: 16,
    borderRadius: '24px 24px 18px 18px',
    border: '1px solid rgba(183,192,186,.28)',
    background: '#181F1B',
    boxShadow: '0 -24px 60px rgba(0,0,0,.45)',
  },

  sheetHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },

  sheetKicker: {
    color: '#F8D98E',
    fontSize: 12,
    fontWeight: 900,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },

  sheetTitle: {
    color: 'white',
    fontSize: 21,
    fontWeight: 950,
    marginTop: 3,
  },

  closeButton: {
    width: 38,
    height: 38,
    borderRadius: 999,
    border: '1px solid rgba(183,192,186,.25)',
    background: 'rgba(13,17,16,.72)',
    color: 'white',
    fontSize: 25,
    lineHeight: 1,
    cursor: 'pointer',
  },

  searchLabel: {
    display: 'grid',
    gap: 6,
    color: '#B7C0BA',
    fontSize: 12,
    fontWeight: 800,
  },

  searchInput: {
    width: '100%',
    boxSizing: 'border-box',
    minHeight: 48,
    padding: '0 14px',
    borderRadius: 14,
    border: '1px solid rgba(244,185,66,.48)',
    background: '#090D0B',
    color: 'white',
    fontSize: 16,
    outline: 'none',
  },

  helperRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    color: '#F8D98E',
    fontSize: 12,
    fontWeight: 900,
  },

  nearbyButton: {
    border: 0,
    background: 'transparent',
    color: '#F7CF76',
    fontWeight: 900,
    cursor: 'pointer',
  },

  results: {
    minHeight: 0,
    overflowY: 'auto',
    display: 'grid',
    alignContent: 'start',
    gap: 8,
    paddingRight: 2,
  },

  resultButton: {
    width: '100%',
    minHeight: 64,
    padding: '10px 12px',
    borderRadius: 14,
    border: '1px solid',
    color: 'white',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    textAlign: 'left',
    cursor: 'pointer',
  },

  resultMain: {
    display: 'grid',
    gap: 4,
    minWidth: 0,
  },

  resultName: {
    color: 'white',
    fontSize: 15,
    fontWeight: 900,
    lineHeight: 1.25,
  },

  resultMeta: {
    color: '#8F9992',
    fontSize: 11,
  },

  check: {
    color: '#F7CF76',
    fontSize: 18,
    fontWeight: 950,
  },

  message: {
    padding: 16,
    borderRadius: 14,
    border: '1px solid rgba(183,192,186,.18)',
    color: '#8F9992',
    background: 'rgba(13,17,16,.55)',
    fontSize: 13,
    lineHeight: 1.4,
  },

  error: {
    padding: 14,
    borderRadius: 14,
    border: '1px solid rgba(248,113,113,.45)',
    color: '#F4C0C4',
    background: 'rgba(127,29,29,.22)',
    fontSize: 13,
    lineHeight: 1.4,
  },

  currentLine: {
    color: '#F8E5B8',
    fontSize: 11,
    fontWeight: 800,
  },

  coverageNote: {
    color: '#78827B',
    fontSize: 10,
    lineHeight: 1.35,
  },
};
