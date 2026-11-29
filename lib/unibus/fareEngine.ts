import { loadFareV3, loadRoutePatterns } from '@/lib/unibus/runtime';
import { resolveStopPlace } from '@/lib/unibus/stopPlaces';
import type { FareV3Entry, PassengerType, RoutePattern, TicketProductKind } from '@/lib/unibus/types';

export interface VerifiedFareProduct {
  status: 'official' | 'ambiguous';
  amount: number | null;
  formatted: string | null;
  productKind: TicketProductKind;
  productName: string;
  passenger: PassengerType;
  operatorRef: string;
  operatorName: string;
  route: string;
  patternId: string;
  boardAtco: string;
  alightAtco: string;
  datasetIds: number[];
  productIds: string[];
  datasetUpdatedAt: string | null;
  validFrom: string | null;
  validTo: string | null;
  provenance: string;
  reason?: string;
}

export interface FareResult {
  status: 'official' | 'ambiguous' | 'unavailable' | 'no_direct_route' | 'stop_not_found';
  source: 'Official BODS NeTEx fare data';
  from: { placeId: string; name: string } | null;
  to: { placeId: string; name: string } | null;
  passenger: PassengerType;
  patternId: string | null;
  travelDate: string;
  products: VerifiedFareProduct[];
  bestValue: null | {
    productName: string;
    formatted: string;
    reason: string;
  };
  note: string;
}

export async function calculateFares({
  from,
  to,
  passenger,
  patternId,
  boardAtco,
  alightAtco,
  travelDate,
}: {
  from: string;
  to: string;
  passenger: PassengerType;
  patternId?: string | null;
  boardAtco?: string | null;
  alightAtco?: string | null;
  travelDate?: string | null;
}): Promise<FareResult> {
  const [fromPlace, toPlace, patternFile, catalogue] = await Promise.all([
    resolveStopPlace(from),
    resolveStopPlace(to),
    loadRoutePatterns(),
    loadFareV3(),
  ]);

  if (!fromPlace || !toPlace) {
    return {
      status: 'stop_not_found', source: 'Official BODS NeTEx fare data',
      from: fromPlace ? { placeId: fromPlace.placeId, name: fromPlace.name } : null,
      to: toPlace ? { placeId: toPlace.placeId, name: toPlace.name } : null,
      passenger, patternId: patternId ?? null, travelDate: normaliseTravelDate(travelDate), products: [], bestValue: null,
      note: 'Fare unavailable because the selected passenger stop place could not be resolved.',
    };
  }

  const patterns = patternId
    ? patternFile.patterns.filter((pattern) => pattern.patternId === patternId)
    : patternFile.patterns.filter((pattern) => hasForwardPlacePair(pattern, fromPlace.memberAtcos, toPlace.memberAtcos));

  if (patterns.length === 0) {
    return {
      status: 'no_direct_route', source: 'Official BODS NeTEx fare data',
      from: { placeId: fromPlace.placeId, name: fromPlace.name },
      to: { placeId: toPlace.placeId, name: toPlace.name },
      passenger, patternId: patternId ?? null, travelDate: normaliseTravelDate(travelDate), products: [], bestValue: null,
      note: 'No exact direct service pattern was proven for this fare request.',
    };
  }

  const date = normaliseTravelDate(travelDate);
  const allProducts: VerifiedFareProduct[] = [];

  for (const pattern of patterns) {
    const pair = exactBoardAlight(pattern, fromPlace.memberAtcos, toPlace.memberAtcos, boardAtco, alightAtco);
    if (!pair) continue;
    const candidates = catalogue.entries.filter((entry) =>
      entryMatches(entry, pattern, passenger, pair.boardAtco, pair.alightAtco, date),
    );
    allProducts.push(...resolveProducts(candidates, pattern, passenger, pair.boardAtco, pair.alightAtco));
  }

  const uniqueProducts = dedupeProducts(allProducts);
  const official = uniqueProducts.filter((product) => product.status === 'official');
  const ambiguous = uniqueProducts.filter((product) => product.status === 'ambiguous');

  return {
    status: official.length > 0 ? 'official' : ambiguous.length > 0 ? 'ambiguous' : 'unavailable',
    source: 'Official BODS NeTEx fare data',
    from: { placeId: fromPlace.placeId, name: fromPlace.name },
    to: { placeId: toPlace.placeId, name: toPlace.name },
    passenger,
    patternId: patternId ?? (patterns.length === 1 ? patterns[0].patternId : null),
    travelDate: date,
    products: uniqueProducts,
    bestValue: null,
    note:
      official.length > 0
        ? 'Only exact forward published fares are shown. UniBus does not infer a reverse fare or choose the cheapest conflicting price.'
        : ambiguous.length > 0
          ? 'Published sources conflict for this exact request, so UniBus withholds the price rather than choosing one.'
          : 'No exact current published fare could be proven for this passenger, service pattern and stop pair.',
  };
}

