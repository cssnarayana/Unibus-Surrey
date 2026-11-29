export type PassengerType =
  | 'adult'
  | 'student'
  | 'child'
  | 'u16'
  | 'youngPerson'
  | 'senior'
  | 'group';

export type TicketProductKind =
  | 'single'
  | 'return'
  | 'openReturn'
  | 'day'
  | 'weekly'
  | 'monthly'
  | 'period'
  | 'group'
  | 'unknown';

export interface StopPlaceMember {
  atco: string;
  stopId: string;
  stopCode: string | null;
  name: string;
  lat: number;
  lon: number;
  platformCode: string | null;
  parentStation: string | null;
}

export interface StopPlace {
  placeId: string;
  name: string;
  normalisedName: string;
  lat: number;
  lon: number;
  memberAtcos: string[];
  members: StopPlaceMember[];
  routes: Array<{
    routeId: string;
    routeShortName: string;
    routeLongName: string;
    operatorRef: string;
    operatorName: string;
  }>;
  operators: string[];
}

export interface StopPlacesFile {
  version: number;
  generatedAt: string;
  summary: {
    stopPointCount: number;
    placeCount: number;
    groupedPlaceCount: number;
    largestPlaceMemberCount: number;
  };
  places: StopPlace[];
  byAtco: Record<string, string>;
}

export interface RoutePattern {
  patternId: string;
  routeId: string;
  routeShortName: string;
  routeLongName: string;
  operatorRef: string;
  operatorName: string;
  directionId: number | null;
  stopAtcos: string[];
  tripCount: number;
}

export interface FareV3Price {
  startZone: string;
  endZone: string;
  amount: number;
  amountSource: string;
}

export interface FareV3Entry {
  catalogueId: string;
  datasetId: number;
  datasetUpdatedAt: string | null;
  operatorRefs: string[];
  operatorNames: string[];
  datasetOperatorName: string;
  file: string;
  routeCodes: string[];
  fareTableId: string;
  tariffIds: string[];
  passengerTypes: PassengerType[];
  productKind: TicketProductKind;
  productId: string;
  productName: string;
  validFrom: string | null;
  validTo: string | null;
  stopZones: Record<string, string[]>;
  prices: FareV3Price[];
}

export interface FareV3Catalogue {
  version: 3;
  generatedAt: string;
  sourceFreshness: {
    checkedAt: string;
    datasetIndexGeneratedAt: string | null;
    staleCacheRejected: boolean;
  };
  summary: Record<string, number>;
  entries: FareV3Entry[];
  failures: Array<Record<string, unknown>>;
}

export interface TimetableStop {
  atco: string;
  sequence: number;
  arrivalSecs: number | null;
  departureSecs: number | null;
  pickupType: number | null;
  dropOffType: number | null;
}

export interface TimetableTrip {
  tripId: string;
  serviceId: string;
  headsign: string;
  stops: TimetableStop[];
}

export interface TimetablePattern {
  patternId: string;
  routeId: string;
  routeShortName: string;
  routeLongName: string;
  operatorRef: string;
  operatorName: string;
  directionId: number | null;
  stopAtcos: string[];
  trips: TimetableTrip[];
}

export interface TimetableService {
  weekdays: number[];
  startDate: string | null;
  endDate: string | null;
  exceptions: Record<string, number>;
}

export interface TimetableFile {
  version: number;
  generatedAt: string;
  timezone: 'Europe/London';
  services: Record<string, TimetableService>;
  patterns: Record<string, TimetablePattern>;
}
