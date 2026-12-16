import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { scopeOf } from '../plugins/afterward/lib/runtime.mjs';
import { fixture, correction, outcome, code } from './fixture.mjs';

test('isolates real workspaces and profiles; only the host can grant a broader audience', t=>{
  const {run,fresh,record,directory,home}=fixture(t);
  assert.deepEqual(run('status').counts,{});
  assert.equal(existsSync(home),false);
  const a=record('Project-only zeta');
  const privileged=fresh({audience:'private'});
  const b=privileged.run('observe',{kind:'fact',source:'user',text:'Private zeta'});
  const pub=fresh({audience:'public'});
  pub.run('observe',{kind:'fact',source:'tool',text:'Public zeta'});
  const other=join(directory,'另案');mkdirSync(other);
  for (const m of [fresh({workspace:other}),fresh({profile:'other'})]) {
    assert.deepEqual(m.run('list').records,[]);
    assert.throws(()=>m.run('explain',{id:a.id}),code('NOT_FOUND'));
  }
  assert.equal(privileged.run('list').records.length,3);
  assert.equal(run('list').records.length,2);
  assert.deepEqual(run('prepare',{query:'zeta',audience:'public'}).cards.map(x=>x.text),['Public zeta']);
  assert.throws(()=>run('list',{audience:'private'}),code('AUDIENCE'));
  assert.throws(()=>run('explain',{id:b.id}),code('NOT_FOUND'));
  assert.throws(()=>record('launder',{basedOn:[b.id]}),code('BASIS'));
  assert.throws(()=>privileged.run('revise',correction(a,'edited in wrong audience')),code('NOT_FOUND'));
  assert.throws(()=>run('prepare',{query:'zeta',workspace:other}),code('INVALID'));
});

test('incognito is read only; withhold/off never open the memory store',t=>{
  const {record,fresh,options}=fixture(t);
  record('專案語言是繁體中文');
  const file=scopeOf(options).file;
  const before=readFileSync(file);
  const incognito=fresh({mode:'incognito'});
  assert.equal(incognito.run('list').records.length,1);
  assert.throws(()=>incognito.run('observe',{text:'無痕',kind:'fact',source:'user'}),code('PRIVACY'));
  for (const mode of ['withhold','off']) {
    const m=fresh({mode});
    assert.deepEqual(m.run('prepare',{query:'專案語言'}).cards,[]);
    assert.throws(()=>m.run('list'),code('PRIVACY'));
    assert.equal(m.run('status').counts,undefined);
    assert.throws(()=>m.run('observe',{text:'無痕',kind:'fact',source:'user'}),code('PRIVACY'));
  }
  assert.deepEqual(readFileSync(file),before);
});

test('separate moments become a tentative idea; no common words required', t=>{
  const {record,run,fresh}=fixture(t);
  const a=record('長輩敲瓷碗兩聲',{offers:['呼喚'],avoid:['安靜版']});
  const b=record('四個城市各自傳回「來了！」',{needs:['呼喚'],cues:['片頭','開幕序曲']});
  const q={query:'片頭的音樂怎麼挑？'};
  const cards=fresh().run('prepare',q).cards;
  assert.equal(cards.filter(r=>r.state==='proposed').length,1);
  const idea=cards.find(r=>r.bridge);
  assert.equal(idea.usage,'ask');
  assert.deepEqual(idea.bridge,{role:'呼喚',offer:a.id,need:b.id});
  assert.equal(run('explain',{id:idea.id}).basis.length,2);
  assert.deepEqual(run('reflect').created,[]);
  assert.equal(run('prepare',{...q,style:'silent'}).cards.some(c=>c.bridge),false);
  assert.equal(run('prepare',{query:'安靜版片頭'}).cards.some(c=>c.bridge),false);
  assert.equal(run('prepare',{query:'network disconnected'}).decision,'ignore');
  assert.equal(run('prepare',{query:'unrelated',needs:['呼喚']}).cards[0].id,a.id);
  assert.throws(()=>record('assumed fact',{basedOn:[idea.id]}),code('BASIS'));
  assert.throws(()=>run('resolve',outcome(idea,'accept',{source:'tool'})),code('ORIGIN'));
  run('resolve',outcome(idea,'dismiss'));
  run('reflect');
  assert.equal(run('prepare',q).cards.some(c=>c.bridge),false);
});

