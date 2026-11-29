export const LONDON_TIME_ZONE =
  'Europe/London';

export type LondonDayType =
  | 'weekday'
  | 'saturday'
  | 'sunday';

export interface LondonServiceClock {
  dateKey: string;
  year: number;
  month: number;
  day: number;
  dayType: LondonDayType;
  hour: number;
  minute: number;
  second: number;
  secondsSinceMidnight: number;
}

const londonClockFormatter =
  new Intl.DateTimeFormat(
    'en-GB-u-ca-gregory',
    {
      timeZone: LONDON_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    },
  );

function formatDateKey(
  year: number,
  month: number,
  day: number,
): string {
  return [
    String(year).padStart(4, '0'),
    String(month).padStart(2, '0'),
    String(day).padStart(2, '0'),
  ].join('-');
}

function parseDateKey(
  dateKey: string,
) {
  const normalisedDateKey =
    /^\d{8}$/.test(dateKey)
      ? `${dateKey.slice(0, 4)}-${dateKey.slice(4, 6)}-${dateKey.slice(6, 8)}`
      : dateKey;

  const match =
    /^(\d{4})-(\d{2})-(\d{2})$/.exec(
      normalisedDateKey,
    );

  if (!match) {
    throw new Error(
      `Invalid calendar date: ${dateKey}`,
    );
  }

  const year =
    Number(match[1]);

  const month =
    Number(match[2]);

  const day =
    Number(match[3]);

  const date =
    new Date(
      Date.UTC(
        year,
        month - 1,
        day,
      ),
    );

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error(
      `Invalid calendar date: ${dateKey}`,
    );
  }

  return {
    year,
    month,
    day,
  };
}

export function getLondonDayTypeForDateKey(
  dateKey: string,
): LondonDayType {
  const {
    year,
    month,
    day,
  } =
    parseDateKey(
      dateKey,
    );

  const dow =
    new Date(
      Date.UTC(
        year,
        month - 1,
        day,
      ),
    ).getUTCDay();

  if (dow === 0) {
    return 'sunday';
  }

  if (dow === 6) {
    return 'saturday';
  }

  return 'weekday';
}

export function addLondonCalendarDays(
  dateKey: string,
  offsetDays: number,
): string {
  if (!Number.isInteger(offsetDays)) {
    throw new Error(
      `Invalid calendar offset: ${offsetDays}`,
    );
  }

  const {
    year,
    month,
    day,
  } =
    parseDateKey(
      dateKey,
    );

  const shifted =
    new Date(
      Date.UTC(
        year,
        month - 1,
        day + offsetDays,
      ),
    );

  return formatDateKey(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  );
}

export function getLondonCalendarDayDifference(
  baseDateKey: string,
  otherDateKey: string,
): number {
  const base =
    parseDateKey(baseDateKey);

  const other =
    parseDateKey(otherDateKey);

  const baseEpoch =
    Date.UTC(
      base.year,
      base.month - 1,
      base.day,
      12,
    );

  const otherEpoch =
    Date.UTC(
      other.year,
      other.month - 1,
      other.day,
      12,
    );

  return Math.round(
    (otherEpoch - baseEpoch) /
      86_400_000,
  );
}

export function getLondonServiceClock(
  instant: Date = new Date(),
): LondonServiceClock {
  if (
    !Number.isFinite(
      instant.getTime(),
    )
  ) {
    throw new Error(
      'Invalid instant supplied to Europe/London service clock.',
    );
  }

  const values:
    Record<string, string> = {};

  for (
    const part
    of londonClockFormatter.formatToParts(
      instant,
    )
  ) {
    if (
      part.type !==
      'literal'
    ) {
      values[part.type] =
        part.value;
    }
  }

  const year =
    Number(values.year);

  const month =
    Number(values.month);

  const day =
    Number(values.day);

  const hour =
    Number(values.hour);

  const minute =
    Number(values.minute);

  const second =
    Number(values.second);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    !Number.isInteger(second)
  ) {
    throw new Error(
      'Could not resolve Europe/London service clock.',
    );
  }

  const dateKey =
    formatDateKey(
      year,
      month,
      day,
    );

  return {
    dateKey,
    year,
    month,
    day,
    dayType:
      getLondonDayTypeForDateKey(
        dateKey,
      ),
    hour,
    minute,
    second,
    secondsSinceMidnight:
      hour * 3600 +
      minute * 60 +
      second,
  };
}

export function formatLondonClock(
  instant: Date,
): string {
  const clock =
    getLondonServiceClock(instant);

  return [
    String(clock.hour).padStart(2, '0'),
    String(clock.minute).padStart(2, '0'),
  ].join(':');
}

