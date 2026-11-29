import assert from 'node:assert/strict';
import {readFile,readdir,writeFile,mkdir,access,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const output='reports/unibus-location-successor-manifest.json';
const snapshotPath='reports/unibus-location-successor-inputs.json';
const predecessorArchive='backups/unibus-web-reference-4-Pv4wrsK2LLwofDvWBGx';
const predecessorPath='reports/unibus-final-manifest.json';
const predecessorSha='7053eaeff440a3e53a141bdca8c071c5e5670326e0e382d938cb8acc6bf0d1e7';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const abs=p=>path.resolve(root,p);
const readJson=async p=>JSON.parse(await readFile(abs(p),'utf8'));
async function exists(p){try{await access(abs(p));return true;}catch{return false;}}
async function walk(p){
 if(!await exists(p))return [];
 const entries=await readdir(abs(p),{withFileTypes:true});
 return (await Promise.all(entries.map(e=>e.isDirectory()?walk(path.join(p,e.name)):e.isFile()?[path.join(p,e.name)]:[]))).flat();
}
const unique=paths=>[...new Set(paths.map(p=>p.replaceAll('\\','/')))].sort();
async function record(p){const bytes=await readFile(abs(p));return {path:p.replaceAll('\\','/'),bytes:bytes.length,sha256:digest(bytes)};}
async function verify(rows,prefix=''){for(const row of rows)assert.equal((await record(path.join(prefix,row.path))).sha256,row.sha256,'Changed: '+prefix+'/'+row.path);}
const setHash=rows=>digest([...rows].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0).map(r=>r.path+'\0'+r.sha256+'\n').join(''));
const configs=['package.json','package-lock.json','next.config.ts','next-env.d.ts','postcss.config.mjs','tsconfig.json','eslint.config.mjs','.env.example','.gitignore','AGENTS.md','README.md'];
const code=unique([
 ...(await Promise.all(['app','components','hooks','lib','types','scripts'].map(walk))).flat().filter(p=>/\.(?:ts|tsx|js|mjs|py|md|json|css|svg|geojson|ico|png|jpe?g|webp|avif|woff2?)$/.test(p)),
 ...await walk('public'),...configs,
]);
const runtime=unique((await walk('data/runtime')).filter(p=>!p.endsWith('unibus-trust-gate-report.json')));
const build=unique([...await walk('.next/server'),...await walk('.next/static'),
 ...(await readdir(abs('.next'),{withFileTypes:true})).filter(e=>e.isFile()).map(e=>'.next/'+e.name)]);
