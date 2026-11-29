import { NextRequest, NextResponse } from 'next/server';
import { loadStopPlaces, loadTimetable } from '@/lib/unibus/runtime';
import { exactTripLeg } from '@/lib/unibus/exactTripLeg';
import { consumePublicRateLimit } from '@/lib/server/publicRateLimit';
import { rateLimitHeaders } from '@/lib/server/rateLimit';
import { queryProblem, isIdentifier } from '@/lib/server/requestValidation';
import {
  normaliseServiceDate,
  serviceRunsOnDate,
} from '@/lib/unibus/serviceCalendar';
import type { StopPlace, StopPlaceMember } from '@/lib/unibus/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type AlertStop = {
  placeId: string;
  atco: string;
  name: string;
  lat: number;
  lon: number;
};

export async function GET(request: NextRequest) {
  const rate = await consumePublicRateLimit(request, 'public:get-off-alert', {limit:120,windowMs:60_000});
  if (!rate.allowed) return NextResponse.json({status:'unavailable',error:'Too many requests.'},{status:429,headers:rateLimitHeaders(rate)});
  if (queryProblem(request.nextUrl.searchParams)) return NextResponse.json({status:'unavailable',error:'Invalid query.'},{status:400});
  const patternId = (request.nextUrl.searchParams.get('patternId') ?? '').trim();
  const tripId = (request.nextUrl.searchParams.get('tripId') ?? '').trim();
  const serviceDate = normaliseServiceDate(request.nextUrl.searchParams.get('serviceDate') ?? '');
  const boardAtco = (request.nextUrl.searchParams.get('boardAtco') ?? '').trim();
  const alightAtco = (request.nextUrl.searchParams.get('alightAtco') ?? '').trim();

  if (![patternId, tripId, boardAtco, alightAtco].every(isIdentifier) || !serviceDate) {
    return NextResponse.json(
      { status: 'unavailable', error: 'patternId, tripId, serviceDate, boardAtco and alightAtco are required.' },
      { status: 400 },
    );
  }

  try {
    const [timetable, stopPlaces] = await Promise.all([
      loadTimetable(),
      loadStopPlaces(),
    ]);

    const pattern = timetable.patterns[patternId];
    if (!pattern) {
      return NextResponse.json({ status: 'unavailable', error: 'Route pattern not found.' }, { status: 404 });
    }

    const trip = pattern.trips.find((candidate) => candidate.tripId === tripId);
    if (!trip) {
      return NextResponse.json({ status: 'unavailable', error: 'Exact published trip not found on this route pattern.' }, { status: 404 });
    }

    if (!serviceRunsOnDate(timetable, trip.serviceId, serviceDate)) {
      return NextResponse.json({ status: 'unavailable', error: 'This exact trip is not published to run on the requested service date.' }, { status: 409 });
    }

    const boardValue = request.nextUrl.searchParams.get('boardIndex');
    const alightValue = request.nextUrl.searchParams.get('alightIndex');
    const leg = exactTripLeg(trip, boardAtco, alightAtco, boardValue === null ? undefined : Number(boardValue), alightValue === null ? undefined : Number(alightValue));
    if (!leg) {
      return NextResponse.json({ status: 'unavailable', error: 'Boarding and alighting stops do not form a valid forward ride on this exact trip.' }, { status: 404 });
    }

    const placeById = new Map(stopPlaces.places.map((place) => [place.placeId, place]));
    const {boardIndex,alightIndex:targetIndex} = leg;
    const target = describeStop(alightAtco, stopPlaces.byAtco, placeById);
    if (!target) {
      return NextResponse.json({ status: 'unavailable', error: 'Alighting stop coordinates are unavailable.' }, { status: 503 });
    }

    const previousStops: AlertStop[] = [];
    const seenPlaces = new Set<string>([target.placeId]);

    for (let index = targetIndex - 1; index >= boardIndex && previousStops.length < 2; index -= 1) {
      const candidate = describeStop(trip.stops[index].atco, stopPlaces.byAtco, placeById);
      if (!candidate || seenPlaces.has(candidate.placeId)) continue;
      seenPlaces.add(candidate.placeId);
      previousStops.push(candidate);
    }

    const stops = trip.stops.slice(boardIndex, targetIndex + 1).map((stop, index) => {
      const detail = describeStop(stop.atco, stopPlaces.byAtco, placeById);
      return detail ? { ...detail, routeOrder: boardIndex + index } : null;
    });
    if (stops.some(stop => stop === null)) return NextResponse.json({ status: 'unavailable', error: 'Complete ride coordinates are unavailable.' }, { status: 503 });

    return NextResponse.json({
      status: 'ready',
      informationStatus: 'Device location reminder',
      stops,
      journey: {
        journeyId: [patternId, tripId, serviceDate, boardAtco, alightAtco, boardIndex, targetIndex].join('|'),
        patternId,
        tripId,
        serviceDate,
        boardAtco,
        alightAtco,
        boardIndex,
        alightIndex: targetIndex,
        source: 'Exact published trip',
      },
      pattern: {
        patternId: pattern.patternId,
        routeId: pattern.routeId,
        routeShortName: pattern.routeShortName,
        operatorRef: pattern.operatorRef,
        operatorName: pattern.operatorName,
      },
      target,
      // immediate previous passenger stop first, then two stops before when available
      previousStops,
      note: 'Get-off alerts are bound to this exact published trip, service date and boarding-to-alighting sequence, then use this device live location for on-ride triggers.',
    });
  } catch {
    return NextResponse.json(
      {
        status: 'unavailable',
        error: 'Get-off alert data is unavailable.',
      },
      { status: 503 },
    );
  }
}

function describeStop(
  atco: string,
  byAtco: Record<string, string>,
  placeById: Map<string, StopPlace>,
): AlertStop | null {
  const placeId = byAtco[atco];
  if (!placeId) return null;
  const place = placeById.get(placeId);
  if (!place) return null;
  const member: StopPlaceMember | undefined = place.members.find((candidate) => candidate.atco === atco);
  const lat = member?.lat ?? place.lat;
  const lon = member?.lon ?? place.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { placeId, atco, name: place.name || member?.name || atco, lat, lon };
}
