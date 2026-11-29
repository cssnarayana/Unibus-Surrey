import './unibus-test-loader.mjs';
import assert from 'node:assert/strict';
const {loadStopPlaces}=await import('../lib/unibus/runtime.ts');
const {resolveStopPlace,resolveStopPlaceText}=await import('../lib/unibus/stopPlaces.ts');
const {stopPlaceLabel}=await import('../lib/unibus/stopPlaceLabels.ts');
const {exactTripLeg}=await import('../lib/unibus/exactTripLeg.ts');
const {evaluateRideReminder}=await import('../lib/unibus/rideReminder.ts');
const {readJsonObject,queryProblem,isInstant}=await import('../lib/server/requestValidation.ts');
const file=await loadStopPlaces();
const labels=new Set();
let ambiguous=0,members=0;
for(const place of file.places){
 assert.equal((await resolveStopPlace(place.placeId)).placeId,place.placeId);
 for(const atco of place.memberAtcos){assert.equal((await resolveStopPlace(atco)).placeId,place.placeId);members++;}
 const label=stopPlaceLabel(place,file.places);assert.ok(!labels.has(label),'labels must be distinguishable');labels.add(label);
 const result=await resolveStopPlaceText(place.name);
 if(result.status==='ambiguous'){ambiguous++;assert.ok(result.candidates.every(c=>c.label));assert.equal(new Set(result.candidates.map(c=>c.label)).size,result.candidates.length);}
 else {assert.equal(result.status,'resolved');assert.equal(result.place.placeId,place.placeId);}
 assert.equal((await resolveStopPlaceText(label)).status,'resolved');
}
const stop=(atco,sequence)=>({atco,sequence,pickupType:0,dropOffType:0,arrivalSecs:sequence*60,departureSecs:sequence*60});
const trip={stops:[stop('a',1),stop('b',2),stop('a',3),stop('c',4)]};
assert.equal(exactTripLeg(trip,'a','c'),null,'ambiguous repeated occurrence must be explicit');
assert.deepEqual(exactTripLeg(trip,'a','c',2,3),{boardIndex:2,alightIndex:3});
assert.equal(exactTripLeg(trip,'c','a',3,2),null);
trip.stops[2].pickupType=1;assert.equal(exactTripLeg(trip,'a','c',2,3),null);
const path=[0,1,2,3].map(i=>({atco:String(i),lat:51.2+i*.003,lon:-.5,routeOrder:i}));
const now=Date.parse('2026-09-02T10:00:00Z');
const location={lat:51.2085,lng:-.5,accuracyM:10,recordedAt:new Date(now).toISOString()};
assert.equal(evaluateRideReminder(path,location,2.5,now).phase,'arriving');
assert.equal(evaluateRideReminder(path,{...location,accuracyM:101},2.5,now).status,'uncertain');
assert.equal(evaluateRideReminder(path,{...location,lat:51.3},2.5,now).status,'uncertain');
assert.equal(evaluateRideReminder(path,{...location,lat:51.201},2.5,now).status,'uncertain');
assert.equal(evaluateRideReminder(path,location,null,now+16000).status,'uncertain');
const json=value=>new Request('http://localhost/test',{method:'POST',headers:{'content-type':'application/json'},body:value});
for (const value of ['2026-09-02T10:00:00Z','2026-09-02T11:00:00+01:00','2026-09-02T10:00:00.123456+00:00']) assert.ok(isInstant(value));
for (const value of ['2026-02-30T10:00:00Z','2026-09-02T10:00','2026-09-02','2026-09-02T24:00:00Z']) assert.ok(!isInstant(value));
for (const value of ['2026-02-30','garbage']) assert.ok(queryProblem(new URLSearchParams({date:value})));
assert.deepEqual(await readJsonObject(json('{"ok":true}')),{ok:true});
for(const value of ['null','[]','0','"text"','{invalid'])await assert.rejects(()=>readJsonObject(json(value)),e=>e.status===400);
await assert.rejects(()=>readJsonObject(json(JSON.stringify({data:'x'.repeat(65536)}))),e=>e.status===413);
console.log(JSON.stringify({status:'PASS',places:file.places.length,members,ambiguousNamesHandled:ambiguous,checks:'canonical membership, unique labels, text/identifier resolution, repeated exact legs, boarding, reminder GPS/progress fail-closed, bounded malformed JSON'},null,2));
