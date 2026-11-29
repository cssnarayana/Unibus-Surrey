import type { PlannerRole, RouteStop, StopGroup } from './types';

export const ROUTE_STOPS: readonly RouteStop[] = [
  {
    atco: '40004407985C',
    name: 'Friary Bus Station',
    plannerLabel: 'Friary Bus Station (towards campus)',
    shortLabel: 'Friary',
    lat: 51.23680,
    lng: -0.57586,
    direction: 'outbound',
    group: 'Guildford Town',
    order: 0,
    canBoard: true,
    canAlight: false,
  },
  {
    atco: '40004407361A',
    name: 'Guildford Station',
    plannerLabel: 'Guildford Station (towards campus)',
    shortLabel: 'Guildford Station',
    lat: 51.23720,
    lng: -0.58300,
    direction: 'outbound',
    group: 'Guildford Town',
    order: 1,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407999A',
    name: 'Duke of Kent',
    plannerLabel: 'Duke of Kent',
    shortLabel: 'Duke of Kent',
    lat: 51.24244,
    lng: -0.58439,
    direction: 'outbound',
    group: 'Stag Hill Campus',
    order: 2,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407418A',
    name: 'AX Building',
    plannerLabel: 'AX Building (towards campus)',
    shortLabel: 'AX Building',
    lat: 51.24281,
    lng: -0.58630,
    direction: 'outbound',
    group: 'Stag Hill Campus',
    order: 3,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407997B',
    name: 'Senate Square',
    plannerLabel: 'Senate Square',
    shortLabel: 'Senate Square',
    lat: 51.24359,
    lng: -0.58746,
    direction: 'outbound',
    group: 'Stag Hill Campus',
    order: 4,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407929A',
    name: 'Austin Pearce U1',
    plannerLabel: 'Austin Pearce U1 (towards campus)',
    shortLabel: 'Austin Pearce U1',
    lat: 51.24447,
    lng: -0.58945,
    direction: 'outbound',
    group: 'Stag Hill Campus',
    order: 5,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407364A',
    name: 'Twyford Court',
    plannerLabel: 'Twyford Court (towards Manor Park)',
    shortLabel: 'Twyford Court',
    lat: 51.24423,
    lng: -0.59461,
    direction: 'outbound',
    group: 'Stag Hill Campus',
    order: 6,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407118A',
    name: 'Tesco',
    plannerLabel: 'Tesco (towards Royal Surrey)',
    shortLabel: 'Tesco',
    lat: 51.24001,
    lng: -0.60382,
    direction: 'outbound',
    group: 'Guildford Town',
    order: 7,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407462B',
    name: 'Royal Surrey Hospital',
    plannerLabel: 'Royal Surrey Hospital',
    shortLabel: 'Royal Surrey',
    lat: 51.24046,
    lng: -0.60863,
    direction: 'outbound',
    group: 'Guildford Town',
    order: 8,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407616A',
    name: 'Francis Crick Road',
    plannerLabel: 'Francis Crick Road',
    shortLabel: 'Francis Crick',
    lat: 51.23730,
    lng: -0.61355,
    direction: 'outbound',
    group: 'Manor Park Campus',
    order: 9,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004412042B',
    name: 'Veterinary School',
    plannerLabel: 'Veterinary School',
    shortLabel: 'Vet School',
    lat: 51.23692,
    lng: -0.61098,
    direction: 'outbound',
    group: 'Manor Park Campus',
    order: 10,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407472A',
    name: 'Surrey Sports Park',
    plannerLabel: 'Surrey Sports Park',
    shortLabel: 'Sports Park',
    lat: 51.23622,
    lng: -0.60677,
    direction: 'outbound',
    group: 'Manor Park Campus',
    order: 11,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407470A',
    name: 'Nursery Stop',
    plannerLabel: 'Nursery Stop',
    shortLabel: 'Nursery',
    lat: 51.23871,
    lng: -0.60461,
    direction: 'outbound',
    group: 'Manor Park Campus',
    order: 12,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407118B',
    name: 'Tesco',
    plannerLabel: 'Tesco (towards Stag Hill)',
    shortLabel: 'Tesco',
    lat: 51.24001,
    lng: -0.60382,
    direction: 'return',
    group: 'Guildford Town',
    order: 13,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004406957A',
    name: 'School of Acting',
    plannerLabel: 'School of Acting',
    shortLabel: 'School of Acting',
    lat: 51.24293,
    lng: -0.59550,
    direction: 'return',
    group: 'Stag Hill Campus',
    order: 14,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407385A',
    name: 'Twyford Court',
    plannerLabel: 'Twyford Court (towards town)',
    shortLabel: 'Twyford Court',
    lat: 51.24423,
    lng: -0.59461,
    direction: 'return',
    group: 'Stag Hill Campus',
    order: 15,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407929C',
    name: 'Austin Pearce U2',
    plannerLabel: 'Austin Pearce U2 (towards town)',
    shortLabel: 'Austin Pearce U2',
    lat: 51.24446,
    lng: -0.58919,
    direction: 'return',
    group: 'Stag Hill Campus',
    order: 16,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407419A',
    name: 'AX Building',
    plannerLabel: 'AX Building (towards town)',
    shortLabel: 'AX Building',
    lat: 51.24281,
    lng: -0.58630,
    direction: 'return',
    group: 'Stag Hill Campus',
    order: 17,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407137A',
    name: 'Health Centre',
    plannerLabel: 'Health Centre',
    shortLabel: 'Health Centre',
    lat: 51.24144,
    lng: -0.58385,
    direction: 'return',
    group: 'Stag Hill Campus',
    order: 18,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407133B',
    name: 'Guildford Station',
    plannerLabel: 'Guildford Station (towards Friary)',
    shortLabel: 'Guildford Station',
    lat: 51.23706,
    lng: -0.58283,
    direction: 'return',
    group: 'Guildford Town',
    order: 19,
    canBoard: true,
    canAlight: true,
  },
  {
    atco: '40004407400B',
    name: 'Friary Bus Station',
    plannerLabel: 'Friary Bus Station (arrival)',
    shortLabel: 'Friary',
    lat: 51.23680,
    lng: -0.57586,
    direction: 'terminal',
    group: 'Guildford Town',
    order: 20,
    canBoard: false,
    canAlight: true,
  },
] as const;