/**
 * Converts a published Europe/London service-day offset to a UTC epoch.
 * Timetable values are local wall-clock values and may exceed 24:00, so
 * adding them to a UTC midnight is wrong on daylight-saving transition days.
 * Repeated autumn times choose the earlier instant; missing spring times move
 * forward by the DST gap (the same compatible disambiguation as Temporal).
 */
export function londonServiceSecondsToEpochMs(
  serviceDate: string,
  serviceSeconds: number,
): number {
  if (
    !Number.isFinite(serviceSeconds) ||
    serviceSeconds < 0
  ) {
    throw new RangeError(
      `Invalid service-day seconds: ${serviceSeconds}`,
    );
  }

  const base =
    parseDateKey(serviceDate);

  const baseDateKey =
    formatDateKey(
      base.year,
      base.month,
      base.day,
    );

  const wholeSeconds =
    Math.floor(Math.round(serviceSeconds * 1000) / 1000);

  const milliseconds =
    Math.round(serviceSeconds * 1000) % 1000;

  const dayOffset =
    Math.floor(
      wholeSeconds /
        86_400,
    );

  const secondsInDay =
    wholeSeconds -
    dayOffset * 86_400;

  const targetDateKey =
    addLondonCalendarDays(
      baseDateKey,
      dayOffset,
    );

  const targetDate =
    parseDateKey(targetDateKey);

  const hour =
    Math.floor(
      secondsInDay / 3600,
    );

  const minute =
    Math.floor(
      (secondsInDay % 3600) /
        60,
    );

  const second =
    secondsInDay % 60;

  const nominalLocalEpoch =
    Date.UTC(
      targetDate.year,
      targetDate.month - 1,
      targetDate.day,
      hour,
      minute,
      second,
      milliseconds,
    );

  const candidates =
    Array.from(
      londonOffsetsNear(
        nominalLocalEpoch,
      ),
    ).map(
      (offsetMinutes) =>
        nominalLocalEpoch -
        offsetMinutes * 60_000,
    );

  const exact =
    candidates
      .filter((epochMs) =>
        matchesLondonWallClock(
          epochMs,
          targetDate,
          hour,
          minute,
          second,
        ))
      .sort((left, right) =>
        left - right,
      );

  if (exact.length > 0) {
    return exact[0];
  }

  const compatible =
    candidates
      .map((epochMs) => ({
        epochMs,
        wallDeltaMs:
          londonWallEpochMs(epochMs) -
          nominalLocalEpoch,
      }))
      .filter(
        (candidate) =>
          candidate.wallDeltaMs > 0,
      )
      .sort((left, right) =>
        left.wallDeltaMs - right.wallDeltaMs ||
        left.epochMs - right.epochMs,
      )[0];

  if (compatible) {
    return compatible.epochMs;
  }

  throw new Error(
    `Could not resolve Europe/London service time ${targetDateKey} + ${serviceSeconds}s.`,
  );
}

const offsetCache = new Map<number, Set<number>>();

function londonOffsetsNear(
  nominalLocalEpoch: number,
): Set<number> {
  const day = Math.floor(nominalLocalEpoch / 86_400_000);
  const cached = offsetCache.get(day);
  if (cached) return cached;
  nominalLocalEpoch = day * 86_400_000 + 43_200_000;
  const offsets =
    new Set<number>();

  for (
    let hourOffset = -48;
    hourOffset <= 48;
    hourOffset += 6
  ) {
    const epochMs =
      nominalLocalEpoch +
      hourOffset * 3_600_000;

    const wallEpochMs =
      londonWallEpochMs(epochMs);

    offsets.add(
      Math.round(
        (wallEpochMs - epochMs) /
          60_000,
      ),
    );
  }

  if (offsetCache.size >= 64) offsetCache.delete(offsetCache.keys().next().value!);
  offsetCache.set(day, offsets);
  return offsets;
}

function londonWallEpochMs(
  epochMs: number,
): number {
  const clock =
    getLondonServiceClock(
      new Date(epochMs),
    );

  return Date.UTC(
    clock.year,
    clock.month - 1,
    clock.day,
    clock.hour,
    clock.minute,
    clock.second,
  );
}

function matchesLondonWallClock(
  epochMs: number,
  date: {
    year: number;
    month: number;
    day: number;
  },
  hour: number,
  minute: number,
  second: number,
): boolean {
  const clock =
    getLondonServiceClock(
      new Date(epochMs),
    );

  return (
    clock.year === date.year &&
    clock.month === date.month &&
    clock.day === date.day &&
    clock.hour === hour &&
    clock.minute === minute &&
    clock.second === second
  );
}
