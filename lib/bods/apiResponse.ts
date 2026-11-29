import type {
  LiveVehicle,
  VehicleFreshness,
} from "./types";

import type {
  GtfsMatchStatus,
  GtfsRouteMatch,
} from "@/lib/transit/gtfsDestinationMatcher";

export type FreshnessCounts = Record<
  VehicleFreshness,
  number
>;

export type GtfsMatchCounts = Record<
  GtfsMatchStatus,
  number
>;

export interface EnrichedLiveVehicle
  extends LiveVehicle {
  gtfsMatch: GtfsRouteMatch;
}

export interface VehiclesApiDebug {
  requestedUrl: string;
  boundingBox: string;

  operatorFilter: string;
  lineFilter: string;

  includeUnavailable: boolean;

  parsedBeforeDeduplication: number;
  afterDeduplication: number;
  afterSurreyBoundaryFilter: number;
  returnedVehicleCount: number;

  gtfsMatches: GtfsMatchCounts;
  gtfsMatchRate: number;
}

export interface VehiclesApiResponse {
  generatedAt: string;

  sourceVehicleCount: number;
  surreyVehicleCount: number;

  excludedOutsideSurrey: number;
  excludedUnavailable: number;

  totalVehicles: number;
  totalOperators: number;

  operators: string[];

  vehiclesByOperator:
    Record<string, number>;

  vehiclesByFreshness:
    FreshnessCounts;

  vehiclesByGtfsMatch:
    GtfsMatchCounts;

  /**
   * Decimal proportion from 0 to 1.
   *
   * Examples:
   * 1 = 100%
   * 0.75 = 75%
   */
  gtfsMatchRate: number;

  matchedVehicleCount: number;
  ambiguousVehicleCount: number;
  unmatchedVehicleCount: number;

  gtfsUnavailableVehicleCount:
    number;

  vehicles:
    EnrichedLiveVehicle[];

  debug?: VehiclesApiDebug;
}