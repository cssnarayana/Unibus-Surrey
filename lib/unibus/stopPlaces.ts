import { loadStopPlaces } from '@/lib/unibus/runtime';
import type { StopPlace } from '@/lib/unibus/types';
import { distanceMeters as geoDistanceMeters } from '@/lib/geo/geometry';
import { stopPlaceLabel } from '@/lib/unibus/stopPlaceLabels';

export interface StopPlaceSearchResult {
  label: string;
  placeId: string;
  name: string;
  lat: number;
  lon: number;
  memberCount: number;
  memberAtcos: string[];
  preferredAtco: string | null;
  routes: string[];
  operators: string[];
  distanceM?: number;
}

export type StopPlaceResolution =
  | { status: 'resolved'; place: StopPlace; matchedBy: 'id' | 'atco' | 'exact_name' | 'unique_prefix' | 'unique_contains' }
  | { status: 'ambiguous'; query: string; candidates: Array<{ placeId: string; name: string; label: string }> }
  | { status: 'not_found'; query: string; candidates: [] };

export async function getStopPlaceById(placeId: string): Promise<StopPlace | null> {
  const file = await loadStopPlaces();
  return file.places.find((place) => place.placeId === placeId) ?? null;
}

export async function getStopPlaceByAtco(atco: string): Promise<StopPlace | null> {
  const file = await loadStopPlaces();
  const placeId = file.byAtco[atco];
  return placeId
    ? file.places.find((place) => place.placeId === placeId) ?? null
    : null;
}

/** Resolve only explicit runtime identifiers. Free-text passenger input must use resolveStopPlaceText. */
export async function resolveStopPlace(value: string): Promise<StopPlace | null> {
  const clean = value.trim();
  if (!clean) return null;
  return (await getStopPlaceById(clean)) ?? (await getStopPlaceByAtco(clean));
}

/**
 * Resolve passenger-entered stop text without silently choosing the first search result.
 * Exact names are accepted when unique. A shorthand is accepted only when it maps to one
 * unique place by deterministic prefix/contains rules; otherwise the caller must ask.
 */
export async function resolveStopPlaceText(value: string): Promise<StopPlaceResolution> {
  const query = value.trim();
  if (!query) return { status: 'not_found', query, candidates: [] };

  const file = await loadStopPlaces();
  const byId = file.places.find((place) => place.placeId === query);
  if (byId) return { status: 'resolved', place: byId, matchedBy: 'id' };

  const placeId = file.byAtco[query];
  if (placeId) {
    const place = file.places.find((candidate) => candidate.placeId === placeId);
    if (place) return { status: 'resolved', place, matchedBy: 'atco' };
  }

  const normalisedQuery = normalise(query);
  if (!normalisedQuery) return { status: 'not_found', query, candidates: [] };
  if (query.includes(' — ')) {
    const labelled = file.places.filter(place => stopPlaceLabel(place,file.places) === query);
    if (labelled.length === 1) return { status: 'resolved', place: labelled[0], matchedBy: 'exact_name' };
  }

  const exact = file.places.filter((place) => (place.normalisedName || normalise(place.name)) === normalisedQuery);
  if (exact.length === 1) return { status: 'resolved', place: exact[0], matchedBy: 'exact_name' };
  if (exact.length > 1) return ambiguous(query, exact, file.places);

  const prefix = file.places.filter((place) => (place.normalisedName || normalise(place.name)).startsWith(normalisedQuery));
  if (prefix.length === 1) return { status: 'resolved', place: prefix[0], matchedBy: 'unique_prefix' };
  if (prefix.length > 1) return ambiguous(query, prefix, file.places);

  // Contains matching is intentionally allowed only for useful, non-trivial shorthand.
  // One result is safe; two results means UniBus asks rather than guessing.
  if (normalisedQuery.length >= 4) {
    const contains = file.places.filter((place) => (place.normalisedName || normalise(place.name)).includes(normalisedQuery));
    if (contains.length === 1) return { status: 'resolved', place: contains[0], matchedBy: 'unique_contains' };
    if (contains.length > 1) return ambiguous(query, contains, file.places);
  }

  return { status: 'not_found', query, candidates: [] };
}

export async function searchStopPlaces({
  query,
  lat,
  lon,
  limit,
}: {
  query?: string;
  lat?: number | null;
  lon?: number | null;
  limit: number;
}): Promise<StopPlaceSearchResult[]> {
  const file = await loadStopPlaces();
  const normalisedQuery = normalise(query ?? '');

  return file.places
    .map((place) => {
      const score = normalisedQuery ? scorePlace(place, normalisedQuery) : 1;
      const distanceM =
        Number.isFinite(lat) && Number.isFinite(lon)
          ? distanceMeters(lat as number, lon as number, place.lat, place.lon)
          : undefined;
      return { place, score, distanceM };
    })
    .filter((item) => !normalisedQuery || item.score > 0)
    .sort((a, b) =>
      normalisedQuery
        ? b.score - a.score || (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity) || a.place.name.localeCompare(b.place.name)
        : (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity) || a.place.name.localeCompare(b.place.name),
    )
    .slice(0, limit)
    .map(({ place, distanceM }) => ({
      placeId: place.placeId,
      name: place.name,
      label: stopPlaceLabel(place, file.places),
      lat: place.lat,
      lon: place.lon,
      memberCount: place.memberAtcos.length,
      memberAtcos: place.memberAtcos,
      preferredAtco:
        Number.isFinite(lat) && Number.isFinite(lon)
          ? nearestMember(place, lat as number, lon as number)?.atco ?? place.memberAtcos[0] ?? null
          : place.memberAtcos[0] ?? null,
      routes: Array.from(new Set(place.routes.map((route) => route.routeShortName || route.routeId).filter(Boolean))).sort(naturalCompare).slice(0, 12),
      operators: place.operators.slice(0, 8),
      ...(distanceM === undefined ? {} : { distanceM: Math.round(distanceM) }),
    }));
}

function ambiguous(query: string, places: StopPlace[], all: StopPlace[]): StopPlaceResolution {
  return {
    status: 'ambiguous',
    query,
    candidates: places
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name) || a.placeId.localeCompare(b.placeId))
      .slice(0, 5)
      .map((place) => ({ placeId: place.placeId, name: place.name, label: stopPlaceLabel(place, all) })),
  };
}

function nearestMember(place: StopPlace, lat: number, lon: number) {
  return place.members
    .map((member) => ({ member, distanceM: distanceMeters(lat, lon, member.lat, member.lon) }))
    .sort((a, b) => a.distanceM - b.distanceM)[0]?.member;
}

function scorePlace(place: StopPlace, query: string): number {
  const name = place.normalisedName || normalise(place.name);
  if (place.placeId.toLowerCase() === query) return 1000;
  if (place.memberAtcos.some((atco) => atco.toLowerCase() === query)) return 980;
  if (name === query) return 950;
  if (name.startsWith(query)) return 820;
  if (name.includes(query)) return 700;

  const words = query.split(' ').filter(Boolean);
  if (words.length > 1 && words.every((word) => name.includes(word))) return 640;

  const networkText = normalise([
    ...place.operators,
    ...place.routes.map((route) => `${route.routeShortName} ${route.routeLongName}`),
  ].join(' '));
  return words.length > 0 && words.every((word) => networkText.includes(word)) ? 220 : 0;
}

function normalise(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return geoDistanceMeters({ lat: lat1, lon: lon1 }, { lat: lat2, lon: lon2 });
}
