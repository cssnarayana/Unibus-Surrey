import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const projectRoot = process.cwd();

const registryPath = path.join(
  projectRoot,
  "data",
  "reference",
  "operator-registry.json",
);

const historyRoot = path.join(
  projectRoot,
  "data",
  "history",
);

const observationRoot = path.join(
  historyRoot,
  "vehicle-observations",
);

const feedCheckRoot = path.join(
  historyRoot,
  "feed-checks",
);

const latestRoot = path.join(
  historyRoot,
  "latest",
);

const seenRoot = path.join(
  historyRoot,
  "seen",
);

const baseUrl =
  process.env.UNIBUS_BASE_URL ??
  "http://localhost:3000";

const intervalSeconds =
  readPositiveInteger(
    process.env.COLLECTOR_INTERVAL_SECONDS,
    60,
  );

const concurrency =
  readPositiveInteger(
    process.env.COLLECTOR_CONCURRENCY,
    4,
  );

const timeoutSeconds =
  readPositiveInteger(
    process.env.COLLECTOR_TIMEOUT_SECONDS,
    20,
  );

const runOnce =
  process.argv.includes("--once");

const includeUnavailable =
  !process.argv.includes(
    "--exclude-unavailable",
  );

let stopping = false;
let currentDay;
let seenObservationIds =
  new Set();

function readPositiveInteger(
  rawValue,
  fallback,
) {
  const parsed =
    Number.parseInt(
      String(
        rawValue ?? "",
      ),
      10,
    );

  return Number.isFinite(parsed) &&
    parsed > 0
    ? parsed
    : fallback;
}

function cleanText(value) {
  if (
    value === null ||
    value === undefined
  ) {
    return undefined;
  }

  const cleaned =
    String(value)
      .replace(/\s+/g, " ")
      .trim();

  return cleaned ||
    undefined;
}

function finiteNumber(value) {
  const numberValue =
    Number(value);

  return Number.isFinite(
    numberValue,
  )
    ? numberValue
    : undefined;
}

function utcDay(
  value = new Date(),
) {
  return value
    .toISOString()
    .slice(0, 10);
}

function sha256(value) {
  return crypto
    .createHash("sha256")
    .update(value)
    .digest("hex");
}

function createObservationId(
  vehicle,
  collectedAt,
  sourceGeneratedAt,
) {
  const identity = [
    cleanText(
      vehicle.operatorRef,
    ),
    cleanText(
      vehicle.vehicleKey,
    ) ??
      cleanText(
        vehicle.vehicleRef,
      ),
    cleanText(
      vehicle.recordedAt,
    ) ??
      cleanText(
        vehicle.receivedAt,
      ) ??
      cleanText(
        sourceGeneratedAt,
      ) ??
      collectedAt,
    finiteNumber(
      vehicle.latitude,
    ),
    finiteNumber(
      vehicle.longitude,
    ),
  ].join("|");

  return sha256(
    identity,
  ).slice(0, 32);
}

function ensureDirectories() {
  for (const directory of [
    observationRoot,
    feedCheckRoot,
    latestRoot,
    seenRoot,
  ]) {
    fs.mkdirSync(
      directory,
      {
        recursive: true,
      },
    );
  }
}

function loadRegistry() {
  if (
    !fs.existsSync(
      registryPath,
    )
  ) {
    throw new Error(
      `Operator registry not found: ${registryPath}`,
    );
  }

  const parsed =
    JSON.parse(
      fs.readFileSync(
        registryPath,
        "utf8",
      ),
    );

  const source =
    Array.isArray(parsed)
      ? parsed
      : Array.isArray(
          parsed.operators,
        )
        ? parsed.operators
        : [];

  const operators =
    source
      .map(
        (operator) => ({
          operatorRef:
            cleanText(
              operator.operatorRef,
            )?.toUpperCase(),

          operatorName:
            cleanText(
              operator.name ??
                operator.operatorName,
            ),
        }),
      )
      .filter(
        (operator) =>
          operator.operatorRef,
      );

  if (
    operators.length === 0
  ) {
    throw new Error(
      "No operators were found in operator-registry.json.",
    );
  }

  return operators;
}