function entryMatches(entry: FareV3Entry, pattern: RoutePattern, passenger: PassengerType, boardAtco: string, alightAtco: string, date: string): boolean {
  if (!entry.passengerTypes.includes(passenger)) return false;
  if (!operatorMatches(entry, pattern)) return false;
  if (!routeMatches(entry, pattern)) return false;
  if (!validOn(entry, date)) return false;
  const fromZones = new Set(entry.stopZones[boardAtco] ?? []);
  const toZones = new Set(entry.stopZones[alightAtco] ?? []);
  if (fromZones.size === 0 || toZones.size === 0) return false;
  return entry.prices.some((price) => fromZones.has(price.startZone) && toZones.has(price.endZone));
}

function resolveProducts(entries: FareV3Entry[], pattern: RoutePattern, passenger: PassengerType, boardAtco: string, alightAtco: string): VerifiedFareProduct[] {
  const groups = new Map<string, Array<{ entry: FareV3Entry; amount: number }>>();
  for (const entry of entries) {
    const fromZones = new Set(entry.stopZones[boardAtco] ?? []);
    const toZones = new Set(entry.stopZones[alightAtco] ?? []);
    const amounts = Array.from(new Set(entry.prices
      .filter((price) => fromZones.has(price.startZone) && toZones.has(price.endZone))
      .map((price) => Number(price.amount.toFixed(2)))));
    for (const amount of amounts) {
      const key = `${normalise(entry.productName)}|${entry.productKind}`;
      const group = groups.get(key) ?? [];
      group.push({ entry, amount });
      groups.set(key, group);
    }
  }

  return Array.from(groups.values()).map((group) => {
    const amounts = Array.from(new Set(group.map((item) => item.amount)));
    const entriesForGroup = group.map((item) => item.entry);
    const first = entriesForGroup[0];
    const operatorName = pattern.operatorName || first.datasetOperatorName || first.operatorNames[0] || pattern.operatorRef;
    const common = {
      productKind: first.productKind,
      productName: first.productName,
      passenger,
      operatorRef: pattern.operatorRef,
      operatorName,
      route: pattern.routeShortName || pattern.routeId,
      patternId: pattern.patternId,
      boardAtco,
      alightAtco,
      datasetIds: Array.from(new Set(entriesForGroup.map((entry) => entry.datasetId))).sort((a, b) => a - b),
      productIds: Array.from(new Set(entriesForGroup.map((entry) => entry.productId))).sort(),
      datasetUpdatedAt: latest(entriesForGroup.map((entry) => entry.datasetUpdatedAt)),
      validFrom: latest(entriesForGroup.map((entry) => entry.validFrom)),
      validTo: earliest(entriesForGroup.map((entry) => entry.validTo)),
      provenance: `Official fare · ${operatorName}`,
    };
    if (amounts.length !== 1) {
      return {
        ...common,
        status: 'ambiguous' as const,
        amount: null,
        formatted: null,
        reason: `Conflicting published prices (${amounts.map(formatGBP).join(', ')}).`,
      };
    }
    return {
      ...common,
      status: 'official' as const,
      amount: amounts[0],
      formatted: formatGBP(amounts[0]),
    };
  }).sort((a, b) => productOrder(a.productKind) - productOrder(b.productKind) || a.productName.localeCompare(b.productName));
}