export const STOP_ORDER = ROUTE_STOPS.map((stop) => stop.atco);

export const STOP_NAMES: Record<string, string> = Object.fromEntries(
  ROUTE_STOPS.map((stop) => [stop.atco, stop.name]),
);

export const STOP_COORDS: Record<string, [number, number]> = Object.fromEntries(
  ROUTE_STOPS.map((stop) => [stop.atco, [stop.lat, stop.lng] as [number, number]]),
);

export const BOARDING_STOPS = ROUTE_STOPS.filter((stop) => stop.canBoard);
export const ALIGHTING_STOPS = ROUTE_STOPS.filter((stop) => stop.canAlight);

export function getStop(atco: string): RouteStop | undefined {
  return ROUTE_STOPS.find((stop) => stop.atco === atco);
}

export function isKnownStop(atco: string): boolean {
  return Boolean(getStop(atco));
}

export function getPlannerStops(role: PlannerRole): RouteStop[] {
  return (role === 'from' ? BOARDING_STOPS : ALIGHTING_STOPS).slice().sort((a, b) => {
    if (a.group !== b.group) return groupOrder(a.group) - groupOrder(b.group);
    return a.order - b.order;
  });
}

export function getPlannerGroups(role: PlannerRole): Record<StopGroup, RouteStop[]> {
  const grouped: Record<StopGroup, RouteStop[]> = {
    'Manor Park Campus': [],
    'Stag Hill Campus': [],
    'Guildford Town': [],
  };

  for (const stop of getPlannerStops(role)) {
    grouped[stop.group].push(stop);
  }

  return grouped;
}

export function getNearestBoardingStop(lat: number, lng: number): { stop: RouteStop; distanceM: number } {
  let best = BOARDING_STOPS[0];
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const stop of BOARDING_STOPS) {
    const distance = haversine(lat, lng, stop.lat, stop.lng);
    if (distance < bestDistance) {
      best = stop;
      bestDistance = distance;
    }
  }

  return { stop: best, distanceM: Math.round(bestDistance) };
}

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(deltaPhi / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function groupOrder(group: StopGroup): number {
  return {
    'Manor Park Campus': 0,
    'Stag Hill Campus': 1,
    'Guildford Town': 2,
  }[group];
}
