'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { PassengerType } from '@/lib/unibus/types';
import { fetchWithDeadline, isAbortError } from '@/lib/clientFetch';
import GetOffAlert from '@/components/GetOffAlert';
import { formatLondonClock, getLondonServiceClock, londonServiceSecondsToEpochMs } from '@/lib/time/london';

interface StopOption {
  label?: string;
  placeId: string;
  name: string;
  preferredAtco: string | null;
  memberAtcos: string[];
  routes: string[];
  operators: string[];
  distanceM?: number;
}

interface RideStep {
  type: 'ride';
  patternId: string;
  routeId: string;
  routeShortName: string;
  routeLongName: string;
  operatorRef: string;
  operatorName: string;
  boardAtco: string;
  boardName: string;
  alightAtco: string;
  alightName: string;
  boardPlatformCode?: string | null;
  alightPlatformCode?: string | null;
  stops: number;
  schedule?: {
    status: 'Scheduled';
    tripId: string;
    serviceDate: string;
    travelDate: string;
    arrivalTravelDate: string;
    headsign: string;
    departureTime: string;
    arrivalTime: string;
    durationMins: number;
    boardIndex: number;
    alightIndex: number;
  };
}

interface WalkStep {
  type: 'walk';
  fromName: string;
  toName: string;
  distanceM: number;
  walkMins: number;
}

type JourneyStep = RideStep | WalkStep;

export interface JourneyOption {
  id: string;
  kind: 'direct' | 'transfer';
  changes: number;
  totalStops: number;
  totalWalkMins: number;
  durationMins: number | null;
  departureTime: string | null;
  arrivalTime: string | null;
  informationStatus: 'Scheduled' | 'Schedule unavailable';
  steps: JourneyStep[];
  legs: RideStep[];
}

interface JourneyResponse {
  searchLimited?: boolean;
  status: string;
  informationStatus?: 'Scheduled' | 'Schedule unavailable';
  options?: JourneyOption[];
  note?: string;
  error?: string;
}

interface FareProduct {
  status: 'official' | 'ambiguous';
  formatted: string | null;
  productKind: string;
  productName: string;
  provenance: string;
  validFrom: string | null;
  validTo: string | null;
  reason?: string;
  datasetUpdatedAt?: string | null;
}


const STOP_SEARCH_TIMEOUT_MS = 4_000;
const JOURNEY_TIMEOUT_MS = 6_000;
const FARE_TIMEOUT_MS = 6_000;

interface FareResponse {
  status: 'official' | 'ambiguous' | 'unavailable' | 'no_direct_route' | 'stop_not_found';
  products: FareProduct[];
  note: string;
  travelDate?: string;
}

interface LegFare {
  leg: RideStep;
  response: FareResponse;
}

type JourneyAccessibilityPreference =
  | 'standard'
  | 'less_walking'
  | 'step_free';

interface FirstLegEtaDeparture {
  informationStatus: 'Estimated' | 'Scheduled';
  tripId: string;
  patternId: string;
  serviceDate: string;
  departureTime: string;
  scheduledDepartureTime: string;
  estimatedDepartureTime: string | null;
  minutesUntil: number | null;
  liveEvidence: null | {
    method: 'Model C' | 'B1 current-delay persistence';
    confidence: 'high';
    ageSeconds: number;
    model: null | {
      modelId: 'C';
      artifactSha256: string;
      featureCount: 34;
      historyAvailable: boolean;
      historyCount900s: number;
    };
  };
}

interface FirstLegEtaResponse {
  status?: string;
  departures?: FirstLegEtaDeparture[];
  note?: string;
}

export interface SharedPlanContext {
  accessibility?: JourneyAccessibilityPreference;
  from: StopOption | null;
  to: StopOption | null;
  passenger: PassengerType;
  departureAt: string | null;
  selectedJourney: JourneyOption | null;
}

