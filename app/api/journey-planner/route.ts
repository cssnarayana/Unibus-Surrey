import { NextResponse } from 'next/server';
import { rateLimitHeaders } from '@/lib/server/rateLimit';
import { consumePublicRateLimit } from '@/lib/server/publicRateLimit';
import { queryProblem } from '@/lib/server/requestValidation';
import {
  planJourney,
  type JourneyAccessibilityPreference,
} from '@/lib/unibus/journeyEngine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestLimit = await consumePublicRateLimit(request, 'public:journey-planner', { limit: 120, windowMs: 60_000 });
  if (!requestLimit.allowed) {
    return NextResponse.json({ status: 'rate_limited', error: 'Too many journey requests.' }, { status: 429, headers: rateLimitHeaders(requestLimit) });
  }

  const params = new URL(request.url).searchParams;
  const invalid=queryProblem(params);
  if (invalid) return NextResponse.json({status:'invalid_request',error:invalid},{status:400});
  const from = (params.get('fromPlace') ?? params.get('fromAtco') ?? '').trim();
  const to = (params.get('toPlace') ?? params.get('toAtco') ?? '').trim();
  const departureAt = params.get('departureAt');
  const accessibility = parseAccessibility(
    params.get('accessibility'),
  );
  const limit = Math.max(1, Math.min(8, Number(params.get('limit') ?? 5) || 5));

  if (!from || !to) {
    return NextResponse.json({ status: 'missing_stop', error: 'fromPlace and toPlace are required.' }, { status: 400 });
  }

  try {
    const result = await planJourney({
      from,
      to,
      departureAt,
      limit,
      accessibility,
    });
    return NextResponse.json(result);
  } catch {
    return NextResponse.json({ status: 'unavailable', error: 'Could not verify the journey right now.' }, { status: 503 });
  }
}

function parseAccessibility(
  value: string | null,
): JourneyAccessibilityPreference {
  return value === 'less_walking' ||
    value === 'step_free'
    ? value
    : 'standard';
}
