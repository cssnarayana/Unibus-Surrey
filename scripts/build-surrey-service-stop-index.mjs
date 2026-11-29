import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const GTFS = path.join(ROOT, 'data', 'gtfs');
const OUT_DIR = path.join(ROOT, 'data', 'derived', 'surrey-service-stop-index');
const FILE = (name) => path.join(GTFS, name);
const BOUNDARY = path.join(ROOT, 'data', 'reference', 'surrey-boundary.json');
const PROGRESS_EVERY = 1_000_000;

function clean(v) {
  return String(v ?? '').replace(/^\uFEFF/, '').trim();
}

function csv(line) {
  const out = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      out.push(field);
      field = '';
    } else {
      field += ch;
    }
  }

  out.push(field);
  return out;
}

function selectedCsv(line, indexes) {
  const wanted = new Map(indexes.map((fieldIndex, outputIndex) => [fieldIndex, outputIndex]));
  const out = new Array(indexes.length).fill('');
  const maxWanted = Math.max(...indexes);
  let field = '';
  let fieldIndex = 0;
  let quoted = false;

  const save = () => {
    const outputIndex = wanted.get(fieldIndex);
    if (outputIndex !== undefined) out[outputIndex] = field;
  };

  for (let i = 0; i <= line.length; i += 1) {
    const ch = i < line.length ? line[i] : ',';
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      save();
      if (fieldIndex >= maxWanted) break;
      fieldIndex += 1;
      field = '';
    } else {
      field += ch;
    }
  }

  return out;
}

function headerMap(line) {
  return new Map(csv(line).map((name, index) => [clean(name), index]));
}

function required(map, name, file) {
  const index = map.get(name);
  if (index === undefined) throw new Error(`Missing column ${name} in ${file}`);
  return index;
}

function optional(map, name) {
  return map.has(name) ? map.get(name) : null;
}

function intOrNull(v) {
  const n = Number.parseInt(clean(v), 10);
  return Number.isFinite(n) ? n : null;
}

function numOrNull(v) {
  const n = Number(clean(v));
  return Number.isFinite(n) ? n : null;
}

function textOrNull(v) {
  const t = clean(v);
  return t || null;
}

function timeToSeconds(v) {
  const t = clean(v);
  if (!t) return null;
  const m = /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(t);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

async function scanCsv(file, onRow) {
  const input = fs.createReadStream(file);
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  let headers = null;
  let rows = 0;
  const total = fs.statSync(file).size;
  const started = Date.now();

  for await (const line of rl) {
    if (!headers) {
      headers = headerMap(line);
      continue;
    }

    rows += 1;
    await onRow(line, headers, rows);

    if (rows % PROGRESS_EVERY === 0) {
      const pct = ((input.bytesRead / total) * 100).toFixed(1);
      const mins = ((Date.now() - started) / 60000).toFixed(1);
      const heap = (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(0);
      console.log(`${path.basename(file)}: ${rows.toLocaleString()} rows, ${pct}%, ${mins} min, ${heap} MB heap`);
    }
  }

  return rows;
}

function extractPolygons(value) {
  const polygons = [];

  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FeatureCollection') {
      for (const feature of node.features ?? []) visit(feature);
    } else if (node.type === 'Feature') {
      visit(node.geometry);
    } else if (node.type === 'GeometryCollection') {
      for (const geometry of node.geometries ?? []) visit(geometry);
    } else if (node.type === 'Polygon') {
      polygons.push(node.coordinates);
    } else if (node.type === 'MultiPolygon') {
      polygons.push(...node.coordinates);
    }
  }

  visit(value);
  if (!polygons.length) throw new Error('No Polygon or MultiPolygon found in Surrey boundary.');
  return polygons;
}

function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersects = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInPolygon(lon, lat, polygon) {
  if (!polygon[0] || !pointInRing(lon, lat, polygon[0])) return false;
  for (let i = 1; i < polygon.length; i += 1) {
    if (pointInRing(lon, lat, polygon[i])) return false;
  }
  return true;
}

function pointInBoundary(lon, lat, polygons) {
  return polygons.some((polygon) => pointInPolygon(lon, lat, polygon));
}

function writeGzipJson(file, value) {
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(value)), { level: 9 });
  fs.writeFileSync(file, compressed);
}