function getSeenPath(day) {
  return path.join(
    seenRoot,
    `${day}.txt`,
  );
}

function refreshSeenSet(
  day,
) {
  if (
    currentDay === day
  ) {
    return;
  }

  currentDay = day;
  seenObservationIds =
    new Set();

  const seenPath =
    getSeenPath(day);

  if (
    !fs.existsSync(
      seenPath,
    )
  ) {
    return;
  }

  const ids =
    fs.readFileSync(
      seenPath,
      "utf8",
    )
      .split(/\r?\n/)
      .map(
        (line) =>
          line.trim(),
      )
      .filter(Boolean);

  seenObservationIds =
    new Set(ids);

  console.log(
    `Loaded ${seenObservationIds.size.toLocaleString()} previously stored observation IDs for ${day}.`,
  );
}

function appendNdjson(
  filePath,
  records,
) {
  if (
    records.length === 0
  ) {
    return;
  }

  const payload =
    `${records
      .map(
        (record) =>
          JSON.stringify(
            record,
          ),
      )
      .join("\n")}\n`;

  fs.appendFileSync(
    filePath,
    payload,
    "utf8",
  );
}

function writeJsonAtomic(
  filePath,
  value,
) {
  const temporaryPath =
    `${filePath}.${process.pid}.tmp`;

  fs.writeFileSync(
    temporaryPath,
    `${JSON.stringify(
      value,
      null,
      2,
    )}\n`,
    "utf8",
  );

  fs.rmSync(
    filePath,
    {
      force: true,
    },
  );

  fs.renameSync(
    temporaryPath,
    filePath,
  );
}

function normaliseGtfsMatch(
  gtfsMatch,
) {
  if (
    !gtfsMatch ||
    typeof gtfsMatch !==
      "object"
  ) {
    return {
      status:
        "unavailable",

      confidence:
        "none",

      routeId:
        undefined,

      routeIds: [],

      reason:
        "missing_gtfs_match",
    };
  }

  return {
    status:
      cleanText(
        gtfsMatch.status,
      ) ??
      "unavailable",

    confidence:
      cleanText(
        gtfsMatch.confidence,
      ) ??
      "none",

    routeId:
      cleanText(
        gtfsMatch.routeId,
      ),

    routeIds:
      Array.isArray(
        gtfsMatch.routeIds,
      )
        ? gtfsMatch.routeIds
            .map(cleanText)
            .filter(Boolean)
        : [],

    reason:
      cleanText(
        gtfsMatch.reason,
      ),
  };
}

