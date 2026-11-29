export type VehicleFreshness =
  | "live"
  | "delayed"
  | "stale"
  | "unavailable";

export interface LiveVehicle {
  /**
   * Composite identifier because vehicle references may overlap
   * between different operators.
   */
  vehicleKey: string;
  vehicleRef: string;

  operatorRef: string;
  operatorName?: string;

  lineRef?: string;
  publishedLineName?: string;
  vehicleJourneyRef?: string;
  blockRef?: string;

  originRef?: string;
  destinationRef?: string;
  originAimedDepartureTime?: string;
  destinationAimedArrivalTime?: string;

  destinationName?: string;
  directionRef?: string;

  latitude: number;
  longitude: number;
  bearing?: number;

  /**
   * Time the operator recorded the vehicle position.
   */
  recordedAt?: string;

  /**
   * Time UniBus received and processed the observation.
   */
  receivedAt: string;

  ageSeconds?: number;
  freshness: VehicleFreshness;
}