function dedupeProducts(products: VerifiedFareProduct[]): VerifiedFareProduct[] {
  const map = new Map<string, VerifiedFareProduct>();
  for (const product of products) {
    const key = `${product.patternId}|${normalise(product.productName)}|${product.productKind}|${product.passenger}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, product);
      continue;
    }
    if (existing.status === 'official' && product.status === 'official' && existing.amount === product.amount) {
      existing.datasetIds = Array.from(new Set([...existing.datasetIds, ...product.datasetIds])).sort((a, b) => a - b);
      existing.productIds = Array.from(new Set([...existing.productIds, ...product.productIds])).sort();
      existing.datasetUpdatedAt = latest([existing.datasetUpdatedAt, product.datasetUpdatedAt]);
    } else if (existing.status !== product.status || existing.amount !== product.amount) {
      map.set(key, { ...existing, status: 'ambiguous', amount: null, formatted: null, reason: 'Conflicting published prices were returned by multiple current fare sources.' });
    }
  }
  return Array.from(map.values());
}

function exactBoardAlight(pattern: RoutePattern, fromMembers: string[], toMembers: string[], requestedBoard?: string | null, requestedAlight?: string | null): { boardAtco: string; alightAtco: string } | null {
  if (requestedBoard && requestedAlight) {
    const fromIndex = pattern.stopAtcos.indexOf(requestedBoard);
    const toIndex = pattern.stopAtcos.indexOf(requestedAlight);
    return fromMembers.includes(requestedBoard) && toMembers.includes(requestedAlight) && fromIndex >= 0 && toIndex > fromIndex
      ? { boardAtco: requestedBoard, alightAtco: requestedAlight }
      : null;
  }
  let best: { boardAtco: string; alightAtco: string; span: number } | null = null;
  for (const boardAtco of fromMembers) {
    const fromIndex = pattern.stopAtcos.indexOf(boardAtco);
    if (fromIndex < 0) continue;
    for (const alightAtco of toMembers) {
      const toIndex = pattern.stopAtcos.indexOf(alightAtco);
      if (toIndex <= fromIndex) continue;
      const span = toIndex - fromIndex;
      if (!best || span < best.span) best = { boardAtco, alightAtco, span };
    }
  }
  return best ? { boardAtco: best.boardAtco, alightAtco: best.alightAtco } : null;
}

function hasForwardPlacePair(pattern: RoutePattern, fromMembers: string[], toMembers: string[]): boolean {
  return exactBoardAlight(pattern, fromMembers, toMembers) !== null;
}

function operatorMatches(entry: FareV3Entry, pattern: RoutePattern): boolean {
  const ref = pattern.operatorRef.trim().toUpperCase();
  if (ref) return entry.operatorRefs.some((candidate) => candidate.trim().toUpperCase() === ref);
  const name = normaliseOperator(pattern.operatorName);
  return Boolean(name) && entry.operatorNames.some((candidate) => normaliseOperator(candidate) === name);
}

function routeMatches(entry: FareV3Entry, pattern: RoutePattern): boolean {
  // NeTEx fare Line/PublicCode must match the GTFS passenger-facing public route
  // code exactly after punctuation/whitespace normalisation. Internal GTFS routeId
  // is deliberately not a substitute for the public line code.
  const publicCode = normaliseCode(pattern.routeShortName);
  if (!publicCode) return false;
  return entry.routeCodes.some((routeCode) => normaliseCode(routeCode) === publicCode);
}

function validOn(entry: FareV3Entry, date: string): boolean {
  if (entry.validFrom && date < entry.validFrom.slice(0, 10)) return false;
  if (entry.validTo && date > entry.validTo.slice(0, 10)) return false;
  return true;
}

function normaliseTravelDate(value?: string | null): string {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function normaliseOperator(value: string): string {
  return normalise(value).replace(/\b(limited|ltd|plc|the|bus|buses|coaches|services|service)\b/g, ' ').replace(/\s+/g, ' ').trim();
}

function normaliseCode(value: string): string {
  return normalise(value);
}

function normalise(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function latest(values: Array<string | null>): string | null {
  const clean = values.filter((value): value is string => Boolean(value));
  return clean.length > 0 ? clean.sort().at(-1) ?? null : null;
}

function earliest(values: Array<string | null>): string | null {
  const clean = values.filter((value): value is string => Boolean(value));
  return clean.length > 0 ? clean.sort()[0] ?? null : null;
}

function formatGBP(amount: number): string {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}

function productOrder(kind: TicketProductKind): number {
  return ({ single: 1, return: 2, openReturn: 3, day: 4, weekly: 5, monthly: 6, period: 7, group: 8, unknown: 9 })[kind];
}
