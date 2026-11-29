export const ROUTE_CONFIG = {
  routeNumber: '1',
  nightRouteNumber: 'N1',
  operatorRef: 'SCSO',
  defaultFromStop: '40004407470A', // Nursery Stop
  defaultToStop: '40004407400B', // Friary Bus Station arrival stop
  guildfordCentre: { lat: 51.2389, lng: -0.5873 },
  guildfordBounds: {
    minLat: 51.20,
    maxLat: 51.28,
    minLng: -0.65,
    maxLng: -0.55,
  },
  walkingSpeedMetresPerMinute: 80,
  polling: {
    busesMs: 15_000,
    etaMs: 15_000,
    departuresMs: 60_000,
    journeyMs: 15_000,
    disruptionsMs: 60_000,
    weatherMs: 300_000,
    newsMs: 60_000,
  },
} as const;
