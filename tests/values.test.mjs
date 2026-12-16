import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { scopeOf } from '../plugins/afterward/lib/runtime.mjs';
import { fixture, code, outcome } from './fixture.mjs';

const key='pipeline/cursor';
const payload=(value,format='json')=>({value,format,schema:'pipeline.v1'});
const entry=(value,fields={})=>({kind:'episode',source:'tool',key,payload:payload(value),...fields});
const addr=({id,revision})=>({id,revision});
const embedding={space:'direction.v1',values:new Float32Array([1,0,0])};

test('independent audience dimensions do not interfere or disclose hidden vectors',t=>{
  const {fresh}=fixture(t);
  const upper=fresh({audience:'private'}), lower=fresh({audience:'public'});
  const a=upper.run('observe',entry(1,{embedding}));
  const small={space:embedding.space,values:[1,0]};
  const b=lower.run('observe',entry(2,{embedding:small}));
  const ids=(m,q)=>m.run('prepare',{embedding:q}).cards.map(x=>x.id);
  assert.deepEqual(ids(upper,embedding),[a.id]);
  assert.deepEqual(ids(upper,small),[b.id]);
  assert.deepEqual(ids(lower,small),[b.id]);
  assert.throws(()=>ids(lower,embedding),code('ENCODER'));
  assert.throws(()=>ids(upper,{space:embedding.space,values:[1,0,0,0]}),code('ENCODER'));
});

test('a typed cursor needs no text, survives restart and is fetched only by exact address',t=>{
  const {run,fresh}=fixture(t);
  const value={batch:2,seen:[3,8],flags:[true,null,false]};
  const record=run('observe',entry(value));
  assert.equal(run('observe',entry({seen:[3,8],flags:value.flags,batch:2})).duplicate,true);
  assert.throws(()=>run('observe',entry({batch:3})),code('KEY_CONFLICT'));
  assert.throws(()=>run('fetch',{id:record.id}),code('ADDRESS'));
  assert.throws(()=>run('fetch',{...addr(record),key}),code('ADDRESS'));
  assert.throws(()=>run('fetch',{key,audience:'public'}),code('NOT_FOUND'));
  assert.throws(()=>fresh({profile:'other'}).fetch({key}),code('NOT_FOUND'));
  assert.deepEqual(fresh().fetch({key}).payload.value,value);
  assert.equal(run('list').records[0].payload.value,undefined);
  const next=run('revise',{...addr(record),reason:'next batch',payload:payload([1,2])});
  assert.throws(()=>run('fetch',addr(record)),code('CONFLICT'));
  assert.deepEqual(run('fetch',addr(next)).payload.value,[1,2]);
  assert.equal(run('history',{id:next.id}).before[0].version.payload.value,undefined);
  assert.throws(()=>run('revise',{...addr(record),reason:'stale',payload:payload(0)}),code('CONFLICT'));
  assert.throws(()=>fresh({mode:'off'}).fetch({key}),code('PRIVACY'));
  assert.throws(()=>fresh({mode:'incognito'}).run('revise',{...addr(next),reason:'blocked',payload:payload(1)}),code('PRIVACY'));
});

test('typed binary and float vectors are real BLOBs, with compact references and exact roundtrip',t=>{
  const {run,options,fresh}=fixture(t);
  const bytes=Uint8Array.from({length:262144},(_,i)=>(i*71)%256);
  const input=entry(null,{embedding,payload:payload(bytes,'bytes')});
  const saved=run('observe',input);
  const {cards}=fresh().run('prepare',{embedding,view:'refs'});
  assert.equal(cards.length,1);
  assert.equal(cards[0].id,saved.id);
  assert.equal(cards[0].text,undefined);
  assert.equal(cards[0].payload,undefined);
  assert.equal(cards[0].key,undefined);
  assert.deepEqual(fresh().fetch(addr(cards[0])).payload.value,bytes);
  assert.equal(run('fetch',{key}).payload.value,Buffer.from(bytes).toString('base64'));
  assert.equal(run('prepare',{embedding:{...embedding,space:'direction.v2'}}).cards.length,0);
  assert.equal(run('prepare',{embedding:{...embedding,values:[0,1,0]}}).cards.length,0);
  assert.throws(()=>run('prepare',{embedding:{...embedding,values:[1,2]}}),code('ENCODER'));
  assert.throws(()=>run('observe',entry(null,{key:'other',embedding:{...embedding,values:[1,2]}})),code('ENCODER'));
  assert.equal(run('list').records.length,1);
  const db=new DatabaseSync(scopeOf(options).file,{readOnly:true});
  try {
    const row=db.prepare(`SELECT typeof(data) storage,length(data) size,typeof(embedding) vector,length(embedding) vectorBytes
      FROM objects JOIN vectors USING(owner)`).get();
    assert.deepEqual({...row},{storage:'blob',size:262144,vector:'blob',vectorBytes:12});
  } finally {db.close();}
  const next=run('revise',{...addr(saved),payload:payload(new Uint8Array([0,255]),'bytes'),reason:'replace bytes'});
  assert.equal(next.revision,2);
  assert.equal(run('prepare',{embedding}).cards.length,0);
  assert.equal(readFileSync(scopeOf(options).file).includes(bytes.subarray(0,128)),false);
});

