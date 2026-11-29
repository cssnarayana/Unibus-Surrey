export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface SegmentProjection {
  distanceM: number;
  fraction: number;
}

const EARTH_RADIUS_M = 6_371_000;
const METRES_PER_LATITUDE_DEGREE = 110_540;
const METRES_PER_LONGITUDE_DEGREE = 111_320;

export function distanceMeters(
  left: GeoPoint,
  right: GeoPoint,
): number {
  const latitude1 = toRadians(left.lat);
  const latitude2 = toRadians(right.lat);
  const latitudeDelta = toRadians(right.lat - left.lat);
  const longitudeDelta = toRadians(right.lon - left.lon);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(latitude1) *
      Math.cos(latitude2) *
      Math.sin(longitudeDelta / 2) ** 2;

  return 2 * EARTH_RADIUS_M *
    Math.asin(
      Math.sqrt(
        clamp(haversine, 0, 1),
      ),
    );
}

export function projectPointToSegmentMetres(
  point: GeoPoint,
  start: GeoPoint,
  end: GeoPoint,
  referenceLatitudeDegrees = (point.lat + start.lat + end.lat) / 3,
): SegmentProjection {
  const referenceLatitude =
    toRadians(
      referenceLatitudeDegrees,
    );

  const toXY = (candidate: GeoPoint) => ({
    x:
      candidate.lon *
      METRES_PER_LONGITUDE_DEGREE *
      Math.cos(referenceLatitude),
    y:
      candidate.lat *
      METRES_PER_LATITUDE_DEGREE,
  });

  const projectedPoint = toXY(point);
  const projectedStart = toXY(start);
  const projectedEnd = toXY(end);
  const segmentX = projectedEnd.x - projectedStart.x;
  const segmentY = projectedEnd.y - projectedStart.y;
  const denominator =
    segmentX * segmentX +
    segmentY * segmentY;
  const fraction =
    denominator <= 0
      ? 0
      : clamp(
          (
            (projectedPoint.x - projectedStart.x) * segmentX +
            (projectedPoint.y - projectedStart.y) * segmentY
          ) / denominator,
          0,
          1,
        );
  const closestX = projectedStart.x + fraction * segmentX;
  const closestY = projectedStart.y + fraction * segmentY;

  return {
    fraction,
    distanceM: Math.hypot(
      projectedPoint.x - closestX,
      projectedPoint.y - closestY,
    ),
  };
}

export function initialBearingDegrees(
  start: GeoPoint,
  end: GeoPoint,
): number {
  const latitude1 = toRadians(start.lat);
  const latitude2 = toRadians(end.lat);
  const longitudeDelta = toRadians(end.lon - start.lon);
  const y =
    Math.sin(longitudeDelta) *
    Math.cos(latitude2);
  const x =
    Math.cos(latitude1) * Math.sin(latitude2) -
    Math.sin(latitude1) *
      Math.cos(latitude2) *
      Math.cos(longitudeDelta);

  return (
    toDegrees(
      Math.atan2(y, x),
    ) + 360
  ) % 360;
}

export function angularDifferenceDegrees(
  left: number,
  right: number,
): number {
  return Math.abs(
    ((left - right + 180) % 360 + 360) % 360 - 180,
  );
}

function toRadians(value: number): number {
  return value * Math.PI / 180;
}

function toDegrees(value: number): number {
  return value * 180 / Math.PI;
}

function clamp(
  value: number,
  minimum: number,
  maximum: number,
): number {
  return Math.min(
    maximum,
    Math.max(minimum, value),
  );
}
