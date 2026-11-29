export type StopDirection = 'outbound' | 'return' | 'terminal';

export type StopGroup = 'Guildford Town' | 'Stag Hill Campus' | 'Manor Park Campus';

export type PlannerRole = 'from' | 'to';

export interface RouteStop {
  atco: string;
  name: string;
  plannerLabel: string;
  shortLabel: string;
  lat: number;
  lng: number;
  direction: StopDirection;
  group: StopGroup;
  order: number;
  canBoard: boolean;
  canAlight: boolean;
}

export interface StopTime {
  t: string;
  s: number;
  a: 'pickUp' | 'setDown' | 'pickUpAndSetDown' | string;
}

export interface TimetableJourney {
  dep: string;
  period: 'summer' | 'termTime';
  type: 'weekday' | 'saturday' | 'sunday';
  band: 'amPeak' | 'offPeak' | 'pmPeak' | 'evening' | 'earlyMorning';
  days: string[];
  operStart: string;
  operEnd: string;
  stops: Record<string, StopTime>;
}

export interface TimetableCompact {
  version: string;
  route: string;
  generatedAt: string;
  stopOrder: string[];
  journeys: TimetableJourney[];
}

export interface Departure {
  atco: string;
  stopName: string;
  time: string;
  timeSecs: number;
  minsUntil: number;
  period: 'summer' | 'termTime';
  scheduleType: 'weekday' | 'saturday' | 'sunday';
  timeBand: string;
  isNightBus: boolean;
  destination: string;
  journeyIndex: number;
}

export interface JourneyTimePair {
  fromStop: string;
  toStop: string;
  fromTime: string;
  toTime: string;
  durationMins: number;
  timeBand: string;
  scheduleType: string;
  period: string;
}

export interface LiveBus {
  vehicleRef: string;
  lineRef?: string;
  lat: number;
  lon: number;
  bearing?: number;
  recordedAt?: string;
}
