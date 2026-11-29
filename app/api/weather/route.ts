import { publicRateLimitResponse } from '@/lib/server/publicRateLimit';
import { NextResponse } from 'next/server';
import { fetchWithTtlCache } from '@/lib/server/fetchWithTtlCache';
import { getWeatherApiKey } from '@/lib/server/env';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const limited = await publicRateLimitResponse(request, 'public:weather', 90);
  if (limited) return limited;
  const params = new URL(request.url).searchParams;
  const lat = readCoordinate(params.get('lat'), -90, 90);
  const lon = readCoordinate(params.get('lng'), -180, 180);
  if (lat === null || lon === null) {
    return NextResponse.json({ status: 'location_required', description: 'Weather needs your location', condition: 'Unknown', locationLabel: null }, { status: 400 });
  }

  const apiKey = getWeatherApiKey();
  if (!apiKey) {
    return NextResponse.json({ status: 'unavailable', description: 'Weather unavailable', condition: 'Unknown', locationLabel: null }, { status: 503 });
  }

  const url = new URL('https://api.openweathermap.org/data/2.5/weather');
  url.searchParams.set('lat', String(lat));
  url.searchParams.set('lon', String(lon));
  url.searchParams.set('appid', apiKey);
  url.searchParams.set('units', 'metric');

  try {
    const res = await fetchWithTtlCache(url, 120_000, { cache: 'no-store' });
    if (!res.ok) throw new Error(`OpenWeather HTTP ${res.status}`);
    const data = await res.json();
    if (!Number.isFinite(data.main?.temp) || !Number.isFinite(data.main?.feels_like)) throw new Error('Incomplete weather evidence');
    return NextResponse.json({
      status: 'current',
      temp: Math.round(data.main?.temp ?? 0),
      feelsLike: Math.round(data.main?.feels_like ?? 0),
      description: data.weather?.[0]?.description ?? 'Weather unavailable',
      condition: data.weather?.[0]?.main ?? 'Unknown',
      locationLabel: String(data.name ?? '').trim() || 'Near you',
      coordinates: { lat, lon },
      updatedAt: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json({ status: 'unavailable', description: 'Weather unavailable', condition: 'Unknown', locationLabel: null }, { status: 502 });
  }
}

function readCoordinate(value: string | null, min: number, max: number): number | null {
  if (value === null || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : null;
}
