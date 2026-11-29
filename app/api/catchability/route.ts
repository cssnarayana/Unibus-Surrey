import { NextRequest, NextResponse } from 'next/server';
import { rateLimitHeaders } from '@/lib/server/rateLimit';
import { consumePublicRateLimit } from '@/lib/server/publicRateLimit';
import { addCatchDeadlines } from '@/lib/passenger/busArrival';
import { isRecord, isIdentifier, readJsonObject, RequestInputError } from '@/lib/server/requestValidation';
import {
  estimateCatchability,
  type CatchabilityUserInput,
} from '@/lib/unibus/catchability';
import {
  resolveLiveJourneyState,
  type LiveJourneySelector,
} from '@/lib/unibus/liveEta';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RequestBody {
  journey?: LiveJourneySelector;
  user?: CatchabilityUserInput;
}

export async function POST(request: NextRequest) {
  const rate = await consumePublicRateLimit(request, 'public:catchability', { limit: 120, windowMs: 60_000 });
  if (!rate.allowed) {
    return NextResponse.json({ status: 'unavailable', note: 'Too many requests. Try again shortly.' }, { status: 429, headers: rateLimitHeaders(rate) });
  }

  let body: RequestBody;
  try {
    body = await readJsonObject(request) as RequestBody;
  } catch (error) {
    return NextResponse.json({ status: 'unavailable', note: 'A valid, bounded JSON object is required.' }, { status: error instanceof RequestInputError ? error.status : 400 });
  }

  if (!validJourney(body.journey) || !validUser(body.user)) {
    return NextResponse.json({ status: 'unavailable', note: 'A selected vehicle identity and passenger location are required.' }, { status: 400 });
  }

  try {
    const journey = await resolveLiveJourneyState(body.journey);
    if (!journey) {
      return NextResponse.json({
        status: 'unavailable',
        informationStatus: 'Unavailable',
        method: null,
        generatedAt: new Date().toISOString(),
        recommendation: null,
        alternatives: [],
        note: 'The selected vehicle does not currently have one fresh, high-confidence trip match. UniBus will not build Catch-It guidance from client-supplied coordinates.',
      }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
    }

    const result = await estimateCatchability(journey, body.user);
    const presentation = await addCatchDeadlines(result, journey, body.user);
    return NextResponse.json(presentation, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({
      status: 'unavailable',
      informationStatus: 'Unavailable',
      method: null,
      generatedAt: new Date().toISOString(),
      recommendation: null,
      alternatives: [],
      note: 'Catchability evidence is unavailable.',
    }, { status: 503 });
  }
}

function validJourney(journey: unknown): journey is LiveJourneySelector {
  return isRecord(journey) && isIdentifier(journey.vehicleKey)
    && ['patternId', 'tripId', 'serviceDate'].every(key => journey[key] == null || isIdentifier(journey[key]));
}

function validUser(user: unknown): user is CatchabilityUserInput {
  return Boolean(
    isRecord(user)
    && typeof user.lat === 'number' && typeof user.lng === 'number'
    && typeof user.accuracyM === 'number' && Number.isFinite(user.accuracyM)
    && typeof user.recordedAt === 'string' && Number.isFinite(Date.parse(user.recordedAt))
    && (user.currentStopAtco == null || isIdentifier(user.currentStopAtco))
    && Number.isFinite(user.lat)
    && Number.isFinite(user.lng)
    && user.lat >= -90 && user.lat <= 90
    && user.lng >= -180 && user.lng <= 180,
  );
}
