import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const projectRoot = process.cwd();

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

const outputPath = path.join(
  projectRoot,
  "data",
  "derived",
  "destination-route-index.json",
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

    const nestedResult = findFile(
      path.join(
        directory,
        entry.name,
      ),
      targetFilename,
    );

    if (nestedResult) {
      return nestedResult;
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
  const input =
    fs.createReadStream(
      filePath,
      {
        encoding: "utf8",
      },
    );

  const reader =
    readline.createInterface({
      input,
      crlfDelay: Infinity,
    });

  let columns;
  let rowCount = 0;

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

    rowCount += 1;

    handleRow(
      values,
      columns,
    );

    if (
      rowCount % 1_000_000 ===
      0
    ) {
      console.log(
        `${label}: ${rowCount.toLocaleString()} rows processed`,
      );
    }
  }

  console.log(
    `${label}: ${rowCount.toLocaleString()} rows processed`,
  );
}

function cleanText(value) {
  return String(value ?? "")
    .replaceAll("_", " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normaliseName(value) {
  return cleanText(value)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function createPatternKey(
  trip,
) {
  return [
    trip.routeId,
    trip.directionId,
    trip.firstStopId,
    trip.lastStopId,
    normaliseName(
      trip.headsign,
    ),
  ].join("::");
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

  console.error("");
  console.error(
    "Run this command first:",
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
    "One or more GTFS files are missing.",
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

const routeCatalogue =
  JSON.parse(
    fs.readFileSync(
      routeCataloguePath,
      "utf8",
    ),
  );

const routesById =
  new Map(
    routeCatalogue.routes.map(
      (route) => [
        route.routeId,
        route,
      ],
    ),
  );

console.log(
  `Registered GTFS routes: ${routesById.size}`,
);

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
      !routesById.has(routeId)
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

        vehicleJourneyCode:
          getCell(
            values,
            columns,
            "vehicle_journey_code",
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
  `Matching trips retained: ${tripsById.size.toLocaleString()}`,
);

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

    const stopSequence =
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
        stopSequence,
      )
    ) {
      return;
    }

    if (
      stopSequence <
      trip.firstSequence
    ) {
      trip.firstSequence =
        stopSequence;

      trip.firstStopId =
        stopId;
    }

    if (
      stopSequence >
      trip.lastSequence
    ) {
      trip.lastSequence =
        stopSequence;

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
  `Endpoint stops required: ${requiredStopIds.size.toLocaleString()}`,
);

console.log("");
console.log(
  "Reading endpoint stop names…",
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
          cleanText(
            getCell(
              values,
              columns,
              "stop_name",
            ),
          ) || stopId,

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

console.log("");
console.log(
  "Building service patterns…",
);

const patternsByKey =
  new Map();

for (
  const trip
  of tripsById.values()
) {
  if (
    !trip.firstStopId ||
    !trip.lastStopId
  ) {
    continue;
  }

  const route =
    routesById.get(
      trip.routeId,
    );

  if (!route) {
    continue;
  }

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
    trip.firstStopId;

  const destinationName =
    destination?.stopName ??
    trip.lastStopId;

  const patternKey =
    createPatternKey(trip);

  const existing =
    patternsByKey.get(
      patternKey,
    );

  if (existing) {
    existing.tripCount += 1;
    continue;
  }

  patternsByKey.set(
    patternKey,
    {
      operatorRef:
        route.operatorRef,

      operatorName:
        route.operatorName,

      agencyId:
        route.agencyId,

      routeId:
        route.routeId,

      routeShortName:
        route.routeShortName,

      routeLongName:
        route.routeLongName,

      directionId:
        trip.directionId,

      headsign:
        cleanText(
          trip.headsign,
        ),

      origin: {
        stopId:
          trip.firstStopId,

        stopName:
          originName,

        latitude:
          origin?.latitude,

        longitude:
          origin?.longitude,
      },

      destination: {
        stopId:
          trip.lastStopId,

        stopName:
          destinationName,

        latitude:
          destination?.latitude,

        longitude:
          destination?.longitude,
      },

      tripCount: 1,
    },
  );
}

const patterns =
  Array.from(
    patternsByKey.values(),
  ).sort(
    (first, second) => {
      const operatorComparison =
        first.operatorName.localeCompare(
          second.operatorName,
        );

      if (
        operatorComparison !== 0
      ) {
        return operatorComparison;
      }

      const routeComparison =
        first.routeShortName.localeCompare(
          second.routeShortName,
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

      const destinationComparison =
        first.destination.stopName.localeCompare(
          second.destination.stopName,
        );

      if (
        destinationComparison !== 0
      ) {
        return destinationComparison;
      }

      return first.origin.stopName.localeCompare(
        second.origin.stopName,
      );
    },
  );

console.log(
  `Service patterns created: ${patterns.length.toLocaleString()}`,
);

console.log("");
console.log(
  "Building destination aliases…",
);

const destinationsByKey =
  new Map();

for (const pattern of patterns) {
  const aliases = new Set([
    pattern.destination.stopName,
    pattern.headsign,
  ]);

  for (const alias of aliases) {
    const destinationLabel =
      cleanText(alias);

    const normalisedDestination =
      normaliseName(alias);

    if (!normalisedDestination) {
      continue;
    }

    const key = [
      pattern.operatorRef,
      pattern.routeShortName,
      normalisedDestination,
    ].join("::");

    const existing =
      destinationsByKey.get(key);

    const match = {
      routeId:
        pattern.routeId,

      directionId:
        pattern.directionId,

      headsign:
        pattern.headsign,

      originName:
        pattern.origin.stopName,

      destinationName:
        pattern.destination.stopName,

      tripCount:
        pattern.tripCount,
    };

    if (existing) {
      existing.matches.push(
        match,
      );

      continue;
    }

    destinationsByKey.set(
      key,
      {
        key,

        operatorRef:
          pattern.operatorRef,

        operatorName:
          pattern.operatorName,

        routeShortName:
          pattern.routeShortName,

        destinationLabel,

        normalisedDestination,

        matches: [match],
      },
    );
  }
}

const destinations =
  Array.from(
    destinationsByKey.values(),
  )
    .map((destination) => {
      const uniqueRouteIds =
        Array.from(
          new Set(
            destination.matches.map(
              (match) =>
                match.routeId,
            ),
          ),
        ).sort();

      return {
        ...destination,
        routeIds:
          uniqueRouteIds,

        matchCount:
          destination.matches.length,
      };
    })
    .sort(
      (first, second) => {
        const operatorComparison =
          first.operatorName.localeCompare(
            second.operatorName,
          );

        if (
          operatorComparison !== 0
        ) {
          return operatorComparison;
        }

        const routeComparison =
          first.routeShortName.localeCompare(
            second.routeShortName,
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

        return first.destinationLabel.localeCompare(
          second.destinationLabel,
        );
      },
    );

const output = {
  generatedAt:
    new Date().toISOString(),

  sourceFiles: {
    routeCatalogue:
      path.relative(
        projectRoot,
        routeCataloguePath,
      ),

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
    registeredRouteCount:
      routesById.size,

    retainedTripCount:
      tripsById.size,

    endpointStopCount:
      stopsById.size,

    servicePatternCount:
      patterns.length,

    destinationEntryCount:
      destinations.length,
  },

  patterns,
  destinations,
};

fs.mkdirSync(
  path.dirname(outputPath),
  {
    recursive: true,
  },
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
  `Destination entries: ${destinations.length.toLocaleString()}`,
);

console.log(
  `Index written to: ${path.relative(
    projectRoot,
    outputPath,
  )}`,
);