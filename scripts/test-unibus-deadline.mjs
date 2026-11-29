import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fetchWithDeadline } from '../lib/clientFetch.ts';
const server=createServer((request,response)=>{response.writeHead(200,{'content-type':'application/json'});response.write('{');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try {
 const start=performance.now();
 await assert.rejects(()=>fetchWithDeadline(`http://127.0.0.1:${server.address().port}/`,{},100),error=>error.name==='AbortError');
 assert.ok(performance.now()-start<2000,'body delivery must obey deadline');
 console.log('PASS: stalled response body is aborted within the request deadline');
} finally { server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
