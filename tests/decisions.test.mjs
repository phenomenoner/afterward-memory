import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { scopeOf } from '../plugins/afterward/lib/runtime.mjs';
import { recovery } from '../plugins/afterward/lib/backup.mjs';
import { join } from 'node:path';
import { fixture, code, correction, outcome } from './fixture.mjs';

test('shared language transfers across different footage but stops for the wrong purpose',t=>{
  const {record,fresh,run}=fixture(t);
  const primary=record('家人要把用筷子敲碗的兩聲留下來',{requires:['family'],excludes:['instructional'],avoid:['操作教學']});
  const agreement=record('剪家裡的影片，留下最像本人的小動作。',{
    kind:'relationship',cues:['留那兩下'],basedOn:[primary.id]});
  const decision={query:'爸爸許願前偷看媽媽一眼，記得留那兩下',facts:['FAMILY']};
  const next=fresh();
  const card=next.run('prepare',decision).cards.find(r=>r.id===agreement.id);
  assert.equal(card.usage,'apply');
  assert.deepEqual(card.conditions,{avoid:['操作教學'],requires:['family'],excludes:['instructional']});
  assert.equal(run('prepare',{query:decision.query}).cards.length,0);
  assert.equal(run('prepare',{...decision,facts:['family','instructional']}).cards.length,0);
  assert.equal(run('prepare',{...decision,query:'操作教學也要留那兩下嗎'}).cards.length,0);
  assert.equal(run('prepare',{...decision,exclude:[primary.id]}).cards.length,0);
  assert.equal(run('prepare',decision).cards[0].id,agreement.id);
  assert.throws(()=>record('bad rule',{requires:['A'],excludes:['a']}),code('CONDITIONS'));
});

test('a proposal can be omitted once, accepted, then corrected or forgotten with all descendants',t=>{
  const {record,run}=fixture(t);
  const left=record('阿嬤敲碗。',{offers:['一聲招呼']});
  const right=record('大家說「來了！」。',{needs:['一聲招呼'],cues:['家族片頭']});
  const suggestion=right.proposals[0];
  const q={query:'家族片頭'};
  assert(!run('prepare',{...q,exclude:[left.id]}).cards.some(r=>r.id===suggestion));
  const idea=run('prepare',q).cards.find(r=>r.id===suggestion);
  assert(idea && !idea.text.includes('。」'));
  const chosen=run('resolve',outcome(idea,'accept'));
  assert.equal(chosen.state,'accepted');
  assert(run('prepare',{...q,style:'silent'}).cards.some(r=>r.id===suggestion && r.usage==='apply'));
  const {confirm}=run('forget',{id:left.id});
  run('forget',{id:left.id,confirm});
  assert.throws(()=>record(idea.text),code('FORGOTTEN'));
  assert.equal(run('reflect').created.length,0);
  assert.equal(run('list').records[0].id,right.id);
});

test('machine state gates an event even when its basic trigger matches',t=>{
  const {record,run}=fixture(t);
  const base=record('only for finished samples',{requires:['verified'],excludes:['partial']});
  record('send a reminder',{kind:'intention',basedOn:[base.id],when:{event:'ready',all:['artifact']}});
  const send=(...facts)=>run('signal',{event:'ready',facts}).offered.length;
  assert.deepEqual([send('artifact'),send('artifact','partial','verified'),send('verified'),send('verified','artifact'),send('verified','artifact')],[0,0,0,1,0]);
});

test('UTF-8 output cap includes metadata and multi-byte text, and refs save context',t=>{
  const {record,run}=fixture(t);
  for(let n=1;n<=6;n++) record('長文字'.repeat(250)+n,{reference:'a'.repeat(250),cues:['照片交付']});
  const query='照片交付';
  const result=run('prepare',{query,limit:6,budget:6000,maxBytes:4096});
  assert.equal(result.cards.length,1);
  assert(Buffer.byteLength(JSON.stringify(result))<=4096);
  const tiny=run('prepare',{query,maxBytes:256});
  assert(!tiny.cards.length);
  const refs=run('prepare',{query,limit:6,maxBytes:1024,view:'refs'});
  assert.equal(refs.cards.length,6);
  assert(Buffer.byteLength(JSON.stringify(refs))<=1024);
  assert(!JSON.stringify(refs).includes('長文字'));
});

