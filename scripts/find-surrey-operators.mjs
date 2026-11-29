import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const gtfsRoot = path.resolve("data/gtfs");
const outputPath = path.resolve(
  "data/derived/surrey-operators.json",
);

/**
 * Broad development boundary.
 * This will later be replaced by Surrey's official polygon.
 */
const SURREY_BOUNDS = {
  minLatitude: 51.05,
  maxLatitude: 51.52,
  minLongitude: -0.95,
  maxLongitude: 0.05,
};

function findFile(rootDirectory, targetName) {
  const pendingDirectories = [rootDirectory];

  while (pendingDirectories.length > 0) {
    const currentDirectory = pendingDirectories.pop();

    if (!currentDirectory) {
      continue;
    }

    const entries = fs.readdirSync(currentDirectory, {
      withFileTypes: true,
    });

    for (const entry of entries) {
      const entryPath = path.join(
        currentDirectory,
        entry.name,
      );

      if (entry.isDirectory()) {
        pendingDirectories.push(entryPath);
        continue;
      }

      if (
        entry.isFile() &&
        entry.name.toLowerCase() ===
          targetName.toLowerCase()
      ) {
        return entryPath;
      }
    }
  }

  return null;
}

/**
 * Parses one conventional GTFS CSV row, including quoted commas
 * and escaped double quotes.
 */
function parseCsvLine(line) {
  const values = [];
  let currentValue = "";
  let insideQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];

    if (character === '"') {
      if (
        insideQuotes &&
        line[index + 1] === '"'
      ) {
        currentValue += '"';
        index += 1;
      } else {
        insideQuotes = !insideQuotes;
      }

      continue;
    }

    if (character === "," && !insideQuotes) {
      values.push(currentValue);
      currentValue = "";
      continue;
    }

    currentValue += character;
  }

  values.push(currentValue);

  return values;
}

async function readCsv(filePath, handleRow) {
  const input = fs.createReadStream(filePath, {
    encoding: "utf8",
  });

  const lines = readline.createInterface({
    input,
    crlfDelay: Infinity,
  });

  let headers;

  for await (let line of lines) {
    if (!headers) {
      line = line.replace(/^\uFEFF/, "");
      headers = parseCsvLine(line);
      continue;
    }

    if (!line.trim()) {
      continue;
    }

    const values = parseCsvLine(line);
    const row = {};

    headers.forEach((header, index) => {
      row[header] = values[index] ?? "";
    });

    await handleRow(row);
  }
}

function isInsideSurrey(latitude, longitude) {
  return (
    latitude >= SURREY_BOUNDS.minLatitude &&
    latitude <= SURREY_BOUNDS.maxLatitude &&
    longitude >= SURREY_BOUNDS.minLongitude &&
    longitude <= SURREY_BOUNDS.maxLongitude
  );
}

const requiredFiles = {
  agency: findFile(gtfsRoot, "agency.txt"),
  routes: findFile(gtfsRoot, "routes.txt"),
  trips: findFile(gtfsRoot, "trips.txt"),
  stops: findFile(gtfsRoot, "stops.txt"),
  stopTimes: findFile(gtfsRoot, "stop_times.txt"),
};

for (const [fileType, filePath] of Object.entries(
  requiredFiles,
)) {
  if (!filePath) {
    throw new Error(
      `Unable to find ${fileType} GTFS file under ${gtfsRoot}`,
    );
  }
}

console.log("Reading agencies...");

const agenciesById = new Map();

await readCsv(requiredFiles.agency, (row) => {
  const agencyId = row.agency_id?.trim();

  if (!agencyId) {
    return;
  }

  agenciesById.set(agencyId, {
    agencyId,
    agencyName:
      row.agency_name?.trim() || agencyId,
    agencyUrl: row.agency_url?.trim() || null,
  });
});

console.log("Finding stops inside Surrey...");

const surreyStopIds = new Set();

await readCsv(requiredFiles.stops, (row) => {
  const stopId = row.stop_id?.trim();
  const latitude = Number(row.stop_lat);
  const longitude = Number(row.stop_lon);

  if (
    !stopId ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    return;
  }

  if (isInsideSurrey(latitude, longitude)) {
    surreyStopIds.add(stopId);
  }
});

console.log(
  `Found ${surreyStopIds.size} stops inside the development boundary.`,
);

console.log("Finding trips serving Surrey stops...");

const surreyTripIds = new Set();

await readCsv(requiredFiles.stopTimes, (row) => {
  if (surreyStopIds.has(row.stop_id?.trim())) {
    const tripId = row.trip_id?.trim();

    if (tripId) {
      surreyTripIds.add(tripId);
    }
  }
});

console.log(
  `Found ${surreyTripIds.size} trips serving those stops.`,
);

console.log("Finding routes used by those trips...");

const surreyRouteIds = new Set();

await readCsv(requiredFiles.trips, (row) => {
  if (surreyTripIds.has(row.trip_id?.trim())) {
    const routeId = row.route_id?.trim();

    if (routeId) {
      surreyRouteIds.add(routeId);
    }
  }
});

console.log(
  `Found ${surreyRouteIds.size} timetable routes.`,
);

console.log("Finding agencies responsible for those routes...");

const operatorsByAgencyId = new Map();

await readCsv(requiredFiles.routes, (row) => {
  const routeId = row.route_id?.trim();

  if (!routeId || !surreyRouteIds.has(routeId)) {
    return;
  }

  const agencyId =
    row.agency_id?.trim() || "UNKNOWN";

  const agency = agenciesById.get(agencyId);

  let operator = operatorsByAgencyId.get(agencyId);

  if (!operator) {
    operator = {
      agencyId,
      agencyName:
        agency?.agencyName ?? agencyId,
      agencyUrl:
        agency?.agencyUrl ?? null,
      routes: new Set(),
    };

    operatorsByAgencyId.set(
      agencyId,
      operator,
    );
  }

  const routeLabel =
    row.route_short_name?.trim() ||
    row.route_long_name?.trim() ||
    routeId;

  operator.routes.add(routeLabel);
});

const operators = Array.from(
  operatorsByAgencyId.values(),
)
  .map((operator) => ({
    agencyId: operator.agencyId,
    agencyName: operator.agencyName,
    agencyUrl: operator.agencyUrl,
    routeCount: operator.routes.size,
    routes: Array.from(operator.routes).sort(
      (first, second) =>
        first.localeCompare(second, undefined, {
          numeric: true,
        }),
    ),
  }))
  .sort((first, second) =>
    first.agencyName.localeCompare(
      second.agencyName,
    ),
  );

const result = {
  generatedAt: new Date().toISOString(),
  bounds: SURREY_BOUNDS,
  summary: {
    agencyRecords: agenciesById.size,
    surreyStops: surreyStopIds.size,
    surreyTrips: surreyTripIds.size,
    surreyRoutes: surreyRouteIds.size,
    surreyAgencies: operators.length,
  },
  operators,
};

fs.mkdirSync(path.dirname(outputPath), {
  recursive: true,
});

fs.writeFileSync(
  outputPath,
  `${JSON.stringify(result, null, 2)}\n`,
  "utf8",
);

console.log("");
console.log("Surrey timetable analysis complete:");
console.log(result.summary);
console.log(`Output: ${outputPath}`);