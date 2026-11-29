'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { CSSProperties } from 'react';

interface JourneyFinderProps {
  nearestStopAtco?: string;
  nearestStopName?: string;
  walkingMins?: number;
}

interface StopOption {
  atco: string;
  name: string;
  routeCount: number;
  routes: string[];
  operators: string[];
}

interface StopSearchResponse {
  stops?: StopOption[];
}

interface RideStep {
  type: 'ride';
  routeKey: string;
  routeId: string;
  routeShortName: string;
  routeLongName: string;
  operatorRef: string;
  operatorName: string;
  directionId: number | null;
  boardAtco: string;
  boardName: string;
  alightAtco: string;
  alightName: string;
  stops: number;
  tripCount: number;
}

interface WalkStep {
  type: 'walk';
  fromAtco: string;
  fromName: string;
  toAtco: string;
  toName: string;
  distanceM: number;
  walkMins: number;
  reason: string;
}

type JourneyStep = RideStep | WalkStep;

interface JourneyOption {
  id: string;
  kind: 'direct' | 'transfer';
  changes: number;
  totalStops: number;
  totalWalkMins: number;
  minimumPatternTrips: number;
  steps: JourneyStep[];
  legs: RideStep[];
}

interface JourneyResponse {
  status:
    | 'direct'
    | 'transfer'
    | 'no_route'
    | 'same_stop'
    | 'missing_stop'
    | 'stop_not_found'
    | 'error';
  from?: {
    atco: string;
    name: string;
  };
  to?: {
    atco: string;
    name: string;
  };
  optionCount?: number;
  options?: JourneyOption[];
  note?: string;
  error?: string;
}

