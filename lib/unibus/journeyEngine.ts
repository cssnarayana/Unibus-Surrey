import { readFile } from 'node:fs/promises';
import { getRuntimeDataPath } from '@/lib/server/runtimeData';
import { loadRoutePatterns, loadStopPlaces, loadTimetable } from '@/lib/unibus/runtime';
import { resolveStopPlace } from '@/lib/unibus/stopPlaces';
import { addLondonCalendarDays, formatLondonClock, getLondonServiceClock, londonServiceSecondsToEpochMs } from '@/lib/time/london';
import { serviceRunsOnDate as serviceRuns } from '@/lib/unibus/serviceCalendar';
import type { RoutePattern, TimetableFile, TimetablePattern, TimetableTrip } from '@/lib/unibus/types';

export type JourneyAccessibilityPreference =
  | 'standard'
  | 'less_walking'
  | 'step_free';

interface TransferLink {
  atco: string;
  name: string;
  distanceM: number;
  walkMins: number;
  reason: string;
}

interface TransferLinksFile {
  links: Record<string, TransferLink[]>;
}

interface RideEdge {
  type: 'ride';
  patternId: string;
  fromAtco: string;
  toAtco: string;
  routeId: string;
  routeShortName: string;
  routeLongName: string;
  operatorRef: string;
  operatorName: string;
  directionId: number | null;
  tripCount: number;
}

interface WalkEdge {
  type: 'walk';
  fromAtco: string;
  toAtco: string;
  distanceM: number;
  walkMins: number;
  reason: string;
}

type SearchAction = RideEdge | WalkEdge;

interface SearchState {
  stopAtco: string;
  lastPatternId: string | null;
  changes: number;
  rideStops: number;
  walkMins: number;
  hasRidden: boolean;
  actions: SearchAction[];
  cost: number;
}

export interface JourneyRideStep {
  type: 'ride';
  patternId: string;
  routeId: string;
  routeShortName: string;
  routeLongName: string;
  operatorRef: string;
  operatorName: string;
  directionId: number | null;
  boardAtco: string;
  boardName: string;
  boardPlatformCode?: string | null;
  alightAtco: string;
  alightName: string;
  alightPlatformCode?: string | null;
  stops: number;
  tripCount: number;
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
    departureAt: string;
    arrivalAt: string;
    boardIndex: number;
    alightIndex: number;
  };
}

export interface JourneyWalkStep {
  type: 'walk';
  fromAtco: string;
  fromName: string;
  toAtco: string;
  toName: string;
  distanceM: number;
  walkMins: number;
  reason: string;
}

export type JourneyStep = JourneyRideStep | JourneyWalkStep;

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
  legs: JourneyRideStep[];
}

export interface ScheduledDeparture {
  scheduledAt: string;
  stopIndex: number;
  status: 'Scheduled';
  patternId: string;
  tripId: string;
  serviceDate: string;
  travelDate: string;
  departureTime: string;
  atco: string;
  routeId: string;
  routeShortName: string;
  operatorRef: string;
  operatorName: string;
  headsign: string;
}

export interface JourneyPlanResult {
  searchLimited?: boolean;
  status: 'direct' | 'transfer' | 'no_route' | 'same_stop' | 'stop_not_found' | 'search_limited';
  source: 'Published timetable + Surrey network';
  informationStatus: 'Scheduled' | 'Schedule unavailable';
  from: { placeId: string; name: string } | null;
  to: { placeId: string; name: string } | null;
  departureRequestedAt: string;
  options: JourneyOption[];
  note: string;
}

interface PatternOccurrence {
  pattern: RoutePattern;
  index: number;
}

interface NetworkGraph {
  rides: Map<string, RideEdge[]>;
  walks: Map<string, WalkEdge[]>;
  patternsByStop: Map<string, PatternOccurrence[]>;
}

const MAX_CHANGES = 2;
const MAX_TOTAL_WALK_MINS = 20;
const MAX_EXPANSIONS = 160_000;
const MAX_SEARCH_MS = 3_500;
const SEARCH_YIELD_EVERY = 256;
const STRUCTURAL_CACHE_MAX = 128;
const MAX_RETAINED_CANDIDATES = 512;
const MAX_FRONTIER_STATES = 20_000;
const MAX_CONCURRENT_SEARCHES = 2;
const COST_CHANGE = 100_000;
const COST_WALK_MIN = 1_000;
const COST_RIDE_STOP = 100;
const COST_BOARD_PATTERN = 8;
const MIN_SAME_STOP_TRANSFER_MINS = 3;
const STRUCTURAL_SEARCH_MULTIPLIER = 6;

let transferLinksPromise: Promise<TransferLinksFile> | null = null;
let graphPromise: Promise<NetworkGraph> | null = null;
let timetableStopIndex: Map<string, TimetablePattern[]> | null = null;
const structuralCache = new Map<string, SearchGraphResult>();
const structuralInFlight = new Map<string, Promise<SearchGraphResult>>();

