import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { startStudio } from '../plugins/afterward/lib/studio.mjs';
import { fixture } from './fixture.mjs';

async function setup(t,demo=false,overrides={}) {
  const data=fixture(t,overrides);
  const server=await startStudio(data.options,{demo});
  t.after(()=>server.close());
  const {origin,hash,port,hostname}=new URL(server.url);
  const headers={authorization:'Bearer '+hash.slice(1),'content-type':'application/json',origin};
  const send=(op,args={},custom={})=>fetch(origin+'/api',{method:'POST',headers:{...headers,...custom},body:JSON.stringify({op,args})});
  const api=async(op,args)=>(await send(op,args)).json();
  return {...data,origin,headers,send,api,hash,port,hostname};
}

test('loopback, strict origin, exact host, no-store and per-session credentials guard owner operations',async t=>{
  const {send,hash,port,origin,headers,hostname,run}=await setup(t);
  assert.equal(hostname,'127.0.0.1');
  const page=await fetch(origin);
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.match(page.headers.get('cache-control'),/no-store/);
  assert(!(await page.text()).includes(hash.slice(1)));
  for(const route of ['/studio.js','/studio.css']) assert.equal((await fetch(origin+route)).status,200);
  for(const route of ['/api','/?x','/index.mjs','/memory.sqlite','/lib/contract.mjs'])
    assert.equal((await fetch(origin+route)).status,404);
  for(const h of [{origin:'null'},{origin:'https://example.org'},{authorization:''},{authorization:'Bearer x'}])
    assert.equal((await send('observe',{source:'user',kind:'fact',text:'untrusted'},h)).status,403);
  assert.equal((await send('list',{}, {'content-type':'text/plain'})).status,415);
  assert.equal((await send('notACommand')).status,400);
  assert.equal((await send('list',{workspace:'elsewhere'})).status,400);
  const status=await new Promise((resolve,reject)=>{
    const req=request({hostname,port,method:'POST',path:'/api',headers:{...headers,host:'elsewhere.invalid'}},
      res=>{res.resume();resolve(res.statusCode);});
    req.on('error',reject);req.end('{"op":"status"}');
  });
  assert.equal(status,403);
  assert.equal(run('status').persisted,false);
});

test('studio and the SDK share one durable owner workflow, including preview and stale detection',async t=>{
  const {api,run}=await setup(t);
  const data={text:'Test with <button> markup',kind:'episode',source:'user'};
  const item=await api('observe',data);
  assert.equal(run('list').records[0].id,item.id);
  const {confirm}=await api('forget',{id:item.id});
  run('revise',{id:item.id,revision:1,text:'changed by another client',reason:'correction'});
  assert.equal((await api('forget',{id:item.id,confirm})).error.code,'STALE_PREVIEW');
  assert.equal((await api('history',{id:item.id})).before[0].version.text,data.text);
  const preview=await api('forget',{id:item.id});
  assert.equal((await api('forget',{id:item.id,confirm:preview.confirm})).removed,1);
  assert.equal(run('list').records.length,0);
});

test('Studio preserves an offered reminder and its event on correction',async t=>{
  const {api,run}=await setup(t);
  const when={event:'ship',all:['ready']};
  const signal={event:'ship',facts:['ready']};
  const item=await api('observe',{kind:'intention',source:'user',text:'first cut',when});
  const [offer]=(await api('signal',signal)).offered;
  assert.equal(offer.id,item.id);
  const edit=await api('revise',{id:item.id,revision:offer.revision,reason:'punctuation',text:'first cut.'});
  assert.equal(edit.state,'offered');
  assert.deepEqual(run('signal',signal).offered,[]);
  assert.equal((await api('revise',{id:item.id,revision:edit.revision,reason:'new event',
    text:'other',when:{event:'reprint'}})).error.code,'OFFERED');
  assert.deepEqual(run('list').records[0].when,when);
});

test('demo is disposable, contains attributable memories and masks raw bytes',async t=>{
  const {api,run}=await setup(t,true);
  assert.equal((await api('status')).demo,true);
  const suggestion=(await api('prepare',{query:'家族影片的片頭'})).cards.find(x=>x.bridge);
  assert.equal((await api('explain',{id:suggestion.id})).basis.length,2);
  assert.equal((await api('prepare',{audience:'public',query:'家族影片的片頭'})).cards.length,0);
  const binary=await api('fetch',{key:'audio/peaks'});
  assert.equal(binary.payload.value,undefined);
  assert.match(binary.payload.hex,/^00 05/);
  assert.equal((await api('fetch',{key:'audio/edits'})).payload.value.sampleRate,48000);
  assert.equal(run('status').persisted,false);
});

test('locking the host also locks the studio and does not materialize a file',async t=>{
  const {api,run}=await setup(t,false,{mode:'incognito'});
  assert.equal((await api('observe',{text:'x',kind:'episode',source:'user'})).error.code,'PRIVACY');
  assert.equal(run('status').persisted,false);
});