const predecessor=await readJson(predecessorPath);
assert.equal((await record(predecessorPath)).sha256,predecessorSha,'Predecessor manifest must not be replaced');
assert.equal((await record(predecessorArchive+'/'+predecessorPath)).sha256,predecessorSha);
await verify([...predecessor.source,...predecessor.artifacts,...predecessor.build,...predecessor.evidence,predecessor.sourceComparison],predecessorArchive);
assert.equal((await record(predecessor.originalModel.path)).sha256,predecessor.originalModel.sha256);
assert.equal((await record(predecessorArchive+'/frozen-original-model-c.joblib')).sha256,predecessor.originalModel.sha256);
await verify(predecessor.artifacts);
await verify(predecessor.source.filter(r=>r.path.startsWith('lib/unibus/')||r.path.startsWith('lib/time/')||r.path==='lib/geo/geometry.ts'));
const allowedChanges=new Set(['app/page.tsx','components/BusMap.tsx','components/CatchabilityCard.tsx','components/TrustedDepartures.tsx','components/GetOffAlert.tsx','lib/geo/passengerLocation.ts','scripts/run-unibus-certification.mjs','scripts/test-unibus-browser.mjs']);
for(const r of predecessor.source)if(!allowedChanges.has(r.path))assert.equal((await record(r.path)).sha256,r.sha256,'Unapproved predecessor source change: '+r.path);
const buildId=(await readFile(abs('.next/BUILD_ID'),'utf8')).trim();
assert.notEqual(buildId,predecessor.buildId,'Successor must have a distinct production build');
const baselineId='unibus-web-location-successor-'+buildId;
if(process.argv.includes('--snapshot')){
 assert.ok(!await exists(snapshotPath),'Do not overwrite an existing successor input snapshot');
 await mkdir(abs('reports'),{recursive:true});
 const snapshot={status:'PASS',checkedAt:new Date().toISOString(),baselineId,buildId,predecessorManifestSha256:predecessorSha,
  code:await Promise.all(code.map(record)),runtime:await Promise.all(runtime.map(record)),
  build:await Promise.all(build.map(record)),note:'Captured after final production build and before final verification gates. Documents added later are hashed in the final manifest.'};
 await writeFile(abs(snapshotPath),JSON.stringify(snapshot,null,2)+'\n');
 console.log(JSON.stringify({status:'PASS',mode:'input snapshot',baselineId,codeFiles:snapshot.code.length,buildFiles:snapshot.build.length,output:snapshotPath},null,2));
 process.exit(0);
}
if(process.argv.includes('--verify')){
 const manifest=await readJson(output);
 assert.equal(manifest.status,'PASS');assert.equal(manifest.buildId,buildId);
 const rows=[...manifest.source,...manifest.artifacts,...manifest.build,...manifest.evidence];
 await verify(rows);
 assert.deepEqual(manifest.source.filter(r=>!r.path.startsWith('docs/')).map(r=>r.path),code);
 assert.deepEqual(manifest.artifacts.map(r=>r.path),runtime);
 assert.deepEqual(manifest.build.map(r=>r.path),build);
 assert.equal(setHash(manifest.source),manifest.sourceSetSha256);
 assert.equal(setHash(manifest.build),manifest.buildSetSha256);
 const sha=digest(await readFile(abs(output)));
 assert.equal((await readFile(abs(output+'.sha256'),'utf8')).trim(),sha+'  '+path.basename(output));
 console.log(JSON.stringify({status:'PASS',mode:'read-only verification',baselineId,manifestSha256:sha,verifiedSuccessorFiles:rows.length,predecessorRecordsVerified:779,protectedTransportAndModel:'unchanged'},null,2));
 process.exit(0);
}
const snapshot=await readJson(snapshotPath);
assert.equal(snapshot.buildId,buildId);
assert.deepEqual(snapshot.code.map(r=>r.path),code,'Code inventory changed after final gate input snapshot');
await verify([...snapshot.code,...snapshot.runtime,...snapshot.build]);
const reportKeys=['BUILD','STATIC','HTTP','BROWSER','LOCATION_BROWSER'];
const evidenceRoots=reportKeys.map(key=>{
 const value=process.env['UNIBUS_LOCATION_'+key+'_REPORT'];
 assert.ok(value,'Set UNIBUS_LOCATION_'+key+'_REPORT to the final results.json path');
 return value;
});
const gates=[];
for(let i=0;i<evidenceRoots.length;i++){
 const report=await readJson(evidenceRoots[i]);assert.equal(report.status,'PASS',evidenceRoots[i]);
 if(report.results)for(const result of report.results)assert.equal(result.exitCode,0,result.name);
 gates.push({gate:reportKeys[i],report:evidenceRoots[i],result:report});
}
assert.equal(gates.find(g=>g.gate==='STATIC').result.results.length,15);
assert.equal(gates.find(g=>g.gate==='HTTP').result.results.length,6);
for(const g of gates.filter(g=>g.gate!=='BUILD'))assert.ok(Date.parse(g.result.checkedAt)>=Date.parse(snapshot.checkedAt),'Gate predates successor input snapshot: '+g.gate);
const trust=await readJson('data/runtime/unibus-trust-gate-report.json');assert.equal(trust.status,'PASS');
const source=await Promise.all(unique([...code,...await walk('docs')]).map(record));
const artifacts=await Promise.all(runtime.map(record));
const built=await Promise.all(build.map(record));
const changed=source.filter(r=>{
 const before=predecessor.source.find(p=>p.path===r.path);return !before||before.sha256!==r.sha256;
}).map(r=>({path:r.path,predecessorSha256:predecessor.source.find(p=>p.path===r.path)?.sha256??null,successorSha256:r.sha256,disposition:predecessor.source.some(p=>p.path===r.path)?'modified':'added'}));
const document='docs/UNIBUS-LOCATION-SUCCESSOR-2026-09-03.md';
const doc=await readFile(abs(document),'utf8');assert.ok(doc.includes(baselineId));
const trace=await readJson('.next/trace-build');
const started=trace.find(e=>e.name==='next-build')?.startTime;assert.ok(started);
const production=source.filter(r=>/^(app|components|hooks|lib|types|public)\//.test(r.path)||configs.includes(r.path));
for(const r of production)assert.ok((await stat(abs(r.path))).mtimeMs<=started,'Production file changed after build began: '+r.path);
const rawEvidence=unique([
 ...await Promise.all(evidenceRoots.map(async p=>walk(path.dirname(p)))).then(rows=>rows.flat()),
 'data/runtime/unibus-trust-gate-report.json',snapshotPath,predecessorPath,
]);
let links=0;
for(const match of doc.matchAll(/\]\(([^)]+)\)/g)){
 const target=match[1];if(/^https?:/.test(target))continue;
 const resolved=path.resolve(root,path.dirname(document),target);
 if(resolved!==abs(output))assert.ok(await exists(resolved),'Broken handover link: '+target);
 links++;
}
const manifest={
 status:'PASS',scope:'Local Surrey web/reference location successor candidate; no public deployment, PWA or physical-device certification',
 baselineId,buildId,checkedAt:new Date().toISOString(),
 predecessor:{baselineId:predecessor.baselineId,manifestSha256:predecessorSha,archive:predecessorArchive,verifiedRecords:779,
  generatedTypeNote:'The observed development next-env.d.ts was saved separately. The archive restores only its two generated type import paths to the exact certified hash; the production build generates matching paths in the working successor.'},
 originalModel:predecessor.originalModel,
 frozenModelRuntimeSha256:predecessor.artifacts.find(r=>r.path.endsWith('unibus-model-c-v1.json.gz')).sha256,
 policy:{general:{maximumAccuracyM:250,maximumFixAgeMs:60000,automaticStopSelection:false},
  catchIt:{maximumAccuracyM:100,maximumFixAgeMs:30000,serverPolicyUnchanged:true},
  getOff:{maximumAccuracyM:100,maximumFixAgeMs:15000,decisionPolicyUnchanged:true},
  primaryRequest:{enableHighAccuracy:true,timeout:10000,maximumAge:5000},
  fallbackRequest:{enableHighAccuracy:false,timeout:60000,maximumAge:30000}},
 sourceSetSha256:setHash(source),productionBaselineSha256:setHash([...production,...artifacts]),buildSetSha256:setHash(built),
 hashSetAlgorithm:'SHA-256 of path + NUL + lowercase SHA-256 + LF in locale-independent ordinal path order',
 changes:changed,source,artifacts,build:built,evidence:await Promise.all(rawEvidence.map(record)),
 gates,documentLinksChecked:links,
 limitations:['Controlled browser GPS is not a physical laptop/phone provider test','Approximate place suggestions do not identify an exact boarding bay or authoritative pedestrian path','Catch-It and Get-Off remain advisory with predecessor limits','All predecessor deployment/accessibility/UK-expansion limitations remain','No native/PWA/deployment work performed'],
 exclusions:['Private environment files','node_modules','browser profiles/caches','unrelated archives/research files','manifest itself and digest sidecar'],
};
await writeFile(abs(output),JSON.stringify(manifest,null,2)+'\n');
const sha=digest(await readFile(abs(output)));
await writeFile(abs(output+'.sha256'),sha+'  '+path.basename(output)+'\n');
console.log(JSON.stringify({status:'PASS',baselineId,output,manifestSha256:sha,productionBaselineSha256:manifest.productionBaselineSha256,changedFiles:changed.length,sourceFiles:source.length,buildFiles:built.length,evidenceFiles:rawEvidence.length},null,2));
