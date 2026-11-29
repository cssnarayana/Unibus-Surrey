import { distanceMeters, projectPointToSegmentMetres } from '@/lib/geo/geometry';
import type { PassengerLocation } from '@/lib/geo/passengerLocation';
export interface RideReminderStop { atco: string; lat: number; lon: number; routeOrder: number }
export function evaluateRideReminder(stops: RideReminderStop[], location: PassengerLocation, previousProgress: number | null, nowMs = Date.now()): {status:'uncertain'} | {status:'located';progress:number;phase:'armed'|'prepare'|'next'|'arriving';distanceM:number} {
  const age=nowMs-Date.parse(location.recordedAt);
  if (stops.some(stop=>!Number.isFinite(stop.lat)||!Number.isFinite(stop.lon))) return {status:'uncertain'};
  if (stops.length<2 || !Number.isFinite(age) || age<0 || age>15000 ||
      !Number.isFinite(location.accuracyM) || location.accuracyM<0 || location.accuracyM>100) return {status:'uncertain'};
  const point={lat:location.lat,lon:location.lng};
  if (!Number.isFinite(point.lat)||!Number.isFinite(point.lon)||Math.abs(point.lat)>90||Math.abs(point.lon)>180) return {status:'uncertain'};
  const candidates=stops.slice(0,-1).map((stop,index)=>({index,...projectPointToSegmentMetres(point,stop,stops[index+1])}));
  candidates.sort((a,b)=>a.distanceM-b.distanceM);
  const best=candidates[0];
  if (!best || best.distanceM>75 || candidates.some(other=>Math.abs(other.index-best.index)>1 && other.distanceM<=best.distanceM+location.accuracyM)) return {status:'uncertain'};
  const progress=stops[best.index].routeOrder+best.fraction;
  if (previousProgress!==null && progress<previousProgress-0.1) return {status:'uncertain'};
  const target=stops[stops.length-1],distanceM=distanceMeters(point,target);
  const phase=progress>=target.routeOrder-1 && distanceM+location.accuracyM<=230 ? 'arriving'
    : progress>=target.routeOrder-2 ? 'next' : progress>=target.routeOrder-3 ? 'prepare' : 'armed';
  return {status:'located',progress,phase,distanceM};
}
