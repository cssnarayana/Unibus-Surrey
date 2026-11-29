import './unibus-test-loader.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const {leaveByEpoch,leaveTime,selectedVehicleArrival,tightenLeaveTime}=await import('../lib/passenger/leaveTime.ts');
const {busArrivals,addCatchDeadlines}=await import('../lib/passenger/busArrival.ts');
const {estimateCatchability}=await import('../lib/unibus/catchability.ts');
const {loadStopPlaces,loadTimetable}=await import('../lib/unibus/runtime.ts');
const now=Date.parse('2026-09-03T23:57:00Z'),iso=ms=>new Date(ms).toISOString();
const expiry=iso(now+20000),arrival=iso(now+600001);
const stop={catchable:true,estimatedAt:arrival,leaveByAt:iso(leaveByEpoch(arrival,4,2)),walkMinutes:4,safetyBufferMinutes:2};
assert.equal(stop.leaveByAt,iso(now+180001));
assert.equal(leaveTime(stop,now,expiry).minutes,3);
assert.equal(leaveTime(stop,now+1,expiry).minutes,3);
assert.equal(leaveTime(stop,now+2,expiry).minutes,2,'floor leave minutes; never round up spare time');
assert.equal(leaveTime(stop,now+20000,expiry),null,'strict presentation expiry');
assert.equal(leaveTime({...stop,catchable:false},now,expiry),null);
assert.equal(leaveTime({...stop,leaveByAt:iso(now+180002)},now,expiry),null,'cannot erode minimum margin');
assert.equal(leaveTime({...stop,estimatedAt:'00:07'},now,expiry),null,'HH:mm cannot define a date');
for(const bad of [NaN,Infinity,-1])assert.ok(Number.isNaN(leaveByEpoch(arrival,bad,2)));
assert.ok(Number.isNaN(leaveByEpoch(arrival,4,1)));
assert.equal(leaveTime(stop,NaN,expiry),null);
const tight={...stop,estimatedAt:iso(now+360001),leaveByAt:iso(leaveByEpoch(iso(now+360001),4,2))};
assert.equal(leaveTime(tight,now,expiry),null,'6 min 1 sec must not be rounded into 7 min catchability');
const immediate={...stop,estimatedAt:iso(now+420000),leaveByAt:iso(now)};
assert.equal(leaveTime(immediate,now,expiry).kind,'leave_now');
assert.equal(leaveTime(immediate,now+1,expiry),null);
assert.equal(leaveTime(tightenLeaveTime(stop,iso(now+360000)),now,expiry),null,'earlier independently refreshed arrival removes an optimistic countdown');
assert.equal(tightenLeaveTime(stop,iso(now+900000)),stop,'later refresh cannot extend a previously checked leave deadline');

const [places,timetable]=await Promise.all([loadStopPlaces(),loadTimetable()]);
const members=new Map(places.places.flatMap(p=>p.members.map(m=>[m.atco,{...m,placeName:p.name}])));
const pattern=Object.values(timetable.patterns).find(p=>p.operatorRef==='SCSO'&&p.routeShortName==='1'&&p.trips.some(t=>{
 const index=t.stops.findIndex(s=>members.get(s.atco)?.placeName==='Veterinary School');
 return index>=0&&t.stops.some((s,i)=>i>index&&members.get(s.atco)?.placeName==='Nursery');
}));
const trip=pattern.trips.find(t=>t.stops.some(s=>members.get(s.atco)?.placeName==='Veterinary School')&&t.stops.some(s=>members.get(s.atco)?.placeName==='Nursery'));
const v=trip.stops.findIndex(s=>members.get(s.atco)?.placeName==='Veterinary School');
const n=trip.stops.findIndex((s,i)=>i>v&&members.get(s.atco)?.placeName==='Nursery');
const vet=members.get(trip.stops[v].atco),nursery=members.get(trip.stops[n].atco);
const journeyId='local-leave-fixture',vehicleKey='fixture-selected-bus';
const identity={vehicleKey,vehicleRef:'fixture',operatorRef:pattern.operatorRef,lineRef:pattern.routeShortName,patternId:pattern.patternId,routeId:pattern.routeId,tripId:trip.tripId,serviceDate:'20260903'};
const row=(index,offset)=>({status:'Scheduled',informationStatus:'Estimated',...identity,atco:trip.stops[index].atco,stopIndex:index,
 estimatedAt:iso(now+offset),estimatedDepartureTime:'00:07',liveEvidence:{confidence:'high',journeyId,vehicleKey,recordedAt:iso(now),method:'Model C'}});
