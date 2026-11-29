import { distanceMeters, initialBearingDegrees } from '@/lib/geo/geometry';
import type { StopPlace } from '@/lib/unibus/types';
const cache = new WeakMap<StopPlace[], Map<string, string>>();
/** Distinguish names using source coordinates and nearby named stops, never invented locality. */
export function stopPlaceLabel(place: StopPlace, all: StopPlace[]): string {
  let labels = cache.get(all);
  if (!labels) {
    labels = new Map();
    const counts = new Map<string, number>();
    for (const row of all) counts.set(row.normalisedName, (counts.get(row.normalisedName) ?? 0) + 1);
    for (const row of all) {
      if ((counts.get(row.normalisedName) ?? 0) < 2) { labels.set(row.placeId, row.name); continue; }
      let nearest: StopPlace | null = null, distance = Infinity;
      for (const other of all) {
        if (other.normalisedName === row.normalisedName) continue;
        const next = distanceMeters(row, other);
        if (next < distance) { distance = next; nearest = other; }
      }
      const direction = nearest ? ['N','NE','E','SE','S','SW','W','NW'][Math.round(initialBearingDegrees(nearest,row)/45)%8] : '';
      const nearby = nearest ? `~${Math.round(distance/10)*10} m ${direction} of ${nearest.name}` : `${row.lat.toFixed(5)}, ${row.lon.toFixed(5)}`;
      const routes = [...new Set(row.routes.map(route=>route.routeShortName).filter(Boolean))].slice(0,4).join(', ');
      labels.set(row.placeId, `${row.name} — ${nearby}${routes ? ` · routes ${routes}` : ''}`);
    }
    const duplicates = new Map<string,number>();
    for (const label of labels.values()) duplicates.set(label,(duplicates.get(label)??0)+1);
    for (const row of all) {
      const label=labels.get(row.placeId)!;
      if ((duplicates.get(label)??0)>1) labels.set(row.placeId,`${label} · ${row.lat.toFixed(6)}, ${row.lon.toFixed(6)}`);
    }
    cache.set(all,labels);
  }
  return labels.get(place.placeId) ?? place.name;
}
