import { ROUTE_CONFIG } from './route1/config';
import type { LiveBus } from './route1/types';

export function parseSiriXML(xml: string): LiveBus[] {
  const buses: LiveBus[] = [];
  const activityBlocks = xml.match(/<VehicleActivity[\s\S]*?<\/VehicleActivity>/g) ?? [];

  for (const block of activityBlocks) {
    const vehicleRef = extractTag(block, 'VehicleRef');
    const lineRef = extractTag(block, 'LineRef') ?? undefined;
    const latStr = extractTag(block, 'Latitude');
    const lonStr = extractTag(block, 'Longitude');
    const bearingStr = extractTag(block, 'Bearing');
    const recordedAt = extractTag(block, 'RecordedAtTime') ?? undefined;

    if (!vehicleRef || !latStr || !lonStr) continue;

    const lat = Number.parseFloat(latStr);
    const lon = Number.parseFloat(lonStr);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const { minLat, maxLat, minLng, maxLng } = ROUTE_CONFIG.guildfordBounds;
    if (lat < minLat || lat > maxLat || lon < minLng || lon > maxLng) continue;

    buses.push({
      vehicleRef,
      lineRef,
      lat,
      lon,
      bearing: bearingStr ? Number.parseFloat(bearingStr) : undefined,
      recordedAt,
    });
  }

  return buses;
}

function extractTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([^<]*)<\\/${tag}>`));
  return match ? decodeXml(match[1].trim()) : null;
}

function decodeXml(value: string): string {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'");
}

export function filterStale(buses: LiveBus[], maxAgeSecs = 120): LiveBus[] {
  const now = Date.now();
  return buses.filter((bus) => {
    if (!bus.recordedAt) return true;
    const time = Date.parse(bus.recordedAt);
    if (!Number.isFinite(time)) return false;
    return (now - time) / 1000 <= maxAgeSecs;
  });
}

export function deduplicateBuses(buses: LiveBus[]): LiveBus[] {
  const seen = new Map<string, LiveBus>();

  for (const bus of buses) {
    const existing = seen.get(bus.vehicleRef);
    if (!existing) {
      seen.set(bus.vehicleRef, bus);
      continue;
    }

    const busTime = bus.recordedAt ? Date.parse(bus.recordedAt) : 0;
    const existingTime = existing.recordedAt ? Date.parse(existing.recordedAt) : 0;
    if (busTime >= existingTime) seen.set(bus.vehicleRef, bus);
  }

  return Array.from(seen.values());
}
