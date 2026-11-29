import fs from "node:fs";
import { getRuntimeDataPath } from "@/lib/server/runtimeData";

export type GeometrySource =
  | "gtfs_shape"
  | "stop_sequence";

export type GeometryQuality =
  | "detailed"
  | "approximate"
  | "mixed"
  | "none";

export type ServiceGeometryStatus =
  | "matched"
  | "unmatched"
  | "unavailable";

export type ServiceGeometryReason =
  | "exact_destination_geometry"
  | "destination_not_found"
  | "index_not_available"
  | "shape_geometry_missing";

export interface GtfsShapeGeometry {
  shapeId: string;
  source: GeometrySource;
  pointCount: number;
  points: [number, number][];
}

export interface ServiceGeometryResult {
  status: ServiceGeometryStatus;
  reason: ServiceGeometryReason;

  operatorRef: string;
  routeShortName: string;
  destinationName: string;

  matchedDestinationLabel?: string;

  routeIds: string[];
  shapeCount: number;
  totalPointCount: number;

  geometrySources: GeometrySource[];
  geometryQuality: GeometryQuality;

  sourceGeneratedAt?: string;
  shapes: GtfsShapeGeometry[];
}

interface GeometryDestination {
  key: string;
  operatorRef: string;
  operatorName: string;
  routeShortName: string;
  destinationLabel: string;
  normalisedDestination: string;
  routeIds: string[];
  shapeIds: string[];
  shapeCount: number;
  geometrySources?: GeometrySource[];
}

interface SurreyGeometryCatalogue {
  generatedAt: string;

  destinations: GeometryDestination[];

  shapes: Record<
    string,
    {
      shapeId: string;
      source?: GeometrySource;
      pointCount: number;
      points: [number, number][];
    }
  >;
}

interface CachedCatalogue {
  modifiedAtMs: number;
  catalogue: SurreyGeometryCatalogue;
  destinationByLookupKey: Map<
    string,
    GeometryDestination
  >;
}

let cachedCatalogue:
  | CachedCatalogue
  | undefined;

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

function normaliseOperatorRef(
  value: string,
): string {
  return cleanText(value)
    .toUpperCase();
}

function normaliseRoute(
  value: string,
): string {
  return cleanText(value)
    .toUpperCase();
}

function createLookupKey(
  operatorRef: string,
  routeShortName: string,
  destinationName: string,
): string {
  return [
    normaliseOperatorRef(
      operatorRef,
    ),

    normaliseRoute(
      routeShortName,
    ),

    normaliseText(
      destinationName,
    ),
  ].join("::");
}

function getCataloguePath(): string {
  return getRuntimeDataPath(
    "surrey-route-geometry.json",
  );
}

function isCoordinatePair(
  value: unknown,
): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  );
}

function loadCatalogue():
  | CachedCatalogue
  | undefined {
  const cataloguePath =
    getCataloguePath();

  if (
    !fs.existsSync(
      cataloguePath,
    )
  ) {
    return undefined;
  }

  const fileStats =
    fs.statSync(
      cataloguePath,
    );

  if (
    cachedCatalogue &&
    cachedCatalogue.modifiedAtMs ===
      fileStats.mtimeMs
  ) {
    return cachedCatalogue;
  }

  try {
    const parsed =
      JSON.parse(
        fs.readFileSync(
          cataloguePath,
          "utf8",
        ),
      ) as SurreyGeometryCatalogue;

    if (
      !Array.isArray(
        parsed.destinations,
      ) ||
      !parsed.shapes ||
      typeof parsed.shapes !==
        "object"
    ) {
      console.error(
        "Surrey geometry catalogue has an invalid structure.",
      );

      return undefined;
    }

    const destinationByLookupKey =
      new Map<
        string,
        GeometryDestination
      >();

    for (
      const destination
      of parsed.destinations
    ) {
      destinationByLookupKey.set(
        createLookupKey(
          destination.operatorRef,
          destination.routeShortName,
          destination.destinationLabel,
        ),
        destination,
      );

      if (
        destination.normalisedDestination
      ) {
        destinationByLookupKey.set(
          [
            normaliseOperatorRef(
              destination.operatorRef,
            ),

            normaliseRoute(
              destination.routeShortName,
            ),

            normaliseText(
              destination.normalisedDestination,
            ),
          ].join("::"),
          destination,
        );
      }
    }

    cachedCatalogue = {
      modifiedAtMs:
        fileStats.mtimeMs,

      catalogue:
        parsed,

      destinationByLookupKey,
    };

    return cachedCatalogue;
  } catch (error) {
    console.error(
      "Could not load the Surrey geometry catalogue:",
      error,
    );

    return undefined;
  }
}