export default function JourneyFinder({
  nearestStopAtco,
  nearestStopName,
  walkingMins,
}: JourneyFinderProps) {
  const [fromStop, setFromStop] =
    useState<StopOption | null>(null);
  const [toStop, setToStop] =
    useState<StopOption | null>(null);
  const [automaticFrom, setAutomaticFrom] =
    useState(true);
  const [journey, setJourney] =
    useState<JourneyResponse | null>(null);
  const [loading, setLoading] =
    useState(false);

  const nearbyFromStop = useMemo<StopOption | null>(() => {
    const atco = nearestStopAtco?.trim();

    if (!atco) {
      return null;
    }

    return {
      atco,
      name: nearestStopName?.trim() || atco,
      routeCount: 0,
      routes: [],
      operators: [],
    };
  }, [nearestStopAtco, nearestStopName]);

  const activeFromStop = automaticFrom
    ? nearbyFromStop
    : fromStop;

  const fromAtco = activeFromStop?.atco ?? null;
  const toAtco = toStop?.atco ?? null;

  useEffect(() => {
    if (
      !fromAtco ||
      !toAtco ||
      fromAtco === toAtco
    ) {
      return;
    }

    const controller = new AbortController();

    const requestFromAtco = fromAtco;
    const requestToAtco = toAtco;

    async function loadJourney() {
      setLoading(true);

      try {
        const params = new URLSearchParams({
          fromAtco: requestFromAtco,
          toAtco: requestToAtco,
          limit: '5',
        });

        const response = await fetch(
          `/api/journey-planner?${params.toString()}`,
          {
            cache: 'no-store',
            signal: controller.signal,
          },
        );

        const data =
          (await response.json()) as JourneyResponse;

        setJourney(data);
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }

        setJourney({
          status: 'error',
          error:
            error instanceof Error
              ? error.message
              : 'Could not plan the journey',
        });
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void loadJourney();

    return () => {
      controller.abort();
    };
  }, [fromAtco, toAtco]);

  const options = journey?.options ?? [];

  return (
    <section style={cardStyle}>
      <div style={headerStyle}>
        <div>
          <div style={kickerStyle}>Journey</div>
          <h2 style={titleStyle}>Where are you going?</h2>
        </div>
      </div>

      <div style={selectorGridStyle}>
        <StopSearchField
          key={`from-${activeFromStop?.atco ?? 'empty'}`}
          label="From"
          value={activeFromStop}
          placeholder="Search stop or place"
          onChange={(stop) => {
            setAutomaticFrom(false);
            setFromStop(stop);
          }}
        />

        <div style={automaticRowStyle}>
          <div>
            <div style={automaticTitleStyle}>
              {automaticFrom
                ? 'Nearest stop'
                : 'Starting stop'}
            </div>

            <div style={automaticTextStyle}>
              {nearestStopAtco
                ? `${
                    nearestStopName ||
                    nearestStopAtco
                  } is closest to you${
                    typeof walkingMins === 'number'
                      ? ` · ${walkingMins} min walk`
                      : ''
                  }.`
                : 'Finding your nearest stop'}
            </div>
          </div>

          {!automaticFrom &&
            nearestStopAtco && (
              <button
                type="button"
                onClick={() =>
                  setAutomaticFrom(true)
                }
                style={smallButtonStyle}
              >
                Use nearest
              </button>
            )}
        </div>

        <StopSearchField
          key={`to-${toStop?.atco ?? 'empty'}`}
          label="To"
          value={toStop}
          placeholder="Where are you going?"
          onChange={setToStop}
        />
      </div>

      <div style={resultStyle}>
        {!activeFromStop || !toStop ? (
          <Message
            title="Pick your destination"
            text="Choose a stop to see route options."
          />
        ) : activeFromStop.atco === toStop.atco ? (
          <Message
            title="Choose another destination"
            text="Your start and destination are the same."
          />
        ) : loading ? (
          <Message
            title="Finding routes"
            text="Checking Surrey routes."
          />
        ) : journey?.status === 'error' ? (
          <Message
            title="Could not plan journey"
            text={
              journey.error ||
              'Try again shortly.'
            }
          />
        ) : journey?.status === 'no_route' ? (
          <Message
            title="No route found"
            text={
              journey.note ||
              'Try another stop or destination.'
            }
          />
        ) : options.length > 0 ? (
          <>
            <div style={summaryStyle}>
              <div style={summaryTitleStyle}>
                {journey?.from?.name ||
                  activeFromStop.name}{' '}
                →{' '}
                {journey?.to?.name ||
                  toStop.name}
              </div>

              <div style={summaryTextStyle}>
                {options.length} suggested option
                {options.length === 1 ? '' : 's'} ·
                Route suggestions
              </div>
            </div>

            <div style={optionListStyle}>
              {options.map((option, index) => (
                <JourneyOptionCard
                  key={option.id}
                  option={option}
                  rank={index + 1}
                />
              ))}
            </div>

            <div style={noteStyle}>
              Route suggestion · Live times not included
            </div>
          </>
        ) : (
          <Message
            title="No route found"
            text={
              journey?.note ||
              'Try another stop or destination.'
            }
          />
        )}
      </div>
    </section>
  );
}

function StopSearchField({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: StopOption | null;
  placeholder: string;
  onChange: (stop: StopOption) => void;
}) {
  const [query, setQuery] = useState(
    value?.name ?? '',
  );
  const [results, setResults] =
    useState<StopOption[]>([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] =
    useState(false);
  const containerRef =
    useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(
          event.target as Node,
        )
      ) {
        setOpen(false);
      }
    }

    document.addEventListener(
      'mousedown',
      handleClick,
    );

    return () => {
      document.removeEventListener(
        'mousedown',
        handleClick,
      );
    };
  }, []);

  useEffect(() => {
    const clean = query.trim();

    if (
      clean.length < 2 ||
      clean === value?.name
    ) {
      return;
    }

    const controller = new AbortController();

    const timer = window.setTimeout(
      async () => {
        setSearching(true);

        try {
          const params = new URLSearchParams({
            q: clean,
            limit: '12',
          });

          const response = await fetch(
            `/api/fare-stops?${params.toString()}`,
            {
              cache: 'no-store',
              signal: controller.signal,
            },
          );

          const data =
            (await response.json()) as StopSearchResponse;

          setResults(data.stops ?? []);
          setOpen(true);
        } catch {
          if (!controller.signal.aborted) {
            setResults([]);
          }
        } finally {
          if (!controller.signal.aborted) {
            setSearching(false);
          }
        }
      },
      250,
    );

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, value?.name]);

  return (
    <div
      ref={containerRef}
      style={searchContainerStyle}
    >
      <label style={labelStyle}>
        {label}

        <input
          value={query}
          onChange={(event) => {
            const nextQuery = event.target.value;
            setQuery(nextQuery);
            setOpen(true);

            if (nextQuery.trim().length < 2) {
              setResults([]);
              setSearching(false);
            }
          }}
          onFocus={() => {
            if (results.length > 0) {
              setOpen(true);
            }
          }}
          placeholder={placeholder}
          autoComplete="off"
          style={inputStyle}
        />
      </label>

      {searching ? (
        <div style={searchHintStyle}>
          Finding stops…
        </div>
      ) : null}

      {open &&
      !searching &&
      query.trim().length >= 2 ? (
        <div style={dropdownStyle}>
          {results.length > 0 ? (
            results.map((stop) => (
              <button
                key={stop.atco}
                type="button"
                onClick={() => {
                  onChange(stop);
                  setQuery(stop.name);
                  setOpen(false);
                }}
                style={resultButtonStyle}
              >
                <span style={resultNameStyle}>
                  {stop.name}
                </span>

                <span style={resultMetaStyle}>
                  {stop.routes.length > 0
                    ? `Routes ${stop.routes.join(', ')}`
                    : 'Surrey stop'}
                </span>
              </button>
            ))
          ) : (
            <div style={noResultsStyle}>
              No stops found.
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function JourneyOptionCard({
  option,
  rank,
}: {
  option: JourneyOption;
  rank: number;
}) {
  return (
    <div style={optionCardStyle}>
      <div style={optionHeaderStyle}>
        <div>
          <div style={optionRankStyle}>
            Route option {rank}
            
          </div>

          <div style={optionMetaStyle}>
            {option.changes === 0
              ? 'Direct'
              : `${option.changes} change${
                  option.changes === 1 ? '' : 's'
                }`}{' '}
            · {option.totalStops} stops
            {option.totalWalkMins > 0
              ? ` · ${option.totalWalkMins} min walk`
              : ''}
          </div>
        </div>

        <div
          style={{
            ...changePillStyle,
            color:
              option.changes === 0
                ? '#A7E8C5'
                : '#E98B3A',
            borderColor:
              option.changes === 0
                ? 'rgba(34,199,122,.35)'
                : 'rgba(233,139,58,.35)',
            background:
              option.changes === 0
                ? 'rgba(34,199,122,.12)'
                : 'rgba(233,139,58,.11)',
          }}
        >
          {option.changes === 0
            ? 'Direct'
            : `${option.changes} change${
                option.changes === 1 ? '' : 's'
              }`}
        </div>
      </div>

      <div style={stepListStyle}>
        {option.steps.map((step, index) =>
          step.type === 'ride' ? (
            <div
              key={`${option.id}-ride-${index}`}
              style={rideStepStyle}
            >
              <div style={routeBadgeStyle}>
                {step.routeShortName ||
                  step.routeId}
              </div>

              <div style={stepBodyStyle}>
                <div style={operatorStyle}>
                  {step.operatorName ||
                    step.operatorRef}
                </div>

                <div style={journeyLineStyle}>
                  {step.boardName} →{' '}
                  {step.alightName}
                </div>

                <div style={stepMetaStyle}>
                  {step.stops} stop
                  {step.stops === 1 ? '' : 's'}
                  {step.routeLongName
                    ? ` · ${step.routeLongName}`
                    : ''}
                </div>
              </div>
            </div>
          ) : (
            <div
              key={`${option.id}-walk-${index}`}
              style={walkStepStyle}
            >
              <div style={walkIconStyle}>↳</div>

              <div>
                <div style={walkTitleStyle}>
                  Walk {step.walkMins} min
                </div>

                <div style={walkTextStyle}>
                  {step.fromName} → {step.toName}
                  {' · '}
                  {step.distanceM} m
                </div>
              </div>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

function Message({
  title,
  text,
}: {
  title: string;
  text: string;
}) {
  return (
    <div style={messageStyle}>
      <div style={messageTitleStyle}>
        {title}
      </div>

      <div style={messageTextStyle}>
        {text}
      </div>
    </div>
  );
}

const cardStyle: CSSProperties = {
  borderRadius: 24,
  border:
    '1px solid rgba(183,192,186,.22)',
  background:
    'radial-gradient(circle at top right, rgba(34,199,122,.10), transparent 16rem), linear-gradient(180deg, rgba(28,35,32,.96), rgba(13,17,16,.96))',
  color: 'white',
  padding: 18,
  boxShadow:
    '0 20px 48px rgba(0,0,0,.26)',
};

const headerStyle: CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'flex-start',
  gap: 10,
};

const kickerStyle: CSSProperties = {
  color: '#F8D98E',
  fontSize: 12,
  fontWeight: 850,
  textTransform: 'uppercase',
  letterSpacing: '.04em',
};

const titleStyle: CSSProperties = {
  margin: '3px 0 0',
  fontSize: 24,
  lineHeight: 1.05,
  fontWeight: 850,
};



const selectorGridStyle: CSSProperties = {
  display: 'grid',
  gap: 10,
  marginTop: 14,
};

const labelStyle: CSSProperties = {
  display: 'grid',
  gap: 5,
  color: '#B7C0BA',
  fontSize: 13,
  fontWeight: 750,
};

const inputStyle: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  borderRadius: 12,
  border: '1px solid #2A332F',
  background: 'rgba(13,17,16,.78)',
  color: 'white',
  padding: '10px 11px',
  fontSize: 15,
  fontWeight: 700,
  outline: 'none',
};

const automaticRowStyle: CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: 10,
  borderRadius: 12,
  border:
    '1px solid rgba(244,185,66,.24)',
  background: 'rgba(244,185,66,.10)',
  padding: '9px 10px',
};

const automaticTitleStyle: CSSProperties = {
  color: '#F4E3B7',
  fontSize: 12,
  fontWeight: 850,
};

const automaticTextStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 11,
  lineHeight: 1.3,
  marginTop: 2,
};

const smallButtonStyle: CSSProperties = {
  flexShrink: 0,
  borderRadius: 999,
  border:
    '1px solid rgba(244,185,66,.38)',
  background: 'rgba(244,185,66,.20)',
  color: '#F4E3B7',
  padding: '6px 9px',
  fontSize: 11,
  fontWeight: 850,
  cursor: 'pointer',
};

const searchContainerStyle: CSSProperties = {
  position: 'relative',
};

const searchHintStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 11,
  marginTop: 4,
};

const dropdownStyle: CSSProperties = {
  position: 'absolute',
  zIndex: 60,
  left: 0,
  right: 0,
  top: 'calc(100% + 5px)',
  maxHeight: 310,
  overflowY: 'auto',
  borderRadius: 14,
  border:
    '1px solid rgba(183,192,186,.32)',
  background: '#151A18',
  boxShadow:
    '0 20px 45px rgba(0,0,0,.45)',
  padding: 5,
};

const resultButtonStyle: CSSProperties = {
  width: '100%',
  display: 'grid',
  gap: 3,
  textAlign: 'left',
  border: 0,
  borderRadius: 10,
  background: 'transparent',
  color: 'white',
  padding: '9px 10px',
  cursor: 'pointer',
};

const resultNameStyle: CSSProperties = {
  fontSize: 14,
  fontWeight: 800,
};

const resultMetaStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 11,
  lineHeight: 1.25,
};

const noResultsStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 13,
  padding: 12,
};

const resultStyle: CSSProperties = {
  marginTop: 12,
  borderRadius: 16,
  border:
    '1px solid rgba(183,192,186,.22)',
  background: 'rgba(13,17,16,.72)',
  padding: 12,
};

const summaryStyle: CSSProperties = {
  display: 'grid',
  gap: 3,
};

const summaryTitleStyle: CSSProperties = {
  color: '#E7EBE7',
  fontSize: 15,
  fontWeight: 850,
  lineHeight: 1.25,
};

const summaryTextStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 12,
};

const optionListStyle: CSSProperties = {
  display: 'grid',
  gap: 10,
  marginTop: 11,
};

const optionCardStyle: CSSProperties = {
  borderRadius: 14,
  border:
    '1px solid rgba(183,192,186,.18)',
  background: 'rgba(28,35,32,.72)',
  padding: 11,
};

const optionHeaderStyle: CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: 10,
  alignItems: 'flex-start',
};

const optionRankStyle: CSSProperties = {
  color: '#E7EBE7',
  fontSize: 13,
  fontWeight: 850,
};

const optionMetaStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 11,
  marginTop: 2,
};

