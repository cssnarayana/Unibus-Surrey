import timetableData from '@/public/timetable_compact.json';
import { STOP_NAMES, STOP_ORDER } from './stops';
import type { Departure, JourneyTimePair, TimetableCompact, TimetableJourney } from './types';
import {
  addLondonCalendarDays,
  getLondonDayTypeForDateKey,
  getLondonServiceClock,
} from '@/lib/time/london';

type StopTime = TimetableJourney['stops'][string];
type Journey = TimetableJourney;

const timetable = timetableData as TimetableCompact;

export { STOP_NAMES, STOP_ORDER };

const TERM_DATES: { start: string; end: string }[] = [
  { start: '2026-09-21', end: '2026-12-12' },
  { start: '2027-01-04', end: '2027-03-20' },
  { start: '2027-04-12', end: '2027-06-12' },
];

const SUMMER_END =
  new Date(
    '2026-09-19T23:59:59.999+01:00',
  );

const TERM_TIME_START =
  new Date(
    '2026-09-20T00:00:00.000+01:00',
  );

function getSchedulePeriodForDateKey(
  dateKey: string,
): 'summer' | 'termTime' {
  return dateKey <= '2026-09-19'
    ? 'summer'
    : 'termTime';
}

function hmToSecs(hm: string): number {
  const [rawH, rawM] = hm.split(':');
  const h = Number(rawH);
  const m = Number(rawM);
  return h * 3600 + m * 60;
}

export function isTermTime(
  d: Date,
): boolean {
  const dateKey =
    getLondonServiceClock(
      d,
    ).dateKey;

  return TERM_DATES.some(
    ({ start, end }) =>
      dateKey >= start &&
      dateKey <= end,
  );
}