export async function planJourney({
  from,
  to,
  departureAt,
  limit = 5,
  accessibility = 'standard',
}: {
  from: string;
  to: string;
  departureAt?: string | null;
  limit?: number;
  accessibility?: JourneyAccessibilityPreference;
}): Promise<JourneyPlanResult> {
  const [fromPlace, toPlace, stopPlaces, graph] = await Promise.all([
    resolveStopPlace(from),
    resolveStopPlace(to),
    loadStopPlaces(),
    getGraph(),
  ]);

  const requestedAt = validDate(departureAt) ?? new Date();
  const departureRequestedAt = requestedAt.toISOString();

  if (!fromPlace || !toPlace) {
    return {
      status: 'stop_not_found',
      source: 'Published timetable + Surrey network',
      informationStatus: 'Schedule unavailable',
      from: fromPlace ? { placeId: fromPlace.placeId, name: fromPlace.name } : null,
      to: toPlace ? { placeId: toPlace.placeId, name: toPlace.name } : null,
      departureRequestedAt,
      options: [],
      note: 'Choose passenger stop places that exist in the current Surrey network.',
    };
  }

  if (fromPlace.placeId === toPlace.placeId) {
    return {
      status: 'same_stop',
      source: 'Published timetable + Surrey network',
      informationStatus: 'Schedule unavailable',
      from: { placeId: fromPlace.placeId, name: fromPlace.name },
      to: { placeId: toPlace.placeId, name: toPlace.name },
      departureRequestedAt,
      options: [],
      note: 'Choose two different places.',
    };
  }

  const destinationAtcos = new Set(toPlace.memberAtcos);

  // A passenger journey may finish at a nearby stop and complete
  // the final connection on foot, but only through walking links
  // already present in the governed Surrey transfer graph.
  const destinationWalkByFrom = new Map<string, WalkEdge>();

  for (const [fromAtco, walks] of graph.walks.entries()) {
    for (const walk of walks) {
      if (!destinationAtcos.has(walk.toAtco)) continue;

      const existing = destinationWalkByFrom.get(fromAtco);

      if (
        !existing
        || walk.walkMins < existing.walkMins
        || (
          walk.walkMins === existing.walkMins
          && walk.distanceM < existing.distanceM
        )
      ) {
        destinationWalkByFrom.set(fromAtco, walk);
      }
    }
  }

  const destinationSearchAtcos = new Set<string>([
    ...destinationAtcos,
    ...destinationWalkByFrom.keys(),
  ]);

  const requestedLimit = Math.max(1, Math.min(8, limit));
  // Search a broader structural candidate set first. A structurally short route may
  // not have a published trip at the requested time; limiting before timetable
  // attachment can hide a slightly longer route that actually runs.
  const structuralLimit = accessibility === 'standard'
    ? Math.min(48, Math.max(24, requestedLimit * STRUCTURAL_SEARCH_MULTIPLIER))
    : 48;
  const searchKey = `${fromPlace.placeId}|${toPlace.placeId}|${structuralLimit}`;
  const search = await searchGraphCached(
    searchKey,
    graph,
    fromPlace.memberAtcos,
    destinationSearchAtcos,
    structuralLimit,
  );

  const raw = search.paths.flatMap((actions) => {
    const endAtco =
      actions[actions.length - 1]?.toAtco ?? null;

    if (!endAtco) return [];

    if (destinationAtcos.has(endAtco)) {
      return [actions];
    }

    const finalWalk =
      destinationWalkByFrom.get(endAtco);

    if (!finalWalk) {
      return [];
    }

    const existingWalkMins = actions.reduce(
      (sum, action) =>
        sum + (
          action.type === 'walk'
            ? action.walkMins
            : 0
        ),
      0,
    );

    if (
      existingWalkMins + finalWalk.walkMins
      > MAX_TOTAL_WALK_MINS
    ) {
      return [];
    }

    return [[...actions, finalWalk]];
  });
  const stopDetails = new Map(stopPlaces.places.flatMap((place) => place.members.map((member) => [
    member.atco,
    { name: place.name, platformCode: place.members.length > 1 ? member.platformCode : null },
  ] as const)));
  const structural = raw.map((actions, index) => actionsToOption(actions, stopDetails, index));
  const attached = await attachSchedules(structural, requestedAt);
  const accessible = accessibility === 'step_free'
    ? attached.filter((option) => option.totalWalkMins === 0)
    : attached;
  const scheduled = rankJourneyOptions(accessible, accessibility).slice(0, requestedLimit);
  const hasScheduled = scheduled.some((option) => option.informationStatus === 'Scheduled');
  const bestStatus = scheduled.some((option) => option.changes === 0)
    ? 'direct'
    : scheduled.length > 0
      ? 'transfer'
      : search.limited
        ? 'search_limited'
        : 'no_route';

  return {
    status: bestStatus,
    searchLimited: search.limited,
    source: 'Published timetable + Surrey network',
    informationStatus: hasScheduled ? 'Scheduled' : 'Schedule unavailable',
    from: { placeId: fromPlace.placeId, name: fromPlace.name },
    to: { placeId: toPlace.placeId, name: toPlace.name },
    departureRequestedAt,
    options: scheduled,
    note:
      scheduled.length === 0 && accessibility === 'step_free'
        ? 'No option without an inter-stop walking link was proven. UniBus has no authoritative step-free infrastructure or vehicle-accessibility feed, so it will not label another option step free.'
        : scheduled.length === 0 && search.limited
        ? 'Journey search reached its safe processing limit before UniBus could prove a route. Try again or choose a more specific nearby stop.'
        : scheduled.length === 0
          ? 'No journey was proven from the current network pattern data for these places.'
          : accessibility === 'step_free'
            ? 'Only options without inter-stop walking links are shown. This reduces an unverified accessibility risk but is not proof that stops or vehicles are step free.'
          : accessibility === 'less_walking'
            ? 'Options are ranked by least walking before arrival time. Scheduled labels still come from the published timetable.'
          : hasScheduled
          ? 'Times labelled Scheduled come from the published timetable. They are not live predictions.'
          : 'The route pattern exists, but no applicable published trip was found for the requested time.',
  };
}

