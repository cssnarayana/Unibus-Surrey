import { getLondonDayTypeForDateKey } from '@/lib/time/london';
import type { TimetableFile } from '@/lib/unibus/types';

export function normaliseServiceDate(
  value: string,
): string | null {
  if (!/^(?:\d{8}|\d{4}-\d{2}-\d{2})$/.test(value)) return null;
  const digits =
    value.replace(/\D/g, '');

  if (!/^\d{8}$/.test(digits)) {
    return null;
  }

  try {
    getLondonDayTypeForDateKey(digits);
    return digits;
  } catch {
    return null;
  }
}

export function serviceRunsOnDate(
  timetable: TimetableFile,
  serviceId: string,
  serviceDate: string,
): boolean {
  const date =
    normaliseServiceDate(serviceDate);

  if (!date) return false;

  const service =
    timetable.services[serviceId];

  if (!service) return false;

  const exception =
    service.exceptions[date];

  if (exception === 1) return true;
  if (exception === 2) return false;

  const startDate =
    service.startDate?.replace(/\D/g, '') ?? '';

  const endDate =
    service.endDate?.replace(/\D/g, '') ?? '';

  if (startDate && date < startDate) return false;
  if (endDate && date > endDate) return false;

  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(4, 6));
  const day = Number(date.slice(6, 8));
  const mondayIndex =
    (
      new Date(
        Date.UTC(year, month - 1, day, 12),
      ).getUTCDay() + 6
    ) % 7;

  return Boolean(
    service.weekdays[mondayIndex],
  );
}
