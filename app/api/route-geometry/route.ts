import { publicRateLimitResponse } from '@/lib/server/publicRateLimit';
import {
  NextRequest,
  NextResponse,
} from "next/server";

import {
  getServiceGeometry,
} from "@/lib/transit/gtfsShapeGeometry";

export const dynamic =
  "force-dynamic";

export async function GET(
  request: NextRequest,
) {
  const limited = await publicRateLimitResponse(request, 'public:geometry', 120);
  if (limited) return limited;
  const operatorRef =
    request.nextUrl.searchParams
      .get("operatorRef")
      ?.trim();

  const routeShortName =
    (
      request.nextUrl.searchParams
        .get("routeShortName") ??
      request.nextUrl.searchParams
        .get("lineRef") ??
      request.nextUrl.searchParams
        .get("route")
    )?.trim();

  const destinationName =
    (
      request.nextUrl.searchParams
        .get("destinationName") ??
      request.nextUrl.searchParams
        .get("destination")
    )?.trim();

  if (
    !operatorRef ||
    !routeShortName ||
    !destinationName
  ) {
    return NextResponse.json(
      {
        error:
          "operatorRef, routeShortName and destinationName are required",
      },
      {
        status: 400,
      },
    );
  }

  const result =
    getServiceGeometry(
      operatorRef,
      routeShortName,
      destinationName,
    );

  return NextResponse.json(
    {
      generatedAt:
        new Date().toISOString(),

      ...result,
    },
    {
      headers: {
        "Cache-Control":
          "no-store",
      },
    },
  );
}