function getGeometryQuality(
  geometrySources: GeometrySource[],
): GeometryQuality {
  const hasDetailed =
    geometrySources.includes(
      "gtfs_shape",
    );

  const hasApproximate =
    geometrySources.includes(
      "stop_sequence",
    );

  if (
    hasDetailed &&
    hasApproximate
  ) {
    return "mixed";
  }

  if (hasDetailed) {
    return "detailed";
  }

  if (hasApproximate) {
    return "approximate";
  }

  return "none";
}

export function getServiceGeometry(
  operatorRefValue: string,
  routeShortNameValue: string,
  destinationNameValue: string,
): ServiceGeometryResult {
  const operatorRef =
    normaliseOperatorRef(
      operatorRefValue,
    );

  const routeShortName =
    cleanText(
      routeShortNameValue,
    );

  const destinationName =
    cleanText(
      destinationNameValue,
    );

  const baseResult = {
    operatorRef,
    routeShortName,
    destinationName,

    routeIds: [],
    shapeCount: 0,
    totalPointCount: 0,

    geometrySources: [],
    geometryQuality:
      "none" as const,

    shapes: [],
  };

  const loaded =
    loadCatalogue();

  if (!loaded) {
    return {
      ...baseResult,

      status:
        "unavailable",

      reason:
        "index_not_available",
    };
  }

  const destination =
    loaded
      .destinationByLookupKey
      .get(
        createLookupKey(
          operatorRef,
          routeShortName,
          destinationName,
        ),
      );

  if (!destination) {
    return {
      ...baseResult,

      status:
        "unmatched",

      reason:
        "destination_not_found",

      sourceGeneratedAt:
        loaded.catalogue
          .generatedAt,
    };
  }

  const shapes =
    destination.shapeIds
      .map(
        (shapeId) => {
          const sourceShape =
            loaded.catalogue
              .shapes[
                shapeId
              ];

          if (
            !sourceShape ||
            !Array.isArray(
              sourceShape.points,
            )
          ) {
            return undefined;
          }

          const points =
            sourceShape.points
              .filter(
                isCoordinatePair,
              )
              .map(
                (point) =>
                  [
                    Number(
                      point[0],
                    ),

                    Number(
                      point[1],
                    ),
                  ] as [
                    number,
                    number,
                  ],
              );

          if (
            points.length < 2
          ) {
            return undefined;
          }

          return {
            shapeId,

            source:
              sourceShape.source ??
              "gtfs_shape",

            pointCount:
              points.length,

            points,
          } satisfies GtfsShapeGeometry;
        },
      )
      .filter(
        (
          shape,
        ): shape is GtfsShapeGeometry =>
          Boolean(shape),
      );

  const geometrySources =
    Array.from(
      new Set(
        shapes.map(
          (shape) =>
            shape.source,
        ),
      ),
    ).sort() as GeometrySource[];

  const totalPointCount =
    shapes.reduce(
      (total, shape) =>
        total +
        shape.pointCount,
      0,
    );

  if (
    shapes.length === 0
  ) {
    return {
      ...baseResult,

      status:
        "unavailable",

      reason:
        "shape_geometry_missing",

      matchedDestinationLabel:
        destination.destinationLabel,

      routeIds:
        destination.routeIds,

      sourceGeneratedAt:
        loaded.catalogue
          .generatedAt,
    };
  }

  return {
    status:
      "matched",

    reason:
      "exact_destination_geometry",

    operatorRef,
    routeShortName,
    destinationName,

    matchedDestinationLabel:
      destination.destinationLabel,

    routeIds:
      destination.routeIds,

    shapeCount:
      shapes.length,

    totalPointCount,

    geometrySources,

    geometryQuality:
      getGeometryQuality(
        geometrySources,
      ),

    sourceGeneratedAt:
      loaded.catalogue
        .generatedAt,

    shapes,
  };
}