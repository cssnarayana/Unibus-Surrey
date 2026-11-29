import surreyBoundary from "@/data/reference/surrey-boundary.json";

type Position = [number, number];

type LinearRing = Position[];

type PolygonCoordinates = LinearRing[];

type MultiPolygonCoordinates = PolygonCoordinates[];

interface PolygonGeometry {
  type: "Polygon";
  coordinates: PolygonCoordinates;
}

interface MultiPolygonGeometry {
  type: "MultiPolygon";
  coordinates: MultiPolygonCoordinates;
}

type BoundaryGeometry =
  | PolygonGeometry
  | MultiPolygonGeometry;

interface BoundaryFeature {
  geometry: BoundaryGeometry | null;
}

interface BoundaryFeatureCollection {
  features: BoundaryFeature[];
}

const boundary =
  surreyBoundary as unknown as BoundaryFeatureCollection;

/**
 * Ray-casting point-in-ring test.
 *
 * GeoJSON positions use:
 * [longitude, latitude]
 */
function isPointInsideRing(
  longitude: number,
  latitude: number,
  ring: LinearRing,
): boolean {
  let inside = false;

  for (
    let currentIndex = 0,
      previousIndex = ring.length - 1;
    currentIndex < ring.length;
    previousIndex = currentIndex,
      currentIndex += 1
  ) {
    const [currentLongitude, currentLatitude] =
      ring[currentIndex];

    const [previousLongitude, previousLatitude] =
      ring[previousIndex];

    const crossesLatitude =
      currentLatitude > latitude !==
      previousLatitude > latitude;

    if (!crossesLatitude) {
      continue;
    }

    const longitudeAtIntersection =
      ((previousLongitude - currentLongitude) *
        (latitude - currentLatitude)) /
        (previousLatitude - currentLatitude) +
      currentLongitude;

    if (longitude < longitudeAtIntersection) {
      inside = !inside;
    }
  }

  return inside;
}

/**
 * The first ring is the exterior boundary.
 * Remaining rings represent holes.
 */
function isPointInsidePolygon(
  longitude: number,
  latitude: number,
  polygon: PolygonCoordinates,
): boolean {
  const exteriorRing = polygon[0];

  if (
    !exteriorRing ||
    !isPointInsideRing(
      longitude,
      latitude,
      exteriorRing,
    )
  ) {
    return false;
  }

  const holes = polygon.slice(1);

  for (const hole of holes) {
    if (
      isPointInsideRing(
        longitude,
        latitude,
        hole,
      )
    ) {
      return false;
    }
  }

  return true;
}

function isPointInsideGeometry(
  longitude: number,
  latitude: number,
  geometry: BoundaryGeometry,
): boolean {
  if (geometry.type === "Polygon") {
    return isPointInsidePolygon(
      longitude,
      latitude,
      geometry.coordinates,
    );
  }

  return geometry.coordinates.some(
    (polygon) =>
      isPointInsidePolygon(
        longitude,
        latitude,
        polygon,
      ),
  );
}

export function isInsideSurrey(
  latitude: number,
  longitude: number,
): boolean {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180 ||
    (latitude === 0 && longitude === 0)
  ) {
    return false;
  }

  return boundary.features.some(
    (feature) =>
      feature.geometry !== null &&
      isPointInsideGeometry(
        longitude,
        latitude,
        feature.geometry,
      ),
  );
}