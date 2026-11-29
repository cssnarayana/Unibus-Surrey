import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const INDEX = path.join(ROOT, 'data', 'derived', 'surrey-service-stop-index', 'index.json.gz');
const query = String(process.argv[2] ?? '').trim().toUpperCase();

if (!query) {
  console.error('Usage: node scripts\\inspect-service-stop-index.mjs <public-route-number>');
  process.exit(1);
}

if (!fs.existsSync(INDEX)) {
  console.error(`Index not found: ${INDEX}`);
  process.exit(1);
}

const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(INDEX)).toString('utf8'));
const routeIds = data.routeLookup?.[query] ?? [];

if (!routeIds.length) {
  console.log(`No GTFS route records found for public route ${query}.`);
  process.exit(0);
}

function hhmmss(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

console.log(`Found ${routeIds.length} GTFS route record(s) for public route ${query}.`);

for (const routeId of routeIds) {
  const route = data.routes[routeId];
  const agency = data.agencies[route.agencyId];
  const trips = data.routeTrips[routeId] ?? [];
  const representative = [...trips].sort((a, b) => b.stopTimes.length - a.stopTimes.length)[0];

  console.log('\n' + '='.repeat(90));
  console.log(`GTFS route ID: ${routeId}`);
  console.log(`Agency: ${agency?.agencyName ?? route.agencyId}`);
  console.log(`Route: ${route.shortName ?? '—'} ${route.longName ?? ''}`.trim());
  console.log(`Trips retained: ${trips.length}`);

  if (!representative) continue;

  console.log(`Representative trip: ${representative.tripId}`);
  console.log(`Headsign: ${representative.headsign ?? '—'}`);
  console.log(`Direction: ${representative.directionId ?? '—'}`);
  console.log(`Service: ${representative.serviceId}`);

  const rows = representative.stopTimes.map((tuple) => {
    const stop = data.stops[tuple[0]] ?? {};
    return {
      seq: tuple[1],
      arrival: hhmmss(tuple[2]),
      departure: hhmmss(tuple[3]),
      stop: stop.stopName ?? tuple[0],
      stopId: tuple[0],
      Surrey: stop.insideSurrey ? 'yes' : 'no',
    };
  });

  console.table(rows);
}
