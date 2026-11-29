import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const projectRoot =
  process.cwd();

const operatorRef = (
  process.argv[2] ?? "SCSO"
)
  .trim()
  .toUpperCase();

const routeShortName = (
  process.argv[3] ?? "1"
).trim();

const destinationIndexPath =
  path.join(
    projectRoot,
    "data",
    "derived",
    "destination-route-index.json",
  );

const gtfsRoot =
  path.join(
    projectRoot,
    "data",
    "gtfs",
  );

const outputPath =
  path.join(
    projectRoot,
    "data",
    "derived",
    `shape-index-${safeFilenamePart(
      operatorRef,
    )}-${safeFilenamePart(
      routeShortName,
    )}.json`,
  );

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

function cleanText(
  value,
) {
  return String(value ?? "")
    .replaceAll("_", " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normaliseText(
  value,
) {
  return cleanText(value)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(
      /[^a-z0-9]+/g,
      " ",
    )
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

function findFile(
  directory,
  targetFilename,
) {
  if (
    !fs.existsSync(directory)
  ) {
    return undefined;
  }

  const entries =
    fs.readdirSync(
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
    if (
      !entry.isDirectory()
    ) {
      continue;
    }

    const nestedResult =
      findFile(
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

function parseCsvLine(
  line,
) {
  const values = [];

  let field = "";
  let insideQuotes = false;

  for (
    let index = 0;
    index < line.length;
    index += 1
  ) {
    const character =
      line[index];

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

  if (
    index === undefined
  ) {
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

if (
  !fs.existsSync(
    destinationIndexPath,
  )
) {
  console.error(
    "Destination index not found:",
  );

  console.error(
    destinationIndexPath,
  );

  console.error("");
  console.error(
    "Run this command first:",
  );

  console.error(
    "node scripts/build-destination-route-index.mjs",
  );

  process.exit(1);
}

const tripsPath =
  findFile(
    gtfsRoot,
    "trips.txt",
  );

const shapesPath =
  findFile(
    gtfsRoot,
    "shapes.txt",
  );

if (
  !tripsPath ||
  !shapesPath
) {
  console.error(
    "Required GTFS files are missing.",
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

const destinationIndex =
  JSON.parse(
    fs.readFileSync(
      destinationIndexPath,
      "utf8",
    ),
  );

const selectedDestinations =
  destinationIndex.destinations
    .filter(
      (destination) =>
        destination.operatorRef ===
          operatorRef &&
        destination.routeShortName ===
          routeShortName,
    );

if (
  selectedDestinations.length ===
  0
) {
  console.error(
    `No destination entries found for ${operatorRef} route ${routeShortName}.`,
  );

  process.exit(1);
}

console.log(
  `Operator: ${operatorRef}`,
);

console.log(
  `Public route: ${routeShortName}`,
);

console.log(
  `Destination entries: ${selectedDestinations.length}`,
);

const destinationKeysByTripPattern =
  new Map();

const shapeIdsByDestination =
  new Map();

for (
  const destination
  of selectedDestinations
) {
  shapeIdsByDestination.set(
    destination.key,
    new Set(),
  );

  for (
    const match
    of destination.matches
  ) {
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

const requiredShapeIds =
  new Set();

let matchingTripCount = 0;

console.log("");
console.log(
  "Reading trips and resolving shape IDs…",
);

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

    const directionId =
      getCell(
        values,
        columns,
        "direction_id",
      );

    const headsign =
      getCell(
        values,
        columns,
        "trip_headsign",
      );

    const patternKey =
      createTripPatternKey({
        routeId,
        directionId,
        headsign,
      });

    const destinationKeys =
      destinationKeysByTripPattern
        .get(patternKey);

    if (
      !destinationKeys
    ) {
      return;
    }

    const shapeId =
      getCell(
        values,
        columns,
        "shape_id",
      );

    if (!shapeId) {
      return;
    }

    matchingTripCount += 1;

    requiredShapeIds.add(
      shapeId,
    );

    for (
      const destinationKey
      of destinationKeys
    ) {
      shapeIdsByDestination
        .get(destinationKey)
        ?.add(shapeId);
    }
  },
);

console.log("");
console.log(
  `Matching trips: ${matchingTripCount.toLocaleString()}`,
);

console.log(
  `Required shapes: ${requiredShapeIds.size.toLocaleString()}`,
);

if (
  requiredShapeIds.size === 0
) {
  console.error(
    "No matching shape IDs were found.",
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
  "Streaming the national shapes file…",
);

console.log(
  "This file is about 3.1 GB, so this step may take several minutes.",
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

  if (
    points.length === 0
  ) {
    emptyShapeCount += 1;
  }

  totalPointCount +=
    points.length;

  shapes[shapeId] = {
    shapeId,

    pointCount:
      points.length,

    points:
      points.map(
        (point) => [
          point.latitude,
          point.longitude,
        ],
      ),
  };
}

const destinations =
  selectedDestinations.map(
    (destination) => {
      const shapeIds =
        Array.from(
          shapeIdsByDestination.get(
            destination.key,
          ) ?? [],
        ).sort();

      return {
        key:
          destination.key,

        operatorRef:
          destination.operatorRef,

        operatorName:
          destination.operatorName,

        routeShortName:
          destination.routeShortName,

        destinationLabel:
          destination.destinationLabel,

        normalisedDestination:
          destination.normalisedDestination,

        routeIds:
          destination.routeIds,

        shapeIds,

        shapeCount:
          shapeIds.length,
      };
    },
  );

const output = {
  generatedAt:
    new Date().toISOString(),

  operatorRef,
  routeShortName,

  sourceFiles: {
    destinationIndex:
      path.relative(
        projectRoot,
        destinationIndexPath,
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

  summary: {
    destinationEntryCount:
      destinations.length,

    matchingTripCount,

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
    null,
    2,
  )}\n`,
  "utf8",
);

console.log("");
console.log(
  `Geometry shapes written: ${requiredShapeIds.size}`,
);

console.log(
  `Geometry points written: ${totalPointCount.toLocaleString()}`,
);

console.log(
  `Empty shapes: ${emptyShapeCount}`,
);

console.log(
  `Output: ${path.relative(
    projectRoot,
    outputPath,
  )}`,
);