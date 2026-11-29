import assert from 'node:assert/strict';
import {readFile,readdir,writeFile,mkdir,access,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const output=path.join(root,'reports/unibus-final-manifest.json');
const closurePath='reports/unibus-certification-closure.json';
const priorPath='backups/codex-certification-closure-20260902T230622Z/reports/unibus-final-manifest.json';
const staticRoot='reports/certification/2026-09-02T22-44-38-912Z-static';
const httpRoot='reports/certification/2026-09-02T22-45-35-943Z-http';
const browserRoot='reports/browser/2026-09-02T22-45-49-678Z';
const frozenSha='41c2348858b01c0fc09dc746fe02082211a2350daba262ff7bb0dbbde3c15f44';
const runtimeSha='7a319374d786ca073d0f817a05272bdad1d3af9cc33376cdfeed62ca9e32b1f7';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const absolute=p=>path.resolve(root,p);
const exists=async p=>{try{await access(absolute(p));return true;}catch{return false;}};
const json=async p=>JSON.parse(await readFile(absolute(p),'utf8'));
const normalized=p=>p.replaceAll('\\','/');
const unique=paths=>[...new Set(paths.map(normalized))].sort();
async function filesUnder(relative) {
 if(!await exists(relative))return [];
 const entries=await readdir(absolute(relative),{withFileTypes:true});
 return (await Promise.all(entries.map(entry=>entry.isDirectory()
  ? filesUnder(path.join(relative,entry.name))
  : entry.isFile()?[path.join(relative,entry.name)]:[]))).flat();
}
async function record(relative) {
 const bytes=await readFile(absolute(relative));
 return {path:normalized(relative),bytes:bytes.length,sha256:digest(bytes)};
}
const setDigest=rows=>digest([...rows].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
 .map(row=>row.path+'\0'+row.sha256+'\n').join(''));
const sourceRoots=['app','components','hooks','lib','types','scripts','docs'];
const sourcePaths=(await Promise.all(sourceRoots.map(filesUnder))).flat()
 .filter(p=>/\.(?:ts|tsx|js|mjs|py|md|json|css|svg|geojson|ico|png|jpe?g|webp|avif|woff2?)$/.test(p));
const configs=['package.json','package-lock.json','next.config.ts','next-env.d.ts','postcss.config.mjs','tsconfig.json','eslint.config.mjs','.env.example','.gitignore','AGENTS.md','README.md'];
const inventory=unique([...sourcePaths,...await filesUnder('public'),...configs]);
const runtimePaths=unique((await filesUnder('data/runtime')).filter(p=>!p.endsWith('unibus-trust-gate-report.json')));
const buildPaths=unique([
 ...await filesUnder('.next/server'),...await filesUnder('.next/static'),
 ...(await readdir(absolute('.next'),{withFileTypes:true})).filter(e=>e.isFile()).map(e=>'.next/'+e.name),
]);

if(process.argv.includes('--verify')) {
 const manifest=await json(output);
 assert.equal(manifest.status,'PASS');
 assert.deepEqual(manifest.source.map(r=>r.path),inventory,'Source/public/config inventory changed');
 assert.deepEqual(manifest.artifacts.map(r=>r.path),runtimePaths,'Runtime inventory changed');
 assert.deepEqual(manifest.build.map(r=>r.path),buildPaths,'Compiled build inventory changed');
 const rows=[...manifest.source,...manifest.artifacts,...manifest.build,...manifest.evidence,manifest.sourceComparison];
 for(const row of rows)assert.equal((await record(row.path)).sha256,row.sha256,'Changed: '+row.path);
 assert.equal((await record(manifest.originalModel.path)).sha256,frozenSha);
 assert.equal((await record('data/runtime/unibus-model-c-v1.json.gz')).sha256,runtimeSha);
 assert.equal(setDigest(manifest.source),manifest.sourceSetSha256);
 assert.equal(setDigest(manifest.build),manifest.buildSetSha256);
 assert.equal(setDigest([...manifest.source.filter(r=>manifest.productionPaths.includes(r.path)),...manifest.artifacts]),manifest.productionBaselineSha256);
 assert.equal((await readFile(absolute('.next/BUILD_ID'),'utf8')).trim(),manifest.buildId);
 for(const row of manifest.checkpoint.files) {
  assert.ok(await exists(row.path),'Checkpoint target missing: '+row.path);
  assert.equal((await record(manifest.checkpoint.root+'/'+row.path)).sha256,row.backupSha256);
 }
 const manifestSha256=digest(await readFile(output));
 assert.equal((await readFile(absolute('reports/unibus-final-manifest.sha256'),'utf8')).trim(),manifestSha256+'  unibus-final-manifest.json');
 console.log(JSON.stringify({status:'PASS',mode:'read-only verification',baselineId:manifest.baselineId,productionBaselineSha256:manifest.productionBaselineSha256,manifestSha256,verifiedFiles:rows.length,sourceFiles:manifest.source.length,runtimeArtifacts:manifest.artifacts.length,buildFiles:manifest.build.length,evidenceFiles:manifest.evidence.length,frozenModel:'unchanged'},null,2));
 process.exit(0);
}

// This closure tool must not silently recertify changed production or test code.
const prior=await json(priorPath);
const allowedClosureEdits=new Set([
 'scripts/generate-unibus-final-manifest.mjs',
 'docs/UNIBUS-HARDENING-CERTIFICATION-2026-09-02.md',
 'docs/UNIBUS-ISSUE-REGISTER-2026-09-02.md',
 'docs/UNIBUS-HARDENING-CHECKPOINT.md',
]);
const checkedPrior=[];
const closureEdits=[];
for(const row of [...prior.source,...prior.artifacts,...prior.evidence]) {
 const current=await record(row.path);
 if(current.sha256!==row.sha256) {
  assert.ok(allowedClosureEdits.has(row.path),'Production/test/evidence changed since passing checkpoint: '+row.path);
  closureEdits.push(row.path);
 } else checkedPrior.push(row.path);
}
const source=await Promise.all(inventory.map(record));
const artifacts=await Promise.all(runtimePaths.map(record));
const build=await Promise.all(buildPaths.map(record));
assert.equal(artifacts.find(a=>a.path.endsWith('unibus-model-c-v1.json.gz')).sha256,runtimeSha);
const modelPath=process.env.UNIBUS_FROZEN_MODEL_PATH;
assert.ok(modelPath,'Supply UNIBUS_FROZEN_MODEL_PATH for the read-only original artifact');
const originalModel={path:modelPath,...await record(modelPath)};
assert.equal(originalModel.sha256,frozenSha);
const buildId=(await readFile(absolute('.next/BUILD_ID'),'utf8')).trim();
assert.equal(buildId,prior.buildId);
const trace=await json('.next/trace-build');
const buildStart=trace.find(event=>event.name==='next-build')?.startTime;
assert.ok(Number.isFinite(buildStart),'Retained build trace has no start time');
const productionPaths=inventory.filter(p=>/^(?:app|components|hooks|lib|types|public)\//.test(p)
 || ['package.json','package-lock.json','next.config.ts','next-env.d.ts','postcss.config.mjs','tsconfig.json','eslint.config.mjs'].includes(p));
const productionTimes=await Promise.all([...productionPaths,...runtimePaths].map(async p=>({path:p,modifiedAt:(await stat(absolute(p))).mtime.toISOString()})));
const newerThanBuild=productionTimes.filter(row=>Date.parse(row.modifiedAt)>buildStart);
assert.deepEqual(newerThanBuild,[],'Production/runtime file changed after build began: relevant gates must rerun');

const checkpointRoot='backups/codex-transport-truth-resume-20260902T151000Z';
const checkpoint=await Promise.all((await filesUnder(checkpointRoot)).map(async p=>{
 const relative=normalized(path.relative(checkpointRoot,p));
 return {path:relative,backupSha256:(await record(p)).sha256,workingPresent:await exists(relative)};
}));
assert.equal(checkpoint.length,19);
assert.ok(checkpoint.every(row=>row.workingPresent));
const staticResult=await json(staticRoot+'/results.json');
const httpResult=await json(httpRoot+'/results.json');
const browserResult=await json(browserRoot+'/results.json');
const livePath='reports/live-observation-2026-09-02T22-45-45-391Z.json';
const live=await json(livePath);
const trust=await json('data/runtime/unibus-trust-gate-report.json');
for(const result of [staticResult,httpResult,browserResult,live,trust])assert.equal(result.status,'PASS');
assert.equal(staticResult.results.length,14);assert.equal(httpResult.results.length,6);
for(const result of [...staticResult.results,...httpResult.results])assert.equal(result.exitCode,0);
assert.ok(Date.parse(staticResult.checkedAt)>buildStart);
async function loggedJson(name) {
 const text=await readFile(absolute(staticRoot+'/'+name+'.log'),'utf8');
 const match=text.match(/^\{[\s\S]*?^\}/m);
 assert.ok(match,'Missing JSON evidence: '+name);
 return JSON.parse(match[0]);
}
const network=await loggedJson('network');
const passenger=await loggedJson('passenger-contracts');
const parity=await loggedJson('model-c-parity');
assert.deepEqual([network.pairs,network.options,network.scheduled,network.legs,network.walks,network.patterns,network.operators.length],[192,870,536,1283,611,355,22]);
assert.deepEqual([passenger.places,passenger.members,passenger.ambiguousNamesHandled],[2729,4923,589]);
assert.deepEqual([parity.oracleCases,parity.featureCount,parity.maxAbsolutePredictionDifference,parity.tolerance],[1024,34,0,1e-10]);
assert.equal(live.observed.method,'Model C');assert.equal(live.observed.confidence,'high');
const audit=await json('reports/unibus-npm-audit-final.json');
assert.equal(audit.metadata.vulnerabilities.total,0);
assert.equal(audit.metadata.dependencies.total,463);

const baselineId='unibus-web-reference-'+buildId;
const productionBaselineSha256=setDigest([...source.filter(r=>productionPaths.includes(r.path)),...artifacts]);
await mkdir(absolute('reports'),{recursive:true});
const closure={
 status:'PASS',checkedAt:new Date().toISOString(),baselineId,buildId,
 priorManifest:await record(priorPath),
 priorRecordCounts:{source:prior.source.length,runtime:prior.artifacts.length,evidence:prior.evidence.length},
 unchangedPriorRecords:checkedPrior.length,closureOnlyChangedRecords:closureEdits,
 productionAndRuntimeFilesChecked:productionTimes.length,
 productionChangedAfterBuild:[],buildStartedAt:new Date(buildStart).toISOString(),
 buildIdWrittenAt:(await stat(absolute('.next/BUILD_ID'))).mtime.toISOString(),
 productionFileTimes:productionTimes,productionBaselineSha256,
 expensiveGatesRerun:false,
 rerunDecision:'No production, tested contract script or saved evidence changed. Only documents and manifest inventory tooling changed; saved PASS suites remain applicable.',
 evidenceLinkageLimit:'The original gates did not atomically record source digests. Linkage uses the unchanged post-gate manifest, production timestamps predating the retained build, compiled build identity and passing downstream tests; this is not a signed release attestation.',
 metrics:{network,passenger,parity,live:live.observed,dependencyAudit:audit.metadata},
 frozenOriginalSha256:originalModel.sha256,frozenRuntimeSha256:runtimeSha,
 scope:'Local Surrey reference-app certification; open release/field/device/generalisation conditions remain in the issue register.',
};
await writeFile(absolute(closurePath),JSON.stringify(closure,null,2)+'\n');
const certification=await readFile(absolute('docs/UNIBUS-HARDENING-CERTIFICATION-2026-09-02.md'),'utf8');
assert.ok(certification.includes(buildId));
const register=await readFile(absolute('docs/UNIBUS-ISSUE-REGISTER-2026-09-02.md'),'utf8');
for(let n=1;n<=45;n++)assert.equal([...register.matchAll(new RegExp('^\\| C'+String(n).padStart(2,'0')+' \\|','gm'))].length,2,'Incomplete closed issue record '+n);
for(let n=1;n<=12;n++)assert.equal([...register.matchAll(new RegExp('^\\| R'+String(n).padStart(2,'0')+' \\|','gm'))].length,2,'Incomplete open condition '+n);
let checkedLinks=0;
for(const doc of source.filter(row=>row.path.startsWith('docs/UNIBUS-'))) {
 const text=await readFile(absolute(doc.path),'utf8');
 for(const match of text.matchAll(/\]\(([^)]+)\)/g)) {
  const target=match[1];if(/^https?:/.test(target))continue;
  const resolved=path.resolve(root,path.dirname(doc.path),target.split('#')[0]);
  if(resolved!==output)assert.ok(await exists(resolved),'Missing report link: '+resolved);
  checkedLinks++;
 }
}
const comparisonRoot='backups/codex-hardening-20260902T190000Z';
const comparison=await Promise.all(source.map(async row=>{
 const previous=path.join(comparisonRoot,row.path);
 const before=await exists(previous)?(await record(previous)).sha256:null;
 return {path:row.path,baselineSha256:before,finalSha256:row.sha256,status:before===null?'not-in-snapshot':before===row.sha256?'unchanged':'changed'};
}));
await writeFile(absolute('reports/unibus-source-comparison.json'),JSON.stringify({
 baseline:comparisonRoot,note:'Not-in-snapshot is not proof of creation by this run: the backup covers selected source/config roots, not all historical files.',files:comparison,
},null,2)+'\n');
const evidencePaths=unique([
 ...await filesUnder(staticRoot),...await filesUnder(httpRoot),...await filesUnder(browserRoot),
 livePath,'reports/live-observation-2026-09-02T22-41-10-594Z.json',
 'data/runtime/unibus-trust-gate-report.json','reports/unibus-npm-audit-final.json',closurePath,priorPath,
]);
const criticalPaths=[
 'lib/unibus/journeyEngine.ts','lib/unibus/liveEta.ts','lib/unibus/types.ts','lib/unibus/modelC.ts',
 'lib/unibus/catchability.ts','lib/unibus/exactTripLeg.ts','lib/unibus/rideReminder.ts','lib/unibus/stopPlaces.ts',
 'lib/unibus/stopPlaceLabels.ts','lib/unibus/fareEngine.ts','lib/unibus/serviceCalendar.ts','lib/time/london.ts',
 'lib/unibus/mobilityPolicy.ts','lib/geo/geometry.ts','lib/server/rateLimit.ts','lib/server/publicRateLimit.ts',
 'lib/server/requestValidation.ts','lib/server/bodsLiveCache.ts','lib/server/readBoundedText.ts',
 'app/api/chat/route.ts','app/api/get-off-alert/route.ts','components/GetOffAlert.tsx',
 'components/JourneyTicketsPlanner.tsx','components/LiveETA.tsx','components/TrustedDepartures.tsx',
 'components/CatchabilityCard.tsx','components/BusMap.tsx','app/page.tsx','app/globals.css',
 'scripts/unibus-trust-gate.py','scripts/run-unibus-certification.mjs','scripts/test-unibus-model-c-parity.ts',
 'scripts/generate-unibus-final-manifest.mjs',
];
const git=(...args)=>{
 const run=spawnSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024});
 assert.equal(run.status,0,run.stderr);return run.stdout.trim();
};
const manifest={
 status:'PASS',scope:closure.scope,checkedAt:new Date().toISOString(),baselineId,buildId,node:process.version,
 branch:git('branch','--show-current'),head:git('rev-parse','HEAD'),gitStatus:git('status','--short'),
 productionBaselineSha256,sourceSetSha256:setDigest(source),buildSetSha256:setDigest(build),
 hashSetAlgorithm:'SHA-256 of path + NUL + lowercase SHA-256 + LF, records sorted by path in locale-independent JavaScript ordinal order',
 productionPaths,originalModel,artifacts,source,build,
 runtimeNote:'surrey-fare-catalog.json is retained legacy data; unibus-fare-catalog-v3.json is the active strict fare authority.',
 criticalHashes:await Promise.all(criticalPaths.map(record)),
 checkpoint:{root:checkpointRoot,all19WorkingTargetsPresent:true,files:checkpoint},
 evidence:await Promise.all(evidencePaths.map(record)),documentLinksChecked:checkedLinks,
 sourceComparison:await record('reports/unibus-source-comparison.json'),
 exclusions:['Private .env files','node_modules','.next/cache and non-server/static subdirectories','backup content except original checkpoint and saved pre-closure manifest','browser profiles/caches','unrelated root research/archive directories','manifest itself and its digest sidecar'],
};
await writeFile(output,JSON.stringify(manifest,null,2)+'\n');
const manifestSha256=digest(await readFile(output));
await writeFile(absolute('reports/unibus-final-manifest.sha256'),manifestSha256+'  unibus-final-manifest.json\n');
console.log(JSON.stringify({status:'PASS',output,baselineId,manifestSha256,productionBaselineSha256,sourceFiles:source.length,runtimeArtifacts:artifacts.length,buildFiles:build.length,evidenceFiles:evidencePaths.length,checkpointFiles:checkpoint.length,checkedLinks},null,2));