const journey={status:'matched',generatedAt:iso(now),journeyId,identity,observation:{recordedAt:iso(now),ageSeconds:0,destinationName:trip.headsign},
 progress:{segmentIndex:v-1,distanceFromPatternM:0},evidence:{confidence:'high'},departures:[row(v,60000),row(n,600000)]};
const user={lat:(vet.lat+nursery.lat)/2,lng:(vet.lon+nursery.lon)/2,accuracyM:10,recordedAt:iso(now),currentStopAtco:vet.atco};
const result=await estimateCatchability(journey,user,new Date(now));
const timed=await addCatchDeadlines(result,journey,user,now);
assert.equal(timed.recommendation.name,'Nursery');assert.ok(leaveTime(timed.recommendation,now,timed.expiresAt));
assert.equal(timed.currentStop.catchable,false);assert.equal(timed.walkingMethod,'distance_estimate');
assert.equal(timed.recommendation.leaveByAt,iso(leaveByEpoch(timed.recommendation.estimatedAt,timed.recommendation.walkMinutes,timed.recommendation.safetyBufferMinutes)));
assert.equal((await busArrivals(journey,now)).length,2);
for(const mutate of [
 j=>j.identity.tripId='another-trip',
 j=>j.observation.recordedAt=iso(now-90001),
 j=>j.observation.recordedAt=iso(now+1),
 j=>j.evidence.confidence='low',
 j=>j.departures.forEach(r=>r.liveEvidence.vehicleKey='wrong-bus'),
 j=>j.departures.forEach(r=>r.liveEvidence.journeyId='wrong-journey'),
 j=>j.departures.forEach(r=>r.serviceDate='20260904'),
 j=>j.departures.forEach(r=>r.informationStatus='Scheduled'),
 j=>j.departures.forEach(r=>r.atco='unmatched-stop'),
 j=>j.departures.push(...structuredClone(j.departures)),
]) {const bad=structuredClone(journey);mutate(bad);assert.equal((await busArrivals(bad,now)).length,0);}
for(const change of [{accuracyM:106},{recordedAt:iso(now-30001)},{recordedAt:iso(now+1)}]){
 const rejected=await addCatchDeadlines(result,journey,{...user,...change},now);
 assert.equal(rejected.recommendation,null);assert.equal(rejected.alternatives.length,0);
}
const boundary=structuredClone(journey);boundary.departures[1].estimatedAt=iso(now+360001);
const allowedRounded=await estimateCatchability(boundary,user,new Date(now));
assert.equal(allowedRounded.recommendation?.name,'Nursery','fixture exposes existing rounded minute boundary');
assert.equal((await addCatchDeadlines(allowedRounded,boundary,user,now)).recommendation,null,'presentation tightens but does not edit frozen policy');
const rejected=structuredClone(result);rejected.recommendation.catchable=false;
assert.equal((await addCatchDeadlines(rejected,journey,user,now)).recommendation,null,'never promotes a frozen-engine rejection');
assert.equal(selectedVehicleArrival([row(n,600000)],vehicleKey,now)?.tripId,trip.tripId);
assert.equal(selectedVehicleArrival([row(n,600000)],'someone-else',now),null);
assert.equal(selectedVehicleArrival([row(n,600000),row(n,600000)],vehicleKey,now),null);
assert.equal(selectedVehicleArrival([row(n,600000)],vehicleKey,now+90001),null);
assert.equal(selectedVehicleArrival([{...row(n,600000),estimatedAt:null}],vehicleKey,now),null);
const mixed=[{...row(v,60000),liveEvidence:{...row(v,60000).liveEvidence,vehicleKey:'other-bus'}},row(n,600000)];
assert.equal(selectedVehicleArrival(mixed,vehicleKey,now)?.atco,nursery.atco);
const manifest=JSON.parse(await readFile(new URL('../reports/unibus-passenger-flow-manifest.json',import.meta.url),'utf8'));
for(const r of manifest.source.filter(r=>r.path.startsWith('lib/unibus/')||r.path.startsWith('lib/time/')||r.path==='lib/geo/geometry.ts'))
 assert.equal(createHash('sha256').update(await readFile(new URL('../'+r.path,import.meta.url))).digest('hex'),r.sha256,'Protected engine changed: '+r.path);
console.log(JSON.stringify({status:'PASS',checks:['absolute arrival, midnight and floor countdown','minimum margin and subminute boundary preserved','expiry and invalid inputs fail closed','real stop sequence with synthetic bus times: Veterinary School too tight -> Nursery','wrong vehicle/trip/date/stop, stale/future observation and duplicate forecast rejected','106 m and stale/future passenger fix cannot gain a recommendation','no frozen-engine rejection promoted','frozen transport and time source hashes unchanged'],scope:'Local deterministic tests; no external walking route, measured pedestrian distance or real journey claim'},null,2));
