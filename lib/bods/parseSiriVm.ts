import { XMLParser } from "fast-xml-parser";

import {
  calculateAgeSeconds,
  getFreshness,
} from "./freshness";
import type { LiveVehicle } from "./types";

type UnknownRecord = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
});

function asRecord(
  value: unknown,
): UnknownRecord {
  if (Array.isArray(value)) {
    return asRecord(value[0]);
  }

  if (
    value !== null &&
    typeof value === "object"
  ) {
    return value as UnknownRecord;
  }

  return {};
}

function asArray<T>(
  value: T | T[] | undefined,
): T[] {
  if (value === undefined) {
    return [];
  }

  return Array.isArray(value)
    ? value
    : [value];
}

function asString(
  value: unknown,
): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();

    return trimmed.length > 0
      ? trimmed
      : undefined;
  }

  if (
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return String(value);
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const result = asString(item);

      if (result) {
        return result;
      }
    }

    return undefined;
  }

  if (
    value !== null &&
    typeof value === "object"
  ) {
    const record =
      value as UnknownRecord;

    return (
      asString(record["#text"]) ??
      asString(record["_"]) ??
      asString(record.value)
    );
  }

  return undefined;
}

function asNumber(
  value: unknown,
): number | undefined {
  const stringValue =
    asString(value);

  if (!stringValue) {
    return undefined;
  }

  const parsedValue =
    Number(stringValue);

  return Number.isFinite(
    parsedValue,
  )
    ? parsedValue
    : undefined;
}

function getVehicleJourneyRef(
  journey: UnknownRecord,
): string | undefined {
  const framedVehicleJourneyRef =
    asRecord(
      journey.FramedVehicleJourneyRef,
    );

  return (
    asString(
      journey.VehicleJourneyRef,
    ) ??
    asString(
      framedVehicleJourneyRef
        .DatedVehicleJourneyRef,
    ) ??
    asString(
      journey.DatedVehicleJourneyRef,
    )
  );
}

export function parseSiriVm(
  xml: string,
): LiveVehicle[] {
  const parsed =
    asRecord(parser.parse(xml));

  const siri =
    asRecord(parsed.Siri);

  const serviceDelivery =
    asRecord(
      siri.ServiceDelivery,
    );

  const deliveries =
    asArray(
      serviceDelivery
        .VehicleMonitoringDelivery,
    );

  const receivedAt =
    new Date();

  const receivedAtIso =
    receivedAt.toISOString();

  const vehicles:
    LiveVehicle[] = [];

  for (
    const deliveryValue
    of deliveries
  ) {
    const delivery =
      asRecord(deliveryValue);

    const activities =
      asArray(
        delivery.VehicleActivity,
      );

    for (
      const activityValue
      of activities
    ) {
      const activity =
        asRecord(activityValue);

      const journey =
        asRecord(
          activity
            .MonitoredVehicleJourney,
        );

      const location =
        asRecord(
          journey.VehicleLocation,
        );

      const latitude =
        asNumber(
          location.Latitude,
        );

      const longitude =
        asNumber(
          location.Longitude,
        );

      const vehicleRef =
        asString(
          journey.VehicleRef,
        );

      const operatorRef =
        asString(
          journey.OperatorRef,
        );

      if (
        latitude === undefined ||
        longitude === undefined ||
        !vehicleRef ||
        !operatorRef
      ) {
        continue;
      }

      const recordedAt =
        asString(
          activity.RecordedAtTime,
        ) ??
        asString(
          journey.RecordedAtTime,
        );

      const ageSeconds =
        calculateAgeSeconds(
          recordedAt,
          receivedAt,
        );

      const vehicleJourneyRef =
        getVehicleJourneyRef(
          journey,
        );

      vehicles.push({
        vehicleKey:
          `${operatorRef}::${vehicleRef}`,

        vehicleRef,
        operatorRef,

        lineRef:
          asString(
            journey.LineRef,
          ),

        publishedLineName:
          asString(
            journey
              .PublishedLineName,
          ),

        vehicleJourneyRef,

        blockRef:
          asString(
            journey.BlockRef,
          ),

        originRef:
          asString(
            journey.OriginRef,
          ),

        destinationRef:
          asString(
            journey.DestinationRef,
          ),

        originAimedDepartureTime:
          asString(
            journey.OriginAimedDepartureTime,
          ),

        destinationAimedArrivalTime:
          asString(
            journey.DestinationAimedArrivalTime,
          ),

        destinationName:
          asString(
            journey
              .DestinationName,
          ),

        directionRef:
          asString(
            journey.DirectionRef,
          ),

        latitude,
        longitude,

        bearing:
          asNumber(
            journey.Bearing,
          ),

        recordedAt,
        receivedAt:
          receivedAtIso,

        ageSeconds,

        freshness:
          getFreshness(
            ageSeconds,
          ),
      });
    }
  }

  return vehicles;
}