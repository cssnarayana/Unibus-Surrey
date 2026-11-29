import type { TimetableTrip } from '@/lib/unibus/types';
export function exactTripLeg(trip: TimetableTrip, boardAtco: string, alightAtco: string, boardIndex?: number, alightIndex?: number): {boardIndex:number;alightIndex:number} | null {
  const valid = (b: number, a: number) => {
    if (!Number.isInteger(b) || !Number.isInteger(a) || b < 0 || a <= b || a >= trip.stops.length) return false;
    const board=trip.stops[b], alight=trip.stops[a];
    const departure=board.departureSecs??board.arrivalSecs, arrival=alight.arrivalSecs??alight.departureSecs;
    return board.atco===boardAtco && alight.atco===alightAtco &&
      (board.pickupType===null || board.pickupType===0) && (alight.dropOffType===null || alight.dropOffType===0) &&
      departure!==null && arrival!==null && arrival>=departure;
  };
  if (boardIndex!==undefined || alightIndex!==undefined) return valid(boardIndex!,alightIndex!) ? {boardIndex:boardIndex!,alightIndex:alightIndex!} : null;
  let result: {boardIndex:number;alightIndex:number} | null = null;
  for(let b=0;b<trip.stops.length;b++) for(let a=b+1;a<trip.stops.length;a++) {
    if (!valid(b,a)) continue;
    if (result) return null; // repeated occurrences require explicit sequence indices
    result={boardIndex:b,alightIndex:a};
  }
  return result;
}
