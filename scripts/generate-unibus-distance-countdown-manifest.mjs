import assert from 'node:assert/strict';
import {readFile,readdir,writeFile,access,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const output='reports/unibus-distance-countdown-manifest.json';
const predecessorPath='reports/unibus-passenger-flow-manifest.json';
const predecessorSha='656b6a7661d1d8253b0ebba11ed4ccdb58fe585aac78c0eb7c22f5857cbaadd7';
const archive='backups/unibus-web-passenger-flow-o74Rz5wWKdY3W5kLiARTb';
const abs=p=>path.resolve(root,p),sha=b=>createHash('sha256').update(b).digest('hex');
const json=async p=>JSON.parse(await readFile(abs(p),'utf8'));
const exists=async p=>{try{await access(abs(p));return true;}catch{return false;}};
const unique=p=>[...new Set(p.map(p=>p.replaceAll('\\','/')))].sort();
async function walk(p){if(!await exists(p))return [];return (await Promise.all((await readdir(abs(p),{withFileTypes:true})).map(e=>e.isDirectory()?walk(path.join(p,e.name)):e.isFile()?[path.join(p,e.name)]:[]))).flat();}
async function record(p){const bytes=await readFile(abs(p));return {path:p.replaceAll('\\','/'),bytes:bytes.length,sha256:sha(bytes)};}
async function verify(rows,prefix=''){for(const r of rows)assert.equal((await record(path.join(prefix,r.path))).sha256,r.sha256,'Changed '+prefix+'/'+r.path);}
const setHash=rows=>sha([...rows].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0).map(r=>r.path+'\0'+r.sha256+'\n').join(''));
const previous=await json(predecessorPath);
assert.equal((await record(predecessorPath)).sha256,predecessorSha);
assert.equal((await record(archive+'/'+predecessorPath)).sha256,predecessorSha);
const previousRecords=[...previous.source,...previous.artifacts,...previous.build,...previous.evidence];
await verify(previousRecords,archive);
await verify(previous.artifacts);
await verify(previous.source.filter(r=>r.path.startsWith('lib/unibus/')||r.path.startsWith('lib/time/')||r.path==='lib/geo/geometry.ts'));
assert.equal((await record(previous.originalModel.path)).sha256,previous.originalModel.sha256);
const configs=['package.json','package-lock.json','next.config.ts','next-env.d.ts','postcss.config.mjs','tsconfig.json','eslint.config.mjs','.env.example','.gitignore','AGENTS.md','README.md'];
const code=unique([...(await Promise.all(['app','components','hooks','lib','types','scripts'].map(walk))).flat().filter(p=>/\.(?:ts|tsx|js|mjs|py|md|json|css|svg|geojson|ico|png|jpe?g|webp|avif|woff2?)$/.test(p)),...await walk('public'),...configs]);
const runtime=previous.artifacts.map(r=>r.path);
const build=unique([...await walk('.next/server'),...await walk('.next/static'),...(await readdir(abs('.next'),{withFileTypes:true})).filter(e=>e.isFile()).map(e=>'.next/'+e.name)]);
const buildId=(await readFile(abs('.next/BUILD_ID'),'utf8')).trim(),baselineId='unibus-web-distance-countdown-'+buildId;
const snapshotPath='reports/unibus-distance-countdown-inputs-'+buildId+'.json';
assert.notEqual(buildId,previous.buildId);
if(process.argv.includes('--snapshot')){
 assert.ok(!await exists(snapshotPath),'Do not overwrite a recorded input snapshot');
 const input={status:'PASS',checkedAt:new Date().toISOString(),baselineId,buildId,code:await Promise.all(code.map(record)),runtime:await Promise.all(runtime.map(record)),build:await Promise.all(build.map(record))};
 await writeFile(abs(snapshotPath),JSON.stringify(input,null,2)+'\n');
 console.log(JSON.stringify({status:'PASS',mode:'snapshot',baselineId,codeFiles:input.code.length,buildFiles:input.build.length}));process.exit(0);
}
if(process.argv.includes('--verify')){
 const m=await json(output);assert.equal(m.status,'PASS');assert.equal(m.buildId,buildId);
 const rows=[...m.source,...m.artifacts,...m.build,...m.evidence];await verify(rows);
 assert.deepEqual(m.source.filter(r=>!r.path.startsWith('docs/')).map(r=>r.path),code);
 assert.deepEqual(m.build.map(r=>r.path),build);
 assert.equal(setHash(m.source),m.sourceSetSha256);assert.equal(setHash(m.build),m.buildSetSha256);
 const digest=sha(await readFile(abs(output)));
 assert.equal((await readFile(abs(output+'.sha256'),'utf8')).trim(),digest+'  '+path.basename(output));
 console.log(JSON.stringify({status:'PASS',mode:'read-only verification',baselineId,manifestSha256:digest,verifiedFiles:rows.length,predecessorRecords:previousRecords.length,transportAndModel:'unchanged'},null,2));process.exit(0);
}
const input=await json(snapshotPath);assert.equal(input.buildId,buildId);
assert.deepEqual(input.code.map(r=>r.path),code);await verify([...input.code,...input.runtime,...input.build]);
const paths=JSON.parse(process.env.UNIBUS_FLOW_REPORTS??'[]');assert.equal(paths.length,6,'Provide build/static/HTTP/location-browser/full-browser/distance-browser results');
const gates=[];
for(const p of paths){const report=await json(p);assert.equal(report.status,'PASS',p);
 if(report.results)for(const r of report.results)assert.equal(r.exitCode,0,r.name);
 if(report.mode!=='build')assert.ok(Date.parse(report.checkedAt)>=Date.parse(input.checkedAt),'Gate predates input snapshot: '+p);
 gates.push({path:p,result:report});
}
assert.equal(gates.find(g=>g.result.mode==='static').result.results.length,17);
assert.equal(gates.find(g=>g.result.mode==='http').result.results.length,6);
const trust=await json('data/runtime/unibus-trust-gate-report.json');assert.equal(trust.status,'PASS');
const source=await Promise.all(unique([...code,...await walk('docs')]).map(record));
const artifacts=await Promise.all(runtime.map(record)),compiled=await Promise.all(build.map(record));
const production=source.filter(r=>/^(app|components|hooks|lib|types|public)\//.test(r.path)||configs.includes(r.path));
const started=(await json('.next/trace-build')).find(r=>r.name==='next-build')?.startTime;assert.ok(started);
for(const r of production)assert.ok((await stat(abs(r.path))).mtimeMs<=started,'Production file changed after build: '+r.path);
const changes=source.filter(r=>previous.source.find(p=>p.path===r.path)?.sha256!==r.sha256).map(r=>({path:r.path,predecessorSha256:previous.source.find(p=>p.path===r.path)?.sha256??null,successorSha256:r.sha256}));
const document='docs/UNIBUS-DISTANCE-COUNTDOWN-2026-09-03.md';
const doc=await readFile(abs(document),'utf8');assert.ok(doc.includes(baselineId));
for(const match of doc.matchAll(/\]\(([^)]+)\)/g)){if(/^https?:/.test(match[1]))continue;const target=path.resolve(root,path.dirname(document),match[1]);if(target!==abs(output))assert.ok(await exists(target),'Broken document link '+match[1]);}
const preliminary=['reports/browser/2026-09-03T13-49-58-606Z-distance','reports/browser/2026-09-03T13-51-28-579Z-distance'];
const evidence=unique([...(await Promise.all([...paths.map(p=>path.dirname(p)),...preliminary].map(walk))).flat(),snapshotPath,predecessorPath,'reports/unibus-final-manifest.json','data/runtime/unibus-trust-gate-report.json']);
const m={status:'PASS',baselineId,buildId,checkedAt:new Date().toISOString(),scope:'Local web/reference distance and countdown candidate; not public deployment or physical GPS/real-journey certification',
 predecessor:{baselineId:previous.baselineId,manifestSha256:predecessorSha,archive,verifiedRecords:previousRecords.length,note:'All 800 predecessor records were verified and backed up before this change.'},
 originalModel:previous.originalModel,modelRuntimeSha256:previous.modelRuntimeSha256,
 policies:{generalFresh:{maximumAccuracyM:250,maximumAgeMs:60000},lastKnown:'Session-only browsing; labelled stale; cleared on permission denial; never safety evidence',catchIt:{maximumAccuracyM:100,maximumAgeMs:30000,unchanged:true},getOff:{maximumAccuracyM:100,maximumAgeMs:15000,unchanged:true}},
 sourceSetSha256:setHash(source),productionBaselineSha256:setHash([...production,...artifacts]),buildSetSha256:setHash(compiled),
 hashSetAlgorithm:'SHA-256 of ordinal-path + NUL + lowercase SHA-256 + LF',changes,source,artifacts,build:compiled,evidence:await Promise.all(evidence.map(record)),gates,
 limitations:['Physical Chrome/Windows accuracy remains provider-dependent; user reported a recovered approximately 105 m fix','Nursery decision validated with controlled timings on actual stop sequence, not a real-time promise','Distance is straight-line or the existing conservative walking estimate, not a measured pedestrian route; no new API or external provider was added','Existing protected journey ranking and bounded-search limitations unchanged','No PWA/Vercel/native/public deployment work'],
};
await writeFile(abs(output),JSON.stringify(m,null,2)+'\n');const digest=sha(await readFile(abs(output)));await writeFile(abs(output+'.sha256'),digest+'  '+path.basename(output)+'\n');
console.log(JSON.stringify({status:'PASS',baselineId,manifestSha256:digest,productionBaselineSha256:m.productionBaselineSha256,changedFiles:changes.length,sourceFiles:source.length,buildFiles:compiled.length,evidenceFiles:evidence.length},null,2));
