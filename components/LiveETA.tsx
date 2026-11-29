'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';

import type { SelectedLiveVehicle } from '@/components/BusMap';
import { ROUTE_STOPS } from '@/lib/route1/stops';

export interface RecommendedBoardingStop {
  atco: string;
  name: string;
}

interface LiveETAProps {
  selectedVehicle?: SelectedLiveVehicle | null;
  stopAtco: string;
  stopName: string;
  refreshIntervalMs?: number;
  walkingMins?: number;
  userDistanceM?: number;
  userLat?: number | null;
  userLng?: number | null;
  personalMode?: boolean;
  onRecommendedStopChange?: (
    stop: RecommendedBoardingStop,
  ) => void;
}

interface EtaBus {
  vehicleRef?: string;
  operatorRef?: string;
  lineRef?: string;
  publishedLineName?: string;
  destinationName?: string;
  directionRef?: string;

  etaMins?: number;
  etaLabel?: string;
  locationLabel?: string;
  busSegmentFromName?: string;
  displayString?: string;
  confidence?: string;
  distanceFromRouteM?: number;
  routeDistanceM?: number;
}

interface EtaDeparture {
  time: string;
  minsUntil: number;
  label: string;
  destination?: string;
  timeBandLabel?: string;
  scheduleLabel?: string;
}

interface EtaResponse {
  updatedAt?: string;
  displayMode?: 'live' | 'scheduled';

  stop?: {
    atco?: string;
    name?: string;
  };

  live?: {
    available?: boolean;
    busCount?: number;
    buses?: EtaBus[];
    nextBus?: EtaBus | null;
    followingBus?: EtaBus | null;
  };

  scheduled?: {
    departures?: EtaDeparture[];
  };

  display?: {
    primary?: string;
    secondary?: string;
    source?: string;
    confidence?: string;
  };

  error?: string;
}

interface CandidateStop {
  atco: string;
  name: string;
  lat: number;
  lng: number;
  distanceM: number;
  walkMins: number;
  isNearest: boolean;
}

interface EtaOption {
  stop: CandidateStop;
  eta: EtaResponse | null;
  error?: string;
}

interface EtaViewModel {
  mode:
    | 'selected-live'
    | 'selected-unavailable'
    | 'nearest-live'
    | 'alternative-live'
    | 'timetable'
    | 'empty';

  source: 'live update' | 'timetable';
  sourceShort: 'Live' | 'Scheduled';

  statusDotColor: string;
  headline: string;
  subline: string;

  actionTitle: string;
  actionBody: string;
  actionKind: 'good' | 'bad' | 'neutral';

  liveBus: EtaBus | null;
  upcomingLiveBuses: EtaBus[];
  displayStop: CandidateStop | null;
  nearestStop: CandidateStop | null;

  scheduledDepartures: EtaDeparture[];
  nextCatchableDeparture: EtaDeparture | null;

  note: string | null;
  departureSectionTitle: string;
  emptyDepartureMessage: string;
}

const DEFAULT_REFRESH_MS = 15_000;
const WALK_BUFFER_MINS = 1;
const WALKING_METRES_PER_MIN = 80;
const MAX_ALTERNATIVE_WALK_M = 450;
const MAX_CANDIDATE_STOPS = 4;
const MAX_EXTRA_WALK_M = 180;
const MAX_EXTRA_WALK_MINS = 2;
const LONG_WAIT_THRESHOLD_MINS = 90;
const SELECTED_ETA_GRACE_MS = 90_000;

const MANOR_PARK_CATCH_STOPS = new Set([
  'Veterinary School',
  'Surrey Sports Park',
  'Nursery Stop',
]);