export default function JourneyTicketsPlanner({
  nearestStopAtco,
  nearestStopName,
  initialFocus = 'journey',
  sharedContext,
  onContextChange,
  contextRevision = 0,
  active = true,
}: {
  contextRevision?: number;
  active?: boolean;
  nearestStopAtco?: string;
  nearestStopName?: string;
  initialFocus?: 'journey' | 'fare';
  sharedContext?: SharedPlanContext | null;
  onContextChange?: (context: SharedPlanContext) => void;
}) {
  const [from, setFrom] = useState<StopOption | null>(sharedContext?.from ?? null);
  const [to, setTo] = useState<StopOption | null>(sharedContext?.to ?? null);
  const [passenger, setPassenger] = useState<PassengerType>(sharedContext?.passenger ?? 'adult');
  const [departureAt, setDepartureAt] = useState<string | null>(sharedContext?.departureAt ?? null);
  const [journeyState, setJourneyState] = useState<{ requestKey: string; response: JourneyResponse } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(sharedContext?.selectedJourney?.id ?? null);
  const [legFareState, setLegFareState] = useState<{ requestKey: string; fares: LegFare[] } | null>(null);
  const [firstLegEtaState, setFirstLegEtaState] = useState<{ requestKey: string; response: FirstLegEtaResponse } | null>(null);
  const [accessibility, setAccessibility] = useState<JourneyAccessibilityPreference>(sharedContext?.accessibility ?? 'standard');
  const appliedContextRevision = useRef(contextRevision);
  useEffect(() => {
    if (!sharedContext || appliedContextRevision.current === contextRevision) return;
    const timer = window.setTimeout(() => {
      appliedContextRevision.current = contextRevision;
      setFrom(sharedContext.from); setTo(sharedContext.to); setPassenger(sharedContext.passenger);
      setDepartureAt(sharedContext.departureAt); setSelectedId(sharedContext.selectedJourney?.id ?? null);
      setAccessibility(sharedContext.accessibility ?? 'standard');
    }, 0);
    return () => window.clearTimeout(timer);
  }, [contextRevision, sharedContext]);
  const fareRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      try {
        const stored = window.localStorage.getItem('unibus-user-profile');
        const profile = stored ? JSON.parse(stored) as { accessibility?: string } : null;
        setAccessibility(
          profile?.accessibility === 'lessWalking'
            ? 'less_walking'
            : profile?.accessibility === 'stepFree'
              ? 'step_free'
              : 'standard',
        );
      } catch {
        setAccessibility('standard');
      }
    }, 0);

    return () => window.clearTimeout(timer);
  }, [active]);

  const [nearestLoading, setNearestLoading] = useState(false);

  async function chooseNearestOrigin() {
    if (!nearestStopAtco || nearestLoading) return;
    setNearestLoading(true);
    try {
      const response = await fetchWithDeadline(
        `/api/stops?q=${encodeURIComponent(nearestStopAtco)}&limit=4`,
        { cache: 'no-store' },
        STOP_SEARCH_TIMEOUT_MS,
      );
      if (!response.ok) return;
      const data = await response.json() as { places?: StopOption[] };
      const place = data.places?.find((candidate) => candidate.memberAtcos.includes(nearestStopAtco)) ?? data.places?.[0] ?? null;
      if (place) setFrom(place);
    } catch {
      // Keep the field fully editable if the location-derived stop cannot be resolved.
    } finally {
      setNearestLoading(false);
    }
  }

  const journeyRequestKey = from && to && from.placeId !== to.placeId
    ? `${from.placeId}|${to.placeId}|${departureAt ?? 'now'}|${accessibility}`
    : null;
  const journey = journeyRequestKey && journeyState?.requestKey === journeyRequestKey
    ? journeyState.response
    : null;
  const journeyLoading = Boolean(journeyRequestKey && journeyState?.requestKey !== journeyRequestKey);

  useEffect(() => {
    if (!journeyRequestKey || !from || !to) {
      return;
    }
    const controller = new AbortController();
    const params = new URLSearchParams({
      fromPlace: from.placeId,
      toPlace: to.placeId,
      departureAt: departureAt ?? new Date().toISOString(),
      limit: '5',
      accessibility,
    });
    fetchWithDeadline(`/api/journey-planner?${params.toString()}`, { cache: 'no-store', signal: controller.signal }, JOURNEY_TIMEOUT_MS)
      .then(async (response) => ({ ok: response.ok, data: await response.json() as JourneyResponse }))
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setJourneyState({ requestKey: journeyRequestKey, response: data });
        const first = data.options?.[0] ?? null;
        setSelectedId((current) => data.options?.some((option) => option.id === current) ? current : first?.id ?? null);
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setJourneyState({
            requestKey: journeyRequestKey,
            response: {
              status: 'error',
              error: isAbortError(error)
                ? 'Journey search took too long, so UniBus stopped it rather than leaving this page stuck.'
                : error instanceof Error ? error.message : 'Journey unavailable.',
            },
          });
        }
      })
    return () => controller.abort();
  }, [from, to, departureAt, accessibility, journeyRequestKey]);

  const selectedJourney = useMemo(
    () => journeyRequestKey
      ? journey?.options?.find((option) => option.id === selectedId) ?? journey?.options?.[0] ?? null
      : null,
    [journey?.options, journeyRequestKey, selectedId],
  );

  useEffect(() => {
    onContextChange?.({ from, to, passenger, departureAt, selectedJourney, accessibility });
  }, [from, to, passenger, departureAt, selectedJourney, accessibility, onContextChange]);

  const firstLeg = selectedJourney?.legs[0] ?? null;
  const firstLegEtaRequestKey = firstLeg?.schedule
    ? [firstLeg.patternId, firstLeg.schedule.tripId, firstLeg.schedule.serviceDate, firstLeg.boardAtco, departureAt ?? 'now'].join('|')
    : null;
  const firstLegEta = firstLegEtaRequestKey && firstLegEtaState?.requestKey === firstLegEtaRequestKey
    ? firstLegEtaState.response.departures?.[0] ?? null
    : null;
  const firstLegEtaLoading = Boolean(firstLegEtaRequestKey && firstLegEtaState?.requestKey !== firstLegEtaRequestKey);

  useEffect(() => {
    if (!firstLeg?.schedule || !firstLegEtaRequestKey) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      stop: firstLeg.boardAtco,
      departureAt: departureAt ?? new Date().toISOString(),
      patternId: firstLeg.patternId,
      tripId: firstLeg.schedule.tripId,
      serviceDate: firstLeg.schedule.serviceDate,
      operatorRef: firstLeg.operatorRef,
      lineRef: firstLeg.routeShortName || firstLeg.routeId,
      limit: '1',
    });
    let inFlight = false;
    const refresh = async () => {
      if (inFlight || controller.signal.aborted) return;
      inFlight = true;
      params.set('departureAt', departureAt ?? new Date().toISOString());
      try {
        const result = await fetchWithDeadline(`/api/eta?${params.toString()}`, {cache:'no-store',signal:controller.signal},14_000);
        const response = await result.json() as FirstLegEtaResponse;
        if (!controller.signal.aborted) setFirstLegEtaState({requestKey:firstLegEtaRequestKey!,response});
      } catch {
        if (!controller.signal.aborted) setFirstLegEtaState({requestKey:firstLegEtaRequestKey!,response:{status:'unavailable',departures:[]}});
      } finally { inFlight = false; }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 15_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [firstLeg, firstLegEtaRequestKey, departureAt]);

  const fareRequestKey = selectedJourney ? `${selectedJourney.legs.map(leg=>[leg.patternId,leg.boardAtco,leg.alightAtco,leg.schedule?.tripId,leg.schedule?.serviceDate].join('|')).join(';')}|${passenger}` : null;
  const legFares = fareRequestKey && legFareState?.requestKey === fareRequestKey
    ? legFareState.fares
    : [];
  const fareLoading = Boolean(fareRequestKey && legFareState?.requestKey !== fareRequestKey);

  useEffect(() => {
    if (!selectedJourney || selectedJourney.legs.length === 0 || !fareRequestKey) {
      return;
    }
    const controller = new AbortController();
    Promise.all(selectedJourney.legs.map(async (leg) => {
      const params = new URLSearchParams({
        fromAtco: leg.boardAtco,
        toAtco: leg.alightAtco,
        passenger,
        patternId: leg.patternId,
        boardAtco: leg.boardAtco,
        alightAtco: leg.alightAtco,
      });
      if (leg.schedule?.travelDate && /^\d{4}-\d{2}-\d{2}$/.test(leg.schedule.travelDate)) {
        params.set('date', leg.schedule.travelDate);
      }
      const response = await fetchWithDeadline(`/api/fares/calculate?${params.toString()}`, { cache: 'no-store', signal: controller.signal }, FARE_TIMEOUT_MS);
      return { leg, response: await response.json() as FareResponse };
    }))
      .then((fares) => setLegFareState({ requestKey: fareRequestKey, fares }))
      .catch(() => {
        if (!controller.signal.aborted) setLegFareState({ requestKey: fareRequestKey, fares: [] });
      })
    return () => controller.abort();
  }, [fareRequestKey, selectedJourney, passenger]);

  useEffect(() => {
    if (initialFocus === 'fare' && fareRef.current) {
      fareRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [initialFocus]);

  const options = journeyRequestKey ? journey?.options ?? [] : [];

  return (
    <div style={styles.shell}>
      <section style={styles.card}>
        <h2 style={styles.title}>Journey and fare</h2>
        <p style={styles.muted}>Choose your stops and departure time.</p>
        {accessibility !== 'standard' && (
          <p style={styles.preferenceNote}>
            {accessibility === 'less_walking'
              ? 'Saved preference applied: routes are ranked to reduce inter-stop walking.'
              : 'Saved preference applied: only routes without inter-stop walking links are shown. Step-free access itself is not proven by the available data.'}
          </p>
        )}

        <div style={styles.fields}>
          <div style={styles.originField}>
            <PlaceSearch label="From" value={from} onChange={setFrom} placeholder="Search a stop or place" />
            {!from && nearestStopAtco && nearestStopName && (
              <button type="button" onClick={() => { void chooseNearestOrigin(); }} disabled={nearestLoading} style={styles.nearestButton}>
                {nearestLoading ? 'Finding nearest stop…' : `Use nearest: ${nearestStopName}`}
              </button>
            )}
          </div>
          <PlaceSearch label="To" value={to} onChange={setTo} placeholder="Where are you going?" />
          <label style={styles.label}>
            <span>Leave</span>
            <div style={styles.timeControl}>
              <button type="button" onClick={() => setDepartureAt(null)} style={{ ...styles.nowButton, ...(departureAt === null ? styles.nowButtonActive : {}) }}>Now</button>
              <input
                type="datetime-local"
                value={departureAt ? isoToLocalInput(departureAt) : ''}
                onChange={(event) => {
                  const value = event.target.value;
                  if (!value) { setDepartureAt(null); return; }
                  const [date, clock] = value.split('T');
                  const [hours, minutes] = clock.split(':').map(Number);
                  setDepartureAt(new Date(londonServiceSecondsToEpochMs(date, hours * 3600 + minutes * 60)).toISOString());
                }}
                style={styles.timeInput}
                aria-label="Departure date and time (London time)"
              />
            </div>
          </label>
          <label style={styles.label}>
            <span>Passenger</span>
            <select value={passenger} onChange={(event) => setPassenger(event.target.value as PassengerType)} style={styles.select}>
              <option value="adult">Adult</option>
              <option value="student">Student</option>
              <option value="child">Child</option>
              <option value="u16">Under 16</option>
              <option value="youngPerson">Young person</option>
              <option value="senior">Senior / concession</option>
              <option value="group">Group / family</option>
            </select>
          </label>
        </div>
      </section>

      <section style={styles.card} aria-busy={journeyLoading}>
        <div style={styles.sectionTop}>
          <div>
            <div style={styles.kicker}>Journey</div>
            <h3 style={styles.sectionTitle}>{journey?.informationStatus === 'Schedule unavailable' ? 'Route options' : 'Published trip options'}</h3>
          </div>
          <TrustBadge text={journeyLoading ? 'Checking' : journey?.informationStatus === 'Schedule unavailable' ? 'Route pattern only' : journey?.informationStatus ?? 'Scheduled when proven'} tone={journey?.informationStatus === 'Scheduled' ? 'scheduled' : 'neutral'} />
        </div>

        {!from || !to ? (
          <Empty text="Choose where you are travelling from and to." />
        ) : journeyLoading ? (
          <Empty text="Checking exact service patterns and published trips…" />
        ) : options.length === 0 ? (
          <Empty text={journey?.note || journey?.error || 'No journey could be proven for these places.'} />
        ) : (
          <div style={styles.optionList}>
            {journey?.note && <details style={styles.note}><summary>About these options</summary>{journey.note}</details>}
            {journey?.searchLimited && <div role="status" style={styles.unavailable}>Some routes may be missing. A better option may exist.</div>}
            {options.map((option) => {
              const selected = selectedJourney?.id === option.id;
              const changeSummary = journeyChangeSummary(option);
              return (
                <button key={option.id} type="button" onClick={() => setSelectedId(option.id)} style={{ ...styles.option, ...(selected ? styles.optionSelected : {}) }}>
                  <div style={styles.optionHeadline}>
                    <div>
                      <strong style={styles.timeLine}>
                        {option.departureTime && option.arrivalTime ? formatOptionTimes(option) : option.kind === 'direct' ? 'Direct route' : `${option.changes} change${option.changes === 1 ? '' : 's'}`}
                      </strong>
                      <span style={styles.optionMeta}>
                        {option.informationStatus === 'Schedule unavailable'
                          ? `${option.legs.length} bus${option.legs.length === 1 ? '' : 'es'} · verified service pattern`
                          : `${option.durationMins !== null ? `${option.durationMins} min from boarding · ` : ''}${option.changes === 0 ? 'Direct' : `${option.changes} change${option.changes === 1 ? '' : 's'}`}`}
                      </span>
                    </div>
                    <TrustBadge text={option.informationStatus === 'Schedule unavailable' ? 'Route pattern' : option.informationStatus} tone={option.informationStatus === 'Scheduled' ? 'scheduled' : 'neutral'} />
                  </div>
                  <span style={styles.optionMeta}>Board at {option.legs[0]?.boardName}{option.totalWalkMins ? ` · ${option.totalWalkMins} min walking in this journey` : ''}</span>
                  <div style={styles.routeChips}>
                    {option.legs.map((leg) => <span key={`${option.id}-${leg.patternId}`} style={styles.routeChip}>{leg.operatorName} {leg.routeShortName || leg.routeId}</span>)}
                  </div>
                  {changeSummary && (
                    <span style={styles.optionTransfer}>{changeSummary}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {selectedJourney && (
        <section style={styles.card}>
          <div style={styles.kicker}>Journey details</div>
          {firstLegEtaLoading ? (
            <div style={styles.etaChecking}>Checking the first bus against fresh live evidence…</div>
          ) : firstLegEta?.informationStatus === 'Estimated' && firstLegEta.liveEvidence ? (
            <div style={styles.liveEtaBanner}>
              <div style={styles.liveEtaTop}>
                <strong>{firstLegEta.liveEvidence.method === 'Model C' ? 'UniBus prediction' : 'Live first bus'} · {etaCountdown(firstLegEta.minutesUntil)}</strong>
                <TrustBadge text="Estimated" tone="estimated" />
              </div>
              <div style={styles.liveEtaDetail}>Estimated {firstLegEta.estimatedDepartureTime} · Scheduled {firstLegEta.scheduledDepartureTime} · live vehicle updated {formatEtaAge(firstLegEta.liveEvidence.ageSeconds)} ago</div>
              <div style={styles.liveEtaSource}>
                {firstLegEta.liveEvidence.method === 'Model C'
                  ? `Model prediction · high-confidence live match${firstLegEta.liveEvidence.model?.historyAvailable ? ` · ${firstLegEta.liveEvidence.model.historyCount900s} prior live snapshots` : ''}`
                  : 'Live estimate · high-confidence live match'}
              </div>
            </div>
          ) : firstLeg?.schedule ? (
            <div style={styles.scheduledEtaBanner}>Scheduled departure {firstLeg.schedule.departureTime}. Live estimate not available.</div>
          ) : null}
          <div style={styles.timeline}>
            {selectedJourney.steps.map((step, index) => step.type === 'ride' ? (
              <div key={`${step.patternId}-${index}`} style={styles.timelineRow}>
                <div style={styles.timelineRail}><span style={styles.dot} /><span style={styles.line} /></div>
                <div style={styles.timelineBody}>
                  <div style={styles.timelineTop}>
                    <strong>{step.schedule ? `${formatJourneyClock(step.schedule.departureTime, step.schedule.travelDate)} · ${step.boardName}${step.boardPlatformCode ? ` · ${step.boardPlatformCode}` : ''}` : `Board at ${step.boardName}${step.boardPlatformCode ? ` · ${step.boardPlatformCode}` : ''}`}</strong>
                    <span style={styles.routeChip}>{step.routeShortName || step.routeId}</span>
                  </div>
                  <div style={styles.muted}>{step.operatorName}{step.schedule?.headsign ? ` · towards ${step.schedule.headsign}` : ''}</div>
                  <div style={styles.timelineArrival}>{step.schedule ? `${formatJourneyClock(step.schedule.arrivalTime, step.schedule.arrivalTravelDate)} · ${step.alightName}${step.alightPlatformCode ? ` · ${step.alightPlatformCode}` : ''}` : `Alight at ${step.alightName}${step.alightPlatformCode ? ` · ${step.alightPlatformCode}` : ''}`}</div>
                  <div style={styles.sourceLine}>{step.schedule ? 'Scheduled · published timetable' : 'Verified service pattern · published trip time unavailable'}</div>
                  {step.schedule && (
                    <GetOffAlert
                      key={[
                        'get-off',
                        step.patternId,
                        step.schedule.tripId,
                        step.schedule.serviceDate,
                        step.boardAtco,
                        step.alightAtco,
                        step.schedule.boardIndex,
                        step.schedule.alightIndex,
                      ].join('|')}
                      patternId={step.patternId}
                      tripId={step.schedule.tripId}
                      boardIndex={step.schedule.boardIndex}
                      alightIndex={step.schedule.alightIndex}
                      serviceDate={step.schedule.serviceDate}
                      boardAtco={step.boardAtco}
                      alightAtco={step.alightAtco}
                      alightName={step.alightName}
                      routeLabel={step.routeShortName || step.routeId}
                      operatorName={step.operatorName}
                    />
                  )}
                </div>
              </div>
            ) : (
              <div key={`walk-${index}`} style={styles.timelineRow}>
                <div style={styles.timelineRail}><span style={styles.walkDot}>↗</span><span style={styles.line} /></div>
                <div style={styles.timelineBody}>
                  <strong>{samePassengerPlaceName(step.fromName, step.toName) ? `Walk within ${step.fromName}` : `Walk ${step.walkMins} min`}</strong>
                  <div style={styles.muted}>{samePassengerPlaceName(step.fromName, step.toName) ? `About ${step.walkMins} min · ${step.distanceM} m between boarding points` : `${step.fromName} → ${step.toName} · ${step.distanceM} m`}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div ref={fareRef} />
      <section style={styles.card} aria-busy={fareLoading}>
        <div style={styles.sectionTop}>
          <div>
            <div style={styles.kicker}>Tickets</div>
            <h3 style={styles.sectionTitle}>Tickets and fares</h3>
          </div>
          <TrustBadge text="Published fares" tone="official" />
        </div>

        {!selectedJourney ? (
          <Empty text="Choose a journey to check tickets for that exact service pattern." />
        ) : fareLoading ? (
          <Empty text="Checking the official fare tables for this passenger…" />
        ) : legFares.length === 0 ? (
          <Empty text="Fare unavailable. UniBus will not guess a price." />
        ) : (
          <div style={styles.fareLegs}>
            {legFares.map(({ leg, response }, index) => (
              <div key={`${leg.patternId}-${index}`} style={styles.fareLeg}>
                <div style={styles.fareLegTitle}>{leg.operatorName} {leg.routeShortName || leg.routeId}</div>
                <div style={styles.muted}>{leg.boardName} → {leg.alightName}</div>
                {response.products.length === 0 ? (
                  <div style={styles.unavailable}>{response.note || 'Exact published fare unavailable.'}</div>
                ) : (
                  <div style={styles.productList}>
                    {response.products.map((product) => (
                      <div key={`${product.productName}-${product.productKind}`} style={styles.product}>
                        <div>
                          <strong>{friendlyFareLabel(passenger, product.productKind, product.productName)}</strong>
                          {friendlyFareLabel(passenger, product.productKind, product.productName) !== product.productName && <div style={styles.publishedProduct}>Published product: {product.productName}</div>}
                          <div style={styles.sourceLine}>{product.provenance}</div>
                          {(product.validFrom || product.validTo) && <div style={styles.validity}>{formatValidity(product.validFrom, product.validTo)}</div>}
                          {product.datasetUpdatedAt && <div style={styles.validity}>Fare source updated {formatSourceDate(product.datasetUpdatedAt)}</div>}
                        </div>
                        {product.status === 'official' ? (
                          <strong style={styles.price}>{product.formatted}</strong>
                        ) : (
                          <span style={styles.ambiguous}>Price withheld</span>
                        )}
                        {product.reason && <div style={styles.ambiguityReason}>{product.reason}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        <details style={styles.trustFoot}><summary>Fare details</summary>Prices apply to the selected boarding stop, destination and passenger. Conflicting published prices are not shown.{selectedJourney && selectedJourney.legs.length > 1 ? ' Each bus leg is priced separately unless a published through-ticket is available.' : ''}</details>
      </section>
    </div>
  );
}

function PlaceSearch({ label, value, onChange, placeholder }: { label: string; value: StopOption | null; onChange: (value: StopOption | null) => void; placeholder: string }) {
  const listId = useId();
  const [activeIndex, setActiveIndex] = useState(0);
  const [queryState, setQueryState] = useState({
    sourcePlaceId: value?.placeId ?? null,
    text: value?.label ?? value?.name ?? '',
  });
  const [results, setResults] = useState<StopOption[]>([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const valuePlaceId = value?.placeId ?? null;
  const query = queryState.sourcePlaceId === valuePlaceId
    ? queryState.text
    : value?.label ?? value?.name ?? '';
  const trimmedQuery = query.trim();
  const searchActive = trimmedQuery.length >= 2 && !(value && (trimmedQuery === value.name || trimmedQuery === value.label));
  const choose = (result: StopOption) => { onChange(result); setQueryState({sourcePlaceId:result.placeId,text:result.label ?? result.name}); setOpen(false); setSearchError(null); };

  useEffect(() => {
    if (!searchActive) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      setSearchError(null);
      fetchWithDeadline(
        `/api/stops?q=${encodeURIComponent(trimmedQuery)}&limit=10`,
        { cache: 'no-store', signal: controller.signal },
        STOP_SEARCH_TIMEOUT_MS,
      )
        .then(async (response) => {
          if (!response.ok) throw new Error('Stop search is unavailable right now.');
          return response.json();
        })
        .then((data) => {
          if (controller.signal.aborted) return;
          setResults((data.places ?? []) as StopOption[]);
          setActiveIndex(0);
          setOpen(true);
        })
        .catch((error) => {
          if (!controller.signal.aborted) {
            setResults([]);
            setOpen(true);
            setSearchError(isAbortError(error) ? 'Stop search took too long. Try again.' : 'Stop search is unavailable right now.');
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 140);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [searchActive, trimmedQuery]);

  return (
    <label style={styles.label}>
      <span>{label}</span>
      <div style={styles.searchWrap}>
        <input
          aria-label={label}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open && searchActive}
          aria-controls={open && searchActive ? listId : undefined}
          aria-activedescendant={open && searchActive && results[activeIndex] ? listId + '-' + activeIndex : undefined}
          onKeyDown={event => {
            if (event.key === 'Escape') { setOpen(false); return; }
            if (!searchActive || !results.length) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault(); setOpen(true);
              setActiveIndex(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
            } else if (event.key === 'Enter' && open) { event.preventDefault(); choose(results[activeIndex] ?? results[0]); }
          }}
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            const text = event.target.value;
            setQueryState({ sourcePlaceId: null, text });
            setSearchError(null);
            setOpen(true);
            if (text.trim().length < 2) setResults([]);
            if (value) onChange(null);
          }}
          placeholder={placeholder}
          style={styles.input}
          autoComplete="off"
        />
        {open && searchActive && (
          <div style={styles.dropdown} id={listId} role="listbox" aria-label={label + ' suggestions'}>
            {searching && <div style={styles.searchMessage}>Searching Surrey stops…</div>}
            {!searching && searchError && <div style={styles.searchError}>{searchError}</div>}
            {!searching && !searchError && results.length === 0 && <div style={styles.searchMessage}>No matching passenger stop place found.</div>}
            {!searching && !searchError && results.map((result,index) => (
              <button key={result.placeId} id={listId + '-' + index} role="option" aria-selected={activeIndex === index} tabIndex={-1} type="button" style={{...styles.result,...(activeIndex === index ? {outline:'2px solid #FFD36B',outlineOffset:-2} : {})}} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(result)}>
                <strong>{result.label ?? result.name}</strong>
                <span style={styles.resultMeta}>{result.routes.slice(0, 5).join(' · ') || 'Passenger stop place'}{result.memberAtcos.length > 1 ? ` · ${result.memberAtcos.length} boarding points` : ''}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </label>
  );
}

function TrustBadge({ text, tone }: { text: string; tone: 'estimated' | 'scheduled' | 'official' | 'neutral' }) {
  const style = tone === 'estimated' ? styles.badgeEstimated : tone === 'scheduled' ? styles.badgeScheduled : tone === 'official' ? styles.badgeOfficial : styles.badgeNeutral;
  return <span style={{ ...styles.badge, ...style }}>{text}</span>;
}

function Empty({ text }: { text: string }) {
  return <div style={styles.empty}>{text}</div>;
}

function isoToLocalInput(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `${getLondonServiceClock(date).dateKey}T${formatLondonClock(date)}`;
}

function etaCountdown(minutes: number | null): string {
  if (minutes === null) return 'Estimated';
  if (minutes <= 0) return 'Due now';
  if (minutes === 1) return '1 min';
  return `${minutes} min`;
}

function formatEtaAge(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return 'recently';
  if (seconds < 60) return `${Math.round(seconds)} sec`;
  return `${Math.floor(seconds / 60)} min`;
}

function formatOptionTimes(option: JourneyOption): string {
  const first = option.legs[0]?.schedule;
  const last = option.legs.at(-1)?.schedule;
  if (!first || !last || !option.departureTime || !option.arrivalTime) return `${option.departureTime ?? '—'} → ${option.arrivalTime ?? '—'}`;
  return `${formatJourneyClock(option.departureTime, first.travelDate)} → ${formatJourneyClock(option.arrivalTime, last.arrivalTravelDate)}`;
}

function formatJourneyClock(clock: string, travelDate: string): string {
  const today = londonDate();
  if (!travelDate || travelDate === today) return clock;
  const tomorrow = addIsoDays(today, 1);
  if (travelDate === tomorrow) return `${clock} tomorrow`;
  return `${clock} · ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(`${travelDate}T12:00:00Z`))}`;
}

function londonDate(): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function addIsoDays(value: string, days: number): string {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function formatSourceDate(value: string): string {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(parsed) : value.slice(0, 10);
}

function samePassengerPlaceName(left: string, right: string): boolean {
  const normalise = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  return normalise(left) === normalise(right);
}

function journeyChangeSummary(option: JourneyOption): string | null {
  if (option.legs.length < 2) return null;

  const changes: string[] = [];

  for (let index = 0; index + 1 < option.legs.length; index += 1) {
    const current = option.legs[index];
    const next = option.legs[index + 1];

    changes.push(
      samePassengerPlaceName(current.alightName, next.boardName)
        ? current.alightName
        : `${current.alightName} → ${next.boardName}`,
    );
  }

  return changes.length > 0 ? `Change at ${changes.join(' · ')}` : null;
}

function friendlyFareLabel(passenger: PassengerType, kind: string, publishedName: string): string {
  const passengerLabel = ({
    adult: 'Adult',
    student: 'Student',
    child: 'Child',
    u16: 'Under 16',
    youngPerson: 'Young person',
    senior: 'Senior / concession',
    group: 'Group / family',
  } as const)[passenger];
  const kindLabel: Record<string, string> = {
    single: 'Single',
    return: 'Return',
    openReturn: 'Open return',
    day: 'Day ticket',
    weekly: 'Week',
    monthly: 'Month',
    group: 'Group ticket',
  };
  const suffix = kindLabel[kind];
  return suffix ? `${passengerLabel} ${suffix}` : publishedName;
}

function formatValidity(from: string | null, to: string | null): string {
  const today = londonDate();
  const farFuture = to && /^\d{4}-\d{2}-\d{2}/.test(to) && Number(to.slice(0, 4)) >= Number(today.slice(0, 4)) + 25;
  const active = (!from || from.slice(0, 10) <= today) && (!to || to.slice(0, 10) >= today);
  if (active && farFuture) return 'Currently valid · publisher has supplied open-ended validity';
  if (active && from && !to) return `Currently valid · published from ${from.slice(0, 10)}`;
  if (from && to) return `Published validity ${from.slice(0, 10)} to ${to.slice(0, 10)}`;
  if (from) return `Published from ${from.slice(0, 10)}`;
  if (to) return `Published until ${to.slice(0, 10)}`;
  return '';
}

const styles: Record<string, CSSProperties> = {
  shell: { display: 'grid', gap: 14 },
  card: { background: '#111A16', border: '1px solid rgba(255,255,255,.08)', borderRadius: 22, padding: 16, boxShadow: '0 14px 36px rgba(0,0,0,.18)' },
  kicker: { color: '#FFD36B', fontSize: 11, fontWeight: 900, letterSpacing: 1, textTransform: 'uppercase' },
  title: { color: '#F8FAF8', margin: '5px 0 6px', fontSize: 20, lineHeight: 1.18 },
  sectionTitle: { color: '#F8FAF8', margin: '3px 0 0', fontSize: 17 },
  muted: { color: '#A7B1AA', fontSize: 12, lineHeight: 1.45 },
  preferenceNote: { margin: '8px 0 0', borderRadius: 10, border: '1px solid rgba(255,194,71,.2)', background: 'rgba(255,194,71,.055)', color: '#D7C99E', padding: '8px 10px', fontSize: 10, lineHeight: 1.45 },
  fields: { display: 'grid', gap: 12, marginTop: 16 },
  originField: { display: 'grid', gap: 7 },
  nearestButton: { justifySelf: 'start', border: '1px solid rgba(255,194,71,.25)', background: 'rgba(255,194,71,.08)', color: '#FFD36B', borderRadius: 999, padding: '7px 10px', fontSize: 11, fontWeight: 850, cursor: 'pointer' },
  label: { display: 'grid', gap: 6, color: '#DCE3DE', fontSize: 12, fontWeight: 800 },
  input: { width: '100%', boxSizing: 'border-box', border: '1px solid rgba(255,255,255,.12)', borderRadius: 14, background: '#17211C', color: '#F8FAF8', padding: '12px 13px', outline: 'none', fontSize: 14 },
  select: { width: '100%', border: '1px solid rgba(255,255,255,.12)', borderRadius: 14, background: '#17211C', color: '#F8FAF8', padding: '12px 13px', outline: 'none', fontSize: 14 },
  timeControl: { display: 'grid', gridTemplateColumns: 'auto minmax(0,1fr)', gap: 8 },
  nowButton: { border: '1px solid rgba(255,255,255,.12)', borderRadius: 12, background: '#17211C', color: '#A7B1AA', padding: '10px 12px', fontWeight: 850, cursor: 'pointer' },
  nowButtonActive: { color: '#08100D', background: '#FFD36B', border: '1px solid #FFD36B' },
  timeInput: { width: '100%', minWidth: 0, boxSizing: 'border-box', border: '1px solid rgba(255,255,255,.12)', borderRadius: 12, background: '#17211C', color: '#F8FAF8', padding: '10px 11px', outline: 'none', fontSize: 13 },
  searchWrap: { position: 'relative' },
  dropdown: { position: 'absolute', zIndex: 30, top: 'calc(100% + 6px)', left: 0, right: 0, maxHeight: 280, overflowY: 'auto', background: '#17211C', border: '1px solid rgba(255,255,255,.12)', borderRadius: 14, boxShadow: '0 18px 40px rgba(0,0,0,.48)', padding: 6 },
  result: { width: '100%', display: 'grid', gap: 3, textAlign: 'left', border: 0, borderRadius: 10, padding: '10px 11px', background: 'transparent', color: '#F8FAF8', cursor: 'pointer' },
  resultMeta: { color: '#8F9B94', fontSize: 11 },
  searchMessage: { color: '#A7B1AA', fontSize: 12, padding: '10px 11px' },
  searchError: { color: '#F4B7B7', fontSize: 12, padding: '10px 11px' },
  sectionTop: { display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' },
  badge: { display: 'inline-flex', alignItems: 'center', borderRadius: 999, padding: '6px 9px', fontSize: 10, fontWeight: 900, whiteSpace: 'nowrap' },
  badgeEstimated: { color: '#A7F3D0', background: 'rgba(16,185,129,.12)', border: '1px solid rgba(52,211,153,.30)' },
  badgeScheduled: { color: '#FFD36B', background: 'rgba(255,194,71,.12)', border: '1px solid rgba(255,194,71,.28)' },
  etaChecking: { marginTop: 12, borderRadius: 12, padding: '10px 12px', background: '#17211C', color: '#A7B1AA', fontSize: 11 },
  liveEtaBanner: { marginTop: 12, borderRadius: 14, padding: '12px 13px', background: 'rgba(16,185,129,.08)', border: '1px solid rgba(52,211,153,.24)' },
  liveEtaTop: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, color: '#D1FAE5', fontSize: 14 },
  liveEtaDetail: { color: '#E5F7EE', fontSize: 11, lineHeight: 1.45, marginTop: 6 },
  liveEtaSource: { color: '#7FB89C', fontSize: 9, lineHeight: 1.35, marginTop: 4 },
  scheduledEtaBanner: { marginTop: 12, borderRadius: 12, padding: '10px 12px', background: 'rgba(255,194,71,.07)', border: '1px solid rgba(255,194,71,.15)', color: '#C8B77B', fontSize: 10, lineHeight: 1.4 },
  badgeOfficial: { color: '#F8FAF8', background: 'rgba(255,194,71,.12)', border: '1px solid rgba(255,194,71,.28)' },
  badgeNeutral: { color: '#B6C0BA', background: 'rgba(255,255,255,.06)', border: '1px solid rgba(255,255,255,.10)' },
  empty: { marginTop: 14, borderRadius: 14, background: '#17211C', color: '#A7B1AA', padding: 14, fontSize: 13, lineHeight: 1.45 },
  optionList: { display: 'grid', gap: 9, marginTop: 14 },
  option: { width: '100%', textAlign: 'left', border: '1px solid rgba(255,255,255,.09)', borderRadius: 16, background: '#17211C', color: '#F8FAF8', padding: 13, cursor: 'pointer' },
  optionSelected: { border: '1px solid rgba(255,194,71,.72)', boxShadow: '0 0 0 1px rgba(255,194,71,.12) inset' },
  optionHeadline: { display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' },
  timeLine: { display: 'block', fontSize: 16 },
  optionMeta: { display: 'block', marginTop: 3, color: '#9CA7A0', fontSize: 11 },
  routeChips: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  routeChip: { display: 'inline-flex', borderRadius: 999, background: 'rgba(255,194,71,.12)', color: '#FFD36B', padding: '5px 8px', fontSize: 10, fontWeight: 900 },
  optionTransfer: { display: 'block', marginTop: 9, color: '#B8C2BC', fontSize: 11, lineHeight: 1.4 },
  timeline: { display: 'grid', marginTop: 15 },
  timelineRow: { display: 'grid', gridTemplateColumns: '24px 1fr', gap: 10, minHeight: 82 },
  timelineRail: { display: 'flex', flexDirection: 'column', alignItems: 'center' },
  dot: { width: 10, height: 10, borderRadius: 99, background: '#FFC247', marginTop: 4 },
  walkDot: { width: 20, height: 20, borderRadius: 99, display: 'grid', placeItems: 'center', background: '#17211C', border: '1px solid rgba(255,255,255,.14)', color: '#A7B1AA', fontSize: 10 },
  line: { width: 2, flex: 1, background: 'rgba(255,255,255,.10)', marginTop: 4 },
  timelineBody: { paddingBottom: 16, color: '#F8FAF8', fontSize: 13 },
  timelineTop: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' },
  timelineArrival: { marginTop: 9, fontWeight: 800 },
  sourceLine: { color: '#8B9790', fontSize: 10, marginTop: 4 },
  publishedProduct: { color: '#9CA7A0', fontSize: 9, marginTop: 3 },
  fareLegs: { display: 'grid', gap: 12, marginTop: 14 },
  fareLeg: { borderRadius: 16, background: '#17211C', padding: 13, border: '1px solid rgba(255,255,255,.07)' },
  fareLegTitle: { color: '#F8FAF8', fontWeight: 900, fontSize: 14 },
  productList: { display: 'grid', gap: 8, marginTop: 11 },
  product: { display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'start', borderTop: '1px solid rgba(255,255,255,.07)', paddingTop: 10, color: '#F8FAF8', fontSize: 13 },
  price: { color: '#FFD36B', fontSize: 17 },
  ambiguous: { color: '#F28C28', fontWeight: 900, fontSize: 12 },
  ambiguityReason: { gridColumn: '1 / -1', color: '#D9A56F', fontSize: 11 },
  validity: { color: '#8F9B94', fontSize: 10, marginTop: 3 },
  unavailable: { marginTop: 10, color: '#D2A173', fontSize: 12, lineHeight: 1.4 },
  trustFoot: { margin: '14px 0 0', color: '#7F8A84', fontSize: 10, lineHeight: 1.45 },
};
