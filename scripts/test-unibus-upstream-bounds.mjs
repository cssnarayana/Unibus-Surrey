import './unibus-test-loader.mjs';
import assert from 'node:assert/strict';
const {readBoundedText}=await import('../lib/server/readBoundedText.ts');
const {fetchBodsLiveResponse}=await import('../lib/server/bodsLiveCache.ts');
assert.equal(await readBoundedText(new Response('hello'),5),'hello');
await assert.rejects(()=>readBoundedText(new Response('abcdef'),5),/byte limit/);
await assert.rejects(()=>readBoundedText(new Response('x',{headers:{'content-length':'999'}}),5),/byte limit/);
let calls=0,release;
const gate=new Promise(resolve=>{release=resolve;});
const original=globalThis.fetch;
try {
 globalThis.fetch=async()=>{calls++;await gate;return new Response('<fixture/>');};
 const url='https://data.bus-data.dft.gov.uk/api/v1/datafeed/?boundingBox=test';
 const a=fetchBodsLiveResponse(url),b=fetchBodsLiveResponse(url);
 assert.equal(calls,1,'identical concurrent misses must coalesce');
 release();assert.equal(await(await a).text(),'<fixture/>');await b;
 await fetchBodsLiveResponse(url);assert.equal(calls,1,'successful response cached');
 globalThis.fetch=async()=>{calls++;return new Response('outage',{status:503});};
 await fetchBodsLiveResponse(url+'-error');await fetchBodsLiveResponse(url+'-error');
 assert.equal(calls,3,'failed responses must not enter healthy cache');
 let unblock;
 const blocked=new Promise(resolve=>{unblock=resolve;});
 globalThis.fetch=async()=>{await blocked;return new Response('<fixture/>');};
 const pending=Array.from({length:8},(_,i)=>fetchBodsLiveResponse(url+'-capacity-'+i));
 await assert.rejects(()=>fetchBodsLiveResponse(url+'-overflow'),/busy/);
 unblock();await Promise.all(pending);
} finally {globalThis.fetch=original;}
console.log('PASS: streamed byte bounds, coalescing, success-only cache, bounded concurrent provider misses');
