import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { DatabaseSync } from "node:sqlite";

const projectRoot = process.cwd();

const gtfsRoot = path.join(
  projectRoot,
  "data",
  "gtfs",
);

const derivedRoot = path.join(
  projectRoot,
  "data",
  "derived",
);

const routeCataloguePath = path.join(
  derivedRoot,
  "route-catalogue.json",
);

const outputPath = path.join(
  derivedRoot,
  "surrey-gtfs.sqlite",
);

const temporaryOutputPath =
  `${outputPath}.building`;

const REQUIRED_GTFS_FILES = [
  "agency.txt",
  "routes.txt",
  "trips.txt",
  "stops.txt",
  "stop_times.txt",
  "calendar.txt",
  "calendar_dates.txt",
];

const OPTIONAL_GTFS_FILES = [
  "shapes.txt",
];

function cleanText(value) {
  return String(value ?? "")
    .replaceAll("_", " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseInteger(value) {
  const parsed = Number.parseInt(
    String(value ?? "").trim(),
    10,
  );

  return Number.isFinite(parsed)
    ? parsed
    : null;
}

function parseFloatOrNull(value) {
  const parsed = Number.parseFloat(
    String(value ?? "").trim(),
  );

  return Number.isFinite(parsed)
    ? parsed
    : null;
}

function parseGtfsTimeToSeconds(value) {
  const text = String(value ?? "").trim();

  if (!text) {
    return null;
  }

  const match = text.match(
    /^(\d{1,3}):([0-5]\d):([0-5]\d)$/,
  );

  if (!match) {
    return null;
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);

  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    !Number.isFinite(seconds)
  ) {
    return null;
  }

  return (
    hours * 3_600 +
    minutes * 60 +
    seconds
  );
}