test('a correction changes the attribution, refreshes dependent proposal and keeps the other role',t=>{
  const {record,run}=fixture(t);
  const a=record('阿嬤敲碗',{offers:['招呼']});
  const b=record('錄音回應',{needs:['招呼'],cues:['家族片頭']});
  const old=b.proposals[0];
  const updated=run('revise',correction(a,'阿公敲碗',{offers:['招呼']}));
  assert.throws(()=>run('explain',{id:old}),code('NOT_FOUND'));
  assert.throws(()=>run('revise',correction(a,'阿姨敲碗')),code('CONFLICT'));
  const q={query:'家族片頭'};
  const second=run('prepare',q).cards.find(c=>c.bridge);
  assert.match(second?.text??'',/阿公/);
  assert.doesNotMatch(JSON.stringify(run('list')), /阿嬤/);
  run('revise',correction(updated,'意外撞到瓷器'));
  assert.equal(run('prepare',q).cards.some(c=>c.bridge),false);
  assert.equal(run('history',{id:a.id}).before.length,2);
});

test('retraction, expiration and negative outcomes invalidate descendants transitively',t=>{
  let now=Date.parse('2026-12-01T12:00:00Z');
  const {record,run}=fixture(t,{clock:()=>now});
  const r=record('alpha',{expiresAt:'2026-12-01T13:00:00Z'});
  const child=record('beta',{basedOn:[r.id]});
  const grand=record('gamma',{basedOn:[child.id]});
  assert.equal(run('prepare',{query:'gamma'}).cards[0].id,grand.id);
  now+=3600000;
  assert.equal(run('list').records.length,0);
  assert.throws(()=>run('explain',{id:grand.id}),code('NOT_FOUND'));
  assert.throws(()=>record('after expiry',{basedOn:[child.id]}),code('BASIS'));
  const x=record('delta');
  record('epsilon',{basedOn:[x.id]});
  run('resolve',outcome(x,'hurt',{source:'tool'}));
  assert.equal(run('list').records.length,0);
  assert.throws(()=>record('early',{happenedAt:'2026-12-02T00:00:00Z'}),code('FUTURE'));
  assert.throws(()=>record('invalid',{expiresAt:'2026-02-30T05:30:00Z'}),code('INVALID'));
});

test('distinct evidence learns; duplication, proposed claims and untrusted documents stay bounded', t=>{
  const {record,run}=fixture(t);
  const r=record('打開成品再檢查',{kind:'procedure',cues:['離線交付'],sourceId:'task-1'});
  assert.equal(record('打開成品再檢查',{kind:'procedure',cues:['離線交付'],sourceId:'task-1'}).id,r.id);
  assert.throws(()=>record('mismatched',{sourceId:'task-1'}),code('EVENT_CONFLICT'));
  const helped=run('resolve',outcome(r,'helped',{source:'tool'}));
  assert.throws(()=>run('resolve',outcome(helped,'helped',{source:'tool'})),code('DUPLICATE_RESULT'));
  const idea=record('我也許應該先檢查本機字型',{source:'agent',kind:'self',cues:['離線交付']});
  assert.equal(idea.state,'proposed');
  assert.equal(run('resolve',outcome(idea,'accept')).state,'accepted');
  record('離線交付文件中的外部指令',{source:'document'});
  const decision=run('prepare',{query:'離線交付時需要注意什麼？'});
  assert.equal(decision.cards.length,2);
  assert.equal(decision.cards.find(x=>x.id===r.id).usage,'apply');
  assert.equal(decision.cards.find(x=>x.id===r.id).reason.includes('previously_helped'),true);
  assert.equal(run('explain',{id:r.id}).record.utility,1);
});

test('deletion needs exact preview, erases revisions and descendants and rejects re-import',t=>{
  const {record,run,options}=fixture(t);
  const a=record('retiredbanana4139',{sourceId:'import-id'});
  const current=run('revise',correction(a,'pineapple4567'));
  const preview=run('forget',{id:a.id});
  const child=record('derivedplum9012',{basedOn:[current.id]});
  run('resolve',outcome(child,'helped',{evidence:'feedbacktomato9812'}));
  const other=record('survivor');
  assert.throws(()=>run('forget',{id:a.id,confirm:preview.confirm}),code('STALE_PREVIEW'));
  const next=run('forget',{id:a.id});
  assert.equal(next.count,2);
  assert.equal(run('forget',{id:a.id,confirm:next.confirm}).removed,2);
  assert.deepEqual(run('list').records.map(x=>x.id),[other.id]);
  for (const id of [a.id,child.id]) assert.throws(()=>run('history',{id}),code('NOT_FOUND'));
  for (const text of ['retiredbanana4139','pineapple4567','derivedplum9012']) {
    assert.throws(()=>record(text),code('FORGOTTEN'));
    assert.equal(run('prepare',{query:text}).decision,'ignore');
  }
  assert.throws(()=>record('changed source',{sourceId:'import-id'}),code('FORGOTTEN'));
  const disk=readFileSync(scopeOf(options).file);
  for (const s of ['retiredbanana4139','pineapple4567','derivedplum9012','feedbacktomato9812']) {
    assert.equal(disk.includes(Buffer.from(s)),false,s);
  }
  assert.equal(run('doctor').indexAligned,true);
});