const changePillStyle: CSSProperties = {
  border: '1px solid',
  borderRadius: 999,
  padding: '5px 8px',
  fontSize: 10,
  fontWeight: 850,
  whiteSpace: 'nowrap',
};

const stepListStyle: CSSProperties = {
  display: 'grid',
  gap: 8,
  marginTop: 10,
};

const rideStepStyle: CSSProperties = {
  display: 'flex',
  gap: 9,
  alignItems: 'flex-start',
};

const routeBadgeStyle: CSSProperties = {
  minWidth: 42,
  maxWidth: 68,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  borderRadius: 10,
  background: '#F4B942',
  color: '#151A18',
  padding: '7px 8px',
  textAlign: 'center',
  fontSize: 14,
  fontWeight: 900,
};

const stepBodyStyle: CSSProperties = {
  minWidth: 0,
};

const operatorStyle: CSSProperties = {
  color: '#E7EBE7',
  fontSize: 12,
  fontWeight: 800,
};

const journeyLineStyle: CSSProperties = {
  color: '#B7C0BA',
  fontSize: 12,
  fontWeight: 700,
  lineHeight: 1.3,
  marginTop: 2,
};

const stepMetaStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 10,
  lineHeight: 1.3,
  marginTop: 2,
};

const walkStepStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 8,
  marginLeft: 12,
  borderRadius: 10,
  background: 'rgba(250,204,21,.09)',
  padding: '7px 9px',
};

const walkIconStyle: CSSProperties = {
  color: '#E98B3A',
  fontSize: 16,
  fontWeight: 900,
};

const walkTitleStyle: CSSProperties = {
  color: '#E98B3A',
  fontSize: 11,
  fontWeight: 850,
};

const walkTextStyle: CSSProperties = {
  color: '#a1a1aa',
  fontSize: 10,
  lineHeight: 1.3,
  marginTop: 2,
};

const noteStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 11,
  lineHeight: 1.4,
  marginTop: 10,
};

const messageStyle: CSSProperties = {
  display: 'grid',
  gap: 4,
};

const messageTitleStyle: CSSProperties = {
  color: '#E7EBE7',
  fontSize: 14,
  fontWeight: 850,
};

const messageTextStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 12,
  lineHeight: 1.4,
};
