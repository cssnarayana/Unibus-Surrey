import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const modulePath=process.env.UNIBUS_PLAYWRIGHT_MODULE;
const {chromium}=await import(modulePath ? pathToFileURL(modulePath).href : 'playwright-core');
const stamp=new Date().toISOString().replace(/[:.]/g,'-'),out=path.join(root,'reports','browser',stamp);
await mkdir(out,{recursive:true});
const base=process.env.UNIBUS_TEST_BASE_URL ?? 'http://127.0.0.1:3210';
const context=await chromium.launchPersistentContext(path.join(root,'.cache','browser-'+stamp),{
 executablePath:process.env.UNIBUS_BROWSER_EXECUTABLE,headless:true,
 viewport:{width:390,height:844},reducedMotion:'reduce',args:['--disable-breakpad','--disable-crash-reporter'],
});
const checks=[],errors=[],consoleErrors=[];
let failure=null;
try {
 const page=await context.newPage();
 await page.addInitScript(() => {
   let next=1; const watches=new Map();
   Object.defineProperty(navigator,'geolocation',{value:{
     watchPosition(success,error){const id=next++;watches.set(id,{success,error});return id;},
     clearWatch(id){watches.delete(id);},
   }});
   Object.defineProperty(Notification,'permission',{get:()=> 'denied'});
   window.__unibusGps={
     count:()=>watches.size,
     emit:(lat,lng,accuracy=10)=>{for(const watch of watches.values())watch.success({coords:{latitude:lat,longitude:lng,accuracy},timestamp:Date.now()});},
     revoke:()=>{for(const watch of [...watches.values()])watch.error({code:1});},
   };
 });
 page.on('pageerror',error=>errors.push(error.message));
 page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});
 await page.goto(base,{waitUntil:'networkidle'});
 const enter=page.getByRole('button',{name:'Enter UniBus'});
 assert.equal(await page.getByRole('dialog',{name:'Welcome to UniBus'}).count(),1);
 await page.keyboard.press('Tab');assert.equal(await enter.evaluate(el=>el===document.activeElement),true);
 const cdp=await context.newCDPSession(page);
 assert.equal((await cdp.send('Accessibility.getFullAXTree')).nodes.some(n=>n.name?.value==='Plan'&&!n.ignored),false);
 assert.equal(await page.getByRole('button',{name:'Plan',exact:true}).evaluate(el=>Boolean(el.closest('[inert]'))),true,'background controls must be inert');
 await page.keyboard.press('Enter');
 await page.getByRole('button',{name:'Plan',exact:true}).waitFor();
 checks.push('Welcome dialog contains keyboard focus; background inert; keyboard entry works');
 await page.screenshot({path:path.join(out,'home-phone.png'),fullPage:true});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'phone has no horizontal overflow');
 await page.getByRole('button',{name:'Plan',exact:true}).click();
 const from=page.getByRole('combobox',{name:'From',exact:true}),to=page.getByRole('combobox',{name:'To',exact:true});
 await from.fill('Nursery');await page.getByRole('option').first().waitFor();
 await from.press('Enter');
 assert.match(await from.inputValue(),/Nursery/i);
 await to.fill('Friary');await page.getByRole('option').first().waitFor();await to.press('ArrowDown');await to.press('ArrowUp');await to.press('Enter');
 await page.getByText('About these options',{exact:true}).click();
 await page.getByText(/Times labelled Scheduled|route pattern exists|Only options|Options are ranked/).first().waitFor({timeout:15000});
 const fromValue=await from.inputValue(),toValue=await to.inputValue();
 await page.screenshot({path:path.join(out,'plan-phone.png'),fullPage:true});
 checks.push('Canonical stop autocomplete supports arrows/Enter; published journey and fare view render');
 const watchCount=await page.evaluate(()=>window.__unibusGps.count());
 await page.getByRole('button',{name:'I’m on board · start',exact:true}).first().click();
 await page.getByRole('button',{name:'Turn off',exact:true}).first().waitFor();
 assert.equal(await page.evaluate(()=>window.__unibusGps.count()),watchCount+1);
 await page.getByRole('button',{name:'Chat',exact:true}).click();
 await page.getByRole('button',{name:'Plan',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Turn off',exact:true}).count(),1);
 assert.equal(await page.evaluate(()=>window.__unibusGps.count()),watchCount+1,'tab switches must not duplicate GPS watchers');
 await page.evaluate(()=>window.__unibusGps.revoke());
 await page.getByText('Location permission is needed for ride alerts.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.__unibusGps.count()),0,'revocation must stop both Home and reminder watchers');
 checks.push('Synthetic GPS: armed reminder survives tabs without duplicate watchers; permission revocation disarms it');
 let heldSetup,setupResponse,resolveSetup;
 const setupSeen=new Promise(resolve=>{resolveSetup=resolve;});
 await page.route('**/api/get-off-alert?**',async route=>{heldSetup=route;setupResponse=await route.fetch();resolveSetup();});
 await page.getByRole('button',{name:'I’m on board · start',exact:true}).first().click();
 await setupSeen;
 await to.fill('');
 await page.getByRole('button',{name:'Arming…',exact:true}).waitFor({state:'detached'});
 await heldSetup.fulfill({response:setupResponse}).catch(()=>{});
 await page.unroute('**/api/get-off-alert?**');
 assert.equal(await page.evaluate(()=>window.__unibusGps.count()),0,'unmounted pending setup must not add a watcher');
 await to.fill('Friary');await page.getByRole('option').first().waitFor();await to.press('Enter');
 await page.getByRole('button',{name:'I’m on board · start',exact:true}).first().waitFor();
 checks.push('Delayed Get-Off setup cancelled by journey change cannot start a hidden GPS watcher');
 await page.getByRole('button',{name:'Chat',exact:true}).click();
 const chat=page.getByRole('textbox',{name:'Ask UniBus'}),log=page.getByRole('log');
 await chat.fill('Can I catch this bus?');await chat.press('Enter');
 await page.getByText('Select a bus on the map first so I know which actual vehicle you mean.',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Plan',exact:true}).click();
 assert.equal(await from.inputValue(),fromValue);assert.equal(await to.inputValue(),toValue);
 await page.getByRole('button',{name:'Chat',exact:true}).click();
 assert.match(await log.innerText(),/Select a bus on the map/);
 const places=JSON.parse(await readFile(path.join(root,'data/runtime/unibus-stop-places-v1.json'),'utf8')).places;
 const counts=new Map();for(const p of places)counts.set(p.name,(counts.get(p.name)??0)+1);
 const ambiguous=places.find(p=>counts.get(p.name)>1&&!/ to /i.test(p.name));
 await chat.fill('to '+ambiguous.name);await chat.press('Enter');
 await page.waitForFunction(()=>document.querySelector('[role=log]')?.textContent?.includes('1.'));
 await page.getByRole('button',{name:'Home',exact:true}).click();
 await page.getByRole('button',{name:'Chat',exact:true}).click();
 await chat.fill('1');await chat.press('Enter');
 await page.waitForFunction(()=>!document.querySelector('[role=log]')?.textContent?.endsWith('Checking…'));
 checks.push('Plan/Chat context and pending numbered clarification survive tab changes');
 await page.screenshot({path:path.join(out,'chat-phone.png'),fullPage:true});
 await context.setOffline(true);await chat.fill('hello');await chat.press('Enter');
 await page.getByText('I cannot answer that right now. Try again in a moment.',{exact:true}).waitFor({timeout:16000});
 await context.setOffline(false);
 checks.push('Offline Chat terminates with visible unavailability, not an infinite spinner');
 await page.evaluate(()=>localStorage.setItem('unibus-user-profile',JSON.stringify({name:17,accessibility:{bad:true}})));
 await page.getByRole('button',{name:'You',exact:true}).click();
 await page.getByRole('button',{name:'Save profile',exact:true}).waitFor();
 await page.evaluate(()=>{Storage.prototype.setItem=function(){throw new DOMException('Blocked','SecurityError');};});
 await page.getByRole('button',{name:'Save profile',exact:true}).click();
 await page.getByText('This browser cannot save preferences. Your current session still works.',{exact:true}).waitFor();
 checks.push('Corrupt local preferences and blocked storage fail safely without crashing');
 let etaRequests=0,heldEta;
 await page.route('**/api/eta?**',async route=>{
   if(new URL(route.request().url()).searchParams.has('patternId'))return route.continue();
   etaRequests++;
   if(etaRequests>1){heldEta=route;return;}
   await route.fulfill({json:{informationStatus:'Estimated',departures:[{
     informationStatus:'Estimated',status:'Scheduled',atco:'fixture',tripId:'fixture',
     serviceDate:'20260902',travelDate:'2026-09-02',routeShortName:'TEST',
     headsign:'Fixture ETA bus',operatorName:'Synthetic browser test',minutesUntil:5,
     scheduledDepartureTime:'12:00',estimatedDepartureTime:'12:01',
     liveEvidence:{method:'B1 current-delay persistence',confidence:'high',ageSeconds:0,recordedAt:new Date().toISOString()},
   }]}});
 });
 await page.getByRole('button',{name:'Home',exact:true}).click();
 const location=places.find(p=>p.name==='Nursery').members[0];
 await page.getByRole('button',{name:'Retry location',exact:true}).click();
 await page.waitForFunction(()=>window.__unibusGps.count()===1);
 await page.evaluate(({lat,lon})=>{
   window.__unibusGps.emit(lat,lon);
   window.__unibusGpsTimer=setInterval(()=>window.__unibusGps.emit(lat,lon),5000);
 },location);
 await page.getByText('Fixture ETA bus',{exact:true}).waitFor({timeout:15000});
 await page.getByText('Departure information is unavailable right now.',{exact:true}).waitFor({timeout:50000});
 assert.ok(etaRequests>=2,'refresh was actually exercised');
 assert.equal(await page.getByText('Fixture ETA bus',{exact:true}).count(),0,'expired estimate must be removed');
 await heldEta?.abort().catch(()=>{});
 await page.unroute('**/api/eta?**');
 await page.evaluate(()=>clearInterval(window.__unibusGpsTimer));
 await page.evaluate(()=>window.__unibusGps.revoke());
 await page.getByRole('status',{name:'Device location'}).getByText('Location permission denied',{exact:true}).waitFor();
 assert.equal(await page.getByTestId('passenger-location-marker').count(),0,'revocation clears even a retained browsing marker');
 checks.push('Synthetic ETA then stalled refresh: 14-second deadline removes old estimate; revoked GPS clears nearest-stop guidance');
 for(const width of [320,390,1280]) {
  await page.setViewportSize({width,height:900});
  for(const name of ['Home','Plan','Chat','You']) {
   await page.getByRole('button',{name,exact:true}).click();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,name+' overflows at '+width);
  }
 }
 await page.setViewportSize({width:1280,height:900});
 await page.getByRole('button',{name:'Home',exact:true}).click();
 await page.screenshot({path:path.join(out,'home-desktop.png'),fullPage:true});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 checks.push('All four views at 320px, 390px and 1280px have no horizontal overflow; reduced motion enabled');
 assert.deepEqual(errors,[]);
} catch(error) {failure=error.stack;} finally {
 await writeFile(path.join(out,'results.json'),JSON.stringify({status:failure?'FAIL':'PASS',checkedAt:new Date().toISOString(),browser:await context.browser()?.version(),checks,errors,consoleErrors,failure,scope:'Headless desktop Chromium with phone viewport; not physical iOS/Android or background delivery certification'},null,2));
 await context.close();
}
console.log(JSON.stringify({status:failure?'FAIL':'PASS',checks,errors,failure,output:out},null,2));
if(failure)process.exitCode=1;