test('invalid payloads, extreme values and absent search criteria fail without partial writes',t=>{
  const {run}=fixture(t);
  const cycle={}; cycle.x=cycle;
  for(const value of [cycle,new Date(),[undefined],Infinity,NaN,-0,1e21,BigInt(1),'\uD800','x'.repeat(262145)])
    assert.throws(()=>run('observe',entry(value)),code('PAYLOAD'));
  for(const value of ['#','Zg','ZE==','/w==\n',new Uint8Array(262145)])
    assert.throws(()=>run('observe',entry(0,{payload:payload(value,'bytes')})),code('PAYLOAD'));
  assert.throws(()=>run('observe',{kind:'fact',source:'tool'}),code('CONTENT'));
  assert.throws(()=>run('observe',entry(0,{embedding:{space:'s',values:[0,0]}})),code('ENCODER'));
  assert.throws(()=>run('prepare',{}),code('INPUT'));
  assert.equal(run('list').records.length,0);
  const v=JSON.parse('{"__proto__":{"test":true},"constructor":"x","null":null}');
  run('observe',entry(v));
  assert.deepEqual(run('fetch',{key}).payload.value,v);
  assert.equal({}.test,undefined);
});

test('responses to events carry receipts, payloads expire with evidence and can be removed by their owner',t=>{
  let now=Date.parse('2026-10-15T00:00Z');
  const {run,record,options}=fixture(t,{clock:()=>now});
  const root=record('original',{expiresAt:'2026-10-16T00:00:00Z'});
  const item=entry({example:'do-not-retain-sample-9328'},{basedOn:[root.id],embedding});
  const state=run('observe',item);
  const task=run('observe',entry(42,{kind:'intention',source:'user',key:'job',when:{event:'report'}}));
  const first=run('signal',{event:'report'}).offered[0];
  assert.equal(first.id,task.id);
  assert.equal(first.payload.value,undefined);
  assert.equal(run('fetch',addr(first)).payload.value,42);
  run('resolve',outcome(first,'done'));
  assert.throws(()=>run('fetch',{key:'job'}),code('NOT_FOUND'));
  now+=86400000;
  assert.throws(()=>run('fetch',addr(state)),code('NOT_FOUND'));
  assert.equal(run('prepare',{embedding}).cards.length,0);
  const inventory=run('inventory').records;
  assert.deepEqual(inventory.map(r=>r.cause).sort(),['basis','done','expired']);
  assert(!JSON.stringify(inventory).includes('do-not-retain'));
  const {confirm}=run('forget',{id:root.id});
  assert.equal(run('forget',{id:root.id,confirm}).removed,2);
  assert.equal(readFileSync(scopeOf(options).file).includes(Buffer.from('do-not-retain-sample-9328')),false);
  assert.throws(()=>run('observe',entry(item.payload.value)),code('FORGOTTEN'));
});

test('opaque bytes are never interpreted and digest mismatch is detected',t=>{
  const {options,run}=fixture(t);
  run('observe',entry(null,{payload:payload(new Uint8Array([0,12,247]),'bytes')}));
  const db=new DatabaseSync(scopeOf(options).file);
  try {db.exec("UPDATE objects SET data=x'000C03'");}finally{db.close();}
  assert.throws(()=>run('fetch',{key}),code('CORRUPT'));
  assert.equal(run('doctor').valuesAligned,false);
  assert.equal(run('doctor').integrity,false);
});

test('zero-length binary and JSON null round-trip independently',t=>{
  const {run,fresh}=fixture(t);
  const memory=fresh();
  run('observe',entry(null,{payload:payload(new Uint8Array(0),'bytes')}));
  assert.equal(memory.fetch({key}).payload.value.length,0);
  run('observe',entry(null,{key:'nil'}));
  assert.equal(memory.fetch({key:'nil'}).payload.value,null);
  assert.equal(run('doctor').valuesAligned,true);
});

test('concurrent agents writing the same checkpoint cannot lose an update silently',async t=>{
  const {options,run}=fixture(t);
  const first=run('observe',entry({p:1}));
  async function attempt(p) {
    const data={...addr(first),payload:payload({p}),reason:'progress'};
    const program=`import {Afterward} from ${JSON.stringify(new URL('../plugins/afterward/index.mjs',import.meta.url).href)};
      const m=new Afterward(${JSON.stringify(options)});
      try { console.log(m.run('revise',${JSON.stringify(data)}).revision); }
      catch(e) { console.log(e.code) }`;
    const {stdout}=await promisify(execFile)(process.execPath,['--input-type=module','-e',program],{windowsHide:true});
    return stdout.trim();
  }
  const result=await Promise.all([attempt(2),attempt(3)]);
  assert.deepEqual([...result].sort(),['2','CONFLICT']);
  assert.equal(run('fetch',{key}).payload.value.p,result.indexOf('2')+2);
});

test('a text correction preserves exclusion conditions and expiry but requires fresh positive cues',t=>{
  let now=Date.parse('2026-01-01T00:00Z');
  const {run,record}=fixture(t,{clock:()=>now});
  const item=record('previous',{cues:['oldcue'],avoid:['preview'],expiresAt:'2026-01-02T00:00:00Z'});
  const next=run('revise',{...addr(item),text:'updated',reason:'correction',embedding});
  assert.equal(run('prepare',{query:'updated preview'}).cards.length,0);
  assert.equal(run('prepare',{embedding}).cards.length,0);
  assert.equal(run('prepare',{query:'oldcue'}).cards.length,0);
  assert.equal(run('prepare',{query:'updated'}).cards[0].id,next.id);
  now+=86400000;
  assert.equal(run('prepare',{query:'updated'}).cards.length,0);
});
