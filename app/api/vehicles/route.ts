import { publicRateLimitResponse } from '@/lib/server/publicRateLimit';
import { queryProblem } from '@/lib/server/requestValidation';
import { TRANSPORT_DEPLOYMENT } from '@/lib/unibus/deployment';
import { fetchBodsLiveResponse } from '@/lib/server/bodsLiveCache';
import { getBodsApiKey } from '@/lib/server/env';
import { loadRoutePatterns } from '@/lib/unibus/runtime';
import {
  NextRequest,
  NextResponse,
} from "next/server";

import { parseSiriVm } from "@/lib/bods/parseSiriVm";
import type { LiveVehicle } from "@/lib/bods/types";
import { isInsideSurrey } from "@/lib/surrey/boundary";
import {
  matchLiveVehicleToGtfsRoute,
  type GtfsRouteMatch,
} from "@/lib/transit/gtfsDestinationMatcher";

export const dynamic =
  "force-dynamic";

const BODS_URL =
  "https://data.bus-data.dft.gov.uk/api/v1/datafeed/";

/**
 * Broad upstream request box containing Surrey.
 * The official Surrey polygon is applied after parsing.
 *
 * Format:
 * minLongitude,minLatitude,maxLongitude,maxLatitude
 */
const DEFAULT_SURREY_BOUNDING_BOX =
  TRANSPORT_DEPLOYMENT.bodsBoundingBox;

interface EnrichedLiveVehicle
  extends LiveVehicle {
  gtfsMatch: GtfsRouteMatch;
}

function deduplicateVehicles(
  vehicles: LiveVehicle[],
): LiveVehicle[] {
  const latestByVehicle =
    new Map<string, LiveVehicle>();

  for (const vehicle of vehicles) {
    const existing =
      latestByVehicle.get(
        vehicle.vehicleKey,
      );

    if (!existing) {
      latestByVehicle.set(
        vehicle.vehicleKey,
        vehicle,
      );

      continue;
    }

    const existingTime =
      existing.recordedAt
        ? Date.parse(
            existing.recordedAt,
          )
        : 0;

    const incomingTime =
      vehicle.recordedAt
        ? Date.parse(
            vehicle.recordedAt,
          )
        : 0;

    if (
      incomingTime >=
      existingTime
    ) {
      latestByVehicle.set(
        vehicle.vehicleKey,
        vehicle,
      );
    }
  }

  return Array.from(
    latestByVehicle.values(),
  );
}

function enrichVehiclesWithGtfs(
  vehicles: LiveVehicle[],
): EnrichedLiveVehicle[] {
  return vehicles.map(
    (vehicle) => ({
      ...vehicle,

      gtfsMatch:
        matchLiveVehicleToGtfsRoute(
          vehicle,
        ),
    }),
  );
}

function countByOperator(
  vehicles: LiveVehicle[],
): Record<string, number> {
  const counts:
    Record<string, number> = {};

  for (const vehicle of vehicles) {
    counts[vehicle.operatorRef] =
      (
        counts[
          vehicle.operatorRef
        ] ?? 0
      ) + 1;
  }

  return counts;
}

function countByFreshness(
  vehicles: LiveVehicle[],
): Record<string, number> {
  const counts:
    Record<string, number> = {
      live: 0,
      delayed: 0,
      stale: 0,
      unavailable: 0,
    };

  for (const vehicle of vehicles) {
    counts[vehicle.freshness] =
      (
        counts[
          vehicle.freshness
        ] ?? 0
      ) + 1;
  }

  return counts;
}

function countByGtfsMatch(
  vehicles:
    EnrichedLiveVehicle[],
): Record<string, number> {
  const counts:
    Record<string, number> = {
      matched: 0,
      ambiguous: 0,
      unmatched: 0,
      unavailable: 0,
    };

  for (const vehicle of vehicles) {
    const status =
      vehicle.gtfsMatch.status;

    counts[status] =
      (
        counts[status] ?? 0
      ) + 1;
  }

  return counts;
}

function calculateGtfsMatchRate(
  vehicles:
    EnrichedLiveVehicle[],
): number {
  if (vehicles.length === 0) {
    return 0;
  }

  const matchedCount =
    vehicles.filter(
      (vehicle) =>
        vehicle.gtfsMatch.status ===
        "matched",
    ).length;

  return Number(
    (
      matchedCount /
      vehicles.length
    ).toFixed(4),
  );
}

