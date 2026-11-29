import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

type LatLng = [number, number];

interface OsrmNearestResponse {
  code?: string;
  message?: string;
  waypoints?: Array<{
    distance?: number;
    name?: string;
    location?: [number, number];
  }>;
}

interface OsrmRouteResponse {
  code?: string;
  message?: string;
  routes?: Array<{
    distance?: number;
    duration?: number;
    geometry?: {
      type?: string;
      coordinates?: Array<[number, number]>;
    };
  }>;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;

  const lat = readNumber(params, 'lat');
  const lng = readNumber(params, 'lng');

  if (lat !== null || lng !== null) {
    if (lat === null || lng === null || !isValidLatLng(lat, lng)) {
      return NextResponse.json({ error: 'Invalid coordinates' }, { status: 400 });
    }

    return getNearestRoadPoint(lat, lng);
  }

  const fromLat = readNumber(params, 'fromLat');
  const fromLng = readNumber(params, 'fromLng');
  const toLat = readNumber(params, 'toLat');
  const toLng = readNumber(params, 'toLng');

  if (
    fromLat === null ||
    fromLng === null ||
    toLat === null ||
    toLng === null ||
    !isValidLatLng(fromLat, fromLng) ||
    !isValidLatLng(toLat, toLng)
  ) {
    return NextResponse.json({ error: 'Invalid route coordinates' }, { status: 400 });
  }

  return getRoadPath(fromLat, fromLng, toLat, toLng);
}

async function getNearestRoadPoint(lat: number, lng: number) {
  const url = `https://router.project-osrm.org/nearest/v1/driving/${lng},${lat}?number=1`;

  try {
    const data = await fetchJson<OsrmNearestResponse>(url, 2500);
    const waypoint = data.waypoints?.[0];

    if (data.code !== 'Ok' || !waypoint?.location) {
      return NextResponse.json(
        { error: data.message ?? 'No road point found' },
        { status: 502 },
      );
    }

    const [roadLng, roadLat] = waypoint.location;
    const point: LatLng = [roadLat, roadLng];

    return NextResponse.json({
      path: [point],
      distanceM: typeof waypoint.distance === 'number' ? waypoint.distance : null,
      durationSec: null,
      source: 'nearest-road',
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Road snap failed',
      },
      { status: 502 },
    );
  }
}

async function getRoadPath(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
) {
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${fromLng},${fromLat};${toLng},${toLat}` +
    `?overview=full&geometries=geojson&steps=false&alternatives=false`;

  try {
    const data = await fetchJson<OsrmRouteResponse>(url, 3500);
    const route = data.routes?.[0];
    const coordinates = route?.geometry?.coordinates;

    if (data.code !== 'Ok' || !route || !coordinates?.length) {
      return NextResponse.json(
        { error: data.message ?? 'No road route found' },
        { status: 502 },
      );
    }

    const path: LatLng[] = coordinates.map(([lng, lat]) => [lat, lng]);

    return NextResponse.json({
      path,
      distanceM: typeof route.distance === 'number' ? route.distance : null,
      durationSec: typeof route.duration === 'number' ? route.duration : null,
      source: 'road-route',
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Road route failed',
      },
      { status: 502 },
    );
  }
}

async function fetchJson<T>(url: string, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error('Road service unavailable');
    }

    return (await response.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

function readNumber(params: URLSearchParams, key: string): number | null {
  const raw = params.get(key);
  if (raw === null) return null;

  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function isValidLatLng(lat: number, lng: number): boolean {
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}