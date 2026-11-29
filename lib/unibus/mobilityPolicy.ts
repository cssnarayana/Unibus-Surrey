export const WALKING_METRES_PER_MINUTE = 80;
export const WALK_ROUTE_DISTANCE_FACTOR = 1.25;
export const MAX_CATCH_UP_WALK_DISTANCE_M = 1_300;
export const MIN_CATCH_MARGIN_MINUTES = 1;
export const PREFERRED_CATCH_MARGIN_MINUTES = 3;

export function estimateWalkingJourney(
  straightLineDistanceM: number,
): {
  distanceM: number;
  minutes: number;
} {
  const distanceM =
    Math.max(
      0,
      Math.round(
        straightLineDistanceM *
          WALK_ROUTE_DISTANCE_FACTOR,
      ),
    );

  return {
    distanceM,
    minutes:
      distanceM === 0
        ? 0
        : Math.max(
            1,
            Math.ceil(
              distanceM /
                WALKING_METRES_PER_MINUTE,
            ),
          ),
  };
}