function createObservationRecord({
  vehicle,
  operator,
  collectedAt,
  sourceGeneratedAt,
  requestId,
}) {
  const gtfsMatch =
    normaliseGtfsMatch(
      vehicle.gtfsMatch,
    );

  const observationId =
    createObservationId(
      vehicle,
      collectedAt,
      sourceGeneratedAt,
    );

  return {
    schemaVersion: 1,
    observationId,
    requestId,

    collectedAt,
    sourceGeneratedAt:
      cleanText(
        sourceGeneratedAt,
      ),

    operatorRef:
      cleanText(
        vehicle.operatorRef,
      ) ??
      operator.operatorRef,

    operatorName:
      operator.operatorName,

    vehicleKey:
      cleanText(
        vehicle.vehicleKey,
      ),

    vehicleRef:
      cleanText(
        vehicle.vehicleRef,
      ),

    lineRef:
      cleanText(
        vehicle.lineRef,
      ),

    publishedLineName:
      cleanText(
        vehicle.publishedLineName,
      ),

    destinationName:
      cleanText(
        vehicle.destinationName,
      ),

    directionRef:
      cleanText(
        vehicle.directionRef,
      ),

    vehicleJourneyRef:
      cleanText(
        vehicle.vehicleJourneyRef,
      ),

    blockRef:
      cleanText(
        vehicle.blockRef,
      ),

    latitude:
      finiteNumber(
        vehicle.latitude,
      ),

    longitude:
      finiteNumber(
        vehicle.longitude,
      ),

    bearing:
      finiteNumber(
        vehicle.bearing,
      ),

    recordedAt:
      cleanText(
        vehicle.recordedAt,
      ),

    receivedAt:
      cleanText(
        vehicle.receivedAt,
      ),

    ageSeconds:
      finiteNumber(
        vehicle.ageSeconds,
      ),

    freshness:
      cleanText(
        vehicle.freshness,
      ),

    gtfsMatchStatus:
      gtfsMatch.status,

    gtfsMatchConfidence:
      gtfsMatch.confidence,

    gtfsRouteId:
      gtfsMatch.routeId,

    gtfsRouteIds:
      gtfsMatch.routeIds,

    gtfsMatchReason:
      gtfsMatch.reason,
  };
}

async function fetchOperator(
  operator,
) {
  const startedAt =
    new Date();

  const requestId =
    sha256(
      [
        operator.operatorRef,
        startedAt.toISOString(),
        crypto.randomUUID(),
      ].join("|"),
    ).slice(0, 24);

  const requestUrl =
    new URL(
      "/api/vehicles",
      baseUrl,
    );

  requestUrl.searchParams.set(
    "operatorRef",
    operator.operatorRef,
  );

  requestUrl.searchParams.set(
    "includeUnavailable",
    includeUnavailable
      ? "1"
      : "0",
  );

  const controller =
    new AbortController();

  const timeout =
    setTimeout(
      () =>
        controller.abort(),
      timeoutSeconds *
        1000,
    );

  let response;
  let payload;
  let errorMessage;

  try {
    response =
      await fetch(
        requestUrl,
        {
          cache:
            "no-store",

          signal:
            controller.signal,

          headers: {
            Accept:
              "application/json",
          },
        },
      );

    const responseText =
      await response.text();

    if (
      responseText
    ) {
      try {
        payload =
          JSON.parse(
            responseText,
          );
      } catch {
        errorMessage =
          "API returned invalid JSON.";
      }
    }

    if (
      !response.ok
    ) {
      errorMessage =
        cleanText(
          payload?.error,
        ) ??
        `HTTP ${response.status}`;
    }
  } catch (error) {
    errorMessage =
      error?.name ===
      "AbortError"
        ? `Request timed out after ${timeoutSeconds} seconds.`
        : cleanText(
            error?.message,
          ) ??
          "Unknown request error.";
  } finally {
    clearTimeout(
      timeout,
    );
  }

  const completedAt =
    new Date();

  const latencyMs =
    completedAt.getTime() -
    startedAt.getTime();

  const vehicles =
    Array.isArray(
      payload?.vehicles,
    )
      ? payload.vehicles
      : [];

  const success =
    Boolean(
      response?.ok &&
      !errorMessage &&
      Array.isArray(
        payload?.vehicles,
      ),
    );

  return {
    requestId,
    operator,
    requestUrl:
      requestUrl.toString(),
    startedAt:
      startedAt.toISOString(),
    completedAt:
      completedAt.toISOString(),
    latencyMs,
    httpStatus:
      response?.status,
    success,
    errorMessage,
    payload,
    vehicles,
  };
}