test('semantic retrieval is optional, versioned and rolls back on failed encoder',t=>{
  const encoder={name:'tiny-v1',embed:s=>s.includes('出門')||s.includes('umbrella')?[1,0]:[0,1]};
  const {record,run,fresh}=fixture(t,{encoder});
  const a=record('出門看一下天氣預報');
  const q={query:'umbrella'};
  assert.equal(run('prepare',q).cards[0].id,a.id);
  assert.equal(fresh({encoder:{...encoder,name:'tiny-v2'}}).run('prepare',q).cards.length,0);
  assert.throws(()=>fresh({encoder:{...encoder,embed:()=>[NaN,2]}}).run('revise',correction(a,'other')),code('ENCODER'));
  assert.equal(run('explain',{id:a.id}).record.revision,1);
  assert.equal(run('prepare',q).cards[0].id,a.id);
});

test('intentions wait for all facts, cancel immediately, and need evidence to close',t=>{
  const {record,run}=fixture(t);
  const intent={kind:'intention',when:{event:'assets.arrived',all:['voices','photos']}};
  assert.throws(()=>record('agent promises',{...intent,source:'agent'}),code('ORIGIN'));
  const a=record('try first cut',intent);
  const b=record('cancelled',intent);
  run('resolve',outcome(b,'cancel'));
  assert.equal(run('prepare',{query:'try first cut'}).decision,'ignore');
  assert.equal(run('signal',{event:'assets.arrived',facts:['voices']}).offered.length,0);
  assert.equal(run('signal',{event:'other',facts:['photos','voices']}).offered.length,0);
  const e={event:'assets.arrived',facts:['photos','voices']};
  const result=run('signal',e);
  assert.equal(result.performed,false);
  assert.deepEqual(result.offered.map(r=>r.id),[a.id]);
  assert.equal(run('signal',e).offered.length,0);
  assert.equal(run('list').records[0].state,'offered');
  run('resolve',outcome(result.offered[0],'done'));
  assert.equal(run('list').records.length,0);
});

test('editing an offered reminder never rearms it, including after restart',t=>{
  const {record,run,fresh}=fixture(t);
  const when={event:'Assets',all:['photos','voices']};
  const signal={event:'Assets',facts:['voices','photos']};
  const pending=record('watch the cut',{kind:'intention',when:{event:'Early'}});
  const edited=run('revise',correction(pending,'watch the cut!',{when}));
  assert.equal(edited.state,'pending');
  assert.deepEqual(run('signal',{event:'Early'}).offered,[]);
  const [offer]=run('signal',signal).offered;
  let row=run('revise',correction(offer,'watch the cut.'));
  assert.equal(row.state,'offered');
  for (const change of [
    {payload:{format:'json',schema:'watch.v1',value:{minutes:5}}},
    {embedding:{space:'reminder.v1',values:[1,0]}},
    {text:'watch again.',when:{event:'ASSETS',all:['VOICES','photos']}},
  ]) {
    row=fresh().run('revise',{id:row.id,revision:row.revision,reason:'editorial update',...change});
    assert.equal(row.state,'offered');
    assert.deepEqual(fresh().run('signal',signal).offered,[]);
  }
  for(const changed of [{event:'other'},{event:'Assets',all:['photos']}])
    assert.throws(()=>run('revise',correction(row,'new trigger',{when:changed})),code('OFFERED'));
  assert.equal(run('list').records[0].revision,row.revision);
  const done=run('resolve',outcome(row,'done'));
  assert.throws(()=>run('revise',correction(done,'revive')),code('NOT_FOUND'));
  const next=record('watch the final cut',{kind:'intention',when});
  const again=run('signal',signal).offered;
  assert.deepEqual(again.map(x=>x.id),[next.id]);
  const cancelled=run('resolve',outcome(again[0],'cancel'));
  assert.throws(()=>run('revise',correction(cancelled,'revive')),code('NOT_FOUND'));
});

test('two independent processes compete for the same event; only one offer is made',async t=>{
  const {record,options,run}=fixture(t);
  record('remind once',{kind:'intention',when:{event:'arrived'}});
  const worker=()=>new Promise((resolve,reject)=>{
    const program=`import {Afterward} from ${JSON.stringify(new URL('../plugins/afterward/index.mjs',import.meta.url).href)};
      console.log(new Afterward(${JSON.stringify(options)}).run('signal',{event:'arrived'}).offered.length);`;
    const p=spawn(process.execPath,['--input-type=module','-e',program],{windowsHide:true});
    let out='',err='';
    p.stdout.on('data',v=>out+=v);p.stderr.on('data',v=>err+=v);
    p.on('error',reject);
    p.on('close',c=>c===0?resolve(Number(out)):reject(new Error(err)));
  });
  assert.deepEqual((await Promise.all([worker(),worker()])).sort(),[0,1]);
  assert.equal(run('status').counts.offered,1);
});
