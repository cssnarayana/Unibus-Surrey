import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const projectRoot = process.cwd();

const operatorRef = (
  process.argv[2] ?? "SCSO"
)
  .trim()
  .toUpperCase();

const routeShortName = (
  process.argv[3] ?? "1"
).trim();

const routeCataloguePath = path.join(
  projectRoot,
  "data",
  "derived",
  "route-catalogue.json",
);

const gtfsRoot = path.join(
  projectRoot,
  "data",
  "gtfs",
);

const outputDirectory = path.join(
  projectRoot,
  "data",
  "derived",
);

function findFile(
  directory,
  targetFilename,
) {
  if (!fs.existsSync(directory)) {
    return undefined;
  }

  const entries = fs.readdirSync(
    directory,
    {
      withFileTypes: true,
    },
  );

  for (const entry of entries) {
    if (
      entry.isFile() &&
      entry.name.toLowerCase() ===
        targetFilename.toLowerCase()
    ) {
      return path.join(
        directory,
        entry.name,
      );
    }
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const result = findFile(
      path.join(
        directory,
        entry.name,
      ),
      targetFilename,
    );

    if (result) {
      return result;
    }
  }

  return undefined;
}

function parseCsvLine(line) {
  const values = [];

  let field = "";
  let insideQuotes = false;

  for (
    let index = 0;
    index < line.length;
    index += 1
  ) {
    const character = line[index];

    if (character === '"') {
      if (
        insideQuotes &&
        line[index + 1] === '"'
      ) {
        field += '"';
        index += 1;
      } else {
        insideQuotes =
          !insideQuotes;
      }

      continue;
    }

    if (
      character === "," &&
      !insideQuotes
    ) {
      values.push(field);
      field = "";
      continue;
    }

    field += character;
  }

  values.push(field);

  return values;
}

function createColumnLookup(
  headers,
) {
  return Object.fromEntries(
    headers.map(
      (header, index) => [
        header.trim(),
        index,
      ],
    ),
  );
}

function getCell(
  values,
  columns,
  columnName,
) {
  const index =
    columns[columnName];

  if (index === undefined) {
    return "";
  }

  return String(
    values[index] ?? "",
  ).trim();
}

async function streamCsv(
  filePath,
  label,
  handleRow,
) {
  const stream =
    fs.createReadStream(
      filePath,
      {
        encoding: "utf8",
      },
    );

  const reader =
    readline.createInterface({
      input: stream,
      crlfDelay: Infinity,
    });

  let columns;
  let dataRowCount = 0;

  for await (
    const originalLine of reader
  ) {
    const line =
      originalLine.replace(
        /^\uFEFF/,
        "",
      );

    if (!line.trim()) {
      continue;
    }

    const values =
      parseCsvLine(line);

    if (!columns) {
      columns =
        createColumnLookup(
          values,
        );

      continue;
    }

    dataRowCount += 1;

    await handleRow(
      values,
      columns,
    );

    if (
      dataRowCount %
        1_000_000 ===
      0
    ) {
      console.log(
        `${label}: ${dataRowCount.toLocaleString()} rows processed`,
      );
    }
  }

  console.log(
    `${label}: ${dataRowCount.toLocaleString()} rows processed`,
  );
}

function safeFilenamePart(
  value,
) {
  return value
    .toLowerCase()
    .replace(
      /[^a-z0-9]+/g,
      "-",
    )
    .replace(
      /^-+|-+$/g,
      "",
    );
}

if (
  !fs.existsSync(
    routeCataloguePath,
  )
) {
  console.error(
    "Route catalogue not found:",
  );

  console.error(
    routeCataloguePath,
  );

  console.error(
    "\nRun this first:",
  );

  console.error(
    "node scripts/build-route-catalogue.mjs",
  );

  process.exit(1);
}

const tripsPath = findFile(
  gtfsRoot,
  "trips.txt",
);

const stopTimesPath = findFile(
  gtfsRoot,
  "stop_times.txt",
);

const stopsPath = findFile(
  gtfsRoot,
  "stops.txt",
);

if (
  !tripsPath ||
  !stopTimesPath ||
  !stopsPath
) {
  console.error(
    "One or more GTFS files could not be found.",
  );

  console.error(
    `trips.txt: ${
      tripsPath ?? "missing"
    }`,
  );

  console.error(
    `stop_times.txt: ${
      stopTimesPath ??
      "missing"
    }`,
  );

  console.error(
    `stops.txt: ${
      stopsPath ?? "missing"
    }`,
  );

  process.exit(1);
}

