import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const modulePath=process.env.UNIBUS_PLAYWRIGHT_MODULE;
const {chromium}=await import(modulePath ? pathToFileURL(modulePath).href : 'playwright-core');
const out=path.join(root,'reports/browser-inspection');
await mkdir(out,{recursive:true});
const context=await chromium.launchPersistentContext(path.join(root,'.cache/browser-certification'),{
 executablePath:process.env.UNIBUS_BROWSER_EXECUTABLE,headless:true,
 viewport:{width:390,height:844},reducedMotion:'reduce',args:['--disable-breakpad','--disable-crash-reporter'],
});
try {
 const page=await context.newPage();const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(process.env.UNIBUS_TEST_BASE_URL ?? 'http://127.0.0.1:3210',{waitUntil:'networkidle'});
 await page.screenshot({path:path.join(out,'entry-phone.png'),fullPage:true});
 console.log(await page.locator('body').innerText());
 console.log('BUTTONS '+JSON.stringify(await page.getByRole('button').allTextContents()));
 const enter=page.getByRole('button',{name:'Enter UniBus'});
 if(await enter.count())await enter.click();
 await page.screenshot({path:path.join(out,'home-phone.png'),fullPage:true});
 await page.getByRole('button',{name:'Plan',exact:true}).click();
 console.log('PLAN '+await page.locator('body').innerText());
 console.log('INPUTS '+JSON.stringify(await page.locator('input').evaluateAll(nodes=>nodes.map(n=>({placeholder:n.placeholder,type:n.type,aria:n.getAttribute('aria-label')})))));
 await page.screenshot({path:path.join(out,'plan-phone.png'),fullPage:true});
 await page.getByRole('button',{name:'Chat',exact:true}).click();
 console.log('CHAT '+await page.locator('body').innerText());
 await writeFile(path.join(out,'inspection.json'),JSON.stringify({errors,text:await page.locator('body').innerText()},null,2));
} finally {await context.close();}
