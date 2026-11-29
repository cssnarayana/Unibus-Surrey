import { publicRateLimitResponse } from '@/lib/server/publicRateLimit';
import { NextRequest, NextResponse } from 'next/server';
import { searchStopPlaces } from '@/lib/unibus/stopPlaces';
import { loadStopPlaces } from '@/lib/unibus/runtime';
import { queryProblem } from '@/lib/server/requestValidation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const limited = await publicRateLimitResponse(request, 'public:stops', 180);
  if (limited) return limited;
  const invalid=queryProblem(request.nextUrl.searchParams);
  if (invalid) return NextResponse.json({places:[],stops:[],error:invalid},{status:400});
  const q = (request.nextUrl.searchParams.get('q') ?? '').trim();
  const lat = readNumber(request.nextUrl.searchParams.get('lat'));
  const lon = readNumber(request.nextUrl.searchParams.get('lng'));
  const requested = Number(request.nextUrl.searchParams.get('limit') ?? 20);
  if ((request.nextUrl.searchParams.has('lat') || request.nextUrl.searchParams.has('lng')) &&
      (lat === null || lon === null || Math.abs(lat)>90 || Math.abs(lon)>180)) return NextResponse.json({places:[],stops:[],error:'Invalid coordinates.'},{status:400});
  const limit = Math.max(1, Math.min(40, Number.isFinite(requested) ? Math.round(requested) : 20));

  if (!q && (lat === null || lon === null)) {
    return NextResponse.json({ places: [], stops: [], total: 0, error: 'Provide a stop search or both latitude and longitude.' }, { status: 400 });
  }

  try {
    const [places, catalogue] = await Promise.all([searchStopPlaces({ query: q, lat, lon, limit }), loadStopPlaces()]);
    const sourceById = new Map(catalogue.places.map(place => [place.placeId, place]));
    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      query: q,
      total: places.length,
      places,
      // Temporary compatibility shape for older UI code. It still exposes one
      // passenger place per result, not duplicate bays.
      stops: places.map((place) => ({
        placeId: place.placeId,
        atco: place.preferredAtco,
        atcoCode: place.preferredAtco,
        stopId: place.placeId,
        name: place.name,
        label: place.label,
        lat: place.lat,
        lon: place.lon,
        memberAtcos: place.memberAtcos,
        routeCount: place.routes.length,
        routes: place.routes,
        operators: place.operators,
        services: (sourceById.get(place.placeId)?.routes ?? []).map(route => ({ operatorRef: route.operatorRef, lineRef: route.routeShortName || route.routeId })),
        ...(place.distanceM === undefined ? {} : { distanceM: place.distanceM }),
      })),
    });
  } catch {
    return NextResponse.json({ places: [], stops: [], total: 0, error: 'Could not search passenger stop places.' }, { status: 503 });
  }
}

function readNumber(value: string | null): number | null {
  if (value === null || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