const catalogue = JSON.parse(
  fs.readFileSync(
    routeCataloguePath,
    "utf8",
  ),
);

const matchingRoutes =
  catalogue.routes.filter(
    (route) =>
      route.operatorRef ===
        operatorRef &&
      route.routeShortName
        .toLowerCase() ===
        routeShortName.toLowerCase(),
  );

if (
  matchingRoutes.length === 0
) {
  console.error(
    `No routes found for ${operatorRef} route ${routeShortName}.`,
  );

  process.exit(1);
}

const matchingRouteIds =
  new Set(
    matchingRoutes.map(
      (route) =>
        route.routeId,
    ),
  );

console.log(
  `Operator: ${operatorRef}`,
);

console.log(
  `Public route: ${routeShortName}`,
);

console.log(
  `GTFS route IDs: ${matchingRouteIds.size}`,
);

for (
  const route
  of matchingRoutes
) {
  console.log(
    `  ${route.routeId}`,
  );
}

console.log("");
console.log(
  "Reading matching trips…",
);

const tripsById =
  new Map();

await streamCsv(
  tripsPath,
  "trips.txt",
  (values, columns) => {
    const routeId = getCell(
      values,
      columns,
      "route_id",
    );

    if (
      !matchingRouteIds.has(
        routeId,
      )
    ) {
      return;
    }

    const tripId = getCell(
      values,
      columns,
      "trip_id",
    );

    if (!tripId) {
      return;
    }

    tripsById.set(
      tripId,
      {
        tripId,
        routeId,

        serviceId:
          getCell(
            values,
            columns,
            "service_id",
          ),

        headsign:
          getCell(
            values,
            columns,
            "trip_headsign",
          ),

        directionId:
          getCell(
            values,
            columns,
            "direction_id",
          ),

        shapeId:
          getCell(
            values,
            columns,
            "shape_id",
          ),

        firstSequence:
          Number.POSITIVE_INFINITY,

        firstStopId: "",

        lastSequence:
          Number.NEGATIVE_INFINITY,

        lastStopId: "",
      },
    );
  },
);

console.log(
  `Matching trips found: ${tripsById.size}`,
);

if (tripsById.size === 0) {
  console.error(
    "No matching trips were found.",
  );

  process.exit(1);
}

console.log("");
console.log(
  "Reading stop sequences…",
);

await streamCsv(
  stopTimesPath,
  "stop_times.txt",
  (values, columns) => {
    const tripId = getCell(
      values,
      columns,
      "trip_id",
    );

    const trip =
      tripsById.get(tripId);

    if (!trip) {
      return;
    }

    const stopId = getCell(
      values,
      columns,
      "stop_id",
    );

    const sequence =
      Number.parseInt(
        getCell(
          values,
          columns,
          "stop_sequence",
        ),
        10,
      );

    if (
      !stopId ||
      !Number.isFinite(
        sequence,
      )
    ) {
      return;
    }

    if (
      sequence <
      trip.firstSequence
    ) {
      trip.firstSequence =
        sequence;

      trip.firstStopId =
        stopId;
    }

    if (
      sequence >
      trip.lastSequence
    ) {
      trip.lastSequence =
        sequence;

      trip.lastStopId =
        stopId;
    }
  },
);

const requiredStopIds =
  new Set();

for (
  const trip
  of tripsById.values()
) {
  if (trip.firstStopId) {
    requiredStopIds.add(
      trip.firstStopId,
    );
  }

  if (trip.lastStopId) {
    requiredStopIds.add(
      trip.lastStopId,
    );
  }
}

console.log("");
console.log(
  `Endpoint stops required: ${requiredStopIds.size}`,
);

console.log(
  "Reading stop names…",
);

const stopsById =
  new Map();

await streamCsv(
  stopsPath,
  "stops.txt",
  (values, columns) => {
    const stopId = getCell(
      values,
      columns,
      "stop_id",
    );

    if (
      !requiredStopIds.has(
        stopId,
      )
    ) {
      return;
    }

    const latitude =
      Number.parseFloat(
        getCell(
          values,
          columns,
          "stop_lat",
        ),
      );

    const longitude =
      Number.parseFloat(
        getCell(
          values,
          columns,
          "stop_lon",
        ),
      );

    stopsById.set(
      stopId,
      {
        stopId,

        stopName:
          getCell(
            values,
            columns,
            "stop_name",
          ) ||
          stopId,

        latitude:
          Number.isFinite(
            latitude,
          )
            ? latitude
            : undefined,

        longitude:
          Number.isFinite(
            longitude,
          )
            ? longitude
            : undefined,
      },
    );
  },
);

