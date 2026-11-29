import { existsSync } from 'node:fs';
import { NextResponse } from 'next/server';

import { getRuntimeDataPath } from '@/lib/server/runtimeData';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const REQUIRED_RUNTIME_FILES = [
  'destination-route-index.json',
  'unibus-fare-catalog-v3.json',
  'unibus-stop-places-v1.json',
  'unibus-timetable-v1.json.gz',
  'surrey-route-geometry.json',
  'surrey-route-index.json',
  'surrey-route-patterns.json',
  'surrey-transfer-links.json',
] as const;

export function GET() {
  const runtimeDataReady =
    REQUIRED_RUNTIME_FILES.every(
      (fileName) =>
        existsSync(
          getRuntimeDataPath(fileName),
        ),
    );

  return NextResponse.json(
    {
      status:
        runtimeDataReady
          ? 'ok'
          : 'degraded',
      service: 'unibus',
      checks: {
        runtimeData:
          runtimeDataReady
            ? 'ok'
            : 'missing',
      },
    },
    {
      status:
        runtimeDataReady
          ? 200
          : 503,
      headers: {
        'Cache-Control':
          'no-store, max-age=0',
      },
    },
  );
}