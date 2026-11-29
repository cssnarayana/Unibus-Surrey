import { consumeRateLimit, rateLimitHeaders } from '@/lib/server/rateLimit';
import { publicRateLimitResponse } from '@/lib/server/publicRateLimit';
import { queryProblem } from '@/lib/server/requestValidation';
import { fetchWithTimeout } from '@/lib/server/fetchWithTimeout';
import { getOrsApiKey } from '@/lib/server/env';
import { NextRequest, NextResponse } from 'next/server';

export async function GET(req: NextRequest) {
  const limited = await publicRateLimitResponse(req, 'public:route-line', 120);
  if (limited) return limited;
  const { searchParams } = req.nextUrl;
  if (queryProblem(searchParams)) return NextResponse.json({ error: 'Invalid query' }, { status: 400 });
  const coordinate = (key: string) => { const value = searchParams.get(key); return value?.trim() ? Number(value) : NaN; };
  const startLat = coordinate('startLat');
  const startLng = coordinate('startLng');
  const endLat = coordinate('endLat');
  const endLng = coordinate('endLng');

  if (![startLat, startLng, endLat, endLng].every(Number.isFinite) || Math.abs(startLat) > 90 || Math.abs(endLat) > 90 || Math.abs(startLng) > 180 || Math.abs(endLng) > 180) {
    return NextResponse.json({ error: 'Invalid route coordinates' }, { status: 400 });
  }

  const fallback = {
    source: 'fallback' as const,
    coordinates: [
      [startLat, startLng],
      [endLat, endLng],
    ],
  };

  const apiKey = getOrsApiKey();
  if (!apiKey) return NextResponse.json(fallback);

  const orsRateLimit = consumeRateLimit(
    'provider:openrouteservice',
    {
      limit: 120,
      windowMs: 60_000,
    },
  );

  if (!orsRateLimit.allowed) {
    return NextResponse.json(
      {
        error:
          'Route service is temporarily busy',
        retryAfterSeconds:
          orsRateLimit.retryAfterSeconds,
      },
      {
        status: 429,
        headers:
          rateLimitHeaders(
            orsRateLimit,
          ),
      },
    );
  }

  try {
    const url = new URL('https://api.openrouteservice.org/v2/directions/driving-car');
    url.searchParams.set('api_key', apiKey);
    url.searchParams.set('start', `${startLng},${startLat}`);
    url.searchParams.set('end', `${endLng},${endLat}`);

    const response = await fetchWithTimeout(url, { next: { revalidate: 60 * 60 * 24 } });
    if (!response.ok) throw new Error(`ORS HTTP ${response.status}`);
    const data = await response.json();

    const coords = data.features?.[0]?.geometry?.coordinates;
    if (!Array.isArray(coords)) return NextResponse.json(fallback);

    return NextResponse.json({
      source: 'openrouteservice',
      coordinates: coords.map(([lng, lat]: [number, number]) => [lat, lng]),
    });
  } catch {
    return NextResponse.json(fallback);
  }
}
