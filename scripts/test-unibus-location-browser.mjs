import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const {chromium}=await import(process.env.UNIBUS_PLAYWRIGHT_MODULE?pathToFileURL(process.env.UNIBUS_PLAYWRIGHT_MODULE).href:'playwright-core');
const output=path.join(root,'reports/browser',new Date().toISOString().replace(/[:.]/g,'-')+'-location');
await mkdir(output,{recursive:true});
const base=process.env.UNIBUS_TEST_BASE_URL??'http://127.0.0.1:3210';
const context=await chromium.launchPersistentContext(path.join(root,'.cache','location-browser-'+Date.now()),{
 executablePath:process.env.UNIBUS_BROWSER_EXECUTABLE,headless:true,viewport:{width:390,height:844},
 args:['--disable-breakpad','--disable-crash-reporter'],
});
const checks=[],errors=[];let failure=null;
try {
 await context.grantPermissions(['geolocation'],{origin:new URL(base).origin});
 const page=await context.newPage();
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/api/vehicles',route=>route.fulfill({json:{vehicles:[{
  vehicleKey:'SCSO::passenger-flow-fixture',vehicleRef:'passenger-flow-fixture',operatorRef:'SCSO',operatorName:'Stagecoach South',lineRef:'1',destinationName:'Friary Bus Station',
  latitude:51.237,longitude:-.611,recordedAt:new Date().toISOString(),receivedAt:new Date().toISOString(),ageSeconds:0,freshness:'live',
  gtfsMatch:{status:'matched',confidence:'high',routeId:'132913',routeIds:['132913'],routeShortName:'1',destinationName:'Friary Bus Station'},
 }],operators:['SCSO'],totalOperators:1,totalVehicles:1,generatedAt:new Date().toISOString()}}));
 let catchRequests=0;
 const alternative={placeId:'fixture-nursery',atco:'fixture-nursery',name:'Nursery',busEtaMinutes:10,estimatedArrivalTime:'14:05',walkDistanceM:316,walkMinutes:4,safetyBufferMinutes:2,catchMarginMinutes:4,catchable:true,isCurrentStop:false,routeOrder:12};
 await page.route('**/api/catchability',route=>{
  catchRequests++;const now=Date.now(),user=route.request().postDataJSON().user;
  const timed={...alternative,estimatedAt:new Date(now+600000).toISOString(),leaveByAt:new Date(now+180000).toISOString()};
  return route.fulfill({json:{status:'ready',journeyId:'fixture-journey',generatedAt:new Date(now).toISOString(),expiresAt:new Date(Math.min(now+20000,Date.parse(user.recordedAt)+30000)).toISOString(),walkingMethod:'distance_estimate',routeEvidence:{confidence:'high'},currentStop:{...timed,placeId:'fixture-vet',atco:'fixture-vet',name:'Veterinary School',isCurrentStop:true,catchable:false,busEtaMinutes:1,estimatedAt:new Date(now+60000).toISOString()},recommendation:timed,alternatives:[]}});
 });
 await page.route('**/api/eta?**',route=>{
  if(new URL(route.request().url()).searchParams.get('limit')!=='24')return route.continue();
  const now=Date.now(),row={informationStatus:'Estimated',patternId:'fixture-pattern',tripId:'fixture-trip',serviceDate:'20260903',atco:'fixture-nursery',estimatedAt:new Date(now+600000).toISOString(),estimatedDepartureTime:'14:05',liveEvidence:{vehicleKey:'SCSO::passenger-flow-fixture',journeyId:'fixture-journey',confidence:'high',recordedAt:new Date(now).toISOString()}};
  return route.fulfill({json:{updatedAt:new Date(now).toISOString(),departures:[{...row,estimatedAt:new Date(now+60000).toISOString(),liveEvidence:{...row.liveEvidence,vehicleKey:'another-bus'}},row]}});
 });
 await page.addInitScript(()=>{
  let next=0,alerts=0;const watches=new Map(),requests=[];
  Object.defineProperty(navigator,'geolocation',{value:{
   watchPosition(success,error,options){const id=++next;watches.set(id,{success,error,options});return id;},
   clearWatch(id){watches.delete(id);},
   getCurrentPosition(success,error,options){requests.push({success,error,options});},
  }});
  Object.defineProperty(Notification,'permission',{get:()=> 'denied'});
  Object.defineProperty(navigator,'vibrate',{value:()=>{alerts++;return true;}});
  const position=(args={})=>({timestamp:Date.now()-(args.age??0),coords:{latitude:args.lat??51.238295,longitude:args.lng??-.608840,accuracy:args.accuracy??106}});
  window.__locationTest={
   watches:()=>[...watches.values()].map(w=>w.options),requests:()=>requests.map(r=>r.options),alerts:()=>alerts,
   emit:(args={},maximumAge=5000)=>{for(const w of [...watches.values()])if(w.options.maximumAge===maximumAge)w.success(position(args));},
   fail:(code,maximumAge=5000)=>{for(const w of [...watches.values()])if(w.options.maximumAge===maximumAge)w.error({code});},
   resolve:(index,args={})=>requests[index].success(position(args)),
  };
 });
 await page.goto(base,{waitUntil:'networkidle'});
 await page.getByRole('button',{name:'Enter UniBus'}).click();
 await page.waitForFunction(()=>window.__locationTest.watches().length===1);
 assert.equal(await page.evaluate(async()=> (await navigator.permissions.query({name:'geolocation'})).state),'granted');
 assert.deepEqual(await page.evaluate(()=>window.__locationTest.watches()[0]),{enableHighAccuracy:true,timeout:10000,maximumAge:5000});
 const status=page.getByRole('status',{name:'Device location'}),marker=page.getByTestId('passenger-location-marker');
 await page.evaluate(()=>window.__locationTest.fail(3));
 await status.getByText('Location request timed out',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.__locationTest.requests()[0]),{enableHighAccuracy:false,timeout:60000,maximumAge:30000});
 await page.evaluate(()=>window.__locationTest.resolve(0,{accuracy:106}));
 await status.getByText('Approximate location',{exact:true}).waitFor();
 await marker.waitFor();
 assert.equal(await marker.getAttribute('aria-label'),'Approximate location');
 await page.getByRole('combobox',{name:'Timetable stop',exact:true}).waitFor();
 const filteredResponse=page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname==='/api/eta'&&url.searchParams.get('operatorRef')==='SCSO'&&url.searchParams.get('lineRef')==='1'&&response.status()===200;});
 await page.getByRole('combobox',{name:'Operator',exact:true}).selectOption('SCSO');
 await page.getByRole('combobox',{name:'Route',exact:true}).selectOption('1');
 const filtered=await (await filteredResponse).json();
 assert.ok(filtered.departures.length>0,'real published timetable remains available with 106 m GPS');
 assert.ok(filtered.departures.every(row=>row.operatorRef==='SCSO'&&row.routeShortName==='1'));
 const timetableStop=page.getByRole('combobox',{name:'Timetable stop',exact:true});
 const nurseryOption=await timetableStop.locator('option').evaluateAll(options=>options.find(option=>/^Nursery(?:\s|$)/.test(option.textContent))?.value);
 assert.ok(nurseryOption,'the selected service exposes the nearby Nursery timetable');
 await timetableStop.selectOption(nurseryOption);
 await page.evaluate(()=>window.__locationTest.emit({accuracy:106,lat:51.2388,lng:-.6082}));
 assert.equal(await timetableStop.inputValue(),nurseryOption,'a new position must preserve an explicitly selected timetable stop');
 await page.getByRole('button',{name:/^Live network activity/}).click();
 await page.getByRole('button',{name:/Stagecoach South 1 → Friary Bus Station/}).click();
 await page.getByText('Waiting for a more precise location',{exact:true}).waitFor();
 await page.getByRole('region',{name:'Catch this bus',exact:true}).getByText('About 10 min',{exact:true}).waitFor();
 assert.match(await page.getByTestId('selected-stop-distance').innerText(),/About \d+ m from you · straight-line distance/);
 assert.equal(catchRequests,0,'coarse location never requests a safety decision');
 assert.equal(await page.locator('.passenger-location-accuracy').count(),1);
 await page.screenshot({path:path.join(output,'approximate-phone.png'),fullPage:true});
 checks.push('Granted permission plus timeout recovers; 106 m shows approximate marker and real operator/route-filtered nearby timetables; chosen stop survives GPS movement, without a catch decision');

 const retry=async()=>{
  await page.getByRole('button',{name:'Retry location',exact:true}).click();
  await status.getByText('Finding location',{exact:true}).waitFor();
  await page.waitForFunction(()=>window.__locationTest.watches().filter(w=>w.maximumAge===5000).length===1);
 };
 await retry();
 await page.evaluate(()=>window.__locationTest.emit({accuracy:106,age:58000}));
 await marker.waitFor();
 await status.getByText('Last known location',{exact:true}).waitFor({timeout:5000});
 assert.equal(await marker.getAttribute('aria-label'),'Last known location');
 assert.equal(await page.locator('.passenger-location-accuracy').count(),1);
 assert.equal(await page.getByRole('combobox',{name:'Timetable stop',exact:true}).count(),1);
 await page.getByText('Refreshing your location',{exact:true}).waitFor();
 assert.equal(catchRequests,0);
 checks.push('Stationary silence retains an explicitly last-known marker and timetables while safety guidance expires');

 await retry();
 await page.evaluate(()=>window.__locationTest.emit({accuracy:10,age:29000}));
 await marker.waitFor();
 await page.getByText('Try this stop instead',{exact:true}).waitFor();
 await page.getByText('You may not reach Veterinary School in time',{exact:true}).waitFor();
 await page.getByText('Leave in about 2 min',{exact:true}).waitFor();
 await page.getByText(/Bus due around \d\d:\d\d · estimated walking distance 316 m/).waitFor();
 await page.screenshot({path:path.join(output,'catch-alternative-phone.png'),fullPage:true});
 await page.getByText('Refreshing your location',{exact:true}).waitFor({timeout:5000});
 assert.equal(await page.getByText('Try this stop instead',{exact:true}).count(),0,'stale safety decision disappears');
 checks.push('Positive alternate-stop UI shows Nursery and walking/margin evidence; 30-second expiry removes the decision without clearing the map');
 assert.equal(await marker.count(),1,'general orientation outlives safety freshness');
 await retry();
 await page.evaluate(()=>window.__locationTest.fail(2));
 await status.getByText('Location provider unavailable',{exact:true}).waitFor();
 await page.evaluate(()=>window.__locationTest.fail(1));
 await status.getByText('Location permission denied',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.__locationTest.watches().length),0);
 await page.evaluate(()=>window.__locationTest.resolve(window.__locationTest.requests().length-1,{accuracy:10}));
 assert.equal(await marker.count(),0,'revoked permission ignores delayed fallback');
 checks.push('Safety age expires independently; provider unavailable and permission denied have distinct feedback; revocation cannot be revived by a late fallback');

 await retry();await page.evaluate(()=>window.__locationTest.fail(3));
 const oldRequest=await page.evaluate(()=>window.__locationTest.requests().length-1);
 await retry();
 await page.evaluate(index=>window.__locationTest.resolve(index,{accuracy:10}),oldRequest);
 assert.equal(await marker.count(),0,'cancelled attempt cannot publish a late location');
 assert.equal(await page.evaluate(()=>window.__locationTest.watches().length),1);
 for(const [args,label] of [
  [{accuracy:106,age:61000},'Location expired'],
  [{accuracy:106,age:-1000},'Invalid location received'],
  [{accuracy:251},'Location accuracy insufficient'],
  [{lat:91,accuracy:10},'Invalid location received'],
 ]) {
  await retry();await page.evaluate(args=>window.__locationTest.emit(args),args);
  await status.getByText(label,{exact:true}).waitFor();
  assert.equal(await marker.count(),0);
 }
 await retry();await page.evaluate(()=>window.__locationTest.emit({accuracy:10}));
 await marker.waitFor();
 await page.getByRole('button',{name:'Plan',exact:true}).click();
 await page.getByRole('button',{name:'Home',exact:true}).click();
 assert.equal(await page.evaluate(()=>window.__locationTest.watches().length),1,'tabs do not add watchers');
 checks.push('Retry cancellation, invalid/future/expired/coarse limits and tab changes preserve one live Home watcher');

 await page.getByRole('button',{name:'Plan',exact:true}).click();
 const from=page.getByRole('combobox',{name:'From',exact:true}),to=page.getByRole('combobox',{name:'To',exact:true});
 await from.fill('Nursery');await page.getByRole('option').first().waitFor();await from.press('Enter');
 await to.fill('Friary');await page.getByRole('option').first().waitFor();await to.press('Enter');
 const arm=page.getByRole('button',{name:'I’m on board · start',exact:true}).first();await arm.waitFor({timeout:15000});
 // Deliberately synthetic setup: isolates browser presentation from route matching.
 const stops=[0,1,2,3].map(i=>({atco:String(i),lat:51.2+i*.003,lon:-.5,routeOrder:i}));
 await page.route('**/api/get-off-alert?**',route=>route.fulfill({json:{status:'ready',stops,target:{atco:'3',name:'Synthetic target',lat:51.209,lon:-.5}}}));
 await arm.click();await page.getByRole('button',{name:'Turn off',exact:true}).first().waitFor();
 const card=page.getByText('Get-off alert',{exact:true}).first().locator('xpath=../../..');
 const sendRide=async args=>page.evaluate(args=>window.__locationTest.emit({lat:51.2085,lng:-.5,...args},4000),args);
 assert.deepEqual((await page.evaluate(()=>window.__locationTest.watches())).find(w=>w.maximumAge===4000),{enableHighAccuracy:true,maximumAge:4000,timeout:15000});
 await sendRide({accuracy:10});await sendRide({accuracy:10});
 await card.getByText(/is approaching\. Check the bus display/).waitFor();
 await card.getByText('GPS ±10 m',{exact:true}).waitFor();
 const before=await page.evaluate(()=>window.__locationTest.alerts());
 await sendRide({accuracy:106});
 await card.getByText(/Location or route progress is uncertain/).waitFor();
 assert.equal(await card.getByText(/GPS ±/).count(),0);
 assert.equal(await card.getByText(/m to stop/).count(),0);
 assert.equal(await page.evaluate(()=>window.__locationTest.alerts()),before,'106 m cannot fire Get-Off');
 await sendRide({accuracy:10,age:13000});await sendRide({accuracy:10,age:13000});
 await card.getByText('GPS ±10 m',{exact:true}).waitFor();
 await card.getByText('Location expired. Waiting for fresh fixes; check the bus display.',{exact:true}).waitFor({timeout:5000});
 assert.equal(await card.getByText(/GPS ±/).count(),0);
 assert.equal(await card.getByText(/m to stop/).count(),0);
 assert.equal(await page.evaluate(()=>window.__locationTest.alerts()),before,'freshness recovery does not duplicate an already fired alert');
 await page.evaluate(()=>window.__locationTest.fail(1,4000));
 await card.getByText('Location permission is needed for ride alerts.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.__locationTest.watches().filter(w=>w.maximumAge===4000).length),0);
 checks.push('Get-Off unchanged acquisition/safety limits; 106 m withholds alerts and clears stale presentation; silent expiry clears metrics; recovery does not duplicate alerts; revocation disarms');
 for(const width of [320,390,1280]) {
  await page.setViewportSize({width,height:900});
  await page.getByRole('button',{name:'Home',exact:true}).click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'location feedback overflow at '+width);
 }
 assert.deepEqual(errors,[]);
} catch(error) { failure=error.stack; }
finally {
 const result={status:failure?'FAIL':'PASS',checkedAt:new Date().toISOString(),checks,errors,failure,browser:await context.browser()?.version(),scope:'Production Chromium with controlled permission/GPS/callback timing and synthetic reminder setup; no physical laptop/phone provider or journey-accuracy claim'};
 await writeFile(path.join(output,'results.json'),JSON.stringify(result,null,2)+'\n');
 await context.close();console.log(JSON.stringify({...result,output},null,2));
}
if(failure)process.exitCode=1;
