import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
await import('./unibus-test-loader.mjs');
const {assessPassengerLocation, locationFeedback}=await import('../lib/geo/passengerLocation.ts');
const {startPassengerLocation, PRIMARY_LOCATION_OPTIONS, FALLBACK_LOCATION_OPTIONS}=await import('../hooks/usePassengerLocation.ts');
const {estimateCatchability}=await import('../lib/unibus/catchability.ts');
const {evaluateRideReminder}=await import('../lib/unibus/rideReminder.ts');
const now=Date.parse('2026-09-03T10:00:00Z');
const loc=(accuracyM=106,age=0)=>({lat:51.2085,lng:-.5,accuracyM,recordedAt:new Date(now-age).toISOString()});
const fix=(timestamp,accuracy=106)=>({timestamp,coords:{latitude:51.2085,longitude:-.5,accuracy}});
let cases=0;
function check(condition,message){assert.ok(condition,message);cases++;}
for(const accuracy of [0,10,100,100.0001,106,250]) {
 const state=assessPassengerLocation(loc(accuracy),now);
 check(state.location!==null,'bounded general fix accepted: '+accuracy);
 check(state.catchEligible===(accuracy<=100),'independent Catch-It UI eligibility: '+accuracy);
}
for(const [location,status] of [
 [loc(250.0001),'inaccurate'],[loc(-1),'invalid'],[loc(NaN),'invalid'],[loc(Infinity),'invalid'],
 [{...loc(),lat:91},'invalid'],[{...loc(),lng:181},'invalid'],[{...loc(),lat:NaN},'invalid'],
 [loc(10,-1),'invalid'],[loc(10,60001),'expired'],[{...loc(),recordedAt:'bad'},'invalid'],
]) check(assessPassengerLocation(location,now).status===status,status+' invalid/age boundary');
check(assessPassengerLocation(loc(10,30000),now).catchEligible,'30 seconds remains inclusive');
check(!assessPassengerLocation(loc(10,30001),now).catchEligible,'over 30 seconds is general-only');
check(assessPassengerLocation(loc(106,60000),now).location!==null,'60 seconds general boundary inclusive');
const path=[0,1,2,3].map(i=>({atco:String(i),lat:51.2+i*.003,lon:-.5,routeOrder:i}));
check(evaluateRideReminder(path,loc(106),2.5,now).status==='uncertain','106 m never qualifies Get-Off');
check(evaluateRideReminder(path,loc(100,15000),2.5,now).status==='located','Get-Off unchanged inclusive limits');
check(evaluateRideReminder(path,loc(100,15001),2.5,now).status==='uncertain','Get-Off unchanged age rejection');
const journey={journeyId:'location-fixture',identity:{vehicleKey:'fixture'},observation:{ageSeconds:0},progress:{distanceFromPatternM:0}};
const catchResult=await estimateCatchability(journey,loc(106),new Date(now));
check(catchResult.status==='unavailable'&&/within 100 m/.test(catchResult.note),'actual server rejects general 106 m fix');