const patternsByKey =
  new Map();

for (
  const trip
  of tripsById.values()
) {
  const origin =
    stopsById.get(
      trip.firstStopId,
    );

  const destination =
    stopsById.get(
      trip.lastStopId,
    );

  const originName =
    origin?.stopName ??
    trip.firstStopId ??
    "Unknown origin";

  const destinationName =
    destination?.stopName ??
    trip.lastStopId ??
    "Unknown destination";

  const key = [
    trip.routeId,
    trip.directionId,
    trip.headsign,
    trip.shapeId,
    trip.firstStopId,
    trip.lastStopId,
  ].join("::");

  const existing =
    patternsByKey.get(key);

  if (existing) {
    existing.tripCount += 1;

    existing.serviceIds.add(
      trip.serviceId,
    );

    continue;
  }

  patternsByKey.set(
    key,
    {
      routeId:
        trip.routeId,

      directionId:
        trip.directionId ||
        "blank",

      headsign:
        trip.headsign ||
        "Not supplied",

      shapeId:
        trip.shapeId ||
        "Not supplied",

      origin,

      destination,

      originName,
      destinationName,

      tripCount: 1,

      exampleTripId:
        trip.tripId,

      serviceIds:
        new Set([
          trip.serviceId,
        ]),
    },
  );
}

const patterns =
  Array.from(
    patternsByKey.values(),
  )
    .map((pattern) => ({
      routeId:
        pattern.routeId,

      directionId:
        pattern.directionId,

      headsign:
        pattern.headsign,

      shapeId:
        pattern.shapeId,

      origin:
        pattern.origin ?? {
          stopName:
            pattern.originName,
        },

      destination:
        pattern.destination ?? {
          stopName:
            pattern.destinationName,
        },

      tripCount:
        pattern.tripCount,

      exampleTripId:
        pattern.exampleTripId,

      serviceIds:
        Array.from(
          pattern.serviceIds,
        )
          .filter(Boolean)
          .sort(),
    }))
    .sort(
      (first, second) => {
        const routeComparison =
          first.routeId.localeCompare(
            second.routeId,
            undefined,
            {
              numeric: true,
            },
          );

        if (
          routeComparison !== 0
        ) {
          return routeComparison;
        }

        const originComparison =
          first.origin.stopName
            .localeCompare(
              second.origin.stopName,
            );

        if (
          originComparison !== 0
        ) {
          return originComparison;
        }

        return first.destination
          .stopName
          .localeCompare(
            second.destination
              .stopName,
          );
      },
    );

console.log("");
console.log(
  `Resolved patterns: ${patterns.length}`,
);

console.log("");

for (const pattern of patterns) {
  console.log(
    [
      `Route ID ${pattern.routeId}`,
      `direction ${pattern.directionId}`,
      `${pattern.origin.stopName} → ${pattern.destination.stopName}`,
      `headsign: ${pattern.headsign}`,
      `shape: ${pattern.shapeId}`,
      `trips: ${pattern.tripCount}`,
    ].join(" | "),
  );
}

const output = {
  generatedAt:
    new Date().toISOString(),

  operatorRef,
  routeShortName,

  sourceFiles: {
    trips:
      path.relative(
        projectRoot,
        tripsPath,
      ),

    stopTimes:
      path.relative(
        projectRoot,
        stopTimesPath,
      ),

    stops:
      path.relative(
        projectRoot,
        stopsPath,
      ),
  },

  summary: {
    gtfsRouteCount:
      matchingRouteIds.size,

    matchingTripCount:
      tripsById.size,

    patternCount:
      patterns.length,
  },

  routes:
    matchingRoutes,

  patterns,
};

fs.mkdirSync(
  outputDirectory,
  {
    recursive: true,
  },
);

const outputPath = path.join(
  outputDirectory,
  `service-patterns-${safeFilenamePart(
    operatorRef,
  )}-${safeFilenamePart(
    routeShortName,
  )}.json`,
);

fs.writeFileSync(
  outputPath,
  `${JSON.stringify(
    output,
    null,
    2,
  )}\n`,
  "utf8",
);

console.log("");
console.log(
  `Results written to: ${path.relative(
    projectRoot,
    outputPath,
  )}`,
);