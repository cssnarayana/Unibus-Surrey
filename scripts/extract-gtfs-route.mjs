import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const args = process.argv.slice(2);

function arg(name, fallback = "") {
  const index = args.indexOf(name);
  if (index === -1 || index + 1 >= args.length) return fallback;
  return args[index + 1];
}

const root = process.cwd();
const gtfsRoot = arg("--gtfs");
const targetRoute = arg("--route", "34");

if (!gtfsRoot) {
  throw new Error("Missing --gtfs path");
}

function findFile(startDir, fileName) {
  const entries = fs.readdirSync(startDir, { withFileTypes: true });

  for (const entry of entries) {
    const full = path.join(startDir, entry.name);

    if (entry.isFile() && entry.name.toLowerCase() === fileName.toLowerCase()) {
      return full;
    }

    if (entry.isDirectory()) {
      const found = findFile(full, fileName);
      if (found) return found;
    }
  }

  return null;
}

function parseCsvLine(line) {
  const values = [];
  let current = "";
  let quoted = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      values.push(current);
      current = "";
    } else {
      current += char;
    }
  }

  values.push(current);
  return values;
}

async function readCsv(filePath) {
  const text = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/).filter(Boolean);

  if (lines.length === 0) return [];

  const headers = parseCsvLine(lines[0]);

  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    const row = {};

    headers.forEach((header, index) => {
      row[header] = values[index] ?? "";
    });

    return row;
  });
}

async function streamCsv(filePath, onRow) {
  const stream = fs.createReadStream(filePath, "utf8");
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  let headers = null;
  let first = true;

  for await (const rawLine of rl) {
    const line = first ? rawLine.replace(/^\uFEFF/, "") : rawLine;
    first = false;

    if (!line.trim()) continue;

    if (!headers) {
      headers = parseCsvLine(line);
      continue;
    }

    const values = parseCsvLine(line);
    const row = {};

    headers.forEach((header, index) => {
      row[header] = values[index] ?? "";
    });

    await onRow(row);
  }
}

function insideSurreySeed(lat, lon) {
  return lat >= 51.05 && lat <= 51.45 && lon >= -0.9 && lon <= -0.05;
}

