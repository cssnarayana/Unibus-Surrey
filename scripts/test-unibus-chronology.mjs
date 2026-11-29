import './unibus-test-loader.mjs';
import assert from 'node:assert/strict';
const { scheduleOption } = await import('../lib/unibus/journeyEngine.ts');
const { projectPointToSegmentMetres } = await import('../lib/geo/geometry.ts');
const { londonServiceSecondsToEpochMs } = await import('../lib/time/london.ts');
const { serviceRunsOnDate } = await import('../lib/unibus/serviceCalendar.ts');
const stop = (atco, seconds, sequence) => ({atco, sequence, arrivalSecs: seconds, departureSecs: seconds, pickupType: 0, dropOffType: 0});
const pattern = (id, stops) => ({patternId:id,routeId:id,routeShortName:id,routeLongName:id,operatorRef:'TEST',operatorName:'Fixture',directionId:0,stopAtcos:stops.map(s=>s.atco),trips:[{tripId:id,serviceId:'daily',headsign:'Fixture',stops}]});
const ride = (p, from, to) => ({type:'ride',patternId:p.patternId,routeId:p.routeId,routeShortName:p.patternId,routeLongName:p.patternId,operatorRef:'TEST',operatorName:'Fixture',directionId:0,boardAtco:from,boardName:from,alightAtco:to,alightName:to,stops:1,tripCount:1});
function run(patterns, steps, date) {
  const timetable={patterns:Object.fromEntries(patterns.map(p=>[p.patternId,p])),services:{daily:{weekdays:[1,1,1,1,1,1,1],startDate:null,endDate:null,exceptions:{}}}};
  return scheduleOption({id:'fixture',kind:'transfer',changes:steps.length-1,totalStops:steps.length,totalWalkMins:steps.filter(s=>s.type==='walk').reduce((n,s)=>n+s.walkMins,0),durationMins:null,departureTime:null,arrivalTime:null,informationStatus:'Schedule unavailable',steps,legs:steps.filter(s=>s.type==='ride')},timetable,new Date(date));
}
const spring = pattern('spring',[stop('a',1800,1),stop('b',9000,2)]);
assert.equal(run([spring],[ride(spring,'a','b')],'2026-03-29T00:00:00Z').durationMins,60);
const autumn=pattern('autumn',[stop('a',1800,1),stop('b',9000,2)]);
assert.equal(run([autumn],[ride(autumn,'a','b')],'2026-10-24T23:00:00Z').durationMins,180);
const first=pattern('first',[stop('a',36000,1),stop('b',36600,2)]);
const overnight=pattern('overnight',[stop('b',21600,1),stop('c',21840,2)]);
assert.equal(run([first,overnight],[ride(first,'a','b'),ride(overnight,'b','c')],'2026-09-02T08:00:00Z').informationStatus,'Schedule unavailable');
assert.equal(run([overnight],[ride(overnight,'b','c')],'2026-09-02T22:00:00Z').legs[0].schedule.travelDate,'2026-09-03');
const tooSoon=pattern('tooSoon',[stop('b',36720,1),stop('c',37320,2)]);
assert.equal(run([first,tooSoon],[ride(first,'a','b'),ride(tooSoon,'b','c')],'2026-09-02T08:00:00Z').informationStatus,'Schedule unavailable');
const next=pattern('next',[stop('b',36780,1),stop('c',37380,2)]);
const valid=run([first,next],[ride(first,'a','b'),ride(next,'b','c'),{type:'walk',fromAtco:'c',toAtco:'d',fromName:'c',toName:'d',distanceM:240,walkMins:3,reason:'fixture'}],'2026-09-02T08:00:00Z');
assert.equal(valid.durationMins,26);
assert.equal(Date.parse(valid.legs[1].schedule.departureAt)-Date.parse(valid.legs[0].schedule.arrivalAt),180000);
const loop=pattern('loop',[stop('a',36000,1),stop('b',36600,2),stop('a',37200,3),stop('c',37800,4)]);
assert.equal(run([loop],[ride(loop,'a','c')],'2026-09-02T09:15:00Z').legs[0].schedule.boardIndex,2);
assert.equal(serviceRunsOnDate({services:{}},'missing','2026x09x02'),false);
assert.equal(new Date(londonServiceSecondsToEpochMs('20260902',3600.9996)).toISOString(),'2026-09-02T00:00:01.000Z');
let seed=20260902;
const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
for(let i=0;i<1024;i++){
  const [p,a,b]=Array.from({length:3},()=>({lat:51+random()*.6,lon:-1+random()}));
  const xy=v=>[v.lon*111320*Math.cos(51.25*Math.PI/180),v.lat*110540];
  const [px,py]=xy(p),[ax,ay]=xy(a),[bx,by]=xy(b),dx=bx-ax,dy=by-ay,den=dx*dx+dy*dy;
  const fraction=den<=0?0:Math.min(1,Math.max(0,((px-ax)*dx+(py-ay)*dy)/den));
  const expected={distanceM:Math.hypot(px-(ax+fraction*dx),py-(ay+fraction*dy)),fraction};
  assert.deepEqual(projectPointToSegmentMetres(p,a,b,51.25),expected);
}
console.log('PASS: DST elapsed time, overnight transfer rejection, tomorrow-first-service, final walk, minimum interchange, repeated boarding, fractional carry, 1024 calibrated geometry parity cases');