for (const file of [
  FILE('agency.txt'),
  FILE('routes.txt'),
  FILE('trips.txt'),
  FILE('stops.txt'),
  FILE('stop_times.txt'),
  FILE('calendar.txt'),
  FILE('calendar_dates.txt'),
  BOUNDARY,
]) {
  if (!fs.existsSync(file)) throw new Error(`Missing required file: ${file}`);
}

console.log('UniBus Surrey service–trip–stop index builder');
console.log('This safely scans stop_times.txt twice instead of loading 5.4 GB into memory.');

const polygons = extractPolygons(JSON.parse(fs.readFileSync(BOUNDARY, 'utf8')));

console.log('\n1/8 Finding stops inside Surrey…');
const surreyStopIds = new Set();
let stopIndexes = null;
await scanCsv(FILE('stops.txt'), async (line, headers) => {
  if (!stopIndexes) {
    stopIndexes = [
      required(headers, 'stop_id', FILE('stops.txt')),
      required(headers, 'stop_lat', FILE('stops.txt')),
      required(headers, 'stop_lon', FILE('stops.txt')),
    ];
  }
  const [stopIdRaw, latRaw, lonRaw] = selectedCsv(line, stopIndexes);
  const stopId = clean(stopIdRaw);
  const lat = Number(latRaw);
  const lon = Number(lonRaw);
  if (stopId && Number.isFinite(lat) && Number.isFinite(lon) && pointInBoundary(lon, lat, polygons)) {
    surreyStopIds.add(stopId);
  }
});
console.log(`Surrey stops: ${surreyStopIds.size.toLocaleString()}`);

console.log('\n2/8 First stop_times scan: finding trips that touch Surrey…');
const relevantTripIds = new Set();
let pass1Indexes = null;
await scanCsv(FILE('stop_times.txt'), async (line, headers) => {
  if (!pass1Indexes) {
    pass1Indexes = [
      required(headers, 'trip_id', FILE('stop_times.txt')),
      required(headers, 'stop_id', FILE('stop_times.txt')),
    ];
  }
  const [tripIdRaw, stopIdRaw] = selectedCsv(line, pass1Indexes);
  if (surreyStopIds.has(clean(stopIdRaw))) relevantTripIds.add(clean(tripIdRaw));
});
console.log(`Relevant trips: ${relevantTripIds.size.toLocaleString()}`);

console.log('\n3/8 Loading trip metadata…');
const trips = new Map();
const routeIds = new Set();
const serviceIds = new Set();
let tripIndexes = null;
await scanCsv(FILE('trips.txt'), async (line, headers) => {
  if (!tripIndexes) {
    tripIndexes = {
      routeId: required(headers, 'route_id', FILE('trips.txt')),
      serviceId: required(headers, 'service_id', FILE('trips.txt')),
      tripId: required(headers, 'trip_id', FILE('trips.txt')),
      headsign: optional(headers, 'trip_headsign'),
      direction: optional(headers, 'direction_id'),
      block: optional(headers, 'block_id'),
      shape: optional(headers, 'shape_id'),
      wheelchair: optional(headers, 'wheelchair_accessible'),
      vehicleJourneyCode: optional(headers, 'vehicle_journey_code'),
    };
  }

  const f = csv(line);
  const tripId = clean(f[tripIndexes.tripId]);
  if (!relevantTripIds.has(tripId)) return;

  const routeId = clean(f[tripIndexes.routeId]);
  const serviceId = clean(f[tripIndexes.serviceId]);
  trips.set(tripId, {
    tripId,
    routeId,
    serviceId,
    headsign: tripIndexes.headsign === null ? null : textOrNull(f[tripIndexes.headsign]),
    directionId: tripIndexes.direction === null ? null : intOrNull(f[tripIndexes.direction]),
    blockId: tripIndexes.block === null ? null : textOrNull(f[tripIndexes.block]),
    shapeId: tripIndexes.shape === null ? null : textOrNull(f[tripIndexes.shape]),
    wheelchairAccessible: tripIndexes.wheelchair === null ? null : intOrNull(f[tripIndexes.wheelchair]),
    vehicleJourneyCode: tripIndexes.vehicleJourneyCode === null ? null : textOrNull(f[tripIndexes.vehicleJourneyCode]),
    stopTimes: [],
  });
  routeIds.add(routeId);
  serviceIds.add(serviceId);
});
console.log(`Trips loaded: ${trips.size.toLocaleString()}, routes: ${routeIds.size}, services: ${serviceIds.size}`);

