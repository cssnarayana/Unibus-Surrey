import { spawn } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const mode = process.argv.includes('--build') ? 'build' : process.argv.includes('--http') ? 'http' : 'static';
const base = process.env.UNIBUS_TEST_BASE_URL ?? 'http://127.0.0.1:3210';
const output = path.join(root, 'reports', 'certification', new Date().toISOString().replace(/[:.]/g, '-') + '-' + mode);
await mkdir(output, { recursive: true });
await mkdir(path.join(root, '.cache', 'tmp'), { recursive: true });
const env = { ...process.env, TMP:path.join(root,'.cache','tmp'), TEMP:path.join(root,'.cache','tmp'), PYTHONDONTWRITEBYTECODE:'1', PYTHONIOENCODING:'utf-8', npm_config_cache:path.join(root,'.cache','npm') };
const node = (name, ...args) => [name, process.execPath, args];
const py = name => [name, 'python', ['scripts/' + name + '.py', ...(mode === 'http' ? ['--base-url', base] : [])]];
const commands = mode === 'build' ? [node('production-build','node_modules/next/dist/bin/next','build')] : mode === 'http' ? [
 py('unibus-production-smoke'), py('unibus-interaction-smoke'), py('unibus-live-eta-smoke'),
 py('unibus-model-c-integration-smoke'), py('unibus-passenger-quality-smoke'),
 node('http-contracts','scripts/test-unibus-http-contracts.mjs'),
] : [
 node('typescript','node_modules/typescript/bin/tsc','--noEmit','--incremental','false'),
 node('lint','node_modules/eslint/bin/eslint.js','--max-warnings=0'),
 ...['rate-limit','chronology','passenger-contracts','location','passenger-flow','leave-time','live-invariants','deadline','upstream-bounds','network'].map(name=>node(name,'scripts/test-unibus-'+name+'.mjs')),
 node('timezone-utc','scripts/test-unibus-timezone.mjs','UTC'),
 node('model-c-parity','--import','./scripts/unibus-test-loader.mjs','scripts/test-unibus-model-c-parity.ts'),
 py('unibus-model-c-runtime-smoke'),
 ['fare-v3-parser','python',['scripts/test-unibus-fare-v3-parser.py']],
 py('unibus-trust-gate'),
];
const results = [];
for (const [name, executable, args] of commands) {
 const start=Date.now();
 console.log('START '+name);
 const result=await new Promise(resolve=>{
  let stdout='',stderr='';
  const child=spawn(executable,args,{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',chunk=>{stdout+=chunk;});
  child.stderr.on('data',chunk=>{stderr+=chunk;});
  child.on('error',error=>resolve({exitCode:null,stdout,stderr:stderr+error.message}));
  child.on('close',code=>resolve({exitCode:code,stdout,stderr}));
 });
 const row={name,executable:path.basename(executable),args,exitCode:result.exitCode,durationMs:Date.now()-start,log:name+'.log'};
 results.push(row);
 await writeFile(path.join(output,row.log),result.stdout+'\n'+result.stderr);
 console.log((result.exitCode===0?'PASS ':'FAIL ')+name+' '+row.durationMs+'ms');
 if(result.exitCode!==0) console.log(result.stdout.slice(-3000)+result.stderr.slice(-3000));
}
const runtime=await readFile(path.join(root,'data/runtime/unibus-model-c-v1.json.gz'));
const report={status:results.every(r=>r.exitCode===0)?'PASS':'FAIL',mode,checkedAt:new Date().toISOString(),node:process.version,modelRuntimeSha256:createHash('sha256').update(runtime).digest('hex'),results};
await writeFile(path.join(output,'results.json'),JSON.stringify(report,null,2)+'\n');
console.log('REPORT '+output);
if(report.status!=='PASS')process.exitCode=1;
