import path from 'node:path';

export const RUNTIME_DATA_FILES = [
  'surrey-route-patterns.json',
  'surrey-transfer-links.json',
  'surrey-route-index.json',
  'unibus-stop-places-v1.json',
  'unibus-timetable-v1.json.gz',
  'unibus-fare-catalog-v3.json',
  'destination-route-index.json',
  'surrey-route-geometry.json',
] as const;

export type RuntimeDataFileName =
  (typeof RUNTIME_DATA_FILES)[number];

export const RUNTIME_DATA_DIR =
  path.join(
    process.cwd(),
    'data',
    'runtime',
  );

export function getRuntimeDataPath(
  fileName: RuntimeDataFileName,
): string {
  if (
    path.basename(fileName) !==
    fileName
  ) {
    throw new Error(
      `Invalid runtime data filename: ${fileName}`,
    );
  }

  return path.join(
    RUNTIME_DATA_DIR,
    fileName,
  );
}