console.log('\n4/8 Second stop_times scan: retaining complete ordered stop sequences…');
const referencedStopIds = new Set();
let pass2 = null;
let retainedStopTimes = 0;
let invalidTimes = 0;
await scanCsv(FILE('stop_times.txt'), async (line, headers) => {
  if (!pass2) {
    pass2 = {
      tripId: required(headers, 'trip_id', FILE('stop_times.txt')),
      arrival: required(headers, 'arrival_time', FILE('stop_times.txt')),
      departure: required(headers, 'departure_time', FILE('stop_times.txt')),
      stopId: required(headers, 'stop_id', FILE('stop_times.txt')),
      sequence: required(headers, 'stop_sequence', FILE('stop_times.txt')),
      stopHeadsign: optional(headers, 'stop_headsign'),
      pickup: optional(headers, 'pickup_type'),
      dropoff: optional(headers, 'drop_off_type'),
      shapeDistance: optional(headers, 'shape_dist_traveled'),
      timepoint: optional(headers, 'timepoint'),
    };
  }

  const f = csv(line);
  const trip = trips.get(clean(f[pass2.tripId]));
  if (!trip) return;

  const stopId = clean(f[pass2.stopId]);
  const arrivalSeconds = timeToSeconds(f[pass2.arrival]);
  const departureSeconds = timeToSeconds(f[pass2.departure]);
  if ((clean(f[pass2.arrival]) && arrivalSeconds === null) || (clean(f[pass2.departure]) && departureSeconds === null)) invalidTimes += 1;

  trip.stopTimes.push([
    stopId,
    intOrNull(f[pass2.sequence]),
    arrivalSeconds,
    departureSeconds,
    pass2.pickup === null ? null : intOrNull(f[pass2.pickup]),
    pass2.dropoff === null ? null : intOrNull(f[pass2.dropoff]),
    pass2.shapeDistance === null ? null : numOrNull(f[pass2.shapeDistance]),
    pass2.timepoint === null ? null : intOrNull(f[pass2.timepoint]),
    pass2.stopHeadsign === null ? null : textOrNull(f[pass2.stopHeadsign]),
  ]);
  referencedStopIds.add(stopId);
  retainedStopTimes += 1;
});
console.log(`Retained stop-time rows: ${retainedStopTimes.toLocaleString()}`);

console.log('\n5/8 Loading referenced stop details…');
const stops = {};
let stopDetailIndexes = null;
await scanCsv(FILE('stops.txt'), async (line, headers) => {
  if (!stopDetailIndexes) {
    stopDetailIndexes = {
      id: required(headers, 'stop_id', FILE('stops.txt')),
      code: optional(headers, 'stop_code'),
      name: required(headers, 'stop_name', FILE('stops.txt')),
      lat: required(headers, 'stop_lat', FILE('stops.txt')),
      lon: required(headers, 'stop_lon', FILE('stops.txt')),
      wheelchair: optional(headers, 'wheelchair_boarding'),
      locationType: optional(headers, 'location_type'),
      parent: optional(headers, 'parent_station'),
      platform: optional(headers, 'platform_code'),
    };
  }
  const f = csv(line);
  const stopId = clean(f[stopDetailIndexes.id]);
  if (!referencedStopIds.has(stopId)) return;
  stops[stopId] = {
    stopId,
    stopCode: stopDetailIndexes.code === null ? null : textOrNull(f[stopDetailIndexes.code]),
    stopName: textOrNull(f[stopDetailIndexes.name]),
    latitude: numOrNull(f[stopDetailIndexes.lat]),
    longitude: numOrNull(f[stopDetailIndexes.lon]),
    wheelchairBoarding: stopDetailIndexes.wheelchair === null ? null : intOrNull(f[stopDetailIndexes.wheelchair]),
    locationType: stopDetailIndexes.locationType === null ? null : intOrNull(f[stopDetailIndexes.locationType]),
    parentStation: stopDetailIndexes.parent === null ? null : textOrNull(f[stopDetailIndexes.parent]),
    platformCode: stopDetailIndexes.platform === null ? null : textOrNull(f[stopDetailIndexes.platform]),
    insideSurrey: surreyStopIds.has(stopId),
  };
});

