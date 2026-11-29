'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { CSSProperties } from 'react';

type PassengerType =
  | 'adult'
  | 'child'
  | 'youngPerson'
  | 'u16';

interface FareEstimatorProps {
  recommendedFromAtco?: string;
  recommendedFromName?: string;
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
  error?: string;
}

interface OfficialFare {
  amount: number;
  formatted: string;
  productName: string;
  passenger: PassengerType;
  datasetId: number;
  sourceFile: string;
  amountSource: string;
  matrixDirection: 'forward' | 'reverse';
  validFrom: string | null;
  validTo: string | null;
}

interface RouteOption {
  patternId: string;
  routeId: string;
  routeShortName: string;
  routeLongName: string;
  operatorRef: string;
  operatorName: string;
  directionId: number | null;
  stopsAhead: number;
  tripCount: number;
  fare: OfficialFare | null;
  fareStatus: 'official' | 'not_published';
}

interface FareResponse {
  status:
    | 'official'
    | 'direct_routes_no_fare'
    | 'no_direct_route'
    | 'missing_stop'
    | 'same_stop'
    | 'error';
  from?: { atco: string; name: string };
  to?: { atco: string; name: string };
  routes?: RouteOption[];
  note?: string;
  error?: string;
}

export default function FareEstimator({
  recommendedFromAtco,
  recommendedFromName,
}: FareEstimatorProps) {
  const [fromStop, setFromStop] =
    useState<StopOption | null>(null);
  const [toStop, setToStop] =
    useState<StopOption | null>(null);
  const [passenger, setPassenger] =
    useState<PassengerType>('adult');
  const [automaticFrom, setAutomaticFrom] =
    useState(true);
  const [fare, setFare] =
    useState<FareResponse | null>(null);
  const [loading, setLoading] =
    useState(false);

  const recommendedFromStop = useMemo<StopOption | null>(() => {
    const atco = recommendedFromAtco?.trim();

    if (!atco) {
      return null;
    }

    return {
      atco,
      name: recommendedFromName?.trim() || atco,
      routeCount: 0,
      routes: [],
      operators: [],
    };
  }, [recommendedFromAtco, recommendedFromName]);

  const activeFromStop = automaticFrom
    ? recommendedFromStop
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

    async function loadFare() {
      setLoading(true);

      try {
        const params = new URLSearchParams({
          fromAtco: requestFromAtco,
          toAtco: requestToAtco,
          passenger,
        });

        const response = await fetch(
          `/api/fares/calculate?${params.toString()}`,
          {
            cache: 'no-store',
            signal: controller.signal,
          },
        );

        setFare(
          (await response.json()) as FareResponse,
        );
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }

        setFare({
          status: 'error',
          error:
            error instanceof Error
              ? error.message
              : 'Could not check fares',
        });
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void loadFare();

    return () => {
      controller.abort();
    };
  }, [fromAtco, toAtco, passenger]);

  const routes = useMemo(
    () => fare?.routes ?? [],
    [fare?.routes],
  );

  const officialRoutes = useMemo(
    () =>
      routes.filter(
        (route) => route.fare,
      ),
    [routes],
  );

  const badgeText = loading
    ? 'Checking'
    : officialRoutes.length > 0
      ? `${officialRoutes.length} official`
      : routes.length > 0
        ? `${routes.length} routes`
        : 'Surrey wide';

  return (
    <section style={cardStyle}>
      <div style={topRowStyle}>
        <div>
          <div style={eyebrowStyle}>Fare</div>
          <h2 style={titleStyle}>Check fare</h2>
        </div>

        <div style={statusStyle}>
          {badgeText}
        </div>
      </div>

      <p style={scopeStyle}>
        Published fares between Surrey stops
      </p>

      <div style={formStyle}>
        <StopSearchField
          key={`from-${activeFromStop?.atco ?? 'empty'}`}
          label="From"
          value={activeFromStop}
          onChange={(stop) => {
            setAutomaticFrom(false);
            setFromStop(stop);
          }}
          placeholder="Search stop or place"
        />

        <div style={autoRowStyle}>
          <div>
            <div style={autoTitleStyle}>
              {automaticFrom
                ? 'Boarding stop'
                : 'Starting stop'}
            </div>

            <div style={autoTextStyle}>
              {recommendedFromAtco
                ? `${
                    recommendedFromName ||
                    recommendedFromAtco
                  } is your current boarding stop.`
                : 'Choose a starting stop.'}
            </div>
          </div>

          {!automaticFrom &&
            recommendedFromAtco && (
              <button
                type="button"
                onClick={() =>
                  setAutomaticFrom(true)
                }
                style={smallButtonStyle}
              >
                Use recommended
              </button>
            )}
        </div>

        <StopSearchField
          key={`to-${toStop?.atco ?? 'empty'}`}
          label="To"
          value={toStop}
          onChange={setToStop}
          placeholder="Where are you going?"
        />

        <label style={labelStyle}>
          Passenger
          <select
            value={passenger}
            onChange={(event) =>
              setPassenger(
                event.target
                  .value as PassengerType,
              )
            }
            style={fieldStyle}
          >
            <option value="adult">
              Adult
            </option>
            <option value="child">
              Child
            </option>
            <option value="youngPerson">
              Young person 16 to 20
            </option>
            <option value="u16">
              Under 16
            </option>
          </select>
        </label>
      </div>

      <div style={resultStyle}>
        {!activeFromStop ? (
          <Message text="Choose a starting stop." />
        ) : !toStop ? (
          <Message text="Choose a destination to check fare." />
        ) : activeFromStop.atco ===
          toStop.atco ? (
          <Message text="Choose two different stops." />
        ) : loading ? (
          <Message text="Checking fares…" />
        ) : fare?.status ===
          'no_direct_route' ? (
          <Message
            title="No direct route"
            text={
              fare.note ||
              'Try the journey planner for connecting routes.'
            }
          />
        ) : fare?.status === 'error' ? (
          <Message
            title="Fare check unavailable"
            text={
              fare.error ||
              'Try again shortly.'
            }
          />
        ) : routes.length > 0 ? (
          <>
            <div style={summaryTitleStyle}>
              {fare?.from?.name ||
                activeFromStop.name}{' '}
              →{' '}
              {fare?.to?.name ||
                toStop.name}
            </div>

            <div style={summaryTextStyle}>
              {routes.length} direct route
              {routes.length === 1
                ? ''
                : 's'}{' '}
              · {officialRoutes.length} exact
              published fare
              {officialRoutes.length === 1
                ? ''
                : 's'}
            </div>

            <div style={routeListStyle}>
              {routes.map((route) => (
                <RouteFareCard
                  key={[
                    route.operatorRef,
                    route.routeId,
                    route.directionId,
                  ].join('-')}
                  route={route}
                />
              ))}
            </div>

            {fare?.note ? (
              <div style={noteStyle}>
                {fare.note}
              </div>
            ) : null}
          </>
        ) : (
          <Message
            title="Fare not available"
            text={
              fare?.note ||
              'No published fare found for this journey.'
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
  onChange,
  placeholder,
}: {
  label: string;
  value: StopOption | null;
  onChange: (stop: StopOption) => void;
  placeholder: string;
}) {
  const [query, setQuery] = useState(
    value?.name ?? '',
  );
  const [results, setResults] =
    useState<StopOption[]>([]);
  const [open, setOpen] =
    useState(false);
  const [searching, setSearching] =
    useState(false);
  const containerRef =
    useRef<HTMLDivElement>(null);

  useEffect(() => {
    function close(event: MouseEvent) {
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
      close,
    );

    return () =>
      document.removeEventListener(
        'mousedown',
        close,
      );
  }, []);

  useEffect(() => {
    const clean = query.trim();

    if (
      clean.length < 2 ||
      clean === value?.name
    ) {
      return;
    }

    const controller =
      new AbortController();

    const timer = window.setTimeout(
      async () => {
        setSearching(true);

        try {
          const params =
            new URLSearchParams({
              q: clean,
              limit: '12',
            });

          const response = await fetch(
            `/api/fare-stops?${params.toString()}`,
            {
              cache: 'no-store',
              signal:
                controller.signal,
            },
          );

          const data =
            (await response.json()) as StopSearchResponse;

          setResults(data.stops ?? []);
          setOpen(true);
        } catch {
          if (
            !controller.signal.aborted
          ) {
            setResults([]);
          }
        } finally {
          if (
            !controller.signal.aborted
          ) {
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
          onFocus={() =>
            results.length > 0 &&
            setOpen(true)
          }
          placeholder={placeholder}
          autoComplete="off"
          style={fieldStyle}
        />
      </label>

      {searching ? (
        <div style={hintStyle}>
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
                <strong>
                  {stop.name}
                </strong>
                <span style={resultMetaStyle}>
                  {stop.routes.length >
                  0
                    ? `Routes ${stop.routes.join(
                        ', ',
                      )}`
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

function RouteFareCard({
  route,
}: {
  route: RouteOption;
}) {
  const routeLabel =
    route.routeShortName ||
    route.routeId;

  return (
    <div style={routeCardStyle}>
      <div style={routeMainStyle}>
        <div style={routeBadgeStyle}>
          {routeLabel}
        </div>

        <div>
          <div style={operatorStyle}>
            {route.operatorName ||
              route.operatorRef}
          </div>
          <div style={routeDetailStyle}>
            {route.stopsAhead} stop
            {route.stopsAhead === 1
              ? ''
              : 's'}{' '}
            ahead
          </div>
        </div>
      </div>

      {route.fare ? (
        <div style={fareSideStyle}>
          <div style={officialStyle}>
            Official
          </div>
          <div style={priceStyle}>
            {route.fare.formatted}
          </div>
          <div style={productStyle}>
            {route.fare.productName}
          </div>
        </div>
      ) : (
        <div style={unavailableStyle}>
          Fare not
          <br />
          published
        </div>
      )}
    </div>
  );
}

function Message({
  title,
  text,
}: {
  title?: string;
  text: string;
}) {
  return (
    <div>
      {title ? (
        <div style={messageTitleStyle}>
          {title}
        </div>
      ) : null}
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
    'linear-gradient(180deg, rgba(28,35,32,.96), rgba(13,17,16,.96))',
  color: 'white',
  padding: 18,
  boxShadow:
    '0 20px 48px rgba(0,0,0,.26)',
};

const topRowStyle: CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: 10,
  alignItems: 'flex-start',
};

const eyebrowStyle: CSSProperties = {
  color: '#F8D98E',
  fontSize: 12,
  fontWeight: 850,
  textTransform: 'uppercase',
};

const titleStyle: CSSProperties = {
  margin: '3px 0 0',
  fontSize: 24,
  lineHeight: 1.05,
  fontWeight: 850,
};

const statusStyle: CSSProperties = {
  border:
    '1px solid rgba(244,185,66,.35)',
  borderRadius: 999,
  background:
    'rgba(244,185,66,.14)',
  color: '#F4E3B7',
  padding: '6px 9px',
  fontSize: 12,
  fontWeight: 850,
  whiteSpace: 'nowrap',
};

const scopeStyle: CSSProperties = {
  margin: '10px 0 0',
  color: '#8F9992',
  fontSize: 12,
  lineHeight: 1.45,
};

const formStyle: CSSProperties = {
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

const fieldStyle: CSSProperties = {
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

const autoRowStyle: CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: 10,
  borderRadius: 12,
  border:
    '1px solid rgba(244,185,66,.24)',
  background:
    'rgba(244,185,66,.10)',
  padding: '9px 10px',
};

const autoTitleStyle: CSSProperties = {
  color: '#F4E3B7',
  fontSize: 12,
  fontWeight: 850,
};

const autoTextStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 11,
  marginTop: 2,
};

const smallButtonStyle: CSSProperties = {
  flexShrink: 0,
  borderRadius: 999,
  border:
    '1px solid rgba(244,185,66,.38)',
  background:
    'rgba(244,185,66,.20)',
  color: '#F4E3B7',
  padding: '6px 9px',
  fontSize: 11,
  fontWeight: 850,
  cursor: 'pointer',
};

const searchContainerStyle: CSSProperties = {
  position: 'relative',
};

const hintStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 11,
  marginTop: 4,
};

const dropdownStyle: CSSProperties = {
  position: 'absolute',
  zIndex: 50,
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

const resultMetaStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 11,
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

const summaryTitleStyle: CSSProperties = {
  color: '#E7EBE7',
  fontSize: 15,
  fontWeight: 850,
};

const summaryTextStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 12,
  marginTop: 3,
};

const routeListStyle: CSSProperties = {
  display: 'grid',
  gap: 8,
  marginTop: 10,
};

const routeCardStyle: CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: 10,
  borderRadius: 13,
  border:
    '1px solid rgba(183,192,186,.18)',
  background:
    'rgba(28,35,32,.72)',
  padding: 10,
};

const routeMainStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 9,
};

const routeBadgeStyle: CSSProperties = {
  minWidth: 42,
  borderRadius: 10,
  background: '#F4B942',
  color: '#151A18',
  padding: '7px 8px',
  textAlign: 'center',
  fontSize: 14,
  fontWeight: 900,
};

const operatorStyle: CSSProperties = {
  color: '#E7EBE7',
  fontSize: 13,
  fontWeight: 800,
};

const routeDetailStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 11,
  marginTop: 2,
};

const fareSideStyle: CSSProperties = {
  flexShrink: 0,
  textAlign: 'right',
};

const officialStyle: CSSProperties = {
  color: '#A7E8C5',
  fontSize: 10,
  fontWeight: 900,
  textTransform: 'uppercase',
};

const priceStyle: CSSProperties = {
  fontSize: 25,
  lineHeight: 1,
  fontWeight: 900,
  marginTop: 2,
};

const productStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 10,
  marginTop: 3,
  maxWidth: 120,
};

const unavailableStyle: CSSProperties = {
  flexShrink: 0,
  color: '#F0AB65',
  fontSize: 11,
  lineHeight: 1.25,
  textAlign: 'right',
  fontWeight: 750,
};

const noteStyle: CSSProperties = {
  color: '#8F9992',
  fontSize: 11,
  lineHeight: 1.4,
  marginTop: 10,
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
  marginTop: 3,
};