export function secsToHM(seconds: number): string {
  const normalized = ((seconds % 86_400) + 86_400) % 86_400;
  const h = Math.floor(normalized / 3600);
  const m = Math.floor((normalized % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function minsUntilLabel(minsUntil: number, time: string): string {
  if (minsUntil < 0) return 'Departed';
  if (minsUntil === 0) return 'Due';
  if (minsUntil === 1) return '1 min';
  if (minsUntil <= 45) return `${minsUntil} min`;
  return time;
}

export function getJourneys(): TimetableJourney[] {
  return timetable.journeys;
}

export function getJourneysForStop(atco: string): TimetableJourney[] {
  return getJourneys().filter((journey) => atco in journey.stops);
}

export function getDepartures(
  atco: string,
  now: Date = new Date(),
  limit = 8,
  windowMins = 120,
): Departure[] {
  const londonNow =
    getLondonServiceClock(
      now,
    );

  const nowSecs =
    londonNow.secondsSinceMidnight;
  const windowSecs = windowMins * 60;
  const results: Departure[] = [];
  const journeys = getJourneys();

  for (const offsetDays of [0, -1]) {
    const serviceDateKey =
      addLondonCalendarDays(
        londonNow.dateKey,
        offsetDays,
      );

    const dayType =
      getLondonDayTypeForDateKey(
        serviceDateKey,
      );

    const period =
      getSchedulePeriodForDateKey(
        serviceDateKey,
      );

    for (let journeyIndex = 0; journeyIndex < journeys.length; journeyIndex += 1) {
      const journey = journeys[journeyIndex];
      if (journey.type !== dayType || journey.period !== period) continue;

      const stopTime = journey.stops[atco];
      if (!stopTime) continue;
      if (stopTime.a === 'setDown') continue;

      // If we are inspecting yesterday's service, convert 24:xx times back
      // into today's 00:xx range by subtracting one day.
      const adjustedSecs = stopTime.s + offsetDays * 86_400;

      if (adjustedSecs < nowSecs - 60) continue;
      if (adjustedSecs > nowSecs + windowSecs) continue;

      const minsUntil = Math.round((adjustedSecs - nowSecs) / 60);

      results.push({
        atco,
        stopName: STOP_NAMES[atco] ?? atco,
        time: stopTime.t,
        timeSecs: adjustedSecs,
        minsUntil,
        period: journey.period,
        scheduleType: journey.type,
        timeBand: journey.band,
        isNightBus: journey.band === 'evening' && hmToSecs(journey.dep) < 5 * 3600,
        destination: getDestinationForStop(atco),
        journeyIndex,
      });
    }
  }

  results.sort((a, b) => a.timeSecs - b.timeSecs);

  const seen = new Set<string>();
  return results
    .filter((departure) => {
      const key = `${departure.timeSecs}-${departure.journeyIndex}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}

export function getJourneyTime(
  fromAtco: string,
  toAtco: string,
  now: Date = new Date(),
): JourneyTimePair | null {
  const londonNow =
    getLondonServiceClock(
      now,
    );

  const nowSecs =
    londonNow.secondsSinceMidnight;
  const journeys = getJourneys();

  let best: JourneyTimePair | null = null;
  let bestWait = Infinity;

  function scheduleForOffset(
    offsetDays: number,
  ) {
    const serviceDateKey =
      addLondonCalendarDays(
        londonNow.dateKey,
        offsetDays,
      );

    return {
      dayType:
        getLondonDayTypeForDateKey(
          serviceDateKey,
        ),
      period:
        getSchedulePeriodForDateKey(
          serviceDateKey,
        ),
    };
  }

  function findNextArrivalAfter(
    targetAtco: string,
    afterAbsSecs: number,
    fromOffsetDays: number,
  ): { stop: StopTime; absSecs: number; journey: Journey; offsetDays: number } | null {
    let bestArrival: { stop: StopTime; absSecs: number; journey: Journey; offsetDays: number } | null = null;

    for (const offsetDays of [fromOffsetDays, fromOffsetDays + 1, fromOffsetDays + 2]) {
      const { dayType, period } = scheduleForOffset(offsetDays);

      for (const j of journeys) {
        if (j.type !== dayType) continue;
        if (j.period !== period) continue;

        const to = j.stops[targetAtco];
        if (!to) continue;
        if (to.a === 'pickUp') continue;

        const toAbsSecs = to.s + offsetDays * 86400;

        if (toAbsSecs <= afterAbsSecs) continue;

        // Avoid ridiculous overnight matches if something is wrong.
        if (toAbsSecs - afterAbsSecs > 4 * 3600) continue;

        if (!bestArrival || toAbsSecs < bestArrival.absSecs) {
          bestArrival = {
            stop: to,
            absSecs: toAbsSecs,
            journey: j,
            offsetDays,
          };
        }
      }
    }

    return bestArrival;
  }

  for (const fromOffsetDays of [0, 1]) {
    const { dayType, period } = scheduleForOffset(fromOffsetDays);

    for (const j of journeys) {
      if (j.type !== dayType) continue;
      if (j.period !== period) continue;

      const from = j.stops[fromAtco];
      if (!from) continue;
      if (from.a === 'setDown') continue;

      const fromAbsSecs = from.s + fromOffsetDays * 86400;

      // First journey from now.
      if (fromAbsSecs < nowSecs - 60) continue;

      let arrival: { stop: StopTime; absSecs: number; journey: Journey; offsetDays: number } | null = null;

      const sameJourneyTo = j.stops[toAtco];

      if (sameJourneyTo && sameJourneyTo.a !== 'pickUp' && from.s < sameJourneyTo.s) {
        arrival = {
          stop: sameJourneyTo,
          absSecs: sameJourneyTo.s + fromOffsetDays * 86400,
          journey: j,
          offsetDays: fromOffsetDays,
        };
      } else {
        // Circular-route fix:
        // If the destination is "behind" the current stop in the timetable row,
        // continue around Friary and use the next valid occurrence of the destination.
        arrival = findNextArrivalAfter(toAtco, fromAbsSecs, fromOffsetDays);
      }

      if (!arrival) continue;

      const waitSecs = fromAbsSecs - nowSecs;

      if (waitSecs < bestWait) {
        bestWait = waitSecs;

        best = {
          fromStop: fromAtco,
          toStop: toAtco,
          fromTime: from.t,
          toTime: arrival.stop.t,
          durationMins: Math.max(1, Math.round((arrival.absSecs - fromAbsSecs) / 60)),
          timeBand: j.band,
          scheduleType: j.type,
          period: j.period,
        };
      }
    }
  }

  return best;
}

export function getLastBus(atco: string, now: Date = new Date()): string | null {
  const departures = getDepartures(atco, now, 100, 24 * 60);
  if (departures.length === 0) return null;
  return departures[departures.length - 1].time;
}

export function getDayTimetable(
  atco: string,
  now: Date = new Date(),
): { time: string; timeSecs: number; timeBand: string }[] {
  const londonNow =
    getLondonServiceClock(
      now,
    );

  const period =
    getSchedulePeriodForDateKey(
      londonNow.dateKey,
    );

  const dayType =
    getLondonDayTypeForDateKey(
      londonNow.dateKey,
    );

  return getJourneys()
    .filter((journey) => {
      const stop = journey.stops[atco];
      return journey.type === dayType && journey.period === period && Boolean(stop) && stop.a !== 'setDown';
    })
    .map((journey) => ({
      time: journey.stops[atco].t,
      timeSecs: journey.stops[atco].s,
      timeBand: journey.band,
    }))
    .sort((a, b) => a.timeSecs - b.timeSecs);
}

export function getSmartDeparture(
  atco: string,
  walkMins: number,
  now: Date = new Date(),
): Departure | null {
  const departures = getDepartures(atco, now, 20, 180);
  return departures.find((departure) => departure.minsUntil >= walkMins) ?? null;
}

export function getPeakWarning(
  now: Date,
): string | null {
  const londonNow =
    getLondonServiceClock(
      now,
    );

  if (
    londonNow.dayType !==
    'weekday'
  ) {
    return null;
  }

  if (
    londonNow.hour >= 7 &&
    londonNow.hour < 9
  ) {
    return 'AM peak — buses may be busier';
  }

  if (
    londonNow.hour >= 16 &&
    londonNow.hour < 18
  ) {
    return 'PM peak — allow extra time';
  }

  return null;
}

export function isNightBusHours(
  now: Date,
): boolean {
  const hour =
    getLondonServiceClock(
      now,
    ).hour;

  return (
    hour < 5 ||
    hour >= 23
  );
}

export function getScheduleLabel(
  period: 'summer' | 'termTime',
  type: 'weekday' | 'saturday' | 'sunday',
): string {
  const periodLabel = period === 'termTime' ? 'Term-time' : 'Summer';
  const typeLabel = { weekday: 'weekday', saturday: 'Saturday', sunday: 'Sunday' }[type];
  return `${periodLabel} ${typeLabel}`;
}

export function getMedianRunTime(fromAtco: string, toAtco: string): number {
  const samples = getJourneys()
    .map((journey) => {
      const from = journey.stops[fromAtco];
      const to = journey.stops[toAtco];
      if (!from || !to) return null;
      const diff = to.s - from.s;
      return diff > 0 && diff < 3600 ? diff : null;
    })
    .filter((value): value is number => typeof value === 'number');

  if (samples.length === 0) return 60;
  samples.sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  return samples.length % 2 === 0 ? Math.round((samples[mid - 1] + samples[mid]) / 2) : samples[mid];
}

export function getTimetable(): TimetableCompact {
  return timetable;
}

function getDestinationForStop(atco: string): string {
  const index = STOP_ORDER.indexOf(atco);
  if (index === -1) return 'Route 1';
  if (index <= 12) return 'Manor Park / Nursery Stop';
  return 'Friary Bus Station';
}

export { TERM_DATES, SUMMER_END, TERM_TIME_START };
