import { NextResponse } from 'next/server';
import { planJourney } from '@/lib/unibus/journeyEngine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Compatibility entry point kept safe by delegating to the master exact-pattern engine. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const from = (params.get('from') ?? params.get('fromPlace') ?? params.get('fromAtco') ?? '').trim();
  const to = (params.get('to') ?? params.get('toPlace') ?? params.get('toAtco') ?? '').trim();
  const departureAt = params.get('date') ?? params.get('departureAt');
  if (!from || !to) {
    return NextResponse.json({ status: 'missing_stop', error: 'from and to are required.' }, { status: 400 });
  }
  try {
    return NextResponse.json(await planJourney({ from, to, departureAt, limit: 5 }));
  } catch (error) {
    return NextResponse.json({ status: 'error', error: error instanceof Error ? error.message : 'Could not plan the journey.' }, { status: 500 });
  }
}
