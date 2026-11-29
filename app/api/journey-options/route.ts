import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** Retired Route-1-only prototype. The exact-pattern planner is /api/journey-planner. */
export function GET() {
  return NextResponse.json(
    { status: 'retired', error: 'This prototype endpoint is unavailable. Use the UniBus exact-pattern journey planner.' },
    { status: 404, headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