function createFeedCheck(
  result,
) {
  return {
    schemaVersion: 1,

    requestId:
      result.requestId,

    operatorRef:
      result.operator
        .operatorRef,

    operatorName:
      result.operator
        .operatorName,

    startedAt:
      result.startedAt,

    completedAt:
      result.completedAt,

    latencyMs:
      result.latencyMs,

    requestUrl:
      result.requestUrl,

    httpStatus:
      result.httpStatus,

    success:
      result.success,

    emptySnapshot:
      result.success &&
      result.vehicles.length ===
        0,

    sourceGeneratedAt:
      cleanText(
        result.payload
          ?.generatedAt,
      ),

    sourceVehicleCount:
      finiteNumber(
        result.payload
          ?.sourceVehicleCount,
      ),

    surreyVehicleCount:
      finiteNumber(
        result.payload
          ?.surreyVehicleCount,
      ),

    totalVehicles:
      finiteNumber(
        result.payload
          ?.totalVehicles,
      ) ??
      result.vehicles.length,

    totalOperators:
      finiteNumber(
        result.payload
          ?.totalOperators,
      ),

    excludedUnavailable:
      finiteNumber(
        result.payload
          ?.excludedUnavailable,
      ),

    gtfsMatchRate:
      finiteNumber(
        result.payload
          ?.gtfsMatchRate,
      ),

    error:
      result.errorMessage,
  };
}

async function mapWithConcurrency(
  items,
  limit,
  worker,
) {
  const results =
    new Array(
      items.length,
    );

  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const index =
        nextIndex;

      nextIndex += 1;

      if (
        index >=
        items.length
      ) {
        return;
      }

      results[index] =
        await worker(
          items[index],
          index,
        );
    }
  }

  const workerCount =
    Math.min(
      limit,
      items.length,
    );

  await Promise.all(
    Array.from(
      {
        length:
          workerCount,
      },
      () =>
        runWorker(),
    ),
  );

  return results;
}

function saveSuccessfulSnapshot(
  result,
) {
  const safeOperatorRef =
    result.operator.operatorRef
      .replace(
        /[^A-Z0-9_-]/gi,
        "_",
      );

  const snapshotPath =
    path.join(
      latestRoot,
      `${safeOperatorRef}.json`,
    );

  writeJsonAtomic(
    snapshotPath,
    {
      schemaVersion: 1,

      savedAt:
        new Date()
          .toISOString(),

      requestId:
        result.requestId,

      operatorRef:
        result.operator
          .operatorRef,

      operatorName:
        result.operator
          .operatorName,

      sourceGeneratedAt:
        cleanText(
          result.payload
            ?.generatedAt,
        ),

      sourceVehicleCount:
        finiteNumber(
          result.payload
            ?.sourceVehicleCount,
        ),

      surreyVehicleCount:
        finiteNumber(
          result.payload
            ?.surreyVehicleCount,
        ),

      totalVehicles:
        finiteNumber(
          result.payload
            ?.totalVehicles,
        ) ??
        result.vehicles.length,

      vehicles:
        result.vehicles,
    },
  );
}

