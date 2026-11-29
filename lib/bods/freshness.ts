import type { VehicleFreshness } from "./types";

export function calculateAgeSeconds(
  recordedAt: string | undefined,
  receivedAt: Date = new Date(),
): number | undefined {
  if (!recordedAt) {
    return undefined;
  }

  const recordedTime = new Date(recordedAt);

  if (Number.isNaN(recordedTime.getTime())) {
    return undefined;
  }

  return Math.max(
    0,
    Math.round(
      (receivedAt.getTime() - recordedTime.getTime()) / 1000,
    ),
  );
}

export function getFreshness(
  ageSeconds: number | undefined,
): VehicleFreshness {
  if (ageSeconds === undefined) {
    return "unavailable";
  }

  if (ageSeconds <= 45) {
    return "live";
  }

  if (ageSeconds <= 90) {
    return "delayed";
  }

  if (ageSeconds <= 180) {
    return "stale";
  }

  return "unavailable";
}
