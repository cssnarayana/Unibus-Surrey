import crypto from "node:crypto";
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

const geometryCataloguePath = path.join(
  projectRoot,
  "data",
  "derived",
  "surrey-route-geometry.json",
);

const geometryBackupPath = path.join(
  projectRoot,
  "data",
  "derived",
  "surrey-route-geometry.before-stop-sequences.json",
);

const gtfsRoot = path.join(
  projectRoot,
  "data",
  "gtfs",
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
      "No Polygon or MultiPolygon was found in the Surrey boundary file.",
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

function removeConsecutiveDuplicatePoints(
  points,
) {
  const result = [];

  for (const point of points) {
    const previous =
      result[
        result.length - 1
      ];

    if (
      previous &&
      previous[0] === point[0] &&
      previous[1] === point[1]
    ) {
      continue;
    }

    result.push(point);
  }

  return result;
}

function createStopSequenceShapeId(
  routeId,
  stopIds,
) {
  const digest =
    crypto
      .createHash("sha1")
      .update(
        `${routeId}|${stopIds.join("|")}`,
      )
      .digest("hex")
      .slice(0, 20);

  return `stopseq-${digest}`;
}

for (const requiredPath of [
  boundaryPath,
  routeCataloguePath,
  destinationIndexPath,
  geometryCataloguePath,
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

if (
  !stopsPath ||
  !stopTimesPath ||
  !tripsPath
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

const existingCatalogue =
  JSON.parse(
    fs.readFileSync(
      geometryCataloguePath,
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

console.log(
  `Registered route IDs: ${registeredRouteIds.size.toLocaleString()}`,
);

console.log(
  `Existing timetable shapes: ${Object.keys(existingCatalogue.shapes).length.toLocaleString()}`,
);

console.log("");
console.log(
  "Reading registered trips that do not provide GTFS shape_id…",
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

    const shapeId =
      getCell(
        values,
        columns,
        "shape_id",
      );

    if (shapeId) {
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

    if (!tripId) {
      return;
    }

    candidateTripsById.set(
      tripId,
      {
        routeId,
        destinationKeys,
        servesSurrey: false,
        stopSequence: [],
      },
    );
  },
);

console.log(
  `Trips requiring stop-sequence fallback: ${candidateTripsById.size.toLocaleString()}`,
);

console.log("");
console.log(
  "Reading all stop coordinates and identifying Surrey stops…",
);

const stopCoordinatesById =
  new Map();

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

    stopCoordinatesById.set(
      stopId,
      [
        roundCoordinate(
          latitude,
        ),

        roundCoordinate(
          longitude,
        ),
      ],
    );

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
  `Stops with coordinates: ${stopCoordinatesById.size.toLocaleString()}`,
);

console.log(
  `Stops inside Surrey: ${surreyStopIds.size.toLocaleString()}`,
);

console.log("");
console.log(
  "Reading stop sequences for fallback trips…",
);

await streamCsv(
  stopTimesPath,
  "stop_times.txt",
  1_000_000,
  (values, columns) => {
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

    if (!trip) {
      return;
    }

    const stopId =
      getCell(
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

    trip.stopSequence.push({
      sequence,
      stopId,
    });

    if (
      surreyStopIds.has(
        stopId,
      )
    ) {
      trip.servesSurrey =
        true;
    }
  },
);

const shapes = {
  ...existingCatalogue.shapes,
};

for (
  const shape
  of Object.values(shapes)
) {
  shape.source =
    shape.source ??
    "gtfs_shape";
}

const destinationsByKey =
  new Map();

for (
  const destination
  of existingCatalogue.destinations
) {
  destinationsByKey.set(
    destination.key,
    {
      ...destination,

      shapeIds:
        new Set(
          destination.shapeIds,
        ),
    },
  );
}

let fallbackSurreyTripCount = 0;
let fallbackTripMissingCoordinatesCount = 0;

const fallbackShapeIds =
  new Set();

for (
  const trip
  of candidateTripsById.values()
) {
  if (
    !trip.servesSurrey
  ) {
    continue;
  }

  fallbackSurreyTripCount += 1;

  trip.stopSequence.sort(
    (first, second) =>
      first.sequence -
      second.sequence,
  );

  const stopIds =
    trip.stopSequence.map(
      (entry) =>
        entry.stopId,
    );

  const points =
    removeConsecutiveDuplicatePoints(
      stopIds
        .map(
          (stopId) =>
            stopCoordinatesById.get(
              stopId,
            ),
        )
        .filter(Boolean),
    );

  if (
    points.length < 2
  ) {
    fallbackTripMissingCoordinatesCount +=
      1;

    continue;
  }

  const shapeId =
    createStopSequenceShapeId(
      trip.routeId,
      stopIds,
    );

  fallbackShapeIds.add(
    shapeId,
  );

  if (!shapes[shapeId]) {
    shapes[shapeId] = {
      shapeId,
      source:
        "stop_sequence",

      pointCount:
        points.length,

      points,
    };
  }

  for (
    const destinationKey
    of trip.destinationKeys
  ) {
    const source =
      destinationEntriesByKey.get(
        destinationKey,
      );

    if (!source) {
      continue;
    }

    const destination =
      destinationsByKey.get(
        destinationKey,
      ) ?? {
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

        shapeIds:
          new Set(),
      };

    destination.shapeIds.add(
      shapeId,
    );

    destinationsByKey.set(
      destinationKey,
      destination,
    );
  }
}

const destinations =
  Array.from(
    destinationsByKey.values(),
  )
    .map(
      (destination) => {
        const shapeIds =
          Array.from(
            destination.shapeIds,
          )
            .filter(
              (shapeId) =>
                shapes[
                  shapeId
                ]?.pointCount >
                0,
            )
            .sort();

        const geometrySources =
          Array.from(
            new Set(
              shapeIds.map(
                (shapeId) =>
                  shapes[
                    shapeId
                  ].source,
              ),
            ),
          ).sort();

        return {
          ...destination,

          shapeIds,
          shapeCount:
            shapeIds.length,

          geometrySources,
        };
      },
    )
    .filter(
      (destination) =>
        destination.shapeCount >
        0,
    );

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

const shapeValues =
  Object.values(shapes);

const gtfsShapeCount =
  shapeValues.filter(
    (shape) =>
      shape.source ===
      "gtfs_shape",
  ).length;

const stopSequenceShapeCount =
  shapeValues.filter(
    (shape) =>
      shape.source ===
      "stop_sequence",
  ).length;

const gtfsShapePointCount =
  shapeValues
    .filter(
      (shape) =>
        shape.source ===
        "gtfs_shape",
    )
    .reduce(
      (total, shape) =>
        total +
        shape.pointCount,
      0,
    );

const stopSequencePointCount =
  shapeValues
    .filter(
      (shape) =>
        shape.source ===
        "stop_sequence",
    )
    .reduce(
      (total, shape) =>
        total +
        shape.pointCount,
      0,
    );

const operatorRefs =
  new Set(
    destinations.map(
      (destination) =>
        destination.operatorRef,
    ),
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

const output = {
  ...existingCatalogue,

  generatedAt:
    new Date().toISOString(),

  coverage:
    "Registered bus timetable trips with at least one GTFS stop inside the official Surrey boundary. Exact GTFS shapes are used when supplied; otherwise an approximate line is constructed by joining the trip's scheduled stops.",

  geometryQuality: {
    gtfs_shape:
      "Detailed timetable geometry supplied by GTFS shapes.txt.",

    stop_sequence:
      "Approximation connecting scheduled GTFS stops with straight segments; it does not follow the road centreline.",
  },

  summary: {
    ...existingCatalogue.summary,

    candidateTripCount:
      (
        existingCatalogue.summary
          .candidateTripCount ??
        0
      ) +
      candidateTripsById.size,

    fallbackCandidateTripCount:
      candidateTripsById.size,

    surreyTripCount:
      (
        existingCatalogue.summary
          .surreyTripCount ??
        0
      ) +
      fallbackSurreyTripCount,

    gtfsShapeTripCount:
      existingCatalogue.summary
        .surreyTripCount ??
      0,

    stopSequenceTripCount:
      fallbackSurreyTripCount,

    fallbackTripMissingCoordinatesCount,

    operatorCount:
      operatorRefs.size,

    routeCount:
      routeKeys.size,

    destinationEntryCount:
      destinations.length,

    shapeCount:
      shapeValues.length,

    gtfsShapeCount,

    stopSequenceShapeCount,

    totalPointCount:
      gtfsShapePointCount +
      stopSequencePointCount,

    gtfsShapePointCount,

    stopSequencePointCount,
  },

  destinations,
  shapes,
};

const temporaryPath =
  `${geometryCataloguePath}.tmp`;

fs.writeFileSync(
  temporaryPath,
  `${JSON.stringify(
    output,
  )}\n`,
  "utf8",
);

fs.copyFileSync(
  geometryCataloguePath,
  geometryBackupPath,
);

fs.rmSync(
  geometryCataloguePath,
);

fs.renameSync(
  temporaryPath,
  geometryCataloguePath,
);

const outputSizeBytes =
  fs.statSync(
    geometryCataloguePath,
  ).size;

console.log("");
console.log(
  "Stop-sequence geometry augmentation complete",
);

console.log(
  `Fallback Surrey trips: ${fallbackSurreyTripCount.toLocaleString()}`,
);

console.log(
  `Fallback trips missing coordinates: ${fallbackTripMissingCoordinatesCount.toLocaleString()}`,
);

console.log(
  `Operators covered: ${operatorRefs.size.toLocaleString()}`,
);

console.log(
  `Public routes covered: ${routeKeys.size.toLocaleString()}`,
);

console.log(
  `Destination aliases covered: ${destinations.length.toLocaleString()}`,
);

console.log(
  `Detailed GTFS shapes: ${gtfsShapeCount.toLocaleString()}`,
);

console.log(
  `Stop-sequence shapes: ${stopSequenceShapeCount.toLocaleString()}`,
);

console.log(
  `Total geometry points: ${(
    gtfsShapePointCount +
    stopSequencePointCount
  ).toLocaleString()}`,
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
    geometryCataloguePath,
  )}`,
);

console.log(
  `Backup: ${path.relative(
    projectRoot,
    geometryBackupPath,
  )}`,
);