function parseCsvRecord(record) {
  const values = [];

  let field = "";
  let insideQuotes = false;

  for (
    let index = 0;
    index < record.length;
    index += 1
  ) {
    const character = record[index];

    if (character === '"') {
      if (
        insideQuotes &&
        record[index + 1] === '"'
      ) {
        field += '"';
        index += 1;
      } else {
        insideQuotes = !insideQuotes;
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

function recordIsComplete(record) {
  let insideQuotes = false;

  for (
    let index = 0;
    index < record.length;
    index += 1
  ) {
    if (record[index] !== '"') {
      continue;
    }

    if (
      insideQuotes &&
      record[index + 1] === '"'
    ) {
      index += 1;
      continue;
    }

    insideQuotes = !insideQuotes;
  }

  return !insideQuotes;
}

function createColumnLookup(headers) {
  return Object.fromEntries(
    headers.map(
      (header, index) => [
        header
          .replace(/^\uFEFF/, "")
          .trim(),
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

function findFile(
  directory,
  targetFilename,
) {
  if (!fs.existsSync(directory)) {
    return undefined;
  }

  const directPath = path.join(
    directory,
    targetFilename,
  );

  if (fs.existsSync(directPath)) {
    return directPath;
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

async function streamCsv(
  filePath,
  label,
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
  let pendingRecord = "";

  for await (
    const originalLine of reader
  ) {
    const line =
      originalLine.replace(
        /^\uFEFF/,
        "",
      );

    pendingRecord = pendingRecord
      ? `${pendingRecord}\n${line}`
      : line;

    if (!recordIsComplete(pendingRecord)) {
      continue;
    }

    if (!pendingRecord.trim()) {
      pendingRecord = "";
      continue;
    }

    const values =
      parseCsvRecord(
        pendingRecord,
      );

    pendingRecord = "";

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
      rowCount % 500_000 ===
      0
    ) {
      console.log(
        `${label}: ${rowCount.toLocaleString()} rows processed`,
      );
    }
  }

  if (pendingRecord.trim()) {
    throw new Error(
      `${label} ended inside a quoted CSV field.`,
    );
  }

  console.log(
    `${label}: ${rowCount.toLocaleString()} rows processed`,
  );

  return rowCount;
}

function loadRouteCatalogue() {
  if (
    !fs.existsSync(
      routeCataloguePath,
    )
  ) {
    console.warn(
      "Route catalogue not found. Routes will still be imported, but BODS operator references may be unavailable.",
    );

    return new Map();
  }

  const parsed = JSON.parse(
    fs.readFileSync(
      routeCataloguePath,
      "utf8",
    ),
  );

  const routes =
    Array.isArray(parsed.routes)
      ? parsed.routes
      : [];

  return new Map(
    routes.map((route) => [
      String(
        route.routeId ?? "",
      ),
      route,
    ]),
  );
}

function configureDatabase(db) {
  db.exec(`
    PRAGMA journal_mode = OFF;
    PRAGMA synchronous = OFF;
    PRAGMA temp_store = MEMORY;
    PRAGMA foreign_keys = OFF;
    PRAGMA cache_size = -200000;
  `);
}

function createSchema(db) {
  db.exec(`
    CREATE TABLE metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    ) STRICT;

    CREATE TABLE agencies (
      agency_id TEXT PRIMARY KEY,
      agency_name TEXT NOT NULL,
      agency_url TEXT,
      agency_timezone TEXT,
      agency_lang TEXT,
      agency_phone TEXT,
      agency_fare_url TEXT,
      agency_email TEXT
    ) STRICT;

    CREATE TABLE routes (
      route_id TEXT PRIMARY KEY,
      agency_id TEXT,
      operator_ref TEXT,
      operator_name TEXT,
      route_short_name TEXT,
      route_long_name TEXT,
      route_desc TEXT,
      route_type INTEGER,
      route_url TEXT,
      route_color TEXT,
      route_text_color TEXT
    ) STRICT;

    CREATE TABLE stops (
      stop_id TEXT PRIMARY KEY,
      stop_code TEXT,
      atco_code TEXT,
      stop_name TEXT NOT NULL,
      stop_desc TEXT,
      stop_lat REAL,
      stop_lon REAL,
      zone_id TEXT,
      stop_url TEXT,
      location_type INTEGER,
      parent_station TEXT,
      platform_code TEXT
    ) STRICT;

    CREATE TABLE services (
      service_id TEXT PRIMARY KEY,
      monday INTEGER NOT NULL DEFAULT 0,
      tuesday INTEGER NOT NULL DEFAULT 0,
      wednesday INTEGER NOT NULL DEFAULT 0,
      thursday INTEGER NOT NULL DEFAULT 0,
      friday INTEGER NOT NULL DEFAULT 0,
      saturday INTEGER NOT NULL DEFAULT 0,
      sunday INTEGER NOT NULL DEFAULT 0,
      start_date TEXT,
      end_date TEXT
    ) STRICT;

    CREATE TABLE service_exceptions (
      service_id TEXT NOT NULL,
      service_date TEXT NOT NULL,
      exception_type INTEGER NOT NULL,
      PRIMARY KEY (
        service_id,
        service_date
      )
    ) STRICT;

    CREATE TABLE trips (
      trip_id TEXT PRIMARY KEY,
      route_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      trip_headsign TEXT,
      trip_short_name TEXT,
      direction_id INTEGER,
      block_id TEXT,
      shape_id TEXT,
      wheelchair_accessible INTEGER,
      bikes_allowed INTEGER,
      vehicle_journey_code TEXT
    ) STRICT;

    CREATE TABLE stop_times (
      trip_id TEXT NOT NULL,
      stop_sequence INTEGER NOT NULL,
      stop_id TEXT NOT NULL,
      arrival_time TEXT,
      departure_time TEXT,
      arrival_secs INTEGER,
      departure_secs INTEGER,
      stop_headsign TEXT,
      pickup_type INTEGER,
      drop_off_type INTEGER,
      shape_dist_traveled REAL,
      timepoint INTEGER,
      PRIMARY KEY (
        trip_id,
        stop_sequence
      )
    ) STRICT;

    CREATE TABLE shapes (
      shape_id TEXT NOT NULL,
      shape_pt_sequence INTEGER NOT NULL,
      shape_pt_lat REAL NOT NULL,
      shape_pt_lon REAL NOT NULL,
      shape_dist_traveled REAL,
      PRIMARY KEY (
        shape_id,
        shape_pt_sequence
      )
    ) STRICT;
  `);
}

function runTransaction(
  db,
  label,
  work,
) {
  db.exec("BEGIN IMMEDIATE");

  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");

    console.error(
      `${label} import failed.`,
    );

    throw error;
  }
}

async function runAsyncTransaction(
  db,
  label,
  work,
) {
  db.exec("BEGIN IMMEDIATE");

  try {
    const result = await work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");

    console.error(
      `${label} import failed.`,
    );

    throw error;
  }
}

function buildFileMap() {
  const fileMap = new Map();

  for (
    const filename
    of [
      ...REQUIRED_GTFS_FILES,
      ...OPTIONAL_GTFS_FILES,
    ]
  ) {
    const filePath = findFile(
      gtfsRoot,
      filename,
    );

    fileMap.set(
      filename,
      filePath,
    );
  }

  const missingRequired =
    REQUIRED_GTFS_FILES.filter(
      (filename) =>
        !fileMap.get(filename),
    );

  if (missingRequired.length) {
    console.error(
      "Required GTFS files are missing:",
    );

    for (
      const filename
      of missingRequired
    ) {
      console.error(
        `- ${filename}`,
      );
    }

    process.exit(1);
  }

  return fileMap;
}

async function importAgencies(
  db,
  filePath,
) {
  const agencyNames =
    new Map();

  const insert = db.prepare(`
    INSERT OR REPLACE INTO agencies (
      agency_id,
      agency_name,
      agency_url,
      agency_timezone,
      agency_lang,
      agency_phone,
      agency_fare_url,
      agency_email
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const rowCount =
    await runAsyncTransaction(
      db,
      "agency.txt",
      () =>
        streamCsv(
          filePath,
          "agency.txt",
          (values, columns) => {
            const agencyId =
              getCell(
                values,
                columns,
                "agency_id",
              ) ||
              "__default__";

            const agencyName =
              cleanText(
                getCell(
                  values,
                  columns,
                  "agency_name",
                ),
              ) ||
              agencyId;

            agencyNames.set(
              agencyId,
              agencyName,
            );

            insert.run(
              agencyId,
              agencyName,
              getCell(
                values,
                columns,
                "agency_url",
              ) || null,
              getCell(
                values,
                columns,
                "agency_timezone",
              ) || null,
              getCell(
                values,
                columns,
                "agency_lang",
              ) || null,
              getCell(
                values,
                columns,
                "agency_phone",
              ) || null,
              getCell(
                values,
                columns,
                "agency_fare_url",
              ) || null,
              getCell(
                values,
                columns,
                "agency_email",
              ) || null,
            );
          },
        ),
    );

  return {
    rowCount,
    agencyNames,
  };
}

async function importRoutes(
  db,
  filePath,
  agencyNames,
  routeCatalogueById,
) {
  const insert = db.prepare(`
    INSERT OR REPLACE INTO routes (
      route_id,
      agency_id,
      operator_ref,
      operator_name,
      route_short_name,
      route_long_name,
      route_desc,
      route_type,
      route_url,
      route_color,
      route_text_color
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  return runAsyncTransaction(
    db,
    "routes.txt",
    () =>
      streamCsv(
        filePath,
        "routes.txt",
        (values, columns) => {
          const routeId =
            getCell(
              values,
              columns,
              "route_id",
            );

          if (!routeId) {
            return;
          }

          const agencyId =
            getCell(
              values,
              columns,
              "agency_id",
            ) ||
            "__default__";

          const catalogueRoute =
            routeCatalogueById.get(
              routeId,
            );

          const routeShortName =
            cleanText(
              getCell(
                values,
                columns,
                "route_short_name",
              ),
            );

          const routeLongName =
            cleanText(
              getCell(
                values,
                columns,
                "route_long_name",
              ),
            );

          const operatorRef =
            cleanText(
              catalogueRoute
                ?.operatorRef,
            ) ||
            agencyId;

          const operatorName =
            cleanText(
              catalogueRoute
                ?.operatorName,
            ) ||
            agencyNames.get(
              agencyId,
            ) ||
            agencyId;

          insert.run(
            routeId,
            agencyId,
            operatorRef || null,
            operatorName || null,
            routeShortName || null,
            routeLongName || null,
            getCell(
              values,
              columns,
              "route_desc",
            ) || null,
            parseInteger(
              getCell(
                values,
                columns,
                "route_type",
              ),
            ),
            getCell(
              values,
              columns,
              "route_url",
            ) || null,
            getCell(
              values,
              columns,
              "route_color",
            ) || null,
            getCell(
              values,
              columns,
              "route_text_color",
            ) || null,
          );
        },
      ),
  );
}

async function importStops(
  db,
  filePath,
) {
  const insert = db.prepare(`
    INSERT OR REPLACE INTO stops (
      stop_id,
      stop_code,
      atco_code,
      stop_name,
      stop_desc,
      stop_lat,
      stop_lon,
      zone_id,
      stop_url,
      location_type,
      parent_station,
      platform_code
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  return runAsyncTransaction(
    db,
    "stops.txt",
    () =>
      streamCsv(
        filePath,
        "stops.txt",
        (values, columns) => {
          const stopId =
            getCell(
              values,
              columns,
              "stop_id",
            );

          if (!stopId) {
            return;
          }

          const stopCode =
            getCell(
              values,
              columns,
              "stop_code",
            );

          const explicitAtco =
            getCell(
              values,
              columns,
              "atco_code",
            );

          /*
           * In UK GTFS feeds, stop_id is commonly the stable ATCO/NaPTAN
           * identifier, while stop_code may be a public-facing short code.
           */
          const atcoCode =
            explicitAtco ||
            stopId;

          insert.run(
            stopId,
            stopCode || null,
            atcoCode || null,
            cleanText(
              getCell(
                values,
                columns,
                "stop_name",
              ),
            ) ||
              stopId,
            getCell(
              values,
              columns,
              "stop_desc",
            ) || null,
            parseFloatOrNull(
              getCell(
                values,
                columns,
                "stop_lat",
              ),
            ),
            parseFloatOrNull(
              getCell(
                values,
                columns,
                "stop_lon",
              ),
            ),
            getCell(
              values,
              columns,
              "zone_id",
            ) || null,
            getCell(
              values,
              columns,
              "stop_url",
            ) || null,
            parseInteger(
              getCell(
                values,
                columns,
                "location_type",
              ),
            ),
            getCell(
              values,
              columns,
              "parent_station",
            ) || null,
            getCell(
              values,
              columns,
              "platform_code",
            ) || null,
          );
        },
      ),
  );
}

async function importServices(
  db,
  filePath,
) {
  const insert = db.prepare(`
    INSERT OR REPLACE INTO services (
      service_id,
      monday,
      tuesday,
      wednesday,
      thursday,
      friday,
      saturday,
      sunday,
      start_date,
      end_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  return runAsyncTransaction(
    db,
    "calendar.txt",
    () =>
      streamCsv(
        filePath,
        "calendar.txt",
        (values, columns) => {
          const serviceId =
            getCell(
              values,
              columns,
              "service_id",
            );

          if (!serviceId) {
            return;
          }

          insert.run(
            serviceId,
            parseInteger(
              getCell(
                values,
                columns,
                "monday",
              ),
            ) ?? 0,
            parseInteger(
              getCell(
                values,
                columns,
                "tuesday",
              ),
            ) ?? 0,
            parseInteger(
              getCell(
                values,
                columns,
                "wednesday",
              ),
            ) ?? 0,
            parseInteger(
              getCell(
                values,
                columns,
                "thursday",
              ),
            ) ?? 0,
            parseInteger(
              getCell(
                values,
                columns,
                "friday",
              ),
            ) ?? 0,
            parseInteger(
              getCell(
                values,
                columns,
                "saturday",
              ),
            ) ?? 0,
            parseInteger(
              getCell(
                values,
                columns,
                "sunday",
              ),
            ) ?? 0,
            getCell(
              values,
              columns,
              "start_date",
            ) || null,
            getCell(
              values,
              columns,
              "end_date",
            ) || null,
          );
        },
      ),
  );
}

async function importServiceExceptions(
  db,
  filePath,
) {
  const insert = db.prepare(`
    INSERT OR REPLACE INTO service_exceptions (
      service_id,
      service_date,
      exception_type
    ) VALUES (?, ?, ?)
  `);

  return runAsyncTransaction(
    db,
    "calendar_dates.txt",
    () =>
      streamCsv(
        filePath,
        "calendar_dates.txt",
        (values, columns) => {
          const serviceId =
            getCell(
              values,
              columns,
              "service_id",
            );

          const serviceDate =
            getCell(
              values,
              columns,
              "date",
            );

          const exceptionType =
            parseInteger(
              getCell(
                values,
                columns,
                "exception_type",
              ),
            );

          if (
            !serviceId ||
            !serviceDate ||
            exceptionType === null
          ) {
            return;
          }

          insert.run(
            serviceId,
            serviceDate,
            exceptionType,
          );
        },
      ),
  );
}

async function importTrips(
  db,
  filePath,
) {
  const insert = db.prepare(`
    INSERT OR REPLACE INTO trips (
      trip_id,
      route_id,
      service_id,
      trip_headsign,
      trip_short_name,
      direction_id,
      block_id,
      shape_id,
      wheelchair_accessible,
      bikes_allowed,
      vehicle_journey_code
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  return runAsyncTransaction(
    db,
    "trips.txt",
    () =>
      streamCsv(
        filePath,
        "trips.txt",
        (values, columns) => {
          const tripId =
            getCell(
              values,
              columns,
              "trip_id",
            );

          const routeId =
            getCell(
              values,
              columns,
              "route_id",
            );

          const serviceId =
            getCell(
              values,
              columns,
              "service_id",
            );

          if (
            !tripId ||
            !routeId ||
            !serviceId
          ) {
            return;
          }

          insert.run(
            tripId,
            routeId,
            serviceId,
            cleanText(
              getCell(
                values,
                columns,
                "trip_headsign",
              ),
            ) || null,
            getCell(
              values,
              columns,
              "trip_short_name",
            ) || null,
            parseInteger(
              getCell(
                values,
                columns,
                "direction_id",
              ),
            ),
            getCell(
              values,
              columns,
              "block_id",
            ) || null,
            getCell(
              values,
              columns,
              "shape_id",
            ) || null,
            parseInteger(
              getCell(
                values,
                columns,
                "wheelchair_accessible",
              ),
            ),
            parseInteger(
              getCell(
                values,
                columns,
                "bikes_allowed",
              ),
            ),
            getCell(
              values,
              columns,
              "vehicle_journey_code",
            ) || null,
          );
        },
      ),
  );
}

async function importStopTimes(
  db,
  filePath,
) {
  const insert = db.prepare(`
    INSERT OR REPLACE INTO stop_times (
      trip_id,
      stop_sequence,
      stop_id,
      arrival_time,
      departure_time,
      arrival_secs,
      departure_secs,
      stop_headsign,
      pickup_type,
      drop_off_type,
      shape_dist_traveled,
      timepoint
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  return runAsyncTransaction(
    db,
    "stop_times.txt",
    () =>
      streamCsv(
        filePath,
        "stop_times.txt",
        (values, columns) => {
          const tripId =
            getCell(
              values,
              columns,
              "trip_id",
            );

          const stopId =
            getCell(
              values,
              columns,
              "stop_id",
            );

          const stopSequence =
            parseInteger(
              getCell(
                values,
                columns,
                "stop_sequence",
              ),
            );

          if (
            !tripId ||
            !stopId ||
            stopSequence === null
          ) {
            return;
          }

          const arrivalTime =
            getCell(
              values,
              columns,
              "arrival_time",
            );

          const departureTime =
            getCell(
              values,
              columns,
              "departure_time",
            );

          insert.run(
            tripId,
            stopSequence,
            stopId,
            arrivalTime || null,
            departureTime || null,
            parseGtfsTimeToSeconds(
              arrivalTime,
            ),
            parseGtfsTimeToSeconds(
              departureTime,
            ),
            cleanText(
              getCell(
                values,
                columns,
                "stop_headsign",
              ),
            ) || null,
            parseInteger(
              getCell(
                values,
                columns,
                "pickup_type",
              ),
            ),
            parseInteger(
              getCell(
                values,
                columns,
                "drop_off_type",
              ),
            ),
            parseFloatOrNull(
              getCell(
                values,
                columns,
                "shape_dist_traveled",
              ),
            ),
            parseInteger(
              getCell(
                values,
                columns,
                "timepoint",
              ),
            ),
          );
        },
      ),
  );
}

async function importShapes(
  db,
  filePath,
) {
  if (!filePath) {
    console.log(
      "shapes.txt: not present; skipped",
    );

    return 0;
  }

  const insert = db.prepare(`
    INSERT OR REPLACE INTO shapes (
      shape_id,
      shape_pt_sequence,
      shape_pt_lat,
      shape_pt_lon,
      shape_dist_traveled
    ) VALUES (?, ?, ?, ?, ?)
  `);

  return runAsyncTransaction(
    db,
    "shapes.txt",
    () =>
      streamCsv(
        filePath,
        "shapes.txt",
        (values, columns) => {
          const shapeId =
            getCell(
              values,
              columns,
              "shape_id",
            );

          const sequence =
            parseInteger(
              getCell(
                values,
                columns,
                "shape_pt_sequence",
              ),
            );

          const latitude =
            parseFloatOrNull(
              getCell(
                values,
                columns,
                "shape_pt_lat",
              ),
            );

          const longitude =
            parseFloatOrNull(
              getCell(
                values,
                columns,
                "shape_pt_lon",
              ),
            );

          if (
            !shapeId ||
            sequence === null ||
            latitude === null ||
            longitude === null
          ) {
            return;
          }

          insert.run(
            shapeId,
            sequence,
            latitude,
            longitude,
            parseFloatOrNull(
              getCell(
                values,
                columns,
                "shape_dist_traveled",
              ),
            ),
          );
        },
      ),
  );
}

function createIndexesAndViews(db) {
  console.log("");
  console.log(
    "Creating indexes and timetable views…",
  );

  db.exec(`
    CREATE INDEX idx_routes_operator_line
      ON routes (
        operator_ref,
        route_short_name
      );

    CREATE INDEX idx_routes_agency
      ON routes (
        agency_id
      );

    CREATE INDEX idx_stops_atco
      ON stops (
        atco_code
      );

    CREATE INDEX idx_stops_coordinates
      ON stops (
        stop_lat,
        stop_lon
      );

    CREATE INDEX idx_trips_route_service_direction
      ON trips (
        route_id,
        service_id,
        direction_id
      );

    CREATE INDEX idx_trips_shape
      ON trips (
        shape_id
      );

    CREATE INDEX idx_stop_times_stop_departure
      ON stop_times (
        stop_id,
        departure_secs
      );

    CREATE INDEX idx_stop_times_trip_stop
      ON stop_times (
        trip_id,
        stop_id,
        stop_sequence
      );

    CREATE INDEX idx_service_exceptions_date
      ON service_exceptions (
        service_date,
        exception_type
      );

    CREATE INDEX idx_shapes_shape_sequence
      ON shapes (
        shape_id,
        shape_pt_sequence
      );

    CREATE VIEW trip_stop_sequence AS
    SELECT
      t.trip_id,
      t.route_id,
      t.service_id,
      t.direction_id,
      t.trip_headsign,
      t.shape_id,
      r.operator_ref,
      r.operator_name,
      r.route_short_name,
      r.route_long_name,
      st.stop_sequence,
      st.stop_id,
      s.atco_code,
      s.stop_name,
      s.stop_lat,
      s.stop_lon,
      st.arrival_time,
      st.departure_time,
      st.arrival_secs,
      st.departure_secs,
      st.pickup_type,
      st.drop_off_type
    FROM trips AS t
    JOIN routes AS r
      ON r.route_id = t.route_id
    JOIN stop_times AS st
      ON st.trip_id = t.trip_id
    JOIN stops AS s
      ON s.stop_id = st.stop_id;

    CREATE VIEW stop_departure_catalogue AS
    SELECT
      s.stop_id,
      s.atco_code,
      s.stop_name,
      s.stop_lat,
      s.stop_lon,
      st.departure_time,
      st.departure_secs,
      st.stop_sequence,
      t.trip_id,
      t.service_id,
      t.direction_id,
      t.trip_headsign,
      t.shape_id,
      r.route_id,
      r.operator_ref,
      r.operator_name,
      r.route_short_name,
      r.route_long_name
    FROM stops AS s
    JOIN stop_times AS st
      ON st.stop_id = s.stop_id
    JOIN trips AS t
      ON t.trip_id = st.trip_id
    JOIN routes AS r
      ON r.route_id = t.route_id;
  `);
}

function writeMetadata(
  db,
  fileMap,
  counts,
) {
  const insert = db.prepare(`
    INSERT OR REPLACE INTO metadata (
      key,
      value
    ) VALUES (?, ?)
  `);

  runTransaction(
    db,
    "metadata",
    () => {
      insert.run(
        "generated_at",
        new Date().toISOString(),
      );

      insert.run(
        "node_version",
        process.version,
      );

      insert.run(
        "gtfs_root",
        path.relative(
          projectRoot,
          gtfsRoot,
        ),
      );

      insert.run(
        "route_catalogue",
        fs.existsSync(
          routeCataloguePath,
        )
          ? path.relative(
              projectRoot,
              routeCataloguePath,
            )
          : "not available",
      );

      for (
        const [
          filename,
          filePath,
        ]
        of fileMap.entries()
      ) {
        insert.run(
          `source_${filename}`,
          filePath
            ? path.relative(
                projectRoot,
                filePath,
              )
            : "not present",
        );
      }

      for (
        const [
          label,
          count,
        ]
        of Object.entries(
          counts,
        )
      ) {
        insert.run(
          `rows_${label}`,
          String(count),
        );
      }
    },
  );
}

function validateDatabase(db) {
  console.log("");
  console.log(
    "Validating database…",
  );

  const integrity =
    db.prepare(
      "PRAGMA integrity_check",
    ).get();

  const summary = {
    agencies:
      db.prepare(
        "SELECT COUNT(*) AS count FROM agencies",
      ).get().count,

    routes:
      db.prepare(
        "SELECT COUNT(*) AS count FROM routes",
      ).get().count,

    stops:
      db.prepare(
        "SELECT COUNT(*) AS count FROM stops",
      ).get().count,

    services:
      db.prepare(
        "SELECT COUNT(*) AS count FROM services",
      ).get().count,

    serviceExceptions:
      db.prepare(
        "SELECT COUNT(*) AS count FROM service_exceptions",
      ).get().count,

    trips:
      db.prepare(
        "SELECT COUNT(*) AS count FROM trips",
      ).get().count,

    stopTimes:
      db.prepare(
        "SELECT COUNT(*) AS count FROM stop_times",
      ).get().count,

    shapes:
      db.prepare(
        "SELECT COUNT(*) AS count FROM shapes",
      ).get().count,

    tripsWithStopTimes:
      db.prepare(`
        SELECT COUNT(DISTINCT trip_id) AS count
        FROM stop_times
      `).get().count,

    routesWithOperatorRef:
      db.prepare(`
        SELECT COUNT(*) AS count
        FROM routes
        WHERE operator_ref IS NOT NULL
          AND TRIM(operator_ref) <> ''
      `).get().count,
  };

  console.log(
    `Integrity check: ${integrity.integrity_check}`,
  );

  for (
    const [
      label,
      value,
    ]
    of Object.entries(
      summary,
    )
  ) {
    console.log(
      `${label}: ${Number(value).toLocaleString()}`,
    );
  }

  if (
    integrity.integrity_check !==
    "ok"
  ) {
    throw new Error(
      `SQLite integrity check failed: ${integrity.integrity_check}`,
    );
  }

  return summary;
}

async function main() {
  console.log(
    `Node: ${process.version}`,
  );

  console.log(
    `GTFS root: ${path.relative(
      projectRoot,
      gtfsRoot,
    )}`,
  );

  const fileMap =
    buildFileMap();

  fs.mkdirSync(
    derivedRoot,
    {
      recursive: true,
    },
  );

  if (
    fs.existsSync(
      temporaryOutputPath,
    )
  ) {
    fs.unlinkSync(
      temporaryOutputPath,
    );
  }

  const routeCatalogueById =
    loadRouteCatalogue();

  console.log(
    `Route catalogue entries: ${routeCatalogueById.size.toLocaleString()}`,
  );

  const db =
    new DatabaseSync(
      temporaryOutputPath,
    );

  try {
    configureDatabase(db);
    createSchema(db);

    const counts = {};

    console.log("");
    console.log(
      "Importing GTFS files…",
    );

    const agencyResult =
      await importAgencies(
        db,
        fileMap.get(
          "agency.txt",
        ),
      );

    counts.agencies =
      agencyResult.rowCount;

    counts.routes =
      await importRoutes(
        db,
        fileMap.get(
          "routes.txt",
        ),
        agencyResult.agencyNames,
        routeCatalogueById,
      );

    counts.stops =
      await importStops(
        db,
        fileMap.get(
          "stops.txt",
        ),
      );

    counts.services =
      await importServices(
        db,
        fileMap.get(
          "calendar.txt",
        ),
      );

    counts.serviceExceptions =
      await importServiceExceptions(
        db,
        fileMap.get(
          "calendar_dates.txt",
        ),
      );

    counts.trips =
      await importTrips(
        db,
        fileMap.get(
          "trips.txt",
        ),
      );

    counts.stopTimes =
      await importStopTimes(
        db,
        fileMap.get(
          "stop_times.txt",
        ),
      );

    counts.shapes =
      await importShapes(
        db,
        fileMap.get(
          "shapes.txt",
        ),
      );

    createIndexesAndViews(db);

    writeMetadata(
      db,
      fileMap,
      counts,
    );

    db.exec(`
      ANALYZE;
      PRAGMA optimize;
    `);

    validateDatabase(db);
  } finally {
    db.close();
  }

  if (
    fs.existsSync(
      outputPath,
    )
  ) {
    fs.unlinkSync(
      outputPath,
    );
  }

  fs.renameSync(
    temporaryOutputPath,
    outputPath,
  );

  console.log("");
  console.log(
    `Surrey GTFS database written to: ${path.relative(
      projectRoot,
      outputPath,
    )}`,
  );

  console.log("");
  console.log(
    "Next step: connect /api/stops/nearby, /api/timetable and the selected-trip alternative-stop engine to this database.",
  );
}

main().catch((error) => {
  console.error("");
  console.error(
    "Surrey GTFS database build failed:",
  );

  console.error(error);

  if (
    fs.existsSync(
      temporaryOutputPath,
    )
  ) {
    try {
      fs.unlinkSync(
        temporaryOutputPath,
      );
    } catch {
      // Leave the temporary file for inspection if Windows still has it locked.
    }
  }

  process.exitCode = 1;
});
