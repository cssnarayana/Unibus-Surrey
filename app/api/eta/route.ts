import { NextRequest, NextResponse } from 'next/server';
import { rateLimitHeaders } from '@/lib/server/rateLimit';
import { consumePublicRateLimit } from '@/lib/server/publicRateLimit';
import { queryProblem } from '@/lib/server/requestValidation';
import { listTrustedDepartures } from '@/lib/unibus/liveEta';
import { MODEL_C_ARTIFACT_SHA256 } from '@/lib/unibus/modelC';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const invalid=queryProblem(request.nextUrl.searchParams);
  if (invalid) return NextResponse.json(safeUnavailable(invalid),{status:400});
  const rate = await consumePublicRateLimit(request, 'public:eta', { limit: 180, windowMs: 60_000 });
  if (!rate.allowed) {
    return NextResponse.json(
      safeUnavailable('Too many requests. Try again shortly.'),
      { status: 429, headers: rateLimitHeaders(rate) },
    );
  }

  const stop = (
    request.nextUrl.searchParams.get('stop') ??
    request.nextUrl.searchParams.get('stopAtco') ??
    request.nextUrl.searchParams.get('atco') ??
    ''
  ).trim();

  if (!stop) {
    return NextResponse.json(
      { ...safeUnavailable('A stop is required.'), status: 'missing_stop' },
      { status: 400 },
    );
  }

  const requestedAt = request.nextUrl.searchParams.get('departureAt') ?? request.nextUrl.searchParams.get('date');
  const patternId = clean(request.nextUrl.searchParams.get('patternId'));
  const tripId = clean(request.nextUrl.searchParams.get('tripId'));
  const serviceDate = clean(request.nextUrl.searchParams.get('serviceDate'));
  const operatorRef = clean(request.nextUrl.searchParams.get('operatorRef'));
  const publicLine = clean(request.nextUrl.searchParams.get('lineRef'));
  const limit = boundedInt(request.nextUrl.searchParams.get('limit'), 12, 1, 24);

  try {
    const result = await listTrustedDepartures({
      stop,
      requestedAt,
      limit,
      patternId,
      tripId,
      serviceDate,
      operatorRef,
      publicLine,
    });

    if (!result.place) {
      return NextResponse.json(
        { ...safeUnavailable('The stop could not be matched to the current Surrey passenger-stop data.'), status: 'stop_not_found' },
        { status: 404 },
      );
    }

    const first = result.departures[0] ?? null;
    const estimated = result.departures.filter((row) => row.informationStatus === 'Estimated');
    const scheduledOnly = result.departures.filter((row) => row.informationStatus === 'Scheduled');
    const hasEstimate = estimated.length > 0;
    const modelCCount = estimated.filter((row) => row.liveEvidence?.method === 'Model C').length;
    const b1FallbackCount = estimated.filter((row) => row.liveEvidence?.method === 'B1 current-delay persistence').length;
    const estimatedMethod = !hasEstimate
      ? null
      : modelCCount > 0 && b1FallbackCount > 0
        ? 'Model C + B1 fallback'
        : modelCCount > 0
          ? 'Model C'
          : 'B1 current-delay persistence';

    return NextResponse.json({
      status: hasEstimate ? 'estimated' : result.departures.length > 0 ? 'scheduled' : 'unavailable',
      updatedAt: new Date().toISOString(),
      place: result.place,
      displayMode: hasEstimate ? 'estimated' : result.departures.length > 0 ? 'scheduled' : 'unavailable',
      informationStatus: hasEstimate ? 'Estimated' : result.departures.length > 0 ? 'Scheduled' : 'Schedule unavailable',
      departures: result.departures,
      scheduled: {
        departures: result.departures.map((row) => ({
          status: row.status,
          patternId: row.patternId,
          tripId: row.tripId,
          serviceDate: row.serviceDate,
          travelDate: row.travelDate,
          departureTime: row.departureTime,
          atco: row.atco,
          routeId: row.routeId,
          routeShortName: row.routeShortName,
          operatorRef: row.operatorRef,
          operatorName: row.operatorName,
          headsign: row.headsign,
        })),
      },
      estimated: {
        available: hasEstimate,
        count: estimated.length,
        method: estimatedMethod,
        modelCCount,
        b1FallbackCount,
        frozenModelArtifactSha256: modelCCount > 0 ? MODEL_C_ARTIFACT_SHA256 : null,
        confidence: hasEstimate ? 'high' : null,
        reason: hasEstimate ? null : result.liveEligibleNow ? 'no_high_confidence_live_match' : 'not_a_current_time_request',
      },
      live: {
        available: hasEstimate,
        matchedVehicleCount: result.matchedVehicleCount,
        reason: hasEstimate ? null : 'no_verified_live_eta_for_requested_departures',
      },
      display: {
        primary: first
          ? first.informationStatus === 'Estimated'
            ? first.minutesUntil === 0 ? 'Due' : `${first.minutesUntil} min`
            : first.departureTime
          : 'Unavailable',
        secondary: first
          ? `${first.operatorName} ${first.routeShortName || first.routeId}${first.headsign ? ` · ${first.headsign}` : ''}`
          : 'No applicable published departure was found.',
        source: first?.informationStatus === 'Estimated'
          ? first.liveEvidence?.method === 'Model C'
            ? 'verified live vehicle + frozen UniBus Model C'
            : 'verified live vehicle + B1 current-delay persistence'
          : first ? 'published timetable' : 'unavailable',
        confidence: first?.informationStatus === 'Estimated'
          ? 'high' : first ? 'published' : 'unavailable',
      },
      counts: {
        returned: result.departures.length,
        estimated: estimated.length,
        scheduledOnly: scheduledOnly.length,
      },
      note: result.note,
    });
  } catch {
    return NextResponse.json(
      {
        ...safeUnavailable('Live/timetable evidence is unavailable right now.'),
        error: 'ETA evidence unavailable.',
      },
      { status: 503 },
    );
  }
}

function safeUnavailable(note: string) {
  return {
    status: 'unavailable',
    updatedAt: new Date().toISOString(),
    displayMode: 'unavailable',
    informationStatus: 'Schedule unavailable',
    departures: [],
    scheduled: { departures: [] },
    estimated: { available: false, count: 0, method: null, modelCCount: 0, b1FallbackCount: 0, frozenModelArtifactSha256: null, confidence: null, reason: 'not_proven' },
    live: { available: false, matchedVehicleCount: 0, reason: 'not_proven' },
    display: { primary: 'Unavailable', secondary: note, source: 'unavailable', confidence: 'unavailable' },
    note,
  } as const;
}

function clean(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed || null;
}

function boundedInt(value: string | null, fallback: number, min: number, max: number): number {
  if (value === null) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}
