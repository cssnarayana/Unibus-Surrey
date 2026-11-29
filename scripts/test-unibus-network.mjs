import './unibus-test-loader.mjs';
import assert from 'node:assert/strict';
const { planJourney } = await import('../lib/unibus/journeyEngine.ts');
const { loadStopPlaces, loadTimetable } = await import('../lib/unibus/runtime.ts');
const { serviceRunsOnDate } = await import('../lib/unibus/serviceCalendar.ts');
const [places,timetable]=await Promise.all([loadStopPlaces(),loadTimetable()]);
const fromAtco=atco=>places.byAtco[atco];
const patterns=Object.values(timetable.patterns);
let seed=20260902;
const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
const pairs=[];
for(let i=0;i<128;i++){const p=patterns[Math.floor(i*patterns.length/128)];const a=p.stopAtcos[Math.floor(random()*Math.max(1,p.stopAtcos.length-1))],b=p.stopAtcos.at(-1);if(fromAtco(a)&&fromAtco(b)&&fromAtco(a)!==fromAtco(b))pairs.push([fromAtco(a),fromAtco(b)]);}
for(let i=0;i<64;i++)pairs.push([places.places[Math.floor(random()*places.places.length)].placeId,places.places[Math.floor(random()*places.places.length)].placeId]);
let options=0,scheduled=0,legs=0,walks=0,limited=0,empty=0;
const operators=new Set(),visited=new Set(),timings=[];
for(let i=0;i<pairs.length;i++){
 const [from,to]=pairs[i], start=performance.now();
 console.log(`Case ${i+1}/${pairs.length}: ${from} -> ${to}`);
 const requested='2026-09-02T08:00:00.000Z';
 const plan=await planJourney({from,to,departureAt:requested,limit:5});
 timings.push(performance.now()-start);
 if(plan.status==='search_limited')limited++;
 if(!plan.options.length)empty++;
 const signatures=new Set();
 for(const option of plan.options){
  options++;
  assert.ok(option.totalWalkMins<=20);
  assert.equal(fromAtco(option.steps[0].type==='ride'?option.steps[0].boardAtco:option.steps[0].fromAtco),from);
  const last=option.steps.at(-1);
  assert.equal(fromAtco(last.type==='ride'?last.alightAtco:last.toAtco),to);
  const signature=JSON.stringify(option.steps.map(s=>s.type==='ride'?[s.patternId,s.boardAtco,s.alightAtco,s.schedule?.tripId]:[s.fromAtco,s.toAtco]));
  assert.ok(!signatures.has(signature),'duplicate itinerary');signatures.add(signature);
  let cursor=Date.parse(requested),previousRide=false,hasRidden=false;
  for(const step of option.steps){
   if(step.type==='walk'){walks++;assert.ok(fromAtco(step.fromAtco)&&fromAtco(step.toAtco));assert.ok(step.walkMins>=0&&step.distanceM>=0);cursor+=step.walkMins*60000;previousRide=false;continue;}
   legs++;operators.add(step.operatorRef);visited.add(step.patternId);
   if(!step.schedule)continue;
   const s=step.schedule, p=timetable.patterns[step.patternId],t=p.trips.find(t=>t.tripId===s.tripId);
   assert.ok(t);assert.ok(serviceRunsOnDate(timetable,t.serviceId,s.serviceDate));
   assert.ok(s.boardIndex<s.alightIndex);assert.equal(t.stops[s.boardIndex].atco,step.boardAtco);assert.equal(t.stops[s.alightIndex].atco,step.alightAtco);
   assert.ok([0,null].includes(t.stops[s.boardIndex].pickupType));assert.ok([0,null].includes(t.stops[s.alightIndex].dropOffType));
   const departure=Date.parse(s.departureAt),arrival=Date.parse(s.arrivalAt);
   assert.ok(departure>=cursor+(previousRide?180000:0),'transfer chronology');
   assert.ok(arrival>=departure,'forward time');
   if(hasRidden)assert.ok(departure-cursor<=120*60000,'no pathological overnight transfer');
   cursor=arrival;previousRide=true;hasRidden=true;
  }
  if(option.informationStatus==='Scheduled'){scheduled++;assert.ok(option.legs.every(l=>l.schedule));const first=Date.parse(option.legs[0].schedule.departureAt);assert.equal(option.durationMins,Math.round((cursor-first)/60000));}
 }
 if((i+1)%16===0)console.log(`Network ${i+1}/${pairs.length}: ${scheduled} scheduled options; ${limited} bounded searches`);
}
timings.sort((a,b)=>a-b);
console.log(JSON.stringify({status:'PASS',seed:20260902,pairs:pairs.length,options,scheduled,legs,walks,operators:[...operators].sort(),patterns:visited.size,limited,empty,p95Ms:Math.round(timings[Math.floor(timings.length*.95)]),maxMs:Math.round(timings.at(-1))},null,2));