async function harness(providerAvailable=true) {
 let time=now,next=0;const timers=new Map(),watches=new Map(),requests=[],states=[];
 const clock={now:()=>time,set:(callback,delay)=>{const id=++next;timers.set(id,{at:time+delay,callback});return id;},clear:id=>timers.delete(id)};
 const provider={
  watchPosition:(success,error,options)=>{const id=++next;watches.set(id,{success,error,options});return id;},
  clearWatch:id=>watches.delete(id),
  getCurrentPosition:(success,error,options)=>requests.push({success,error,options}),
 };
 const stop=startPassengerLocation(providerAvailable?provider:undefined,state=>states.push(state),clock);
 await Promise.resolve();
 return {
  states,watches,requests,stop,get state(){return states.at(-1);},
  emit:(position)=>{for(const watch of [...watches.values()])watch.success(position);},
  error:code=>{for(const watch of [...watches.values()])watch.error({code});},
  advance:ms=>{const end=time+ms;for(;;){const due=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;timers.delete(due[0]);time=due[1].at;due[1].callback();}time=end;},
 };
}
const h=await harness();
check(h.watches.size===1,'exactly one primary watch');
assert.deepEqual([...h.watches.values()][0].options,PRIMARY_LOCATION_OPTIONS);
h.error(3);
check(h.state.status==='timeout','granted-permission timeout is not denial');
check(h.requests.length===1,'timeout starts one fallback');
assert.deepEqual(h.requests[0].options,FALLBACK_LOCATION_OPTIONS);
h.error(3);check(h.requests.length===1,'coalesced fallback requests');
h.requests[0].success(fix(now,106));
check(h.state.status==='approximate'&&h.state.location!==null&&!h.state.catchEligible,'106 m fallback recovers general-only');
h.advance(60000);check(h.state.location!==null,'general boundary remains valid');
h.advance(1);check(h.state.status==='expired'&&h.state.location===null,'silent watch expiry publishes one null source for Home/map');
h.stop();check(h.watches.size===0,'cleanup clears the primary watch');

const fine=await harness();
fine.emit(fix(now,100));fine.advance(30000);check(fine.state.catchEligible,'fine fix at 30s');
fine.advance(1);check(!fine.state.catchEligible&&fine.state.location!==null,'safety expiry leaves general orientation');
fine.advance(30000);check(fine.state.status==='expired','general expiry follows independently');
fine.stop();

const revoked=await harness();
revoked.error(3);const late=revoked.requests[0];revoked.error(1);
check(revoked.state.status==='denied'&&revoked.watches.size===0,'permission revocation clears watch/state');
late.success(fix(now+1,10));check(revoked.state.status==='denied','late fallback cannot revive revoked permission');
revoked.stop();
const cancelled=await harness();
cancelled.error(3);const old=cancelled.requests[0];cancelled.stop();const stateCount=cancelled.states.length;
old.success(fix(now,10));check(cancelled.states.length===stateCount&&cancelled.watches.size===0,'cancelled request cannot republish or add watches');
const recovered=await harness();
recovered.error(3);const delayed=recovered.requests[0];
recovered.emit(fix(now,10));delayed.success(fix(now-1000,106));
check(recovered.state.location.accuracyM===10,'older fallback cannot overwrite newer precise fix');
delayed.error({code:3});check(recovered.state.location.accuracyM===10,'late fallback timeout cannot erase recovered location');
recovered.stop();
const invalid=await harness();
invalid.emit(fix(Number.MAX_VALUE));check(invalid.state.status==='invalid','out-of-range timestamp does not throw');
invalid.emit(fix(now+1));check(invalid.state.status==='invalid','future provider fix withheld');
invalid.emit(fix(now-60001));check(invalid.state.status==='expired','expired cached fix withheld');
invalid.stop();
const unavailable=await harness(false);
check(unavailable.state.status==='unavailable','unsupported provider clearly reported');unavailable.stop();
for(const status of ['denied','timeout','unavailable','expired','approximate']) {
 check(locationFeedback({status,location:null,catchEligible:false}).title!=='Allow location access','specific feedback: '+status);
}

// The safety/domain implementations are protected, not edited to make these tests pass.
const predecessor=JSON.parse(await readFile(new URL('../reports/unibus-final-manifest.json',import.meta.url),'utf8'));
for(const file of predecessor.source.filter(r=>r.path.startsWith('lib/unibus/'))) {
 const actual=createHash('sha256').update(await readFile(new URL('../'+file.path,import.meta.url))).digest('hex');
 assert.equal(actual,file.sha256,'Protected domain changed: '+file.path);
}
console.log(JSON.stringify({status:'PASS',cases,checks:'general/safety separation; 106 m actual safety rejection; inclusive age/accuracy boundaries; invalid/cached/future fixes; primary/fallback options; timeout recovery; stationary expiry; revocation; cancellation; duplicate-watch avoidance; protected domain hashes'},null,2));
