// Small reproducible local observation, not a model-quality benchmark.
import { performance } from 'node:perf_hooks';
import { mkdtempSync, rmSync, realpathSync, statSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { Afterward } from '../plugins/afterward/index.mjs';
import { scopeOf } from '../plugins/afterward/lib/runtime.mjs';

const parent=realpathSync(tmpdir());
const home=mkdtempSync(join(parent,'afterward-measure-'));
const options={home,workspace:home,encoder:false};
const memory=new Afterward(options);
let seed=173;
function feature() {
  const values=Float32Array.from({length:128},()=>{
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    return seed/2147483648-1;
  });
  return {space:'synthetic.v1',values};
}
const benchmark=(op,inputs,check)=>{
  const times=[];
  for(const sample of inputs) {
    const start=performance.now();
    const result=memory.run(op,sample);
    times.push(performance.now()-start);
    check(result,sample);
  }
  times.sort((a,b)=>a-b);
  const percentile=p=>Math.round(times[Math.ceil(times.length*p)-1]*100)/100;
  return {n:times.length,p50_ms:percentile(.50),p95_ms:percentile(.95)};
};
try {
  const records=Array.from({length:1000},(_,i)=>({
    kind:'procedure',source:'tool',text:'匯出之前確認版本，項目 project'+i,
    key:'jobs/'+i,cues:['project'+i],embedding:feature(),
    payload:{schema:'cursor.v1',format:'json',value:{index:i,complete:false}},
  }));
  const inputs=records.filter((_,i)=>i%10===0);
  const write=benchmark('observe',records,x=>assert(!x.duplicate));
  const exact=benchmark('fetch',inputs.map(x=>({key:x.key})),(x,i)=>assert.equal(x.key,i.key));
  const lexical=benchmark('prepare',inputs.map(x=>({query:x.cues[0],limit:1})),(x,i)=>assert.equal(x.cards[0].text.endsWith(i.query),true));
  const ids=new Map(memory.run('list',{limit:1}).records.map(r=>[r.key,r.id]));
  for(const x of inputs) ids.set(x.key,memory.run('fetch',{key:x.key}).id);
  const probes=inputs.map(x=>({embedding:x.embedding,limit:1,view:'refs'}));
  const targets=new Map(probes.map((q,i)=>[q,ids.get(inputs[i].key)]));
  const vectors=benchmark('prepare',probes,(x,i)=>assert.equal(x.cards[0].id,targets.get(i)));
  console.log(JSON.stringify({node:process.version,os:process.platform,dimensions:128,db_bytes:statSync(scopeOf(options).file).size,
    write,exact,lexical,vectors,integrity:memory.run('doctor').integrity},null,2));
} finally {
  if(process.env.AFTERWARD_KEEP_TEST_OUTPUT!=='1') {
    const real=realpathSync(home);
    assert(real===home && dirname(real)===parent && basename(real).startsWith('afterward-measure-'));
    rmSync(real,{recursive:true,maxRetries:2});
  }
}