export async function listScheduledDepartures({
  stop,
  requestedAt,
  limit = 20,
  patternId, tripId, serviceDate: requestedServiceDate,
}: {
  stop: string;
  requestedAt?: string | null;
  limit?: number;
  patternId?: string | null; tripId?: string | null; serviceDate?: string | null;
}): Promise<{ place: { placeId: string; name: string } | null; departures: ScheduledDeparture[] }> {
  const place = await resolveStopPlace(stop);
  if (!place) return { place: null, departures: [] };
  const timetable = await loadTimetable();
  const requested = validDate(requestedAt) ?? new Date();
  const clock = londonClock(requested);
  const memberAtcos = new Set(place.memberAtcos);
  const rows: Array<ScheduledDeparture & { absolute: number }> = [];
  const candidatePatterns = patternsForStops(timetable, memberAtcos);

  for (const dayOffset of [-1, 0, 1, 2]) {
    const serviceDate = shiftServiceDate(clock.serviceDate, dayOffset);
    if (requestedServiceDate && serviceDate !== requestedServiceDate.replace(/-/g,'')) continue;
    for (const pattern of candidatePatterns) {
      if (patternId && pattern.patternId !== patternId) continue;
      for (const trip of pattern.trips) {
        if (tripId && trip.tripId !== tripId) continue;
        if (!serviceRuns(timetable, trip.serviceId, serviceDate)) continue;
        for (const [stopIndex, stopTime] of trip.stops.entries()) {
          if (!memberAtcos.has(stopTime.atco) || (stopTime.pickupType !== null && stopTime.pickupType !== 0)) continue;
          const departureLocal = stopTime.departureSecs ?? stopTime.arrivalSecs;
          if (departureLocal === null) continue;
          const absolute = londonServiceSecondsToEpochMs(serviceDate, departureLocal) / 1000;
          if (absolute < requested.getTime() / 1000) continue;
          rows.push({
            scheduledAt: new Date(absolute * 1000).toISOString(),
            stopIndex,
            status: 'Scheduled',
            patternId: pattern.patternId,
            tripId: trip.tripId,
            serviceDate,
            travelDate: getLondonServiceClock(new Date(absolute * 1000)).dateKey,
            departureTime: formatLondonClock(new Date(absolute * 1000)),
            atco: stopTime.atco,
            routeId: pattern.routeId,
            routeShortName: pattern.routeShortName,
            operatorRef: pattern.operatorRef,
            operatorName: pattern.operatorName,
            headsign: trip.headsign,
            absolute,
          });
        }
      }
    }
  }

  const seen = new Set<string>();
  const departures = rows
    .sort((a, b) => a.absolute - b.absolute || a.routeShortName.localeCompare(b.routeShortName))
    .filter((row) => {
      const key = `${row.tripId}|${row.atco}|${row.serviceDate}|${row.departureTime}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, Math.max(1, Math.min(100, limit)))
    .map((row): ScheduledDeparture => ({
      scheduledAt: row.scheduledAt,
      stopIndex: row.stopIndex,
      status: row.status,
      patternId: row.patternId,
      tripId: row.tripId,
      serviceDate: row.serviceDate,
      travelDate: row.travelDate,
      departureTime: row.departureTime,
      atco: row.atco,
      routeId: row.routeId,
      routeShortName: row.routeShortName,
      operatorRef: row.operatorRef,
      operatorName: row.operatorName,
      headsign: row.headsign,
    }));

  return { place: { placeId: place.placeId, name: place.name }, departures };
}

async function getGraph(): Promise<NetworkGraph> {
  if (!graphPromise) {
    graphPromise = Promise.all([loadRoutePatterns(), loadTransferLinks()]).then(([patternsFile, transfers]) => {
      const rides = new Map<string, RideEdge[]>();
      const patternsByStop = new Map<string, PatternOccurrence[]>();
      for (const pattern of patternsFile.patterns) {
        for (let index = 0; index < pattern.stopAtcos.length; index += 1) {
          addMapValue(patternsByStop, pattern.stopAtcos[index], { pattern, index });
          if (index + 1 >= pattern.stopAtcos.length) continue;
          const edge: RideEdge = {
            type: 'ride',
            patternId: pattern.patternId,
            fromAtco: pattern.stopAtcos[index],
            toAtco: pattern.stopAtcos[index + 1],
            routeId: pattern.routeId,
            routeShortName: pattern.routeShortName,
            routeLongName: pattern.routeLongName,
            operatorRef: pattern.operatorRef,
            operatorName: pattern.operatorName,
            directionId: pattern.directionId,
            tripCount: pattern.tripCount,
          };
          addMapValue(rides, edge.fromAtco, edge);
        }
      }
      const walks = new Map<string, WalkEdge[]>();
      for (const [fromAtco, links] of Object.entries(transfers.links ?? {})) {
        for (const link of links) {
          if (link.walkMins <= MAX_TOTAL_WALK_MINS) {
            addMapValue(walks, fromAtco, {
              type: 'walk',
              fromAtco,
              toAtco: link.atco,
              distanceM: link.distanceM,
              walkMins: link.walkMins,
              reason: link.reason,
            });
          }
        }
      }
      return { rides, walks, patternsByStop };
    }).catch((error) => {
      graphPromise = null;
      throw error;
    });
  }
  return graphPromise;
}

async function loadTransferLinks(): Promise<TransferLinksFile> {
  if (!transferLinksPromise) {
    transferLinksPromise = readFile(getRuntimeDataPath('surrey-transfer-links.json'), 'utf8')
      .then((text) => JSON.parse(text) as TransferLinksFile)
      .catch((error) => {
        transferLinksPromise = null;
        throw error;
      });
  }
  return transferLinksPromise;
}

interface SearchGraphResult {
  paths: SearchAction[][];
  limited: boolean;
  expansions: number;
  elapsedMs: number;
}

class SearchMinHeap {
  private readonly items: SearchState[] = [];

  get length(): number {
    return this.items.length;
  }

  push(value: SearchState) {
    const items = this.items;
    items.push(value);
    let index = items.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (items[parent].cost <= value.cost) break;
      items[index] = items[parent];
      index = parent;
    }
    items[index] = value;
  }

  pop(): SearchState | undefined {
    const items = this.items;
    if (items.length === 0) return undefined;
    const root = items[0];
    const tail = items.pop()!;
    if (items.length === 0) return root;

    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      if (left >= items.length) break;
      const child = right < items.length && items[right].cost < items[left].cost ? right : left;
      if (items[child].cost >= tail.cost) break;
      items[index] = items[child];
      index = child;
    }
    items[index] = tail;
    return root;
  }
}

interface PatternCandidate {
  actions: SearchAction[];
  changes: number;
  walkMins: number;
  rideStops: number;
  cost: number;
}

interface OneChangeState {
  secondPattern: RoutePattern;
  secondBoardIndex: number;
  actions: SearchAction[];
  walkMins: number;
  rideStops: number;
  cost: number;
}

async function searchGraphPreferPatterns(
  graph: NetworkGraph,
  starts: string[],
  goals: Set<string>,
  limit: number,
): Promise<SearchGraphResult> {
  const guided = await searchPatternGuided(graph, starts, goals, limit);
  if (guided.paths.length > 0 || guided.limited) return guided;
  return searchGraph(graph, starts, goals, limit);
}

async function searchPatternGuided(
  graph: NetworkGraph,
  starts: string[],
  goals: Set<string>,
  limit: number,
): Promise<SearchGraphResult> {
  const startedAt = Date.now();
  const candidates: PatternCandidate[] = [];
  const stateGroups = new Map<string, OneChangeState[]>();
  let expansions = 0;
  let limited = false;
  let pruned = false;
  const retainedSignatures = new Set<string>();
  const compareCandidate = (left: PatternCandidate, right: PatternCandidate) =>
    left.changes - right.changes || left.walkMins - right.walkMins || left.rideStops - right.rideStops || left.cost - right.cost;
  const allowWork = async () => {
    expansions += 1;
    if (expansions % SEARCH_YIELD_EVERY === 0) await new Promise<void>(resolve => setImmediate(resolve));
    return expansions <= MAX_EXPANSIONS && Date.now() - startedAt < MAX_SEARCH_MS;
  };

  const addCandidate = (candidate: PatternCandidate) => {
    if (candidates.length >= MAX_RETAINED_CANDIDATES && compareCandidate(candidate, candidates[candidates.length - 1]) >= 0) { pruned = true; return; }
    const signature = actionSignature(candidate.actions);
    if (retainedSignatures.has(signature)) return;
    retainedSignatures.add(signature);
    candidates.push(candidate);
    candidates.sort(compareCandidate);
    if (candidates.length > MAX_RETAINED_CANDIDATES) { pruned = true; retainedSignatures.delete(actionSignature(candidates.pop()!.actions)); }
  };

  const addState = (state: OneChangeState) => {
    const key = state.secondPattern.patternId;
    const rows = stateGroups.get(key) ?? [];
    if (rows.some(row => row.secondBoardIndex === state.secondBoardIndex && actionSignature(row.actions) === actionSignature(state.actions))) return;
    rows.push(state);
    rows.sort((left, right) => left.cost - right.cost || left.secondBoardIndex - right.secondBoardIndex);
    if (rows.length > 12) {
      pruned = true;
      const earliest = rows.reduce((best, row) => row.secondBoardIndex < best.secondBoardIndex ? row : best, rows[0]);
      const latest = rows.reduce((best, row) => row.secondBoardIndex > best.secondBoardIndex ? row : best, rows[0]);
      const retained = rows.slice(0, 10);
      if (!retained.includes(earliest)) retained.push(earliest);
      if (!retained.includes(latest)) retained.push(latest);
      rows.length = 0;
      rows.push(...retained.slice(0, 12));
    }
    stateGroups.set(key, rows);
  };

  firstPhase: for (const startAtco of starts) {
    const startVariants: Array<{ atco: string; prefix: SearchAction[]; walkMins: number; cost: number }> = [
      { atco: startAtco, prefix: [], walkMins: 0, cost: 0 },
    ];
    for (const walk of graph.walks.get(startAtco) ?? []) {
      if (walk.walkMins <= MAX_TOTAL_WALK_MINS) {
        startVariants.push({ atco: walk.toAtco, prefix: [walk], walkMins: walk.walkMins, cost: walk.walkMins * COST_WALK_MIN });
      }
    }

    for (const variant of startVariants) {
      for (const first of graph.patternsByStop.get(variant.atco) ?? []) {
        if (first.index >= first.pattern.stopAtcos.length - 1) continue;
        if (!await allowWork()) { limited = true; break firstPhase; }

        for (const goalIndex of goalIndicesAfter(first.pattern, first.index, goals)) {
          const rideStops = goalIndex - first.index;
          addCandidate({
            actions: [...variant.prefix, ...rideSegment(first.pattern, first.index, goalIndex)],
            changes: 0,
            walkMins: variant.walkMins,
            rideStops,
            cost: variant.cost + rideStops * COST_RIDE_STOP + COST_BOARD_PATTERN,
          });
        }

        for (let alightIndex = first.index + 1; alightIndex < first.pattern.stopAtcos.length; alightIndex += 1) {
          const alightAtco = first.pattern.stopAtcos[alightIndex];
          const transferVariants: Array<{ atco: string; walk: WalkEdge | null }> = [{ atco: alightAtco, walk: null }];
          for (const walk of graph.walks.get(alightAtco) ?? []) transferVariants.push({ atco: walk.toAtco, walk });

          for (const transfer of transferVariants) {
            const transferWalk = transfer.walk?.walkMins ?? 0;
            const totalWalk = variant.walkMins + transferWalk;
            if (totalWalk > MAX_TOTAL_WALK_MINS) continue;
            for (const second of graph.patternsByStop.get(transfer.atco) ?? []) {
              if (!await allowWork()) { limited = true; break firstPhase; }
              if (second.pattern.patternId === first.pattern.patternId || second.index >= second.pattern.stopAtcos.length - 1) continue;
              const firstRideStops = alightIndex - first.index;
              const actions = [
                ...variant.prefix,
                ...rideSegment(first.pattern, first.index, alightIndex),
                ...(transfer.walk ? [transfer.walk] : []),
              ];
              addState({
                secondPattern: second.pattern,
                secondBoardIndex: second.index,
                actions,
                walkMins: totalWalk,
                rideStops: firstRideStops,
                cost: variant.cost + firstRideStops * COST_RIDE_STOP + transferWalk * COST_WALK_MIN + COST_CHANGE + COST_BOARD_PATTERN,
              });
            }
          }
        }
      }
    }
  }

  const destinationBoardings = buildDestinationBoardingIndex(graph, goals);
  secondPhase: for (const states of stateGroups.values()) {
    if (limited) break;
    for (const state of states) {
      if (!await allowWork()) { limited = true; break secondPhase; }
      for (const goalIndex of goalIndicesAfter(state.secondPattern, state.secondBoardIndex, goals)) {
        const secondRideStops = goalIndex - state.secondBoardIndex;
        addCandidate({
          actions: [...state.actions, ...rideSegment(state.secondPattern, state.secondBoardIndex, goalIndex)],
          changes: 1,
          walkMins: state.walkMins,
          rideStops: state.rideStops + secondRideStops,
          cost: state.cost + secondRideStops * COST_RIDE_STOP,
        });
      }

      for (let alightIndex = state.secondBoardIndex + 1; alightIndex < state.secondPattern.stopAtcos.length; alightIndex += 1) {
        const alightAtco = state.secondPattern.stopAtcos[alightIndex];
        const transferVariants: Array<{ atco: string; walk: WalkEdge | null }> = [{ atco: alightAtco, walk: null }];
        for (const walk of graph.walks.get(alightAtco) ?? []) transferVariants.push({ atco: walk.toAtco, walk });

        for (const transfer of transferVariants) {
          const transferWalk = transfer.walk?.walkMins ?? 0;
          const totalWalk = state.walkMins + transferWalk;
          if (totalWalk > MAX_TOTAL_WALK_MINS) continue;
          for (const destination of destinationBoardings.get(transfer.atco) ?? []) {
            if (!await allowWork()) { limited = true; break secondPhase; }
            if (destination.pattern.patternId === state.secondPattern.patternId) continue;
            const secondRideStops = alightIndex - state.secondBoardIndex;
            const thirdRideStops = destination.goalIndex - destination.boardIndex;
            addCandidate({
              actions: [
                ...state.actions,
                ...rideSegment(state.secondPattern, state.secondBoardIndex, alightIndex),
                ...(transfer.walk ? [transfer.walk] : []),
                ...rideSegment(destination.pattern, destination.boardIndex, destination.goalIndex),
              ],
              changes: 2,
              walkMins: totalWalk,
              rideStops: state.rideStops + secondRideStops + thirdRideStops,
              cost: state.cost + secondRideStops * COST_RIDE_STOP + transferWalk * COST_WALK_MIN + COST_CHANGE + thirdRideStops * COST_RIDE_STOP,
            });
          }
        }
      }
    }
  }

  const seen = new Set<string>();
  const paths = candidates
    .sort((left, right) => left.changes - right.changes || left.walkMins - right.walkMins || left.rideStops - right.rideStops || left.cost - right.cost)
    .filter((candidate) => {
      const signature = actionSignature(candidate.actions);
      if (seen.has(signature)) return false;
      seen.add(signature);
      return true;
    })
    .slice(0, limit)
    .map((candidate) => candidate.actions);

  return { paths, limited: limited || pruned || candidates.length > limit, expansions, elapsedMs: Date.now() - startedAt };
}

function buildDestinationBoardingIndex(
  graph: NetworkGraph,
  goals: Set<string>,
): Map<string, Array<{ pattern: RoutePattern; boardIndex: number; goalIndex: number }>> {
  const index = new Map<string, Array<{ pattern: RoutePattern; boardIndex: number; goalIndex: number }>>();
  const destinationPatterns = new Map<string, { pattern: RoutePattern; goalIndices: number[] }>();
  for (const goal of goals) {
    for (const occurrence of graph.patternsByStop.get(goal) ?? []) {
      const existing = destinationPatterns.get(occurrence.pattern.patternId);
      if (existing) existing.goalIndices.push(occurrence.index);
      else destinationPatterns.set(occurrence.pattern.patternId, { pattern: occurrence.pattern, goalIndices: [occurrence.index] });
    }
  }
  for (const { pattern, goalIndices } of destinationPatterns.values()) {
    for (const goalIndex of goalIndices) {
      for (let boardIndex = 0; boardIndex < goalIndex; boardIndex += 1) {
        addMapValue(index, pattern.stopAtcos[boardIndex], { pattern, boardIndex, goalIndex });
      }
    }
  }
  return index;
}

function goalIndicesAfter(pattern: RoutePattern, boardIndex: number, goals: Set<string>): number[] {
  const rows: number[] = [];
  for (let index = boardIndex + 1; index < pattern.stopAtcos.length; index += 1) {
    if (goals.has(pattern.stopAtcos[index])) rows.push(index);
  }
  return rows;
}

function rideSegment(pattern: RoutePattern, fromIndex: number, toIndex: number): RideEdge[] {
  const actions: RideEdge[] = [];
  for (let index = fromIndex; index < toIndex; index += 1) {
    actions.push({
      type: 'ride',
      patternId: pattern.patternId,
      fromAtco: pattern.stopAtcos[index],
      toAtco: pattern.stopAtcos[index + 1],
      routeId: pattern.routeId,
      routeShortName: pattern.routeShortName,
      routeLongName: pattern.routeLongName,
      operatorRef: pattern.operatorRef,
      operatorName: pattern.operatorName,
      directionId: pattern.directionId,
      tripCount: pattern.tripCount,
    });
  }
  return actions;
}

function actionSignature(actions: SearchAction[]): string {
  return actions.map((action) => action.type === 'ride'
    ? `R:${action.patternId}:${action.fromAtco}:${action.toAtco}`
    : `W:${action.fromAtco}:${action.toAtco}`).join('|');
}

async function searchGraphCached(
  key: string,
  graph: NetworkGraph,
  starts: string[],
  goals: Set<string>,
  limit: number,
): Promise<SearchGraphResult> {
  const cached = structuralCache.get(key);
  if (cached && !cached.limited) return cached;

  const running = structuralInFlight.get(key);
  if (running) return running;
  if (structuralInFlight.size >= MAX_CONCURRENT_SEARCHES) return { paths: [], limited: true, expansions: 0, elapsedMs: 0 };

  const request = searchGraphPreferPatterns(graph, starts, goals, limit);
  structuralInFlight.set(key, request);
  try {
    const result = await request;
    if (!result.limited) {
      if (structuralCache.size >= STRUCTURAL_CACHE_MAX) {
        const oldest = structuralCache.keys().next().value as string | undefined;
        if (oldest) structuralCache.delete(oldest);
      }
      structuralCache.set(key, result);
    }
    return result;
  } finally {
    if (structuralInFlight.get(key) === request) structuralInFlight.delete(key);
  }
}

async function searchGraph(graph: NetworkGraph, starts: string[], goals: Set<string>, limit: number): Promise<SearchGraphResult> {
  const queue = new SearchMinHeap();
  for (const stopAtco of starts) {
    queue.push({
      stopAtco,
      lastPatternId: null,
      changes: 0,
      rideStops: 0,
      walkMins: 0,
      hasRidden: false,
      actions: [],
      cost: 0,
    });
  }

  const best = new Map<string, number>();
  const found: SearchAction[][] = [];
  const signatures = new Set<string>();
  const startedAt = Date.now();
  let expansions = 0;
  let limited = false;

  search: while (queue.length > 0 && found.length < limit && expansions < MAX_EXPANSIONS) {
    if (expansions > 0 && expansions % SEARCH_YIELD_EVERY === 0) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (Date.now() - startedAt >= MAX_SEARCH_MS) {
        limited = true;
        break;
      }
    }

    const state = queue.pop();
    if (!state) break;
    expansions += 1;

    if (goals.has(state.stopAtco) && state.hasRidden) {
      const signature = state.actions.map((action) => action.type === 'ride' ? `R:${action.patternId}:${action.fromAtco}:${action.toAtco}` : `W:${action.fromAtco}:${action.toAtco}`).join('|');
      if (!signatures.has(signature)) {
        signatures.add(signature);
        found.push(state.actions);
      }
      continue;
    }

    const key = `${state.stopAtco}|${state.lastPatternId ?? '-'}|${state.changes}|${Math.round(state.walkMins)}`;
    if ((best.get(key) ?? Infinity) <= state.cost) continue;
    best.set(key, state.cost);

    for (const edge of graph.rides.get(state.stopAtco) ?? []) {
      const changing = state.hasRidden && state.lastPatternId !== edge.patternId;
      const changes = state.changes + (changing ? 1 : 0);
      if (changes > MAX_CHANGES) continue;
      if (queue.length >= MAX_FRONTIER_STATES) { limited = true; break search; }
      queue.push({
        stopAtco: edge.toAtco,
        lastPatternId: edge.patternId,
        changes,
        rideStops: state.rideStops + 1,
        walkMins: state.walkMins,
        hasRidden: true,
        actions: [...state.actions, edge],
        cost: state.cost + COST_RIDE_STOP + (changing ? COST_CHANGE : 0) + (state.lastPatternId === edge.patternId ? 0 : COST_BOARD_PATTERN),
      });
    }

    for (const edge of graph.walks.get(state.stopAtco) ?? []) {
      const walkMins = state.walkMins + edge.walkMins;
      if (walkMins > MAX_TOTAL_WALK_MINS) continue;
      if (queue.length >= MAX_FRONTIER_STATES) { limited = true; break search; }
      queue.push({
        ...state,
        stopAtco: edge.toAtco,
        walkMins,
        actions: [...state.actions, edge],
        cost: state.cost + edge.walkMins * COST_WALK_MIN,
      });
    }
  }

  if (expansions >= MAX_EXPANSIONS && found.length < limit) limited = true;
  return { paths: found, limited: limited || queue.length > 0, expansions, elapsedMs: Date.now() - startedAt };
}

function actionsToOption(actions: SearchAction[], stopDetails: Map<string, { name: string; platformCode: string | null }>, index: number): JourneyOption {
  const steps: JourneyStep[] = [];
  let currentRide: JourneyRideStep | null = null;

  for (const action of actions) {
    if (action.type === 'ride') {
      if (currentRide && currentRide.patternId === action.patternId && currentRide.alightAtco === action.fromAtco) {
        currentRide.alightAtco = action.toAtco;
        currentRide.alightName = stopDetails.get(action.toAtco)?.name ?? action.toAtco;
        currentRide.alightPlatformCode = stopDetails.get(action.toAtco)?.platformCode ?? null;
        currentRide.stops += 1;
      } else {
        currentRide = {
          type: 'ride',
          patternId: action.patternId,
          routeId: action.routeId,
          routeShortName: action.routeShortName,
          routeLongName: action.routeLongName,
          operatorRef: action.operatorRef,
          operatorName: action.operatorName,
          directionId: action.directionId,
          boardAtco: action.fromAtco,
          boardName: stopDetails.get(action.fromAtco)?.name ?? action.fromAtco,
          boardPlatformCode: stopDetails.get(action.fromAtco)?.platformCode ?? null,
          alightAtco: action.toAtco,
          alightName: stopDetails.get(action.toAtco)?.name ?? action.toAtco,
          alightPlatformCode: stopDetails.get(action.toAtco)?.platformCode ?? null,
          stops: 1,
          tripCount: action.tripCount,
        };
        steps.push(currentRide);
      }
    } else {
      currentRide = null;
      steps.push({
        type: 'walk',
        fromAtco: action.fromAtco,
        fromName: stopDetails.get(action.fromAtco)?.name ?? action.fromAtco,
        toAtco: action.toAtco,
        toName: stopDetails.get(action.toAtco)?.name ?? action.toAtco,
        distanceM: action.distanceM,
        walkMins: action.walkMins,
        reason: action.reason,
      });
    }
  }

  const legs = steps.filter((step): step is JourneyRideStep => step.type === 'ride');
  return {
    id: `journey-${index + 1}-${legs.map((leg) => leg.patternId).join('-')}`,
    kind: legs.length <= 1 ? 'direct' : 'transfer',
    changes: Math.max(0, legs.length - 1),
    totalStops: legs.reduce((sum, leg) => sum + leg.stops, 0),
    totalWalkMins: steps.filter((step): step is JourneyWalkStep => step.type === 'walk').reduce((sum, step) => sum + step.walkMins, 0),
    durationMins: null,
    departureTime: null,
    arrivalTime: null,
    informationStatus: 'Schedule unavailable',
    steps,
    legs,
  };
}

function patternsForStops(timetable: TimetableFile, atcos: Set<string>): TimetablePattern[] {
  if (!timetableStopIndex) {
    timetableStopIndex = new Map<string, TimetablePattern[]>();
    for (const pattern of Object.values(timetable.patterns)) {
      for (const atco of new Set(pattern.stopAtcos)) {
        const rows = timetableStopIndex.get(atco);
        if (rows) rows.push(pattern);
        else timetableStopIndex.set(atco, [pattern]);
      }
    }
  }

  const byId = new Map<string, TimetablePattern>();
  for (const atco of atcos) {
    for (const pattern of timetableStopIndex.get(atco) ?? []) {
      byId.set(pattern.patternId, pattern);
    }
  }
  return Array.from(byId.values());
}

async function attachSchedules(options: JourneyOption[], requestedAt: Date): Promise<JourneyOption[]> {
  let timetable: TimetableFile;
  try {
    timetable = await loadTimetable();
  } catch {
    return options;
  }

  return options.map((option) => scheduleOption(option, timetable, requestedAt));
}

export function scheduleOption(option: JourneyOption, timetable: TimetableFile, requestedAt: Date): JourneyOption {
  const clock = londonClock(requestedAt);

  // Tomorrow's first service may legitimately be returned when a
  // passenger requests a journey after today's final departure.
  // Once a journey has started, however, an excessive interchange
  // must not be presented as an ordinary passenger connection.
  const MAX_TRANSFER_WAIT_MINS = 120;

  let earliestAbsolute = requestedAt.getTime() / 1000;
  let firstDepartureAbsolute: number | null = null;
  let finalArrivalAbsolute: number | null = null;
  let previousStepWasRide = false;
  const scheduledSteps: JourneyStep[] = [];

  for (const step of option.steps) {
    if (step.type === 'walk') {
      earliestAbsolute += step.walkMins * 60;
      if (firstDepartureAbsolute !== null) finalArrivalAbsolute = earliestAbsolute;
      previousStepWasRide = false;
      scheduledSteps.push(step);
      continue;
    }

    const transferReadyAbsolute =
      firstDepartureAbsolute !== null
        ? earliestAbsolute
        : null;

    if (previousStepWasRide) {
      earliestAbsolute +=
        MIN_SAME_STOP_TRANSFER_MINS * 60;
    }

    const pattern =
      timetable.patterns[step.patternId];

    if (!pattern) return option;

    const trip = nextTrip(
      pattern,
      timetable,
      clock.serviceDate,
      step.boardAtco,
      step.alightAtco,
      earliestAbsolute,
    );

    if (!trip) return option;

    if (
      firstDepartureAbsolute !== null
      && transferReadyAbsolute !== null
    ) {
      const transferWaitMins =
        (
          trip.departureAbsolute
          - transferReadyAbsolute
        ) / 60;

      if (
        transferWaitMins
        > MAX_TRANSFER_WAIT_MINS
      ) {
        return option;
      }
    }

    if (firstDepartureAbsolute === null) {
      firstDepartureAbsolute =
        trip.departureAbsolute;
    }
    finalArrivalAbsolute = trip.arrivalAbsolute;
    earliestAbsolute = trip.arrivalAbsolute;
    previousStepWasRide = true;
    scheduledSteps.push({
      ...step,
      schedule: {
        status: 'Scheduled',
        tripId: trip.trip.tripId,
        departureAt: new Date(trip.departureAbsolute * 1000).toISOString(),
        arrivalAt: new Date(trip.arrivalAbsolute * 1000).toISOString(),
        boardIndex: trip.boardIndex,
        alightIndex: trip.alightIndex,
        serviceDate: trip.serviceDate,
        travelDate: isoServiceDate(trip.departureTravelDate),
        arrivalTravelDate: isoServiceDate(trip.arrivalTravelDate),
        headsign: trip.trip.headsign,
        departureTime: formatLondonClock(new Date(trip.departureAbsolute * 1000)),
        arrivalTime: formatLondonClock(new Date(trip.arrivalAbsolute * 1000)),
        durationMins: Math.max(0, Math.round((trip.arrivalAbsolute - trip.departureAbsolute) / 60)),
      },
    });
  }

  if (firstDepartureAbsolute === null || finalArrivalAbsolute === null) return option;
  const legs = scheduledSteps.filter((step): step is JourneyRideStep => step.type === 'ride');
  return {
    ...option,
    steps: scheduledSteps,
    legs,
    departureTime: formatLondonClock(new Date(firstDepartureAbsolute * 1000)),
    arrivalTime: formatLondonClock(new Date(finalArrivalAbsolute * 1000)),
    durationMins: Math.max(0, Math.round((finalArrivalAbsolute - firstDepartureAbsolute) / 60)),
    informationStatus: 'Scheduled',
  };
}

function rankJourneyOptions(
  options: JourneyOption[],
  accessibility: JourneyAccessibilityPreference,
): JourneyOption[] {
  return options.slice().sort((a, b) => {
    const aScheduled = a.informationStatus === 'Scheduled' ? 0 : 1;
    const bScheduled = b.informationStatus === 'Scheduled' ? 0 : 1;
    if (aScheduled !== bScheduled) return aScheduled - bScheduled;

    if (
      accessibility === 'less_walking'
      && a.totalWalkMins !== b.totalWalkMins
    ) {
      return a.totalWalkMins - b.totalWalkMins;
    }

    const aDeparture = optionDepartureAbsolute(a);

    const bDeparture = optionDepartureAbsolute(b);

    const aArrival = optionArrivalAbsolute(a);

    const bArrival = optionArrivalAbsolute(b);

    // For a leave-after request, earliest proven arrival is more
    // useful than blindly preferring the earliest departure.
    if (aArrival !== bArrival) {
      return aArrival - bArrival;
    }

    if (aDeparture !== bDeparture) {
      return aDeparture - bDeparture;
    }

    if (a.changes !== b.changes) {
      return a.changes - b.changes;
    }
    if (a.totalWalkMins !== b.totalWalkMins) return a.totalWalkMins - b.totalWalkMins;
    return a.totalStops - b.totalStops;
  });
}

function optionArrivalAbsolute(option: JourneyOption): number {
  const departure = optionDepartureAbsolute(option);

  if (
    !Number.isFinite(departure)
    || option.durationMins === null
  ) {
    return Number.POSITIVE_INFINITY;
  }

  return departure + option.durationMins * 60;
}

function optionDepartureAbsolute(option: JourneyOption): number {
  const first = option.legs[0]?.schedule;
  return first ? Date.parse(first.departureAt) / 1000 : Number.POSITIVE_INFINITY;
}

function nextTrip(
  pattern: TimetablePattern,
  timetable: TimetableFile,
  requestedServiceDate: string,
  boardAtco: string,
  alightAtco: string,
  earliestAbsolute: number,
): {
  trip: TimetableTrip;
  boardIndex: number;
  alightIndex: number;
  serviceDate: string;
  departureLocal: number;
  arrivalLocal: number;
  departureTravelDate: string;
  arrivalTravelDate: string;
  departureAbsolute: number;
  arrivalAbsolute: number;
} | null {
  let best: {
    trip: TimetableTrip; boardIndex: number; alightIndex: number; serviceDate: string;
    departureLocal: number; arrivalLocal: number; departureTravelDate: string; arrivalTravelDate: string; departureAbsolute: number; arrivalAbsolute: number;
  } | null = null;

  // Include the preceding service day for GTFS times such as 25:10 and search
  // ahead so a late-evening request can still return tomorrow's first service.
  for (const dayOffset of [-1, 0, 1, 2]) {
    const serviceDate = shiftServiceDate(requestedServiceDate, dayOffset);
    for (const trip of pattern.trips) {
      if (!serviceRuns(timetable, trip.serviceId, serviceDate)) continue;
      for (let boardIndex = 0; boardIndex < trip.stops.length; boardIndex += 1) {
      if (trip.stops[boardIndex].atco !== boardAtco) continue;
      const alightIndex = trip.stops.findIndex((stop, index) => index > boardIndex && stop.atco === alightAtco);
      if (boardIndex < 0 || alightIndex <= boardIndex) continue;
      const boardStop = trip.stops[boardIndex];
      const alightStop = trip.stops[alightIndex];
      if ((boardStop.pickupType !== null && boardStop.pickupType !== 0) || (alightStop.dropOffType !== null && alightStop.dropOffType !== 0)) continue;
      const departureLocal = boardStop.departureSecs ?? boardStop.arrivalSecs;
      const arrivalLocal = alightStop.arrivalSecs ?? alightStop.departureSecs;
      if (departureLocal === null || arrivalLocal === null || arrivalLocal < departureLocal) continue;
      const departureAbsolute = londonServiceSecondsToEpochMs(serviceDate, departureLocal) / 1000;
      const arrivalAbsolute = londonServiceSecondsToEpochMs(serviceDate, arrivalLocal) / 1000;
      if (arrivalAbsolute < departureAbsolute) continue;
      if (departureAbsolute < earliestAbsolute) continue;
      if (!best || departureAbsolute < best.departureAbsolute) {
        best = {
          trip, boardIndex, alightIndex, serviceDate, departureLocal, arrivalLocal,
          departureTravelDate: getLondonServiceClock(new Date(departureAbsolute * 1000)).dateKey.replace(/-/g, ''),
          arrivalTravelDate: getLondonServiceClock(new Date(arrivalAbsolute * 1000)).dateKey.replace(/-/g, ''),
          departureAbsolute, arrivalAbsolute,
        };
      }
      }
    }
  }
  return best;
}

function londonClock(date: Date): { serviceDate: string; seconds: number } {
  const clock = getLondonServiceClock(date);
  return { serviceDate: clock.dateKey.replace(/-/g, ''), seconds: clock.secondsSinceMidnight };
}

function shiftServiceDate(serviceDate: string, offsetDays: number): string {
  return addLondonCalendarDays(serviceDate, offsetDays).replace(/-/g, '');
}

function isoServiceDate(value: string): string {
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
}


function validDate(value?: string | null): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function addMapValue<T>(map: Map<string, T[]>, key: string, value: T): void {
  const current = map.get(key);
  if (current) current.push(value);
  else map.set(key, [value]);
}
