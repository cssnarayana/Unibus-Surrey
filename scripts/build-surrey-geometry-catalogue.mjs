import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const projectRoot = process.cwd();

const boundaryPath = path.join(
  projectRoot,
  "data",
  "reference",
  "surrey-boundary.json",
);

const routeCataloguePath = path.join(
  projectRoot,
  "data",
  "derived",
  "route-catalogue.json",
);

const destinationIndexPath = path.join(
  projectRoot,
  "data",
  "derived",
  "destination-route-index.json",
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
  "surrey-route-geometry.json",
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
  progressInterval,
  handleRow,
) {
  const input = fs.createReadStream(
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
      rowCount %
        progressInterval ===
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

function normaliseText(value) {
  return cleanText(value)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function createTripPatternKey({
  routeId,
  directionId,
  headsign,
}) {
  return [
    cleanText(routeId),
    cleanText(directionId),
    normaliseText(headsign),
  ].join("::");
}

function extractPolygons(value) {
  if (!value) {
    return [];
  }

  if (
    value.type ===
    "FeatureCollection"
  ) {
    return value.features.flatMap(
      (feature) =>
        extractPolygons(feature),
    );
  }

  if (value.type === "Feature") {
    return extractPolygons(
      value.geometry,
    );
  }

  if (
    value.type ===
    "GeometryCollection"
  ) {
    return value.geometries.flatMap(
      (geometry) =>
        extractPolygons(geometry),
    );
  }

  if (value.type === "Polygon") {
    return [
      value.coordinates,
    ];
  }

  if (
    value.type ===
    "MultiPolygon"
  ) {
    return value.coordinates;
  }

  return [];
}

function pointInRing(
  longitude,
  latitude,
  ring,
) {
  let inside = false;

  for (
    let index = 0,
      previousIndex =
        ring.length - 1;
    index < ring.length;
    previousIndex = index,
      index += 1
  ) {
    const [
      currentLongitude,
      currentLatitude,
    ] = ring[index];

    const [
      previousLongitude,
      previousLatitude,
    ] = ring[
      previousIndex
    ];

    const crossesLatitude =
      currentLatitude >
        latitude !==
      previousLatitude >
        latitude;

    if (!crossesLatitude) {
      continue;
    }

    const longitudeAtLatitude =
      (
        (
          previousLongitude -
          currentLongitude
        ) *
        (
          latitude -
          currentLatitude
        )
      ) /
        (
          previousLatitude -
          currentLatitude
        ) +
      currentLongitude;

    if (
      longitude <
      longitudeAtLatitude
    ) {
      inside = !inside;
    }
  }

  return inside;
}

function pointInPolygon(
  longitude,
  latitude,
  polygon,
) {
  if (
    polygon.length === 0 ||
    !pointInRing(
      longitude,
      latitude,
      polygon[0],
    )
  ) {
    return false;
  }

  for (
    let ringIndex = 1;
    ringIndex <
    polygon.length;
    ringIndex += 1
  ) {
    if (
      pointInRing(
        longitude,
        latitude,
        polygon[
          ringIndex
        ],
      )
    ) {
      return false;
    }
  }

  return true;
}

function createBoundaryTester(
  boundaryData,
) {
  const polygons =
    extractPolygons(
      boundaryData,
    );

  if (polygons.length === 0) {
    throw new Error(
      "No Polygon or MultiPolygon geometry was found in the Surrey boundary file.",
    );
  }

  const allCoordinates =
    polygons.flatMap(
      (polygon) =>
        polygon.flat(),
    );

  const longitudes =
    allCoordinates.map(
      (coordinate) =>
        coordinate[0],
    );

  const latitudes =
    allCoordinates.map(
      (coordinate) =>
        coordinate[1],
    );

  const bounds = {
    minLongitude:
      Math.min(
        ...longitudes,
      ),

    maxLongitude:
      Math.max(
        ...longitudes,
      ),

    minLatitude:
      Math.min(
        ...latitudes,
      ),

    maxLatitude:
      Math.max(
        ...latitudes,
      ),
  };

  return {
    bounds,

    contains(
      latitude,
      longitude,
    ) {
      if (
        longitude <
          bounds.minLongitude ||
        longitude >
          bounds.maxLongitude ||
        latitude <
          bounds.minLatitude ||
        latitude >
          bounds.maxLatitude
      ) {
        return false;
      }

      return polygons.some(
        (polygon) =>
          pointInPolygon(
            longitude,
            latitude,
            polygon,
          ),
      );
    },
  };
}

function roundCoordinate(value) {
  return Number(
    value.toFixed(6),
  );
}

for (const requiredPath of [
  boundaryPath,
  routeCataloguePath,
  destinationIndexPath,
]) {
  if (
    !fs.existsSync(
      requiredPath,
    )
  ) {
    console.error(
      `Required file not found: ${requiredPath}`,
    );

    process.exit(1);
  }
}

const stopsPath = findFile(
  gtfsRoot,
  "stops.txt",
);

const stopTimesPath =
  findFile(
    gtfsRoot,
    "stop_times.txt",
  );

const tripsPath = findFile(
  gtfsRoot,
  "trips.txt",
);

const shapesPath = findFile(
  gtfsRoot,
  "shapes.txt",
);

if (
  !stopsPath ||
  !stopTimesPath ||
  !tripsPath ||
  !shapesPath
) {
  console.error(
    "One or more GTFS files are missing.",
  );

  console.error(
    `stops.txt: ${
      stopsPath ?? "missing"
    }`,
  );

  console.error(
    `stop_times.txt: ${
      stopTimesPath ??
      "missing"
    }`,
  );

  console.error(
    `trips.txt: ${
      tripsPath ?? "missing"
    }`,
  );

  console.error(
    `shapes.txt: ${
      shapesPath ?? "missing"
    }`,
  );

  process.exit(1);
}

const boundaryData =
  JSON.parse(
    fs.readFileSync(
      boundaryPath,
      "utf8",
    ),
  );

const boundary =
  createBoundaryTester(
    boundaryData,
  );

const routeCatalogue =
  JSON.parse(
    fs.readFileSync(
      routeCataloguePath,
      "utf8",
    ),
  );

const destinationIndex =
  JSON.parse(
    fs.readFileSync(
      destinationIndexPath,
      "utf8",
    ),
  );

const registeredRouteIds =
  new Set(
    routeCatalogue.routes.map(
      (route) =>
        cleanText(
          route.routeId,
        ),
    ),
  );

console.log(
  `Registered route IDs: ${registeredRouteIds.size.toLocaleString()}`,
);

console.log(
  `Destination aliases: ${destinationIndex.destinations.length.toLocaleString()}`,
);

const destinationEntriesByKey =
  new Map();

const destinationKeysByTripPattern =
  new Map();

for (
  const destination
  of destinationIndex.destinations
) {
  destinationEntriesByKey.set(
    destination.key,
    destination,
  );

  for (
    const match
    of destination.matches
  ) {
    if (
      !registeredRouteIds.has(
        cleanText(
          match.routeId,
        ),
      )
    ) {
      continue;
    }

    const patternKey =
      createTripPatternKey({
        routeId:
          match.routeId,

        directionId:
          match.directionId,

        headsign:
          match.headsign,
      });

    const destinationKeys =
      destinationKeysByTripPattern
        .get(patternKey) ??
      new Set();

    destinationKeys.add(
      destination.key,
    );

    destinationKeysByTripPattern.set(
      patternKey,
      destinationKeys,
    );
  }
}

console.log("");
console.log(
  "Reading candidate registered trips…",
);

const candidateTripsById =
  new Map();

await streamCsv(
  tripsPath,
  "trips.txt",
  1_000_000,
  (values, columns) => {
    const routeId =
      getCell(
        values,
        columns,
        "route_id",
      );

    if (
      !registeredRouteIds.has(
        routeId,
      )
    ) {
      return;
    }

    const patternKey =
      createTripPatternKey({
        routeId,

        directionId:
          getCell(
            values,
            columns,
            "direction_id",
          ),

        headsign:
          getCell(
            values,
            columns,
            "trip_headsign",
          ),
      });

    const destinationKeys =
      destinationKeysByTripPattern
        .get(patternKey);

    if (
      !destinationKeys
    ) {
      return;
    }

    const tripId =
      getCell(
        values,
        columns,
        "trip_id",
      );

    const shapeId =
      getCell(
        values,
        columns,
        "shape_id",
      );

    if (
      !tripId ||
      !shapeId
    ) {
      return;
    }

    candidateTripsById.set(
      tripId,
      {
        routeId,
        shapeId,
        destinationKeys,
        servesSurrey: false,
      },
    );
  },
);

console.log(
  `Candidate timetable trips retained: ${candidateTripsById.size.toLocaleString()}`,
);

console.log("");
console.log(
  "Reading stops inside the official Surrey boundary…",
);

const surreyStopIds =
  new Set();

await streamCsv(
  stopsPath,
  "stops.txt",
  500_000,
  (values, columns) => {
    const stopId =
      getCell(
        values,
        columns,
        "stop_id",
      );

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

    if (
      !stopId ||
      !Number.isFinite(
        latitude,
      ) ||
      !Number.isFinite(
        longitude,
      )
    ) {
      return;
    }

    if (
      boundary.contains(
        latitude,
        longitude,
      )
    ) {
      surreyStopIds.add(
        stopId,
      );
    }
  },
);

console.log(
  `Stops inside Surrey: ${surreyStopIds.size.toLocaleString()}`,
);

console.log("");
console.log(
  "Finding registered trips that call at a Surrey stop…",
);

await streamCsv(
  stopTimesPath,
  "stop_times.txt",
  1_000_000,
  (values, columns) => {
    const stopId =
      getCell(
        values,
        columns,
        "stop_id",
      );

    if (
      !surreyStopIds.has(
        stopId,
      )
    ) {
      return;
    }

    const tripId =
      getCell(
        values,
        columns,
        "trip_id",
      );

    const trip =
      candidateTripsById.get(
        tripId,
      );

    if (trip) {
      trip.servesSurrey =
        true;
    }
  },
);

const requiredShapeIds =
  new Set();

const shapeIdsByDestinationKey =
  new Map();

let surreyTripCount = 0;

for (
  const trip
  of candidateTripsById.values()
) {
  if (
    !trip.servesSurrey
  ) {
    continue;
  }

  surreyTripCount += 1;

  requiredShapeIds.add(
    trip.shapeId,
  );

  for (
    const destinationKey
    of trip.destinationKeys
  ) {
    const shapeIds =
      shapeIdsByDestinationKey
        .get(destinationKey) ??
      new Set();

    shapeIds.add(
      trip.shapeId,
    );

    shapeIdsByDestinationKey.set(
      destinationKey,
      shapeIds,
    );
  }
}

console.log("");
console.log(
  `Registered trips serving Surrey: ${surreyTripCount.toLocaleString()}`,
);

console.log(
  `Required timetable shapes: ${requiredShapeIds.size.toLocaleString()}`,
);

if (
  requiredShapeIds.size ===
  0
) {
  console.error(
    "No required Surrey timetable shapes were found.",
  );

  process.exit(1);
}

const pointsByShapeId =
  new Map();

for (
  const shapeId
  of requiredShapeIds
) {
  pointsByShapeId.set(
    shapeId,
    [],
  );
}

console.log("");
console.log(
  "Streaming the 3.1 GB national shapes file once…",
);

await streamCsv(
  shapesPath,
  "shapes.txt",
  5_000_000,
  (values, columns) => {
    const shapeId =
      getCell(
        values,
        columns,
        "shape_id",
      );

    if (
      !requiredShapeIds.has(
        shapeId,
      )
    ) {
      return;
    }

    const latitude =
      Number.parseFloat(
        getCell(
          values,
          columns,
          "shape_pt_lat",
        ),
      );

    const longitude =
      Number.parseFloat(
        getCell(
          values,
          columns,
          "shape_pt_lon",
        ),
      );

    const sequence =
      Number.parseInt(
        getCell(
          values,
          columns,
          "shape_pt_sequence",
        ),
        10,
      );

    if (
      !Number.isFinite(
        latitude,
      ) ||
      !Number.isFinite(
        longitude,
      ) ||
      !Number.isFinite(
        sequence,
      )
    ) {
      return;
    }

    pointsByShapeId
      .get(shapeId)
      ?.push({
        sequence,
        latitude,
        longitude,
      });
  },
);

const shapes = {};

let totalPointCount = 0;
let emptyShapeCount = 0;

for (
  const [
    shapeId,
    points,
  ] of pointsByShapeId
) {
  points.sort(
    (first, second) =>
      first.sequence -
      second.sequence,
  );

  const coordinates =
    points.map(
      (point) => [
        roundCoordinate(
          point.latitude,
        ),

        roundCoordinate(
          point.longitude,
        ),
      ],
    );

  if (
    coordinates.length === 0
  ) {
    emptyShapeCount += 1;
  }

  totalPointCount +=
    coordinates.length;

  shapes[shapeId] = {
    shapeId,

    pointCount:
      coordinates.length,

    points:
      coordinates,
  };
}

const destinations = [];

for (
  const [
    destinationKey,
    shapeIdsSet,
  ] of shapeIdsByDestinationKey
) {
  const source =
    destinationEntriesByKey.get(
      destinationKey,
    );

  if (!source) {
    continue;
  }

  const shapeIds =
    Array.from(
      shapeIdsSet,
    )
      .filter(
        (shapeId) =>
          shapes[
            shapeId
          ]?.pointCount >
          0,
      )
      .sort();

  if (
    shapeIds.length === 0
  ) {
    continue;
  }

  destinations.push({
    key:
      source.key,

    operatorRef:
      source.operatorRef,

    operatorName:
      source.operatorName,

    routeShortName:
      source.routeShortName,

    destinationLabel:
      source.destinationLabel,

    normalisedDestination:
      source.normalisedDestination,

    routeIds:
      source.routeIds,

    shapeIds,

    shapeCount:
      shapeIds.length,
  });
}

destinations.sort(
  (first, second) => {
    const operatorComparison =
      first.operatorName.localeCompare(
        second.operatorName,
      );

    if (
      operatorComparison !==
      0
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
      routeComparison !==
      0
    ) {
      return routeComparison;
    }

    return first.destinationLabel.localeCompare(
      second.destinationLabel,
    );
  },
);

const routeKeys =
  new Set(
    destinations.map(
      (destination) =>
        [
          destination.operatorRef,
          destination.routeShortName,
        ].join("::"),
    ),
  );

const operatorRefs =
  new Set(
    destinations.map(
      (destination) =>
        destination.operatorRef,
    ),
  );

const output = {
  generatedAt:
    new Date().toISOString(),

  coverage:
    "Registered bus timetable trips with at least one GTFS stop inside the official Surrey boundary.",

  sourceFiles: {
    boundary:
      path.relative(
        projectRoot,
        boundaryPath,
      ),

    routeCatalogue:
      path.relative(
        projectRoot,
        routeCataloguePath,
      ),

    destinationIndex:
      path.relative(
        projectRoot,
        destinationIndexPath,
      ),

    stops:
      path.relative(
        projectRoot,
        stopsPath,
      ),

    stopTimes:
      path.relative(
        projectRoot,
        stopTimesPath,
      ),

    trips:
      path.relative(
        projectRoot,
        tripsPath,
      ),

    shapes:
      path.relative(
        projectRoot,
        shapesPath,
      ),
  },

  boundaryBounds:
    boundary.bounds,

  summary: {
    registeredRouteCount:
      registeredRouteIds.size,

    candidateTripCount:
      candidateTripsById.size,

    surreyStopCount:
      surreyStopIds.size,

    surreyTripCount,

    operatorCount:
      operatorRefs.size,

    routeCount:
      routeKeys.size,

    destinationEntryCount:
      destinations.length,

    shapeCount:
      requiredShapeIds.size,

    totalPointCount,

    emptyShapeCount,
  },

  destinations,
  shapes,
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
  )}\n`,
  "utf8",
);

const outputSizeBytes =
  fs.statSync(
    outputPath,
  ).size;

console.log("");
console.log("Surrey geometry catalogue complete");
console.log(
  `Operators: ${operatorRefs.size.toLocaleString()}`,
);
console.log(
  `Public routes: ${routeKeys.size.toLocaleString()}`,
);
console.log(
  `Destination aliases: ${destinations.length.toLocaleString()}`,
);
console.log(
  `Shapes: ${requiredShapeIds.size.toLocaleString()}`,
);
console.log(
  `Geometry points: ${totalPointCount.toLocaleString()}`,
);
console.log(
  `Empty shapes: ${emptyShapeCount.toLocaleString()}`,
);
console.log(
  `Output size: ${(
    outputSizeBytes /
    1024 /
    1024
  ).toFixed(1)} MB`,
);
console.log(
  `Output: ${path.relative(
    projectRoot,
    outputPath,
  )}`,
);