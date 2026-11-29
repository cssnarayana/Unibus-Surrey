import './unibus-test-loader.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const {estimateCatchability}=await import('../lib/unibus/catchability.ts');
const {loadStopPlaces,loadTimetable}=await import('../lib/unibus/runtime.ts');
const {assessPassengerLocation,browsingLocation}=await import('../lib/geo/passengerLocation.ts');
const {startPassengerLocation,REFRESH_LOCATION_OPTIONS}=await import('../hooks/usePassengerLocation.ts');
const [places,timetable]=await Promise.all([loadStopPlaces(),loadTimetable()]);
const members=new Map(places.places.flatMap(p=>p.members.map(m=>[m.atco,{...m,placeName:p.name}])));
const pattern=Object.values(timetable.patterns).find(p=>p.operatorRef==='SCSO'&&p.routeShortName==='1'&&p.trips.some(t=>{
 const v=t.stops.findIndex(s=>members.get(s.atco)?.placeName==='Veterinary School');
 return v>=0&&t.stops.some((s,i)=>i>v&&members.get(s.atco)?.placeName==='Nursery');
}));
assert.ok(pattern);
const trip=pattern.trips.find(t=>t.stops.some(s=>members.get(s.atco)?.placeName==='Veterinary School')&&t.stops.some(s=>members.get(s.atco)?.placeName==='Nursery'));
const v=trip.stops.findIndex(s=>members.get(s.atco)?.placeName==='Veterinary School');
const n=trip.stops.findIndex((s,i)=>i>v&&members.get(s.atco)?.placeName==='Nursery');
assert.ok(n>v);
const vet=members.get(trip.stops[v].atco),nursery=members.get(trip.stops[n].atco);
const now=Date.parse('2026-09-03T12:55:00Z'),recordedAt=new Date(now).toISOString(),journeyId='passenger-flow-synthetic';
const journey={
 journeyId,identity:{vehicleKey:'test',vehicleRef:'test',operatorRef:pattern.operatorRef,lineRef:pattern.routeShortName,patternId:pattern.patternId,routeId:pattern.routeId,tripId:trip.tripId,serviceDate:'20260903'},
 observation:{recordedAt,ageSeconds:0,destinationName:trip.headsign},progress:{segmentIndex:v-1,distanceFromPatternM:0},
 departures:[{stopIndex:v,estimatedAt:new Date(now+60000).toISOString(),liveEvidence:{journeyId}},
 {stopIndex:n,estimatedAt:new Date(now+600000).toISOString(),liveEvidence:{journeyId}}],
};
const user={lat:(vet.lat+nursery.lat)/2,lng:(vet.lon+nursery.lon)/2,accuracyM:10,recordedAt,currentStopAtco:vet.atco};
const result=await estimateCatchability(journey,user,new Date(now));
assert.equal(result.currentStop.name,'Veterinary School');
assert.equal(result.currentStop.catchable,false);
assert.equal(result.recommendation.name,'Nursery');
assert.equal(result.recommendation.catchable,true);
assert.ok(result.recommendation.walkDistanceM>0&&result.recommendation.walkDistanceM<=1300);
assert.ok(result.recommendation.catchMarginMinutes>=1);
const tight=structuredClone(journey);tight.departures[1].estimatedAt=new Date(now+120000).toISOString();
assert.equal((await estimateCatchability(tight,user,new Date(now))).recommendation,null,'no invented alternative when every stop is too tight');
assert.equal((await estimateCatchability(journey,{...user,accuracyM:105},new Date(now))).status,'unavailable');
assert.equal((await estimateCatchability(journey,{...user,recordedAt:new Date(now-30001).toISOString()},new Date(now))).status,'unavailable');
const expired=assessPassengerLocation(user,now+60001);
assert.equal(expired.location,null);assert.equal(expired.catchEligible,false);
assert.equal(browsingLocation({...expired,lastKnown:user}),user,'last known location remains available for browsing');
assert.equal(browsingLocation({...expired,status:'denied',lastKnown:user}),null,'revocation clears retained browsing location');

let time=now,next=0,watchCount=0,published=0;const timers=new Map(),requests=[];
const clock={now:()=>time,set:(fn,delay)=>{const id=++next;timers.set(id,{fn,at:time+delay});return id;},clear:id=>timers.delete(id)};
const provider={watchPosition:()=>{watchCount++;return 1;},clearWatch:()=>{watchCount--;},getCurrentPosition:(success,error,options)=>requests.push({success,error,options})};
const stop=startPassengerLocation(provider,()=>published++,clock);await Promise.resolve();
time+=20000;for(const [id,t] of [...timers])if(t.at<=time){timers.delete(id);t.fn();}
assert.equal(watchCount,1);assert.equal(requests.length,1);
assert.deepEqual(requests[0].options,REFRESH_LOCATION_OPTIONS);
assert.equal(requests[0].options.maximumAge,0,'active refresh asks for a new observation');
stop();const before=published;
requests[0].success({timestamp:time,coords:{latitude:user.lat,longitude:user.lng,accuracy:10}});
assert.equal(published,before);assert.equal(watchCount,0);assert.equal(timers.size,0);
const manifest=JSON.parse(await readFile(new URL('../reports/unibus-location-successor-manifest.json',import.meta.url),'utf8'));
for(const r of manifest.source.filter(r=>r.path.startsWith('lib/unibus/')||r.path.startsWith('lib/time/')||r.path==='lib/geo/geometry.ts'))
 assert.equal(createHash('sha256').update(await readFile(new URL('../'+r.path,import.meta.url))).digest('hex'),r.sha256,'Protected engine changed: '+r.path);
console.log(JSON.stringify({status:'PASS',scope:'Synthetic bus timings on actual Veterinary School/Nursery stop sequence, not a real-time catchability claim',
 recommendation:result.recommendation.name,walkDistanceM:result.recommendation.walkDistanceM,walkMinutes:result.recommendation.walkMinutes,margin:result.recommendation.catchMarginMinutes,
 checks:['current stop too tight -> reachable downstream Nursery','no alternative fabricated','105 m and stale fixes rejected','retained general location with denied-state clearing','bounded fresh acquisition and cancellation','all transport/time/model engine sources unchanged']},null,2));