async function collectCycle(
  operators,
) {
  const cycleStartedAt =
    new Date();

  const day =
    utcDay(
      cycleStartedAt,
    );

  refreshSeenSet(day);

  console.log("");
  console.log(
    `[${cycleStartedAt.toISOString()}] Starting collection cycle for ${operators.length} operators…`,
  );

  const results =
    await mapWithConcurrency(
      operators,
      concurrency,
      fetchOperator,
    );

  const feedChecks =
    results.map(
      createFeedCheck,
    );

  const observations = [];
  const newSeenIds = [];

  let successfulOperators = 0;
  let failedOperators = 0;
  let duplicateCount = 0;
  let emptySnapshotCount = 0;

  for (
    const result
    of results
  ) {
    if (
      !result.success
    ) {
      failedOperators += 1;

      console.warn(
        `${result.operator.operatorRef}: failed — ${result.errorMessage}`,
      );

      continue;
    }

    successfulOperators +=
      1;

    if (
      result.vehicles.length ===
      0
    ) {
      emptySnapshotCount +=
        1;
    }

    saveSuccessfulSnapshot(
      result,
    );

    for (
      const vehicle
      of result.vehicles
    ) {
      const record =
        createObservationRecord({
          vehicle,
          operator:
            result.operator,
          collectedAt:
            result.completedAt,
          sourceGeneratedAt:
            result.payload
              ?.generatedAt,
          requestId:
            result.requestId,
        });

      if (
        seenObservationIds.has(
          record.observationId,
        )
      ) {
        duplicateCount += 1;
        continue;
      }

      seenObservationIds.add(
        record.observationId,
      );

      newSeenIds.push(
        record.observationId,
      );

      observations.push(
        record,
      );
    }
  }

  appendNdjson(
    path.join(
      feedCheckRoot,
      `${day}.ndjson`,
    ),
    feedChecks,
  );

  appendNdjson(
    path.join(
      observationRoot,
      `${day}.ndjson`,
    ),
    observations,
  );

  if (
    newSeenIds.length >
    0
  ) {
    fs.appendFileSync(
      getSeenPath(day),
      `${newSeenIds.join(
        "\n",
      )}\n`,
      "utf8",
    );
  }

  const cycleCompletedAt =
    new Date();

  const durationMs =
    cycleCompletedAt.getTime() -
    cycleStartedAt.getTime();

  console.log(
    [
      `Cycle complete in ${(durationMs / 1000).toFixed(1)}s.`,
      `${successfulOperators} successful operators.`,
      `${failedOperators} failed.`,
      `${emptySnapshotCount} empty snapshots.`,
      `${observations.length.toLocaleString()} new observations.`,
      `${duplicateCount.toLocaleString()} duplicates skipped.`,
    ].join(" "),
  );

  return {
    cycleStartedAt:
      cycleStartedAt.toISOString(),

    cycleCompletedAt:
      cycleCompletedAt.toISOString(),

    durationMs,
    successfulOperators,
    failedOperators,
    emptySnapshotCount,
    newObservationCount:
      observations.length,
    duplicateCount,
  };
}

function sleep(
  milliseconds,
) {
  return new Promise(
    (resolve) => {
      const timer =
        setTimeout(
          resolve,
          milliseconds,
        );

      const stopWatcher =
        setInterval(
          () => {
            if (!stopping) {
              return;
            }

            clearTimeout(
              timer,
            );

            clearInterval(
              stopWatcher,
            );

            resolve();
          },
          250,
        );

      timer.unref?.();
      stopWatcher.unref?.();
    },
  );
}

function handleStopSignal(
  signal,
) {
  if (stopping) {
    return;
  }

  stopping = true;

  console.log("");
  console.log(
    `${signal} received. The collector will stop after the current operation.`,
  );
}

process.on(
  "SIGINT",
  () =>
    handleStopSignal(
      "SIGINT",
    ),
);

process.on(
  "SIGTERM",
  () =>
    handleStopSignal(
      "SIGTERM",
    ),
);

async function main() {
  ensureDirectories();

  const operators =
    loadRegistry();

  console.log(
    "UniBus historical vehicle collector",
  );

  console.log(
    `API: ${baseUrl}`,
  );

  console.log(
    `Operators: ${operators.length}`,
  );

  console.log(
    `Interval: ${intervalSeconds}s`,
  );

  console.log(
    `Concurrency: ${concurrency}`,
  );

  console.log(
    `Request timeout: ${timeoutSeconds}s`,
  );

  console.log(
    `Include unavailable vehicles: ${includeUnavailable}`,
  );

  console.log(
    `Mode: ${runOnce ? "one cycle" : "continuous"}`,
  );

  do {
    await collectCycle(
      operators,
    );

    if (
      runOnce ||
      stopping
    ) {
      break;
    }

    await sleep(
      intervalSeconds *
        1000,
    );
  } while (!stopping);

  console.log(
    "Collector stopped cleanly.",
  );
}

main().catch(
  (error) => {
    console.error(
      "Collector failed:",
      error,
    );

    process.exitCode = 1;
  },
);
