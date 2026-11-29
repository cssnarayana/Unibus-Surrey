import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Retired Route-1-only feed. Passenger live data is served by /api/vehicles. */
export function GET() {
  return NextResponse.json(
    {
      status: 'retired',
      error: 'This legacy endpoint is unavailable. UniBus live vehicle data is served by the Surrey multi-operator vehicle engine.',
    },
    { status: 404, headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
