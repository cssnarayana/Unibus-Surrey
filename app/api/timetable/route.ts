import { publicRateLimitResponse } from '@/lib/server/publicRateLimit';
import { NextResponse } from 'next/server';
import { listScheduledDepartures } from '@/lib/unibus/journeyEngine';
import { queryProblem } from '@/lib/server/requestValidation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const limited = await publicRateLimitResponse(request, 'public:timetable', 180);
  if (limited) return limited;
  const params = new URL(request.url).searchParams;
  const invalid=queryProblem(params);
  if (invalid) return NextResponse.json({status:'invalid_request',departures:[],error:invalid},{status:400});
  const stop = (params.get('stop') ?? params.get('stopPlace') ?? params.get('atco') ?? '').trim();
  const requested = Number(params.get('limit') ?? 20);
  const limit = Number.isFinite(requested) ? Math.max(1, Math.min(100, Math.round(requested))) : 20;
  const requestedAt = params.get('date') ?? params.get('departureAt');
  if (!stop) return NextResponse.json({ status: 'missing_stop', error: 'stop is required.' }, { status: 400 });
  try {
    const result = await listScheduledDepartures({ stop, requestedAt, limit });
    if (!result.place) return NextResponse.json({ status: 'stop_not_found', source: 'Published timetable', informationStatus: 'Schedule unavailable', departures: [] }, { status: 404 });
    return NextResponse.json({
      status: result.departures.length > 0 ? 'scheduled' : 'unavailable',
      source: 'Published timetable',
      informationStatus: result.departures.length > 0 ? 'Scheduled' : 'Schedule unavailable',
      place: result.place,
      departures: result.departures,
      note: result.departures.length > 0 ? 'Scheduled times come from the published timetable; they are not live predictions.' : 'No applicable published departure was found for the requested time.',
    });
  } catch {
    return NextResponse.json({ status: 'unavailable', source: 'Published timetable', informationStatus: 'Schedule unavailable', departures: [], error: 'Timetable unavailable.' }, { status: 503 });
  }
}
