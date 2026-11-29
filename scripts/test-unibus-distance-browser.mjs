import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const {chromium}=await import(pathToFileURL(process.env.UNIBUS_PLAYWRIGHT_MODULE).href);
const output=path.join(root,'reports/browser',new Date().toISOString().replace(/[:.]/g,'-')+'-distance');
await mkdir(output,{recursive:true});
const base=process.env.UNIBUS_TEST_BASE_URL??'http://127.0.0.1:3210';
const context=await chromium.launchPersistentContext(path.join(root,'.cache','distance-browser-'+Date.now()),{
 executablePath:process.env.UNIBUS_BROWSER_EXECUTABLE,headless:true,viewport:{width:390,height:844},args:['--disable-breakpad','--disable-crash-reporter'],
});
const checks=[],errors=[];let failure=null;
try{
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{
  let next=0;const watches=new Map();
  Object.defineProperty(navigator,'geolocation',{value:{watchPosition(success,error){const id=++next;watches.set(id,{success,error});return id;},clearWatch(id){watches.delete(id);},getCurrentPosition(){}}});
  window.__gps={emit:(accuracy=106)=>{for(const w of watches.values())w.success({timestamp:Date.now(),coords:{latitude:51.2383,longitude:-.6088,accuracy}});},deny:()=>{for(const w of [...watches.values()])w.error({code:1});}};
 });
 const vehicleKey='SCSO::distance-fixture';
 await page.route('**/api/vehicles',route=>route.fulfill({json:{vehicles:[{vehicleKey,vehicleRef:'distance-fixture',operatorRef:'SCSO',operatorName:'Stagecoach South',lineRef:'1',destinationName:'Friary Bus Station',latitude:51.237,longitude:-.611,recordedAt:new Date().toISOString(),ageSeconds:0,freshness:'live',gtfsMatch:{status:'matched',confidence:'high',routeShortName:'1'}}],operators:['SCSO'],totalOperators:1,totalVehicles:1}}));
 const stops=[{stopId:'fixture-a',name:'Test stop A',lat:51.240,lon:-.6088,distanceM:189},{stopId:'fixture-b',name:'Test stop B',lat:51.245,lon:-.6088,distanceM:745}];
 await page.route('**/api/stops?**',route=>route.fulfill({json:{stops:stops.map(stop=>({...stop,services:[{operatorRef:'SCSO',lineRef:'1'}]}))}}));
 let mode='correct',catchRequests=0,holdNext=false,held=null,notifyHeld;
 await page.route('**/api/catchability',route=>{catchRequests++;return route.fulfill({json:{status:'unavailable'}});});
 const payload=()=>{const now=Date.now();const row={informationStatus:'Estimated',patternId:'fixture-pattern',tripId:'fixture-trip',serviceDate:'20260903',atco:'fixture-b',estimatedAt:new Date(now+480000).toISOString(),estimatedDepartureTime:'14:05',liveEvidence:{vehicleKey,journeyId:'fixture-journey',confidence:'high',recordedAt:new Date(now).toISOString()}};
  return {updatedAt:new Date(now).toISOString(),departures:mode==='correct'?[{...row,estimatedAt:new Date(now+60000).toISOString(),liveEvidence:{...row.liveEvidence,vehicleKey:'another-bus'}},row]:[{...row,liveEvidence:{...row.liveEvidence,vehicleKey:'another-bus'}}]};};
 await page.route('**/api/eta?**',async route=>{
  if(new URL(route.request().url()).searchParams.get('limit')!=='24')return route.fulfill({json:{departures:[]}});
  if(holdNext){holdNext=false;held=route;notifyHeld?.();return;}
  return route.fulfill({json:payload()});
 });
 await page.goto(base,{waitUntil:'networkidle'});await page.getByRole('button',{name:'Enter UniBus'}).click();
 await page.evaluate(()=>window.__gps.emit());
 await page.getByRole('button',{name:/^Live network activity/}).click();
 await page.getByRole('button',{name:/Stagecoach South 1 → Friary Bus Station/}).click();
 const card=page.getByRole('region',{name:'Catch this bus',exact:true});
 await card.getByText('About 8 min',{exact:true}).waitFor();
 await card.getByText('Waiting for a more precise location',{exact:true}).waitFor();
 const firstDistance=await page.getByTestId('selected-stop-distance').innerText();
 assert.match(firstDistance,/About \d+ m from you · straight-line distance/);assert.equal(catchRequests,0);
 checks.push('106 m: selected-bus ETA remains visible, another bus’s earlier ETA is not used, distance is labelled straight-line, no catch request');
 const select=page.getByRole('combobox',{name:'Timetable stop',exact:true});
 await select.selectOption('fixture-b');await card.getByText('Bus arrival at Test stop B',{exact:true}).waitFor();
 assert.notEqual(await page.getByTestId('selected-stop-distance').innerText(),firstDistance);
 await card.getByText('About 8 min',{exact:true}).waitFor();
 mode='other';await select.selectOption('fixture-a');
 await card.getByText('No current arrival estimate for this bus at this stop. Check the timetable below.',{exact:true}).waitFor();
 assert.equal(await card.getByText('About 1 min',{exact:true}).count(),0);
 checks.push('Stop changes update distance and invalidate the old ETA; unmatched selected vehicle never borrows another bus’s arrival');
 mode='correct';await select.selectOption('fixture-b');await card.getByText('About 8 min',{exact:true}).waitFor();
 const blocked=new Promise(resolve=>{notifyHeld=resolve;});holdNext=true;
 await Promise.race([blocked,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Expected refresh did not start')),25000))]);
 await card.getByText('No current arrival estimate for this bus at this stop. Check the timetable below.',{exact:true}).waitFor({timeout:12000});
 assert.equal(await card.getByText('About 8 min',{exact:true}).count(),0);
 await select.selectOption('fixture-a');await card.getByText('About 8 min',{exact:true}).waitFor();
 await held.fulfill({json:payload()}).catch(()=>{});
 await card.getByText('Bus arrival at Test stop A',{exact:true}).waitFor();
 checks.push('Stalled refresh expires the displayed ETA; cancellation and a late old-stop response cannot overwrite the new selection');
 await page.evaluate(()=>window.__gps.deny());
 await card.getByText('Location permission denied',{exact:true}).waitFor();
 assert.equal(await page.getByTestId('selected-stop-distance').count(),0);assert.equal(catchRequests,0);
 await card.getByText('About 8 min',{exact:true}).waitFor();
 checks.push('Permission denial clears personal distance without removing the independently verified bus arrival');
 for(const width of [320,390,1280]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);}
 await page.screenshot({path:path.join(output,'distance-and-eta.png'),fullPage:true});assert.deepEqual(errors,[]);
}catch(error){failure=error.stack;const page=context.pages().at(-1);if(page){await writeFile(path.join(output,'failure-page.txt'),await page.locator('body').innerText());await page.screenshot({path:path.join(output,'failure.png'),fullPage:true});}}
finally{const result={status:failure?'FAIL':'PASS',checkedAt:new Date().toISOString(),checks,errors,failure,scope:'Controlled production-browser fixtures; no actual pedestrian routing or real-location precision certification'};
 await writeFile(path.join(output,'results.json'),JSON.stringify(result,null,2)+'\n');await context.close();console.log(JSON.stringify({...result,output},null,2));}
if(failure)process.exitCode=1;