console.log('\n6/8 Loading routes and agencies…');
const routes = {};
const agencyIds = new Set();
let routeIndexes = null;
await scanCsv(FILE('routes.txt'), async (line, headers) => {
  if (!routeIndexes) {
    routeIndexes = {
      id: required(headers, 'route_id', FILE('routes.txt')),
      agency: required(headers, 'agency_id', FILE('routes.txt')),
      short: optional(headers, 'route_short_name'),
      long: optional(headers, 'route_long_name'),
      type: optional(headers, 'route_type'),
    };
  }
  const f = csv(line);
  const routeId = clean(f[routeIndexes.id]);
  if (!routeIds.has(routeId)) return;
  const agencyId = clean(f[routeIndexes.agency]);
  routes[routeId] = {
    routeId,
    agencyId,
    shortName: routeIndexes.short === null ? null : textOrNull(f[routeIndexes.short]),
    longName: routeIndexes.long === null ? null : textOrNull(f[routeIndexes.long]),
    routeType: routeIndexes.type === null ? null : intOrNull(f[routeIndexes.type]),
  };
  agencyIds.add(agencyId);
});

const agencies = {};
let agencyIndexes = null;
await scanCsv(FILE('agency.txt'), async (line, headers) => {
  if (!agencyIndexes) {
    agencyIndexes = {
      id: required(headers, 'agency_id', FILE('agency.txt')),
      name: required(headers, 'agency_name', FILE('agency.txt')),
      url: optional(headers, 'agency_url'),
      timezone: optional(headers, 'agency_timezone'),
      lang: optional(headers, 'agency_lang'),
      phone: optional(headers, 'agency_phone'),
      noc: optional(headers, 'agency_noc'),
    };
  }
  const f = csv(line);
  const agencyId = clean(f[agencyIndexes.id]);
  if (!agencyIds.has(agencyId)) return;
  agencies[agencyId] = {
    agencyId,
    agencyName: textOrNull(f[agencyIndexes.name]),
    agencyUrl: agencyIndexes.url === null ? null : textOrNull(f[agencyIndexes.url]),
    agencyTimezone: agencyIndexes.timezone === null ? null : textOrNull(f[agencyIndexes.timezone]),
    agencyLang: agencyIndexes.lang === null ? null : textOrNull(f[agencyIndexes.lang]),
    agencyPhone: agencyIndexes.phone === null ? null : textOrNull(f[agencyIndexes.phone]),
    agencyNoc: agencyIndexes.noc === null ? null : textOrNull(f[agencyIndexes.noc]),
  };
});

console.log('\n7/8 Loading calendars…');
const services = {};
let calIndexes = null;
await scanCsv(FILE('calendar.txt'), async (line, headers) => {
  if (!calIndexes) {
    calIndexes = {
      id: required(headers, 'service_id', FILE('calendar.txt')),
      monday: required(headers, 'monday', FILE('calendar.txt')),
      tuesday: required(headers, 'tuesday', FILE('calendar.txt')),
      wednesday: required(headers, 'wednesday', FILE('calendar.txt')),
      thursday: required(headers, 'thursday', FILE('calendar.txt')),
      friday: required(headers, 'friday', FILE('calendar.txt')),
      saturday: required(headers, 'saturday', FILE('calendar.txt')),
      sunday: required(headers, 'sunday', FILE('calendar.txt')),
      start: required(headers, 'start_date', FILE('calendar.txt')),
      end: required(headers, 'end_date', FILE('calendar.txt')),
    };
  }
  const f = csv(line);
  const serviceId = clean(f[calIndexes.id]);
  if (!serviceIds.has(serviceId)) return;
  services[serviceId] = {
    serviceId,
    monday: intOrNull(f[calIndexes.monday]),
    tuesday: intOrNull(f[calIndexes.tuesday]),
    wednesday: intOrNull(f[calIndexes.wednesday]),
    thursday: intOrNull(f[calIndexes.thursday]),
    friday: intOrNull(f[calIndexes.friday]),
    saturday: intOrNull(f[calIndexes.saturday]),
    sunday: intOrNull(f[calIndexes.sunday]),
    startDate: textOrNull(f[calIndexes.start]),
    endDate: textOrNull(f[calIndexes.end]),
    exceptions: [],
  };
});