function slug(value) {
  return String(value || "unknown")
    .toLowerCase()
    .replace(/&apos;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const routesPath = findFile(gtfsRoot, "routes.txt");
const tripsPath = findFile(gtfsRoot, "trips.txt");
const stopTimesPath = findFile(gtfsRoot, "stop_times.txt");
const stopsPath = findFile(gtfsRoot, "stops.txt");

for (const required of [
  ["routes.txt", routesPath],
  ["trips.txt", tripsPath],
  ["stop_times.txt", stopTimesPath],
  ["stops.txt", stopsPath],
]) {
  if (!required[1]) {
    throw new Error(`Missing ${required[0]} inside ${gtfsRoot}`);
  }
}

console.log("");
console.log(`Extracting GTFS route ${targetRoute}`);
console.log(`GTFS folder: ${gtfsRoot}`);
console.log("");

const routes = await readCsv(routesPath);
const candidateRoutes = routes.filter((route) => {
  return (
    String(route.route_short_name || "").trim().toLowerCase() ===
      targetRoute.toLowerCase() ||
    String(route.route_long_name || "").trim().toLowerCase() ===
      targetRoute.toLowerCase()
  );
});

if (candidateRoutes.length === 0) {
  throw new Error(`No GTFS route found for route_short_name=${targetRoute}`);
}

const candidateRouteIds = new Set(candidateRoutes.map((route) => route.route_id));

const trips = await readCsv(tripsPath);
const candidateTrips = trips.filter((trip) => candidateRouteIds.has(trip.route_id));

if (candidateTrips.length === 0) {
  throw new Error(`No trips found for route ${targetRoute}`);
}

const candidateTripIds = new Set(candidateTrips.map((trip) => trip.trip_id));
const tripById = new Map(candidateTrips.map((trip) => [trip.trip_id, trip]));
const stopTimesByTrip = new Map();

console.log(`Candidate route IDs: ${candidateRouteIds.size}`);
console.log(`Candidate trips: ${candidateTrips.length}`);
console.log("Scanning stop_times.txt...");

await streamCsv(stopTimesPath, (row) => {
  if (!candidateTripIds.has(row.trip_id)) return;

  if (!stopTimesByTrip.has(row.trip_id)) {
    stopTimesByTrip.set(row.trip_id, []);
  }

  stopTimesByTrip.get(row.trip_id).push({
    tripId: row.trip_id,
    arrivalTime: row.arrival_time,
    departureTime: row.departure_time,
    stopId: row.stop_id,
    sequence: Number(row.stop_sequence),
    pickupType: row.pickup_type,
    dropOffType: row.drop_off_type,
  });
});

for (const times of stopTimesByTrip.values()) {
  times.sort((a, b) => a.sequence - b.sequence);
}

console.log(`Trips with stop times: ${stopTimesByTrip.size}`);

const stops = await readCsv(stopsPath);
const stopById = new Map(stops.map((stop) => [stop.stop_id, stop]));

const routeScores = new Map();

for (const [tripId, times] of stopTimesByTrip.entries()) {
  const trip = tripById.get(tripId);
  if (!trip) continue;

  const score = routeScores.get(trip.route_id) ?? {
    routeId: trip.route_id,
    tripCount: 0,
    surreyStopHits: 0,
    stopCountTotal: 0,
    headsigns: new Set(),
  };

  score.tripCount += 1;

  if (trip.trip_headsign) {
    score.headsigns.add(trip.trip_headsign);
  }

  for (const time of times) {
    const stop = stopById.get(time.stopId);
    if (!stop) continue;

    const lat = Number(stop.stop_lat);
    const lon = Number(stop.stop_lon);

    score.stopCountTotal += 1;

    if (Number.isFinite(lat) && Number.isFinite(lon) && insideSurreySeed(lat, lon)) {
      score.surreyStopHits += 1;
    }
  }

  routeScores.set(trip.route_id, score);
}

const bestScore = [...routeScores.values()].sort((a, b) => {
  if (b.surreyStopHits !== a.surreyStopHits) {
    return b.surreyStopHits - a.surreyStopHits;
  }

  return b.tripCount - a.tripCount;
})[0];

if (!bestScore || bestScore.surreyStopHits === 0) {
  throw new Error("Could not identify a Surrey Route 34 from candidate GTFS routes");
}

const selectedRouteId = bestScore.routeId;
const selectedTrips = candidateTrips.filter((trip) => trip.route_id === selectedRouteId);

console.log(`Selected GTFS route_id: ${selectedRouteId}`);
console.log(`Surrey stop hits: ${bestScore.surreyStopHits}`);
console.log(`Headsigns: ${[...bestScore.headsigns].join(" | ")}`);

const grouped = new Map();

for (const trip of selectedTrips) {
  const times = stopTimesByTrip.get(trip.trip_id);
  if (!times || times.length === 0) continue;

  const key = `${trip.direction_id || "unknown"}-${trip.trip_headsign || "unknown"}`;

  const existing = grouped.get(key);

  if (!existing || times.length > existing.times.length) {
    grouped.set(key, {
      key,
      trip,
      times,
    });
  }
}

const chosenDirections = [...grouped.values()]
  .sort((a, b) => b.times.length - a.times.length)
  .slice(0, 4);

const directions = chosenDirections.map((direction, index) => {
  const stopsForDirection = direction.times
    .map((time) => {
      const stop = stopById.get(time.stopId);

      if (!stop) return null;

      const lat = Number(stop.stop_lat);
      const lon = Number(stop.stop_lon);

      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

      return {
        sequence: time.sequence,
        atcoCode: stop.stop_id,
        naptanCode: stop.stop_code || null,
        name: stop.stop_name,
        lat,
        lon,
        arrivalTime: time.arrivalTime || null,
        departureTime: time.departureTime || null,
      };
    })
    .filter(Boolean);

  return {
    id: slug(`${targetRoute}-${direction.trip.direction_id}-${direction.trip.trip_headsign || index + 1}`),
    directionId: direction.trip.direction_id || null,
    name: direction.trip.trip_headsign || `Route ${targetRoute} direction ${index + 1}`,
    representativeTripId: direction.trip.trip_id,
    stopCount: stopsForDirection.length,
    stops: stopsForDirection,
  };
});

const unionStops = new Map();

for (const direction of directions) {
  for (const stop of direction.stops) {
    if (!unionStops.has(stop.atcoCode)) {
      unionStops.set(stop.atcoCode, {
        atcoCode: stop.atcoCode,
        naptanCode: stop.naptanCode,
        name: stop.name,
        lat: stop.lat,
        lon: stop.lon,
      });
    }
  }
}

const indexPath = path.join(root, "public", "data", "routes", "surrey-routes-index.json");
const routeIndex = JSON.parse(
  fs.readFileSync(indexPath, "utf8").replace(/^\uFEFF/, ""),
);
const routeMeta = routeIndex.routes.find((route) => route.route === targetRoute);

const generatedDir = path.join(root, "public", "data", "routes", "generated");
fs.mkdirSync(generatedDir, { recursive: true });

const geoJsonPath = `/data/routes/generated/route-${targetRoute}.geojson`;

const routeJson = {
  schemaVersion: 1,
  route: targetRoute,
  nightRoute: routeMeta?.nightRoute ?? null,
  operator: routeMeta?.operator ?? "Stagecoach South",
  area: routeMeta?.area ?? "Surrey",
  status: routeMeta?.status ?? "planned",
  dataStatus: "gtfs-stop-extracted",
  priority: routeMeta?.priority ?? 999,
  notes: routeMeta?.notes ?? `Route ${targetRoute} extracted from BODS GTFS South East timetable data.`,
  sources: {
    timetable: "BODS GTFS South East timetable feed",
    liveVehicles: "BODS live vehicle feed discovered",
    stops: "GTFS stops.txt / stop_times.txt",
    mapLine: geoJsonPath,
  },
  gtfs: {
    routeId: selectedRouteId,
    candidateRouteCount: candidateRoutes.length,
    selectedTripCount: selectedTrips.length,
    extractedDirectionCount: directions.length,
  },
  directions,
  stops: [...unionStops.values()],
  map: {
    type: "generated-from-gtfs-stop-sequence",
    geoJsonPath,
  },
  updatedAt: new Date().toISOString(),
};

fs.writeFileSync(
  path.join(generatedDir, `route-${targetRoute}.json`),
  `${JSON.stringify(routeJson, null, 2)}\n`,
  "utf8",
);

const features = [];

for (const direction of directions) {
  features.push({
    type: "Feature",
    properties: {
      route: targetRoute,
      direction: direction.name,
      kind: "line",
    },
    geometry: {
      type: "LineString",
      coordinates: direction.stops.map((stop) => [stop.lon, stop.lat]),
    },
  });

  for (const stop of direction.stops) {
    features.push({
      type: "Feature",
      properties: {
        route: targetRoute,
        direction: direction.name,
        kind: "stop",
        name: stop.name,
        atcoCode: stop.atcoCode,
        sequence: stop.sequence,
      },
      geometry: {
        type: "Point",
        coordinates: [stop.lon, stop.lat],
      },
    });
  }
}

const geoJson = {
  type: "FeatureCollection",
  name: `Route ${targetRoute} generated from GTFS stop sequence`,
  features,
};

fs.writeFileSync(
  path.join(generatedDir, `route-${targetRoute}.geojson`),
  `${JSON.stringify(geoJson, null, 2)}\n`,
  "utf8",
);

fs.writeFileSync(
  path.join(generatedDir, `route-${targetRoute}-stop-summary.json`),
  `${JSON.stringify(
    {
      route: targetRoute,
      generatedAt: new Date().toISOString(),
      routeId: selectedRouteId,
      directions: directions.map((direction) => ({
        id: direction.id,
        name: direction.name,
        stopCount: direction.stopCount,
        firstStop: direction.stops[0]?.name ?? null,
        lastStop: direction.stops[direction.stops.length - 1]?.name ?? null,
      })),
      uniqueStopCount: unionStops.size,
    },
    null,
    2,
  )}\n`,
  "utf8",
);

console.log("");
console.log(`Route ${targetRoute} extracted successfully.`);
console.log(`Directions: ${directions.length}`);
console.log(`Unique stops: ${unionStops.size}`);
console.log(`Saved: public/data/routes/generated/route-${targetRoute}.json`);
console.log(`Saved: public/data/routes/generated/route-${targetRoute}.geojson`);
console.log(`Saved: public/data/routes/generated/route-${targetRoute}-stop-summary.json`);
console.log("");

