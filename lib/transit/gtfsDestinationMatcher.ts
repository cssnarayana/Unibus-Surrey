import fs from "node:fs";
import { getRuntimeDataPath } from "@/lib/server/runtimeData";

import type { LiveVehicle } from "@/lib/bods/types";
import {
  getVehicleDestination,
  getVehicleRoute,
} from "@/lib/transit/servicePattern";

export type GtfsMatchStatus =
  | "matched"
  | "ambiguous"
  | "unmatched"
  | "unavailable";

export type GtfsMatchConfidence =
  | "high"
  | "low"
  | "none";

export interface GtfsRouteMatch {
  status: GtfsMatchStatus;
  confidence: GtfsMatchConfidence;

  operatorRef: string;
  routeShortName: string;
  destinationName: string;

  routeId?: string;
  routeIds: string[];

  timetablePatternCount: number;

  reason:
    | "exact_destination_match"
    | "multiple_route_ids"
    | "destination_not_found"
    | "missing_live_fields"
    | "index_not_available";
}

interface DestinationIndexMatch {
  routeId: string;
  directionId?: string;
  headsign?: string;
  originName?: string;
  destinationName?: string;
  tripCount?: number;
}

interface DestinationIndexEntry {
  key: string;

  operatorRef: string;
  operatorName: string;

  routeShortName: string;

  destinationLabel: string;
  normalisedDestination: string;

  routeIds: string[];
  matchCount: number;

  matches: DestinationIndexMatch[];
}

interface DestinationRouteIndex {
  generatedAt: string;

  summary?: {
    registeredRouteCount?: number;
    retainedTripCount?: number;
    endpointStopCount?: number;
    servicePatternCount?: number;
    destinationEntryCount?: number;
  };

  destinations: DestinationIndexEntry[];
}

interface CachedIndex {
  modifiedAtMs: number;
  entriesByKey:
    Map<string, DestinationIndexEntry>;
}

let cachedIndex:
  CachedIndex | undefined;

function cleanText(
  value: string | undefined,
): string {
  return String(value ?? "")
    .replaceAll("_", " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normaliseText(
  value: string,
): string {
  return cleanText(value)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function createMatchKey(
  operatorRef: string,
  routeShortName: string,
  destinationName: string,
): string {
  return [
    operatorRef.trim().toUpperCase(),
    cleanText(routeShortName),
    normaliseText(destinationName),
  ].join("::");
}

function getIndexPath(): string {
  return getRuntimeDataPath(
    "destination-route-index.json",
  );
}

function loadDestinationIndex():
  Map<string, DestinationIndexEntry> | undefined {
  const indexPath =
    getIndexPath();

  if (!fs.existsSync(indexPath)) {
    return undefined;
  }

  const fileStats =
    fs.statSync(indexPath);

  if (
    cachedIndex &&
    cachedIndex.modifiedAtMs ===
      fileStats.mtimeMs
  ) {
    return cachedIndex.entriesByKey;
  }

  try {
    const parsed =
      JSON.parse(
        fs.readFileSync(
          indexPath,
          "utf8",
        ),
      ) as DestinationRouteIndex;

    if (
      !Array.isArray(
        parsed.destinations,
      )
    ) {
      return undefined;
    }

    const entriesByKey =
      new Map<
        string,
        DestinationIndexEntry
      >();

    for (
      const entry
      of parsed.destinations
    ) {
      const key =
        createMatchKey(
          entry.operatorRef,
          entry.routeShortName,
          entry.destinationLabel,
        );

      entriesByKey.set(
        key,
        entry,
      );
    }

    cachedIndex = {
      modifiedAtMs:
        fileStats.mtimeMs,

      entriesByKey,
    };

    return entriesByKey;
  } catch (error) {
    console.error(
      "Could not load destination-route index:",
      error,
    );

    return undefined;
  }
}

export function matchLiveVehicleToGtfsRoute(
  vehicle: LiveVehicle,
): GtfsRouteMatch {
  const operatorRef =
    cleanText(
      vehicle.operatorRef,
    ).toUpperCase();

  const routeShortName =
    getVehicleRoute(vehicle);

  const destinationName =
    getVehicleDestination(
      vehicle,
    );

  const baseResult = {
    operatorRef,
    routeShortName,
    destinationName,
    routeIds: [],
    timetablePatternCount: 0,
  };

  if (
    !operatorRef ||
    routeShortName ===
      "Unknown route" ||
    destinationName ===
      "Unknown destination"
  ) {
    return {
      ...baseResult,

      status: "unmatched",
      confidence: "none",

      reason:
        "missing_live_fields",
    };
  }

  const entriesByKey =
    loadDestinationIndex();

  if (!entriesByKey) {
    return {
      ...baseResult,

      status: "unavailable",
      confidence: "none",

      reason:
        "index_not_available",
    };
  }

  const key =
    createMatchKey(
      operatorRef,
      routeShortName,
      destinationName,
    );

  const entry =
    entriesByKey.get(key);

  if (!entry) {
    return {
      ...baseResult,

      status: "unmatched",
      confidence: "none",

      reason:
        "destination_not_found",
    };
  }

  const routeIds =
    Array.from(
      new Set(
        entry.routeIds.map(
          (routeId) =>
            String(routeId),
        ),
      ),
    ).sort();

  if (routeIds.length === 1) {
    return {
      ...baseResult,

      status: "matched",
      confidence: "high",

      routeId:
        routeIds[0],

      routeIds,

      timetablePatternCount:
        entry.matchCount,

      reason:
        "exact_destination_match",
    };
  }

  if (routeIds.length > 1) {
    return {
      ...baseResult,

      status: "ambiguous",
      confidence: "low",

      routeIds,

      timetablePatternCount:
        entry.matchCount,

      reason:
        "multiple_route_ids",
    };
  }

  return {
    ...baseResult,

    status: "unmatched",
    confidence: "none",

    reason:
      "destination_not_found",
  };
}