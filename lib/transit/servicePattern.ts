import type { LiveVehicle } from "@/lib/bods/types";

export interface ServicePattern {
  key: string;
  operatorRef: string;
  route: string;
  destination: string;
  direction: string;
  label: string;
}

function cleanLabel(
  value: string | undefined,
  fallback: string,
): string {
  if (!value) {
    return fallback;
  }

  const cleaned = value
    .replaceAll("_", " ")
    .replace(/\s+/g, " ")
    .trim();

  return cleaned || fallback;
}

function normaliseKeyPart(
  value: string,
): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function getVehicleRoute(
  vehicle: LiveVehicle,
): string {
  return cleanLabel(
    vehicle.publishedLineName ??
      vehicle.lineRef,
    "Unknown route",
  );
}

export function getVehicleDestination(
  vehicle: LiveVehicle,
): string {
  return cleanLabel(
    vehicle.destinationName,
    "Unknown destination",
  );
}

export function getVehicleDirection(
  vehicle: LiveVehicle,
): string {
  return cleanLabel(
    vehicle.directionRef,
    "Unknown direction",
  );
}

export function getServicePattern(
  vehicle: LiveVehicle,
): ServicePattern {
  const route =
    getVehicleRoute(vehicle);

  const destination =
    getVehicleDestination(vehicle);

  const direction =
    getVehicleDirection(vehicle);

  const key = [
    vehicle.operatorRef,
    route,
    destination,
    direction,
  ]
    .map(normaliseKeyPart)
    .join("::");

  return {
    key,
    operatorRef:
      vehicle.operatorRef,
    route,
    destination,
    direction,

    /**
     * Passenger-facing label.
     * Direction remains in the internal key but is hidden
     * because destination is clearer than inbound/outbound.
     */
    label:
      `${route} → ${destination}`,
  };
}