export default function LiveETA({
  selectedVehicle = null,
  stopAtco,
  stopName,
  refreshIntervalMs = DEFAULT_REFRESH_MS,
  walkingMins = 3,
  userDistanceM = 216,
  userLat = null,
  userLng = null,
  personalMode = false,
  onRecommendedStopChange,
}: LiveETAProps) {
  const [options, setOptions] = useState<EtaOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatedAgo, setUpdatedAgo] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const lastVerifiedSelectedEtaRef = useRef<{
    vehicleKey: string;
    options: EtaOption[];
    verifiedAt: number;
  } | null>(null);

  /*
   * Until UniBus has a GTFS-wide nearby-stop endpoint, selected
   * multi-operator vehicles use only the stop supplied by page.tsx.
   * The existing Route 1 alternative-stop logic remains available
   * when no particular live vehicle has been selected.
   */
  const candidateStops = useMemo(
    () =>
      buildCandidateStops({
        selectedVehicle,
        stopAtco,
        stopName,
        walkingMins,
        userDistanceM,
        userLat,
        userLng,
      }),
    [
      selectedVehicle,
      stopAtco,
      stopName,
      walkingMins,
      userDistanceM,
      userLat,
      userLng,
    ],
  );

  const viewModel = useMemo(
    () =>
      buildEtaViewModel({
        options,
        fallbackStopName: stopName,
        selectedVehicle,
      }),
    [options, stopName, selectedVehicle],
  );

  const recommendedStop =
    viewModel.displayStop;

  useEffect(() => {
    if (!recommendedStop) {
      return;
    }

    onRecommendedStopChange?.({
      atco: recommendedStop.atco,
      name: recommendedStop.name,
    });
  }, [recommendedStop, onRecommendedStopChange]);

  useEffect(() => {
    const cached =
      lastVerifiedSelectedEtaRef.current;

    if (
      !selectedVehicle ||
      (cached &&
        cached.vehicleKey !==
          selectedVehicle.vehicleKey)
    ) {
      lastVerifiedSelectedEtaRef.current =
        null;
    }
  }, [selectedVehicle]);

  useEffect(() => {
    let cancelled = false;

    async function loadEta(showLoader: boolean) {
      if (showLoader) {
        setLoading(true);
      }

      try {
        const results = await Promise.all(
          candidateStops.map(async (candidate) => {
            try {
              const params = new URLSearchParams({
                stop: candidate.atco,
              });

              /*
               * These parameters are safe for the existing endpoint:
               * an endpoint that does not yet use them will ignore them.
               * Once /api/eta supports selected-vehicle matching, it can
               * use the same parameters without another UI rewrite.
               */
              if (selectedVehicle) {
                params.set(
                  'vehicleRef',
                  selectedVehicle.vehicleRef,
                );

                params.set(
                  'operatorRef',
                  selectedVehicle.operatorRef,
                );

                params.set(
                  'lineRef',
                  selectedVehicle.lineRef,
                );

                if (selectedVehicle.directionRef) {
                  params.set(
                    'directionRef',
                    selectedVehicle.directionRef,
                  );
                }

                if (selectedVehicle.destinationName) {
                  params.set(
                    'destination',
                    selectedVehicle.destinationName,
                  );
                }

                if (selectedVehicle.gtfsRouteId) {
                  params.set(
                    'routeId',
                    selectedVehicle.gtfsRouteId,
                  );
                }
              }

              const response = await fetch(
                `/api/eta?${params.toString()}`,
                {
                  cache: 'no-store',
                },
              );

              const data =
                (await response.json()) as EtaResponse;

              return {
                stop: candidate,
                eta: response.ok ? data : null,
                error: response.ok
                  ? undefined
                  : data.error ??
                    'Could not load ETA',
              };
            } catch {
              return {
                stop: candidate,
                eta: null,
                error: 'Could not load ETA',
              };
            }
          }),
        );

        if (cancelled) {
          return;
        }

        if (selectedVehicle) {
          const hasVerifiedSelectedEta =
            results.some(
              (result) =>
                findSelectedBus(
                  result.eta,
                  selectedVehicle,
                ) !== null,
            );

          if (hasVerifiedSelectedEta) {
            lastVerifiedSelectedEtaRef.current = {
              vehicleKey:
                selectedVehicle.vehicleKey,
              options: results,
              verifiedAt: Date.now(),
            };

            setOptions(results);
            setUpdatedAgo(0);
          } else {
            const cached =
              lastVerifiedSelectedEtaRef.current;

            const cacheIsUsable =
              cached !== null &&
              cached.vehicleKey ===
                selectedVehicle.vehicleKey &&
              Date.now() -
                cached.verifiedAt <=
                SELECTED_ETA_GRACE_MS;

            if (cacheIsUsable) {
              /*
               * BODS vehicle feeds can briefly omit one observation.
               * Keep the last verified ETA rather than flashing an
               * unavailable card after a single missed poll.
               */
              setOptions(cached.options);
            } else {
              setOptions(results);
              setUpdatedAgo(0);
            }
          }
        } else {
          setOptions(results);
          setUpdatedAgo(0);
        }

        setError(null);
      } catch {
        if (!cancelled) {
          setError('Could not load ETA');
          setOptions([]);
        }
      } finally {
        if (!cancelled && showLoader) {
          setLoading(false);
        }
      }
    }

    loadEta(true);

    const interval = window.setInterval(
      () => {
        loadEta(false);
      },
      refreshIntervalMs,
    );

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [
    candidateStops,
    refreshIntervalMs,
    selectedVehicle,
  ]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setUpdatedAgo((value) => value + 1);
    }, 1_000);

    return () => {
      window.clearInterval(timer);
    };
  }, []);

  const kicker = getKicker({
    selectedVehicle,
    personalMode,
  });

  if (loading) {
    return (
      <section style={styles.card}>
        <div style={styles.kicker}>
          {kicker}
        </div>

        <div style={styles.loading}>
          Loading ETA…
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section style={styles.card}>
        <div style={styles.kicker}>
          {kicker}
        </div>

        <div style={styles.errorBox}>
          {error}
        </div>
      </section>
    );
  }

  return (
    <section style={styles.card}>
      <div style={styles.topRow}>
        <div style={styles.kicker}>
          {kicker}
        </div>

        <div style={styles.sourceBadge}>
          <span
            style={{
              ...styles.statusDot,
              background:
                viewModel.statusDotColor,
            }}
          />

          <span>
            {viewModel.sourceShort}
            {viewModel.sourceShort === 'Live' && (
              <>
                <br />
                Updated {formatAge(updatedAgo)}
              </>
            )}
          </span>
        </div>
      </div>

      {selectedVehicle && (
        <div style={styles.vehicleSummary}>
          <strong style={styles.vehicleSummaryTitle}>
            {formatSelectedVehicleTitle(
              selectedVehicle,
            )}
          </strong>

          <span style={styles.vehicleSummaryMeta}>
            Bus {selectedVehicle.vehicleRef}
          </span>
        </div>
      )}

      <div style={styles.headline}>
        {viewModel.headline}
      </div>

      <div style={styles.subline}>
        {viewModel.subline}
      </div>

      {viewModel.note && (
        <div style={styles.noteBox}>
          {viewModel.note}
        </div>
      )}

      <div
        style={{
          ...styles.actionBox,
          borderColor:
            viewModel.actionKind === 'good'
              ? '#1FAF6C'
              : viewModel.actionKind === 'bad'
                ? '#D94754'
                : '#2A332F',
        }}
      >
        <div
          style={{
            ...styles.actionTitle,
            color:
              viewModel.actionKind === 'good'
                ? '#22C77A'
                : viewModel.actionKind === 'bad'
                  ? '#F4A4AA'
                  : '#F4E3B7',
          }}
        >
          {viewModel.actionTitle}
        </div>

        <div style={styles.actionBody}>
          {viewModel.actionBody}
        </div>

        <div style={styles.walkLine}>
          {viewModel.displayStop
            ? `${viewModel.displayStop.name} · ${viewModel.displayStop.walkMins} min walk`
            : `${walkingMins} min walk · ${Math.round(userDistanceM)}m`}
        </div>
      </div>

      {viewModel.liveBus && (
        <div style={styles.liveBox}>
          <div style={styles.liveTitle}>
            {viewModel.mode ===
            'alternative-live'
              ? 'Best live bus'
              : viewModel.mode ===
                  'selected-live'
                ? 'Viewing bus'
                : 'Next bus'}
          </div>

          <div style={styles.liveMain}>
            {formatLiveEta(
              viewModel.liveBus.etaMins,
            )}{' '}
            ·{' '}
            {cleanBusLocation(
              viewModel.liveBus,
              selectedVehicle,
            )}
          </div>
        </div>
      )}

      {viewModel.upcomingLiveBuses.length > 0 && (
        <>
          <div style={styles.sectionTitle}>
            Next buses
          </div>

          <div style={styles.departureList}>
            {viewModel.upcomingLiveBuses
              .slice(0, 3)
              .map((bus, index) => {
                const isSelected =
                  selectedVehicle !== null &&
                  busMatchesSelectedVehicle(
                    bus,
                    selectedVehicle,
                  );

                return (
                  <div
                    key={`${bus.vehicleRef ?? 'bus'}-${index}`}
                    style={{
                      ...styles.liveBusRow,
                      borderColor:
                        isSelected
                          ? 'rgba(244,185,66,.72)'
                          : 'rgba(183,192,186,.18)',
                      background:
                        isSelected
                          ? 'rgba(244,185,66,.16)'
                          : '#151A18',
                    }}
                  >
                    <div>
                      <div style={styles.liveBusRowTitle}>
                        {index + 1}. Bus{' '}
                        {bus.vehicleRef ?? 'unknown'}
                        {isSelected
                          ? ' · selected'
                          : ''}
                      </div>

                      <div style={styles.liveBusRowMeta}>
                        {cleanBusLocation(
                          bus,
                          selectedVehicle,
                        )}
                      </div>
                    </div>

                    <strong
                      style={{
                        color: isSelected
                          ? '#F8D98E'
                          : '#22C77A',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {formatLiveEta(
                        bus.etaMins,
                      )}
                    </strong>
                  </div>
                );
              })}
          </div>
        </>
      )}

      <div style={styles.sectionTitle}>
        {viewModel.departureSectionTitle}
      </div>

      <div style={styles.departureList}>
        {viewModel.scheduledDepartures.length ===
        0 ? (
          <div style={styles.emptyDeparture}>
            {viewModel.emptyDepartureMessage}
          </div>
        ) : (
          viewModel.scheduledDepartures
            .slice(0, 4)
            .map((departure, index) => {
              const isCatchable =
                viewModel.nextCatchableDeparture !==
                  null &&
                departure.time ===
                  viewModel
                    .nextCatchableDeparture
                    .time &&
                departure.minsUntil ===
                  viewModel
                    .nextCatchableDeparture
                    .minsUntil;

              return (
                <div
                  key={`${departure.time}-${index}`}
                  style={{
                    ...styles.departureRow,
                    borderColor:
                      isCatchable
                        ? 'rgba(34, 199, 122, .35)'
                        : 'transparent',
                  }}
                >
                  <span>
                    {formatDisplayClock(
                      departure.time,
                    )}
                  </span>

                  <span
                    style={{
                      color: isCatchable
                        ? '#22C77A'
                        : 'white',
                    }}
                  >
                    {formatDepartureRightLabel(
                      departure,
                    )}
                  </span>
                </div>
              );
            })
        )}
      </div>
    </section>
  );
}

function buildEtaViewModel({
  options,
  fallbackStopName,
  selectedVehicle,
}: {
  options: EtaOption[];
  fallbackStopName: string;
  selectedVehicle: SelectedLiveVehicle | null;
}): EtaViewModel {
  const nearestOption =
    options.find(
      (option) => option.stop.isNearest,
    ) ??
    options[0] ??
    null;

  if (selectedVehicle) {
    return buildSelectedVehicleView({
      option: nearestOption,
      selectedVehicle,
      fallbackStopName,
    });
  }

  const bestLiveOption =
    findBestCatchableLiveOption(
      options,
      nearestOption,
    );

  if (bestLiveOption) {
    const liveBus =
      bestLiveOption.eta.live?.nextBus ??
      null;

    const liveMins =
      readNumber(liveBus?.etaMins);

    if (
      liveBus &&
      liveMins !== null
    ) {
      const leaveIn = Math.max(
        0,
        Math.round(
          liveMins -
            bestLiveOption.stop.walkMins,
        ),
      );

      const isAlternativeStop =
        nearestOption !== null &&
        bestLiveOption.stop.atco !==
          nearestOption.stop.atco;

      const extraWalkMins =
        nearestOption
          ? Math.max(
              0,
              bestLiveOption.stop.walkMins -
                nearestOption.stop.walkMins,
            )
          : 0;

      const comparisonText =
        isAlternativeStop &&
        nearestOption
          ? `${bestLiveOption.stop.name} gives you the better option.`
          : `${bestLiveOption.stop.name} is the best stop for this bus.`;

      return {
        mode: isAlternativeStop
          ? 'alternative-live'
          : 'nearest-live',
        source: 'live update',
        sourceShort: 'Live',
        statusDotColor: '#22C77A',
        headline: isAlternativeStop
          ? `Catch it at ${bestLiveOption.stop.name}`
          : formatMainEtaHeadline(
              liveMins,
              'live',
            ),
        subline: cleanBusLocation(
          liveBus,
          null,
        ),
        actionTitle:
          leaveIn <= 0
            ? 'Leave now'
            : `Leave in ${leaveIn} min`,
        actionBody:
          `${comparisonText} Bus in ${formatMinutes(liveMins)}.`,
        actionKind: 'good',
        liveBus,
        upcomingLiveBuses:
          getAvailableLiveBuses(
            bestLiveOption.eta,
          ),
        displayStop:
          bestLiveOption.stop,
        nearestStop:
          nearestOption?.stop ??
          bestLiveOption.stop,
        scheduledDepartures:
          bestLiveOption.eta.scheduled
            ?.departures ?? [],
        nextCatchableDeparture:
          getNextCatchableDeparture(
            bestLiveOption,
          ),
        note:
          isAlternativeStop &&
          nearestOption
            ? `${formatExtraWalk(extraWalkMins)} extra walk for the earlier bus.`
            : null,
        departureSectionTitle:
          isAlternativeStop
            ? `Times from ${bestLiveOption.stop.name}`
            : 'Scheduled times',
        emptyDepartureMessage:
          'No scheduled times right now.',
      };
    }
  }

  const timetableAlternative =
    findBestAlternativeTimetableOption(
      options,
      nearestOption?.stop.atco ?? null,
    );

  if (
    timetableAlternative &&
    nearestOption
  ) {
    return buildTimetableView(
      timetableAlternative,
      nearestOption,
    );
  }

  if (nearestOption) {
    return buildTimetableView(
      nearestOption,
    );
  }

  return {
    mode: 'empty',
    source: 'timetable',
    sourceShort: 'Scheduled',
    statusDotColor: '#8F9992',
    headline: 'No bus found',
    subline:
      'No upcoming bus right now.',
    actionTitle:
      'Check again shortly',
    actionBody:
      'Live and scheduled times are unavailable.',
    actionKind: 'neutral',
    liveBus: null,
      upcomingLiveBuses: [],
    displayStop: null,
    nearestStop: null,
    scheduledDepartures: [],
    nextCatchableDeparture: null,
    note: null,
    departureSectionTitle:
      'Scheduled times',
    emptyDepartureMessage:
      'No scheduled times right now.',
  };
}

function buildSelectedVehicleView({
  option,
  selectedVehicle,
  fallbackStopName,
}: {
  option: EtaOption | null;
  selectedVehicle: SelectedLiveVehicle;
  fallbackStopName: string;
}): EtaViewModel {
  const matchingLiveBuses =
    getMatchingServiceBuses(
      option?.eta ?? null,
      selectedVehicle,
    );

  const selectedBus = findSelectedBus(
    option?.eta ?? null,
    selectedVehicle,
  );

  const selectedEtaMins = readNumber(
    selectedBus?.etaMins,
  );

  if (
    option &&
    selectedBus &&
    selectedEtaMins !== null &&
    selectedEtaMins >= 0
  ) {
    const leaveIn = Math.max(
      0,
      Math.round(
        selectedEtaMins -
          option.stop.walkMins,
      ),
    );

    const catchable =
      selectedEtaMins >=
      option.stop.walkMins +
        WALK_BUFFER_MINS;

    return {
      mode: 'selected-live',
      source: 'live update',
      sourceShort: 'Live',
      statusDotColor: '#22C77A',
      headline: formatMainEtaHeadline(
        selectedEtaMins,
        'live',
      ),
      subline: cleanBusLocation(
        selectedBus,
        selectedVehicle,
      ),
      actionTitle: catchable
        ? leaveIn <= 0
          ? 'Leave now'
          : `Leave in ${leaveIn} min`
        : 'You may miss this bus',
      actionBody: catchable
        ? `${option.stop.name} · Bus in ${formatMinutes(selectedEtaMins)}.`
        : `Bus in ${formatMinutes(selectedEtaMins)} · Walk ${option.stop.walkMins} min.`,
      actionKind: catchable
        ? 'good'
        : 'bad',
      liveBus: selectedBus,
      upcomingLiveBuses:
        matchingLiveBuses,
      displayStop: option.stop,
      nearestStop: option.stop,
      scheduledDepartures:
        option.eta?.scheduled
          ?.departures ?? [],
      nextCatchableDeparture:
        getNextCatchableDeparture(
          option,
        ),
      note:
        matchingLiveBuses.length > 1
          ? `${matchingLiveBuses.length} buses on this service are live.`
          : null,
      departureSectionTitle:
        'Scheduled times',
      emptyDepartureMessage:
        'No scheduled times right now.',
    };
  }

  if (option) {
    const timetableView =
      buildTimetableView(option);

    return {
      ...timetableView,
      mode: 'selected-unavailable',
      source: 'timetable',
      sourceShort: 'Scheduled',
      statusDotColor: '#8F9992',
      liveBus: null,
      upcomingLiveBuses: [],
      note:
        'Live ETA is not confirmed for this bus. Scheduled times are shown instead.',
      departureSectionTitle:
        'Scheduled times',
      emptyDepartureMessage:
        'No scheduled times right now.',
    };
  }

  return {
    mode: 'selected-unavailable',
    source: 'timetable',
    sourceShort: 'Scheduled',
    statusDotColor: '#8F9992',
    headline: 'Times unavailable',
    subline:
      `No times available for ${fallbackStopName}.`,
    actionTitle:
      'Check again shortly',
    actionBody:
      'Try again shortly.',
    actionKind: 'neutral',
    liveBus: null,
    upcomingLiveBuses: [],
    displayStop: null,
    nearestStop: null,
    scheduledDepartures: [],
    nextCatchableDeparture: null,
    note:
      'Live ETA is not confirmed for this bus.',
    departureSectionTitle:
      'Scheduled times',
    emptyDepartureMessage:
      'No scheduled times right now.',
  };
}

function buildTimetableView(
  option: EtaOption,
  nearestOption: EtaOption | null = null,
): EtaViewModel {
  const scheduledDepartures =
    option.eta?.scheduled?.departures ??
    [];

  const firstScheduled =
    getFirstUpcomingDeparture(option);

  const nextCatchableDeparture =
    getNextCatchableDeparture(option);

  const headlineDeparture =
    nextCatchableDeparture ??
    firstScheduled;

  const isAlternativeStop =
    nearestOption !== null &&
    nearestOption.stop.atco !==
      option.stop.atco;

  if (!headlineDeparture) {
    return {
      mode: 'timetable',
      source: 'timetable',
      sourceShort: 'Scheduled',
      statusDotColor: '#8F9992',
      headline: 'No bus found',
      subline: `No upcoming bus at ${option.stop.name}.`,
      actionTitle:
        'Check again shortly',
      actionBody:
        'Try again shortly.',
      actionKind: 'neutral',
      liveBus: null,
      upcomingLiveBuses: [],
      displayStop: option.stop,
      nearestStop:
        nearestOption?.stop ??
        option.stop,
      scheduledDepartures,
      nextCatchableDeparture: null,
      note: null,
      departureSectionTitle:
        'Scheduled times',
      emptyDepartureMessage:
        'No scheduled times right now.',
    };
  }

  const canCatchScheduled =
    headlineDeparture.minsUntil >=
    option.stop.walkMins +
      WALK_BUFFER_MINS;

  const leaveIn = Math.max(
    0,
    Math.round(
      headlineDeparture.minsUntil -
        option.stop.walkMins,
    ),
  );

  const isLongWait =
    headlineDeparture.minsUntil >=
    LONG_WAIT_THRESHOLD_MINS;

  const isNextDay =
    isAfterMidnightDeparture(
      headlineDeparture,
    );

  const departureClock =
    formatDisplayClock(
      headlineDeparture.time,
    );

  const actionTitle = isLongWait
    ? isNextDay
      ? 'Plan ahead'
      : `Next bus at ${departureClock}`
    : canCatchScheduled
      ? leaveIn <= 0
        ? 'Leave now'
        : `Leave in ${leaveIn} min`
      : 'Too tight for this bus';

  const actionBody = isLongWait
    ? isNextDay
      ? `First bus tomorrow at ${departureClock}.`
      : `Next bus at ${departureClock}.`
    : canCatchScheduled
      ? isAlternativeStop
        ? `Use ${option.stop.name}. Walk ${option.stop.walkMins} min.`
        : `${option.stop.name} · Bus in ${formatMinutes(headlineDeparture.minsUntil)}.`
      : `Bus in ${formatMinutes(headlineDeparture.minsUntil)} · Walk ${option.stop.walkMins} min. Try the next bus.`;

  return {
    mode: 'timetable',
    source: 'timetable',
    sourceShort: 'Scheduled',
    statusDotColor: '#8F9992',
    headline: isAlternativeStop
      ? `Catch it at ${option.stop.name}`
      : isLongWait
        ? `Next bus at ${departureClock}${isNextDay ? ' (tomorrow)' : ''}`
        : formatMainEtaHeadline(
            headlineDeparture.minsUntil,
            'scheduled',
          ),
    subline: isAlternativeStop
      ? `Scheduled ${headlineDeparture.time} from ${option.stop.name}`
      : isLongWait
        ? isNextDay
          ? 'No more services running tonight.'
          : `Scheduled ${departureClock}`
        : `Scheduled ${headlineDeparture.time}`,
    actionTitle,
    actionBody,
    actionKind: isLongWait
      ? 'neutral'
      : canCatchScheduled
        ? 'good'
        : 'bad',
    liveBus: null,
      upcomingLiveBuses: [],
    displayStop: option.stop,
    nearestStop:
      nearestOption?.stop ??
      option.stop,
    scheduledDepartures,
    nextCatchableDeparture,
    note: isAlternativeStop
      ? `${option.stop.name} gives you more time.`
      : null,
    departureSectionTitle:
      'Scheduled times',
    emptyDepartureMessage:
      'No scheduled times right now.',
  };
}

function getAvailableLiveBuses(
  eta: EtaResponse | null,
): EtaBus[] {
  if (!eta?.live) {
    return [];
  }

  const candidates = [
    ...(eta.live.buses ?? []),
    eta.live.nextBus,
    eta.live.followingBus,
  ].filter(
    (bus): bus is EtaBus =>
      Boolean(bus),
  );

  const unique = new Map<
    string,
    EtaBus
  >();

  for (const bus of candidates) {
    const key =
      normaliseIdentifier(
        bus.vehicleRef,
      ) ||
      `${normaliseIdentifier(
        bus.operatorRef,
      )}:${normaliseIdentifier(
        bus.lineRef ??
          bus.publishedLineName,
      )}:${String(
        bus.etaMins ?? '',
      )}`;

    if (!unique.has(key)) {
      unique.set(key, bus);
    }
  }

  return Array.from(
    unique.values(),
  ).sort(
    (first, second) =>
      (readNumber(first.etaMins) ??
        999_999) -
      (readNumber(second.etaMins) ??
        999_999),
  );
}

function getMatchingServiceBuses(
  eta: EtaResponse | null,
  selectedVehicle: SelectedLiveVehicle,
): EtaBus[] {
  return getAvailableLiveBuses(
    eta,
  ).filter((bus) => {
    const operatorMatches =
      !bus.operatorRef ||
      normaliseIdentifier(
        bus.operatorRef,
      ) ===
        normaliseIdentifier(
          selectedVehicle.operatorRef,
        );

    const lineMatches =
      !(
        bus.lineRef ??
        bus.publishedLineName
      ) ||
      normaliseIdentifier(
        bus.lineRef ??
          bus.publishedLineName,
      ) ===
        normaliseIdentifier(
          selectedVehicle.lineRef,
        );

    const directionMatches =
      !selectedVehicle.directionRef ||
      !bus.directionRef ||
      normaliseIdentifier(
        bus.directionRef,
      ) ===
        normaliseIdentifier(
          selectedVehicle.directionRef,
        );

    const selectedDestination =
      normalisePlaceName(
        selectedVehicle.destinationName,
      );

    const busDestination =
      normalisePlaceName(
        bus.destinationName,
      );

    const destinationMatches =
      !selectedDestination ||
      !busDestination ||
      selectedDestination ===
        busDestination ||
      selectedDestination.includes(
        busDestination,
      ) ||
      busDestination.includes(
        selectedDestination,
      );

    return (
      operatorMatches &&
      lineMatches &&
      directionMatches &&
      destinationMatches
    );
  });
}

function findSelectedBus(
  eta: EtaResponse | null,
  selectedVehicle: SelectedLiveVehicle,
): EtaBus | null {
  return (
    getAvailableLiveBuses(
      eta,
    ).find((bus) =>
      busMatchesSelectedVehicle(
        bus,
        selectedVehicle,
      ),
    ) ?? null
  );
}

function busMatchesSelectedVehicle(
  bus: EtaBus,
  selectedVehicle: SelectedLiveVehicle,
): boolean {
  const busVehicleRef =
    normaliseIdentifier(bus.vehicleRef);

  const selectedVehicleRef =
    normaliseIdentifier(
      selectedVehicle.vehicleRef,
    );

  if (busVehicleRef) {
    return (
      busVehicleRef ===
      selectedVehicleRef
    );
  }

  const busOperatorRef =
    normaliseIdentifier(bus.operatorRef);

  const busLineRef =
    normaliseIdentifier(
      bus.lineRef ??
        bus.publishedLineName,
    );

  if (
    busOperatorRef &&
    busLineRef
  ) {
    return (
      busOperatorRef ===
        normaliseIdentifier(
          selectedVehicle.operatorRef,
        ) &&
      busLineRef ===
        normaliseIdentifier(
          selectedVehicle.lineRef,
        )
    );
  }

  return false;
}

function findBestCatchableLiveOption(
  options: EtaOption[],
  nearestOption: EtaOption | null,
): (EtaOption & {
  eta: EtaResponse;
}) | null {
  const nearestDistanceM =
    nearestOption?.stop.distanceM ??
    Number.POSITIVE_INFINITY;

  const nearestWalkMins =
    nearestOption?.stop.walkMins ??
    Number.POSITIVE_INFINITY;

  const candidates = options
    .filter(
      (
        option,
      ): option is EtaOption & {
        eta: EtaResponse;
      } => option.eta !== null,
    )
    .map((option) => {
      const liveMins = readNumber(
        option.eta.live?.nextBus
          ?.etaMins,
      );

      return {
        option,
        liveMins,
      };
    })
    .filter(
      (
        item,
      ): item is {
        option: EtaOption & {
          eta: EtaResponse;
        };
        liveMins: number;
      } =>
        item.option.eta.live
          ?.available === true &&
        item.liveMins !== null &&
        item.liveMins >=
          item.option.stop.walkMins +
            WALK_BUFFER_MINS,
    )
    .filter(({ option }) => {
      if (
        option.stop.isNearest ||
        nearestOption === null
      ) {
        return true;
      }

      const withinDistanceTolerance =
        option.stop.distanceM <=
        nearestDistanceM +
          MAX_EXTRA_WALK_M;

      const withinWalkingTolerance =
        option.stop.walkMins <=
        nearestWalkMins +
          MAX_EXTRA_WALK_MINS;

      return (
        withinDistanceTolerance ||
        withinWalkingTolerance
      );
    })
    .sort((first, second) => {
      if (
        first.liveMins !==
        second.liveMins
      ) {
        return (
          first.liveMins -
          second.liveMins
        );
      }

      if (
        first.option.stop.walkMins !==
        second.option.stop.walkMins
      ) {
        return (
          first.option.stop.walkMins -
          second.option.stop.walkMins
        );
      }

      return (
        first.option.stop.distanceM -
        second.option.stop.distanceM
      );
    });

  return (
    candidates[0]?.option ??
    null
  );
}

function formatExtraWalk(
  extraWalkMins: number,
): string {
  if (extraWalkMins <= 0) {
    return 'about the same walking time';
  }

  if (extraWalkMins === 1) {
    return '1 min farther';
  }

  return `${extraWalkMins} min farther`;
}

function findBestAlternativeTimetableOption(
  options: EtaOption[],
  nearestAtco: string | null,
): (EtaOption & {
  eta: EtaResponse;
}) | null {
  const nearestOption =
    options.find(
      (option) =>
        option.stop.atco ===
        nearestAtco,
    ) ?? null;

  if (!nearestOption) {
    return null;
  }

  const nearestFirst =
    getFirstUpcomingDeparture(
      nearestOption,
    );

  const nearestCatchable =
    getNextCatchableDeparture(
      nearestOption,
    );

  const nearestIsTooTight =
    nearestFirst !== null &&
    (nearestCatchable === null ||
      !isSameDeparture(
        nearestFirst,
        nearestCatchable,
      ));

  if (!nearestIsTooTight) {
    return null;
  }

  const nearestCatchableMins =
    readNumber(
      nearestCatchable?.minsUntil,
    ) ?? 999_999;

  const alternatives = options
    .filter(
      (
        option,
      ): option is EtaOption & {
        eta: EtaResponse;
      } =>
        option.stop.atco !==
          nearestAtco &&
        option.eta !== null,
    )
    .map((option) => ({
      option,
      departure:
        getNextCatchableDeparture(
          option,
        ),
    }))
    .filter(
      (
        item,
      ): item is {
        option: EtaOption & {
          eta: EtaResponse;
        };
        departure: EtaDeparture;
      } => item.departure !== null,
    )
    .filter((item) => {
      const minutes =
        readNumber(
          item.departure.minsUntil,
        ) ?? 999_999;

      return (
        minutes <
        nearestCatchableMins
      );
    })
    .sort((a, b) => {
      if (
        a.option.stop.distanceM !==
        b.option.stop.distanceM
      ) {
        return (
          a.option.stop.distanceM -
          b.option.stop.distanceM
        );
      }

      const aMins =
        readNumber(
          a.departure.minsUntil,
        ) ?? 999_999;

      const bMins =
        readNumber(
          b.departure.minsUntil,
        ) ?? 999_999;

      return aMins - bMins;
    });

  return (
    alternatives[0]?.option ??
    null
  );
}

function getFirstUpcomingDeparture(
  option: EtaOption,
): EtaDeparture | null {
  return (
    option.eta?.scheduled
      ?.departures?.find(
        (departure) =>
          departure.minsUntil >= 0,
      ) ?? null
  );
}

function isSameDeparture(
  first: EtaDeparture,
  second: EtaDeparture,
): boolean {
  return (
    first.time === second.time &&
    first.minsUntil ===
      second.minsUntil
  );
}

function getNextCatchableDeparture(
  option: EtaOption,
): EtaDeparture | null {
  return (
    option.eta?.scheduled
      ?.departures?.find(
        (departure) =>
          departure.minsUntil >=
          option.stop.walkMins +
            WALK_BUFFER_MINS,
      ) ?? null
  );
}

function buildCandidateStops({
  selectedVehicle,
  stopAtco,
  stopName,
  walkingMins,
  userDistanceM,
  userLat,
  userLng,
}: {
  selectedVehicle: SelectedLiveVehicle | null;
  stopAtco: string;
  stopName: string;
  walkingMins: number;
  userDistanceM: number;
  userLat?: number | null;
  userLng?: number | null;
}): CandidateStop[] {
  const fallback: CandidateStop = {
    atco: stopAtco,
    name: stopName,
    lat: 0,
    lng: 0,
    distanceM: userDistanceM,
    walkMins: walkingMins,
    isNearest: true,
  };

  /*
   * Do not use Route 1 alternative stops for a selected vehicle
   * from another operator or route.
   */
  if (selectedVehicle) {
    return [fallback];
  }

  if (
    typeof userLat !== 'number' ||
    typeof userLng !== 'number'
  ) {
    return [fallback];
  }

  const shouldRestrictToManorPark =
    MANOR_PARK_CATCH_STOPS.has(
      stopName,
    ) ||
    ROUTE_STOPS.some(
      (stop) =>
        stop.atco === stopAtco &&
        MANOR_PARK_CATCH_STOPS.has(
          stop.name,
        ),
    );

  const candidates = ROUTE_STOPS
    .filter(
      (stop) =>
        stop.canBoard !== false,
    )
    .filter((stop) => {
      if (stop.atco === stopAtco) {
        return true;
      }

      if (
        !shouldRestrictToManorPark
      ) {
        return true;
      }

      return MANOR_PARK_CATCH_STOPS.has(
        stop.name,
      );
    })
    .map((stop) => {
      const distanceM =
        distanceMeters(
          userLat,
          userLng,
          stop.lat,
          stop.lng,
        );

      return {
        atco: stop.atco,
        name: stop.name,
        lat: stop.lat,
        lng: stop.lng,
        distanceM,
        walkMins: Math.max(
          1,
          Math.ceil(
            distanceM /
              WALKING_METRES_PER_MIN,
          ),
        ),
        isNearest:
          stop.atco === stopAtco,
      };
    })
    .filter(
      (stop) =>
        stop.distanceM <=
          MAX_ALTERNATIVE_WALK_M ||
        stop.atco === stopAtco,
    )
    .sort(
      (first, second) =>
        first.distanceM -
        second.distanceM,
    )
    .slice(0, MAX_CANDIDATE_STOPS);

  if (
    !candidates.some(
      (candidate) =>
        candidate.atco ===
        stopAtco,
    )
  ) {
    candidates.unshift(fallback);
  }

  return candidates.map(
    (candidate) =>
      candidate.atco === stopAtco
        ? {
            ...candidate,
            distanceM:
              userDistanceM,
            walkMins: walkingMins,
            isNearest: true,
          }
        : candidate,
  );
}

function getKicker({
  selectedVehicle,
  personalMode,
}: {
  selectedVehicle: SelectedLiveVehicle | null;
  personalMode: boolean;
}): string {
  if (selectedVehicle) {
    return `SELECTED BUS`;
  }

  return personalMode
    ? 'YOUR NEXT BUS'
    : 'NEXT BUS';
}

function formatSelectedVehicleTitle(
  vehicle: SelectedLiveVehicle,
): string {
  const destination =
    vehicle.destinationName?.trim();

  return `${vehicle.operatorName} ${vehicle.lineRef}${
    destination
      ? ` → ${destination}`
      : ''
  }`;
}

function formatMainEtaHeadline(
  minutes: number,
  source: 'live' | 'scheduled',
): string {
  if (minutes <= 0) {
    return source === 'live'
      ? 'Arriving now'
      : 'Due now';
  }

  if (minutes === 1) {
    return '1 min away';
  }

  return `${Math.round(
    minutes,
  )} min away`;
}

function formatDisplayClock(
  time: string | undefined,
): string {
  if (!time) {
    return '';
  }

  const match =
    time.match(
      /^(\d{1,2}):(\d{2})$/,
    );

  if (!match) {
    return time;
  }

  const hour = Number(match[1]);
  const minute = match[2];

  if (!Number.isFinite(hour)) {
    return time;
  }

  if (hour < 24) {
    return time;
  }

  return `${String(
    hour - 24,
  ).padStart(2, '0')}:${minute}`;
}

function isAfterMidnightDeparture(
  departure: EtaDeparture,
): boolean {
  const match =
    departure.time.match(
      /^(\d{1,2}):(\d{2})$/,
    );

  if (!match) {
    return false;
  }

  return Number(match[1]) >= 24;
}

function formatLiveEta(
  value: unknown,
): string {
  const minutes = readNumber(value);

  if (minutes === null) {
    return 'Live';
  }

  if (minutes <= 0) {
    return 'Arriving';
  }

  if (minutes === 1) {
    return '1 min';
  }

  return `${Math.round(
    minutes,
  )} min`;
}

function formatMinutes(
  minutes: number,
): string {
  const rounded =
    Math.round(minutes);

  if (rounded <= 0) {
    return 'arriving now';
  }

  if (rounded === 1) {
    return '1 min';
  }

  return `${rounded} min`;
}

function formatDepartureRightLabel(
  departure: EtaDeparture,
): string {
  if (
    isAfterMidnightDeparture(
      departure,
    )
  ) {
    return 'Tomorrow';
  }

  if (
    departure.minsUntil <= 0
  ) {
    return 'Due';
  }

  if (
    departure.minsUntil < 60
  ) {
    return `${departure.minsUntil} min`;
  }

  const hours = Math.floor(departure.minsUntil / 60);
  const minutes = departure.minsUntil % 60;

  if (minutes === 0) {
    return `${hours} hr`;
  }

  return `${hours} hr ${minutes} min`;
}

function cleanBusLocation(
  bus: EtaBus | null,
  selectedVehicle: SelectedLiveVehicle | null,
): string {
  const fallback = selectedVehicle
    ? `${formatSelectedVehicleTitle(
        selectedVehicle,
      )} is active`
    : 'Live bus active';

  if (!bus) {
    return fallback;
  }

  const raw =
    bus.locationLabel ??
    bus.displayString ??
    (bus.busSegmentFromName
      ? `near ${bus.busSegmentFromName}`
      : null) ??
    bus.etaLabel ??
    fallback;

  const cleaned = String(raw)
    .replace(/^bus\s+is\s+/i, '')
    .replace(/^bus\s+/i, '')
    .replace(/^is\s+/i, '')
    .trim();

  if (!cleaned) {
    return fallback;
  }

  if (
    /^just\s+left\s+/i.test(
      cleaned,
    )
  ) {
    return `Bus ${ensureFullStop(
      cleaned,
    )}`;
  }

  if (
    /^(near|approaching|at|arriving|left|closest)/i.test(
      cleaned,
    )
  ) {
    return `Bus is ${ensureFullStop(
      cleaned,
    )}`;
  }

  return ensureFullStop(cleaned);
}

function normalisePlaceName(
  value: string | undefined,
): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(
      /\b(bus station|bus stop|station|stop)\b/g,
      ' ',
    )
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normaliseIdentifier(
  value: string | undefined,
): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

function readNumber(
  value: unknown,
): number | null {
  return typeof value === 'number' &&
    Number.isFinite(value)
    ? value
    : null;
}

function distanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const radiusM = 6_371_000;

  const phi1 =
    (lat1 * Math.PI) / 180;

  const phi2 =
    (lat2 * Math.PI) / 180;

  const deltaPhi =
    ((lat2 - lat1) *
      Math.PI) /
    180;

  const deltaLambda =
    ((lng2 - lng1) *
      Math.PI) /
    180;

  const a =
    Math.sin(
      deltaPhi / 2,
    ) ** 2 +
    Math.cos(phi1) *
      Math.cos(phi2) *
      Math.sin(
        deltaLambda / 2,
      ) ** 2;

  return (
    radiusM *
    2 *
    Math.atan2(
      Math.sqrt(a),
      Math.sqrt(1 - a),
    )
  );
}