test('source replay cannot replace an embedding, cues or a corrected attribution',t=>{
  const {run,record}=fixture(t);
  const input={sourceId:'event-2',embedding:{space:'s',values:[1,0]}};
  const a=record('speech',input);
  assert.equal(record('speech',input).duplicate,true);
  assert.throws(()=>record('speech',{...input,embedding:{space:'s',values:[0,1]}}),code('EVENT_CONFLICT'));
  assert.throws(()=>record('speech',{...input,avoid:['else']}),code('EVENT_CONFLICT'));
  run('revise',correction(a,'corrected'));
  assert.throws(()=>record('speech',input),code('EVENT_CONFLICT'));
});

test('outcome deduplication is scoped to a version of the underlying advice',t=>{
  const {run,record}=fixture(t);
  const item=record('count only',{kind:'procedure'});
  const check=run('resolve',outcome(item,'helped'));
  assert.throws(()=>run('resolve',outcome(check,'helped')),code('DUPLICATE_RESULT'));
  const corrected=run('revise',correction(check,'open the result'));
  run('resolve',outcome(corrected,'helped'));
  assert.equal(run('history',{id:item.id}).outcomes.length,2);
  assert.equal(run('explain',{id:item.id}).outcomes.length,1);
});

test('pre-release v1 reads stay immutable and the first authorized write migrates vector and payload storage',t=>{
  const {run,record,options,fresh,directory}=fixture(t);
  const saved=record('prior');
  const file=scopeOf(options).file;
  const db=new DatabaseSync(file);
  try {
    db.exec(`DROP TABLE objects; DROP TABLE vectors; DROP INDEX by_key;
      CREATE TABLE vectors(owner TEXT PRIMARY KEY REFERENCES memory(id) ON DELETE CASCADE,space TEXT NOT NULL,
        embedding TEXT NOT NULL CHECK(json_valid(embedding))) STRICT;
      PRAGMA user_version=1;`);
    db.prepare('INSERT INTO vectors VALUES(?,?,?)').run(saved.id,'older','[1,0]');
  } finally {db.close();}
  const readVersion=()=>{
    const check=new DatabaseSync(file,{readOnly:true});
    try {return check.prepare('PRAGMA user_version').get().user_version;}finally{check.close();}
  };
  const q={embedding:{space:'older',values:[1,0]}};
  assert.equal(run('prepare',q).cards[0].id,saved.id);
  assert.equal(readVersion(),1);
  assert.throws(()=>record('invalid first write',{embedding:{space:'older',values:[0,0]}}),code('ENCODER'));
  assert.equal(readVersion(),1);
  record('newer',{payload:{schema:'status.v1',format:'json',value:{ok:true}}});
  assert.equal(readVersion(),2);
  assert.equal(run('prepare',q).cards[0].id,saved.id);
  assert.equal(run('doctor').integrity,true);
  const owner={...options,audience:'private'};
  const [name]=recovery('backups',owner).backups;
  const from=join(options.home,'backups',name);
  assert.deepEqual(recovery('verify-backup',owner,{from}).formats,[1]);
  const home=join(directory,'legacy');
  const {confirm}=recovery('import',{...owner,home},{from});
  assert.equal(recovery('import',{...owner,home},{from,confirm}).restored,1);
  const recovered=fresh({home});
  assert.equal(recovered.run('prepare',q).cards[0].id,saved.id);
  assert.equal(recovered.run('list').records.length,1);
  recovered.run('observe',{kind:'episode',source:'user',text:'Can still write'});
  assert.equal(recovered.run('doctor').integrity,true);
});