let exIndexes = null;
await scanCsv(FILE('calendar_dates.txt'), async (line, headers) => {
  if (!exIndexes) {
    exIndexes = {
      id: required(headers, 'service_id', FILE('calendar_dates.txt')),
      date: required(headers, 'date', FILE('calendar_dates.txt')),
      type: required(headers, 'exception_type', FILE('calendar_dates.txt')),
    };
  }
  const f = csv(line);
  const serviceId = clean(f[exIndexes.id]);
  if (!serviceIds.has(serviceId)) return;
  services[serviceId] ??= {
    serviceId,
    monday: null, tuesday: null, wednesday: null, thursday: null,
    friday: null, saturday: null, sunday: null,
    startDate: null, endDate: null, exceptions: [],
  };
  services[serviceId].exceptions.push([textOrNull(f[exIndexes.date]), intOrNull(f[exIndexes.type])]);
});

console.log('\n8/8 Validating and writing index…');
const validation = {
  tripsWithoutStops: [],
  missingStops: [],
  missingRoutes: [],
  missingServices: [],
  duplicateSequences: [],
};

const routeTrips = {};
const routeLookup = {};

for (const trip of trips.values()) {
  trip.stopTimes.sort((a, b) => (a[1] ?? Number.MAX_SAFE_INTEGER) - (b[1] ?? Number.MAX_SAFE_INTEGER));
  if (!trip.stopTimes.length) validation.tripsWithoutStops.push(trip.tripId);
  if (!routes[trip.routeId]) validation.missingRoutes.push([trip.tripId, trip.routeId]);
  if (!services[trip.serviceId]) validation.missingServices.push([trip.tripId, trip.serviceId]);

  const seenSeq = new Set();
  for (const tuple of trip.stopTimes) {
    if (!stops[tuple[0]]) validation.missingStops.push([trip.tripId, tuple[0]]);
    if (tuple[1] !== null && seenSeq.has(tuple[1])) validation.duplicateSequences.push([trip.tripId, tuple[1]]);
    if (tuple[1] !== null) seenSeq.add(tuple[1]);
  }

  routeTrips[trip.routeId] ??= [];
  routeTrips[trip.routeId].push(trip);
}

for (const [routeId, route] of Object.entries(routes)) {
  const key = clean(route.shortName).toUpperCase();
  if (!key) continue;
  routeLookup[key] ??= [];
  routeLookup[key].push(routeId);
}

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const tupleSchema = [
  'stopId', 'stopSequence', 'arrivalSeconds', 'departureSeconds',
  'pickupType', 'dropOffType', 'shapeDistanceTraveled', 'timepoint', 'stopHeadsign',
];

const payload = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  timezone: 'Europe/London',
  coverage: 'All GTFS trips with at least one stop inside Surrey; full trip stop sequences retained.',
  stopTimeTupleSchema: tupleSchema,
  agencies,
  routes,
  services,
  stops,
  routeTrips,
  routeLookup,
};

writeGzipJson(path.join(OUT_DIR, 'index.json.gz'), payload);

const stats = {
  surreyStops: surreyStopIds.size,
  referencedStops: Object.keys(stops).length,
  agencies: Object.keys(agencies).length,
  routes: Object.keys(routes).length,
  trips: trips.size,
  stopTimes: retainedStopTimes,
  services: Object.keys(services).length,
  invalidTimes,
};

fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify({
  schemaVersion: 1,
  generatedAt: payload.generatedAt,
  file: 'index.json.gz',
  stopTimeTupleSchema: tupleSchema,
  stats,
}, null, 2));

fs.writeFileSync(path.join(OUT_DIR, 'validation-report.json'), JSON.stringify({ stats, validation }, null, 2));

console.log('\nBuild complete.');
console.table(stats);
console.log(path.join(OUT_DIR, 'manifest.json'));
console.log('Next command: node scripts\\inspect-service-stop-index.mjs 1');