function ensureFullStop(
  value: string,
): string {
  if (!value) {
    return value;
  }

  return /[.!?]$/.test(value)
    ? value
    : `${value}.`;
}

function formatAge(
  seconds: number,
): string {
  if (seconds <= 1) {
    return 'just now';
  }

  if (seconds < 60) {
    return `${seconds}s ago`;
  }

  const minutes =
    Math.floor(seconds / 60);

  if (minutes === 1) {
    return '1 min ago';
  }

  return `${minutes} min ago`;
}

const styles: Record<string, CSSProperties> = {
  card: {
    background:
      'radial-gradient(circle at top right, rgba(244,185,66,.10), transparent 16rem), linear-gradient(180deg, rgba(28,35,32,.94), rgba(18,23,20,.98))',
    border:
      '1px solid rgba(183,192,186,.24)',
    borderRadius: 26,
    padding: 20,
    boxShadow:
      '0 24px 58px rgba(0,0,0,.32), inset 0 1px 0 rgba(255,255,255,.04)',
  },

  topRow: {
    display: 'flex',
    justifyContent:
      'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },

  kicker: {
    color: '#ABB6AE',
    fontSize: 13,
    lineHeight: 1.12,
    fontWeight: 950,
    letterSpacing: 0.35,
  },

  sourceBadge: {
    color: '#ABB6AE',
    fontSize: 13,
    lineHeight: 1.15,
    textAlign: 'right',
    display: 'flex',
    alignItems: 'flex-start',
    gap: 7,
    whiteSpace: 'nowrap',
  },

  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 999,
    marginTop: 2,
    display: 'inline-block',
  },

  vehicleSummary: {
    marginTop: 14,
    display: 'grid',
    gap: 3,
    padding: 11,
    borderRadius: 14,
    background:
      'rgba(244,185,66,.14)',
    border:
      '1px solid rgba(244,185,66,.32)',
  },

  vehicleSummaryTitle: {
    color: 'white',
    fontSize: 14,
    lineHeight: 1.3,
  },

  vehicleSummaryMeta: {
    color: '#F8D98E',
    fontSize: 11,
  },

  headline: {
    color: 'white',
    fontSize: 30,
    lineHeight: 1.04,
    fontWeight: 950,
    letterSpacing: -0.8,
    marginTop: 18,
  },

  subline: {
    color: 'white',
    fontSize: 16,
    lineHeight: 1.25,
    marginTop: 10,
  },

  noteBox: {
    marginTop: 12,
    padding: 11,
    borderRadius: 14,
    background:
      'rgba(244, 185, 66, .16)',
    border:
      '1px solid rgba(244, 185, 66, .35)',
    color: '#F4E3B7',
    fontSize: 13,
    lineHeight: 1.3,
    fontWeight: 800,
  },

  actionBox: {
    marginTop: 16,
    padding: 13,
    borderRadius: 16,
    background: '#151A18',
    border: '1px solid #2A332F',
  },

  actionTitle: {
    fontSize: 20,
    lineHeight: 1.1,
    fontWeight: 950,
  },

  actionBody: {
    color: 'white',
    fontSize: 16,
    lineHeight: 1.25,
    marginTop: 7,
  },

  walkLine: {
    color: '#F8D98E',
    fontSize: 12,
    marginTop: 7,
    lineHeight: 1.3,
  },

  liveBox: {
    marginTop: 14,
    padding: 13,
    borderRadius: 16,
    background: '#151A18',
    border: '1px solid #2A332F',
  },

  liveTitle: {
    color: '#22C77A',
    fontSize: 17,
    fontWeight: 950,
  },

  liveMain: {
    color: 'white',
    fontSize: 15,
    lineHeight: 1.25,
    marginTop: 7,
  },

  liveBusRow: {
    minHeight: 58,
    padding: '10px 12px',
    borderRadius: 13,
    border: '1px solid',
    color: 'white',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },

  liveBusRowTitle: {
    color: 'white',
    fontSize: 13,
    fontWeight: 900,
    lineHeight: 1.25,
  },

  liveBusRowMeta: {
    color: '#8F9992',
    fontSize: 11,
    lineHeight: 1.3,
    marginTop: 3,
  },

  sectionTitle: {
    color: '#ABB6AE',
    fontSize: 13,
    fontWeight: 950,
    marginTop: 16,
    marginBottom: 8,
  },

  departureList: {
    display: 'grid',
    gap: 8,
  },

  departureRow: {
    minHeight: 42,
    padding: '0 12px',
    borderRadius: 13,
    background: '#151A18',
    border: '1px solid transparent',
    color: 'white',
    display: 'flex',
    justifyContent:
      'space-between',
    alignItems: 'center',
    fontSize: 18,
    fontWeight: 900,
  },

  emptyDeparture: {
    padding: 12,
    borderRadius: 14,
    background:
      'rgba(13,17,16,.55)',
    border:
      '1px solid rgba(183,192,186,.18)',
    color: '#F7DFA3',
    fontWeight: 800,
    fontSize: 13,
    lineHeight: 1.35,
  },

  loading: {
    color: '#F4E3B7',
    marginTop: 14,
    fontSize: 16,
  },

  errorBox: {
    marginTop: 14,
    padding: 12,
    borderRadius: 14,
    background:
      'rgba(239, 68, 68, .12)',
    border:
      '1px solid rgba(248, 113, 113, .5)',
    color: '#F4C0C4',
    fontSize: 14,
    lineHeight: 1.3,
  },
};