export async function GET(
  request: NextRequest,
) {
  const limited = await publicRateLimitResponse(request, 'public:vehicles', 180);
  if (limited) return limited;
  if (queryProblem(request.nextUrl.searchParams)) return NextResponse.json({error:'Invalid query.'},{status:400});
  const requestedBox = request.nextUrl.searchParams.get('boundingBox');
  if (requestedBox !== null && requestedBox.trim() !== DEFAULT_SURREY_BOUNDING_BOX) return NextResponse.json({error:'This deployment only supports its configured Surrey coverage.'},{status:400});
  const apiKey = getBodsApiKey();

  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "Live vehicle evidence is unavailable.",
      },
      {
        status: 503,
      },
    );
  }

  const operatorRef =
    request.nextUrl.searchParams
      .get("operatorRef")
      ?.trim();

  const lineRef =
    request.nextUrl.searchParams
      .get("lineRef")
      ?.trim();

  const boundingBox =
    DEFAULT_SURREY_BOUNDING_BOX;

  const debug =
    request.nextUrl.searchParams.get(
      "debug",
    ) === "1";

  /**
   * Default map responses exclude observations older
   * than the freshness thresholds.
   *
   * Analytics and debugging requests can include them
   * with ?includeUnavailable=1.
   */
  const includeUnavailable =
    request.nextUrl.searchParams.get(
      "includeUnavailable",
    ) === "1";

  const url =
    new URL(BODS_URL);

  url.searchParams.set(
    "api_key",
    apiKey,
  );

  url.searchParams.set(
    "boundingBox",
    boundingBox,
  );

  // All clients coalesce onto the same bounded provider snapshot; filters are local.

  try {
    const response =
      await fetchBodsLiveResponse(
        url.toString(),
        {
          cache: "no-store",

          signal:
            AbortSignal.timeout(
              30_000,
            ),

          headers: {
            Accept:
              "application/xml,text/xml,*/*",
          },
        },
      );

    if (!response.ok) {
      const responseBody =
        await response.text();

      console.error(
        "BODS response error",
        {
          status:
            response.status,

          body:
            'Provider error body withheld',
        },
      );

      return NextResponse.json(
        {
          error:
            `BODS returned ${response.status}`,

          details:
            process.env.NODE_ENV ===
            "development"
              ? responseBody.slice(
                  0,
                  500,
                )
              : undefined,
        },
        {
          status: 502,
        },
      );
    }

    const xml =
      await response.text();

    const parsedVehicles =
      parseSiriVm(xml);

    const deduplicatedVehicles =
      deduplicateVehicles(
        parsedVehicles,
      );

    /**
     * The upstream bounding box reduces the BODS
     * response size.
     *
     * This polygon check determines whether each
     * position is actually inside the Surrey
     * administrative boundary.
     */
    const surreyVehicles =
      deduplicatedVehicles.filter(
        (vehicle) =>
          (!operatorRef || vehicle.operatorRef === operatorRef) &&
          (!lineRef || vehicle.lineRef === lineRef) &&
          isInsideSurrey(
            vehicle.latitude,
            vehicle.longitude,
          ),
      );

    /**
     * The default endpoint is suitable for the live
     * map. Old observations remain available for
     * analytics through ?includeUnavailable=1.
     */
    const filteredVehicles =
      includeUnavailable
        ? surreyVehicles
        : surreyVehicles.filter(
            (vehicle) =>
              vehicle.freshness !==
              "unavailable",
          );

    /**
     * Enrich each returned live vehicle with an
     * automatic GTFS route match.
     *
     * Matching currently uses:
     * operator + public route + destination.
     */
    const namedOperators = new Map<string, Set<string>>();
    try {
      for (const pattern of (await loadRoutePatterns()).patterns) {
        const name = pattern.operatorName?.trim();
        if (!name) continue;
        const names = namedOperators.get(pattern.operatorRef) ?? new Set<string>();
        names.add(name); namedOperators.set(pattern.operatorRef, names);
      }
    } catch { /* Missing display metadata does not suppress live observations. */ }
    const vehicles =
      enrichVehiclesWithGtfs(
        filteredVehicles,
      ).map(vehicle => {
        const names = namedOperators.get(vehicle.operatorRef);
        return { ...vehicle, operatorName: names?.size === 1 ? [...names][0] : vehicle.operatorName };
      });

    const operators =
      Array.from(
        new Set(
          vehicles.map(
            (vehicle) =>
              vehicle.operatorRef,
          ),
        ),
      ).sort();

    const vehiclesByGtfsMatch =
      countByGtfsMatch(
        vehicles,
      );

    return NextResponse.json({
      generatedAt:
        new Date().toISOString(),

      sourceVehicleCount:
        deduplicatedVehicles.length,

      surreyVehicleCount:
        surreyVehicles.length,

      excludedOutsideSurrey:
        deduplicatedVehicles.length -
        surreyVehicles.length,

      excludedUnavailable:
        surreyVehicles.length -
        filteredVehicles.length,

      totalVehicles:
        vehicles.length,

      totalOperators:
        operators.length,

      operators,

      vehiclesByOperator:
        countByOperator(
          vehicles,
        ),

      vehiclesByFreshness:
        countByFreshness(
          vehicles,
        ),

      vehiclesByGtfsMatch,

      gtfsMatchRate:
        calculateGtfsMatchRate(
          vehicles,
        ),

      matchedVehicleCount:
        vehiclesByGtfsMatch
          .matched,

      ambiguousVehicleCount:
        vehiclesByGtfsMatch
          .ambiguous,

      unmatchedVehicleCount:
        vehiclesByGtfsMatch
          .unmatched,

      gtfsUnavailableVehicleCount:
        vehiclesByGtfsMatch
          .unavailable,

      vehicles,

      ...(debug
        ? {
            debug: {
              requestedUrl:
                url
                  .toString()
                  .replace(
                    /api_key=[^&]+/i,
                    "api_key=REDACTED",
                  ),

              boundingBox,

              operatorFilter:
                operatorRef ??
                "none",

              lineFilter:
                lineRef ??
                "none",

              includeUnavailable,

              parsedBeforeDeduplication:
                parsedVehicles.length,

              afterDeduplication:
                deduplicatedVehicles.length,

              afterSurreyBoundaryFilter:
                surreyVehicles.length,

              returnedVehicleCount:
                vehicles.length,

              gtfsMatches:
                vehiclesByGtfsMatch,

              gtfsMatchRate:
                calculateGtfsMatchRate(
                  vehicles,
                ),
            },
          }
        : {}),
    });
  } catch (error) {
    console.error(
      "Unable to retrieve BODS vehicles",
      error,
    );

    return NextResponse.json(
      {
        error:
          "Unable to retrieve live BODS data",
      },
      {
        status: 502,
      },
    );
  }
}
