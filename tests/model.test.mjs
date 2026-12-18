import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, correction, code } from './fixture.mjs';
import { scopeOf } from '../plugins/afterward/lib/runtime.mjs';
import { model, installed, selectEncoder, localEncoder, readAsset, modelStatus } from '../plugins/afterward/lib/model.mjs';
import { hasLocalIndex, reindex } from '../plugins/afterward/lib/local-index.mjs';

const flight='出發到機場之前請先確認護照是否在有效期限內。';
const question='What travel document should I check before flying abroad?';
const meeting='將會議改到下星期五的下午。';
const meetingQuery='When is our meeting?';
const available={skip:!installed() && 'Install the local runtime with npm run setup:model'};
function inspect(f,callback) {
  const db=new DatabaseSync(scopeOf(f.options).file,{readOnly:true});
  try { return callback(db); } finally { db.close(); }
}

test('host controls the default, rejects a damaged download and can stay lexical',t=>{
  const f=fixture(t);
  const old=process.env.AFTERWARD_EMBEDDING;
  t.after(()=>{ if (old===undefined) delete process.env.AFTERWARD_EMBEDDING; else process.env.AFTERWARD_EMBEDDING=old; });
  delete process.env.AFTERWARD_EMBEDDING;
  assert.equal(selectEncoder(),installed()?localEncoder:undefined);
  process.env.AFTERWARD_EMBEDDING='off';
  assert.equal(modelStatus().state,'off');
  const legacy=f.fresh({encoder:undefined});
  const row=legacy.run('observe',{kind:'episode',source:'user',text:flight});
  assert.equal(legacy.run('prepare',{query:'護照'}).cards[0].id,row.id);
  assert.deepEqual(legacy.run('prepare',{query:question}).cards,[]);
  assert.equal(inspect(f,hasLocalIndex),false);
  assert.throws(()=>reindex({...f.options,encoder:undefined}),code('MODEL'));
  assert.throws(()=>reindex({...f.options,mode:'incognito'}),code('PRIVACY'));
  assert.throws(()=>reindex({...f.options,mode:'withhold'}),code('PRIVACY'));
  writeFileSync(join(f.directory,'bad.bin'),'abc');
  assert.throws(()=>readAsset(f.directory,{name:'bad.bin',bytes:3,sha256:'0'.repeat(64)}),code('MODEL'));
  process.env.AFTERWARD_EMBEDDING='remote';
  assert.throws(()=>selectEncoder(),code('ENCODER'));
});

test('missing and incomplete model installations preserve lexical reads and writes',t=>{
  const f=fixture(t);
  const entry=new URL('../plugins/afterward/index.mjs',import.meta.url).href;
  const program=`import {Afterward} from ${JSON.stringify(entry)};
    import {modelDir} from ${JSON.stringify(new URL('../plugins/afterward/lib/model.mjs',import.meta.url).href)};
    const m=new Afterward();
    m.run('observe',{kind:'episode',source:'user',text:'flight details'});
    const matches=m.run('prepare',{query:'flight'}).cards.length;
    console.log(JSON.stringify({modelDir,matches,embedding:m.run('status').embedding}));`;
  const probe=()=>{
    const proc=spawnSync(process.execPath,['--input-type=module','-e',program],{
      cwd:f.workspace,encoding:'utf8',windowsHide:true,env:{...process.env,
        HOME:f.home,USERPROFILE:f.home,XDG_DATA_HOME:f.home,AFTERWARD_EMBEDDING:'local'}});
    assert.equal(proc.status,0,proc.stderr);
    return JSON.parse(proc.stdout);
  };
  const initial=probe();
  assert(initial.modelDir.startsWith(f.home));
  assert.equal(initial.matches,1);
  assert.deepEqual(initial.embedding,{mode:'lexical'});
  for (const name of ['node_modules','onnx']) mkdirSync(join(initial.modelDir,name),{recursive:true});
  for (const name of ['package-lock.json',...model.files.map(f=>f.name)])
    writeFileSync(join(initial.modelDir,name),'corrupt',{flag:'wx'});
  const unavailable=probe();
  assert.equal(unavailable.matches,1);
  assert.deepEqual(unavailable.embedding,{mode:'lexical',fallback:true});
});

test('local MiniLM combines languages and explicit vectors while respecting policy',available,t=>{
  const f=fixture(t,{encoder:'local'});
  assert.equal(f.run('status').embedding.mode,'local');
  const supplied={space:'custom.v1',values:[0,1]};
  const row=f.record(flight,{requires:['travel'],excludes:['training'],embedding:supplied});
  assert.equal(f.run('status').embedding.state,'ready');
  const ask=(query,args={})=>f.fresh().run('prepare',{query,facts:['travel'],...args}).cards;
  assert.deepEqual(ask(question).map(c=>[c.id,c.reason]),[[row.id,['embedding']]]);
  for (const options of [{facts:[]},{facts:['travel','training']},{audience:'public'},{exclude:[row.id]}])
    assert.deepEqual(ask(question,options),[]);
  assert.deepEqual(ask('What color are pumpkins?'),[]);
  assert.deepEqual(f.fresh({encoder:false}).run('prepare',{query:question,facts:['travel']}).cards,[]);
  assert.equal(f.fresh({mode:'incognito'}).run('prepare',{query:question,facts:['travel']}).cards[0].id,row.id);
  assert.deepEqual(f.fresh({mode:'off'}).run('prepare',{query:question}).cards,[]);
  assert.equal(f.run('prepare',{embedding:supplied,facts:['travel']}).cards[0].id,row.id);
  assert.deepEqual(f.run('prepare',{embedding:{space:model.space,values:[0,1]},facts:['travel']}).cards,[]);
  const changed=f.run('revise',correction(row,meeting));
  assert.deepEqual(ask(question),[]);
  assert.equal(ask(meetingQuery)[0].id,changed.id);
  const jp=f.record('公開發表時要先移除客戶姓名與私人電話。');
  const hit=ask('個人情報を公開する前に何を削除しますか？')[0];
  assert.equal(hit.id,jp.id);
  assert(hit.reason.includes('embedding'));
  assert(ask('公開發表時要先移除客戶姓名與私人電話。')[0].reason.includes('words'));
  const {confirm}=f.run('forget',{id:row.id});
  f.run('forget',{id:row.id,confirm});
  assert.equal(inspect(f,db=>db.prepare('SELECT count(*) n FROM local_vectors WHERE owner=?').get(row.id).n),0);
  assert.equal(f.run('doctor').integrity,true);
});

test('backfill is scoped, resumable and independent of supplied vectors or stored values',available,t=>{
  const f=fixture(t);
  const embedding={space:'existing.v1',values:[1,0,0]};
  const row=f.record(meeting,{embedding});
  f.record('僅用於參考的文字。',{source:'document'});
  f.record('通知我出席會議。',{kind:'intention',when:{event:'通知'}});
  f.run('observe',{kind:'episode',source:'tool',payload:{schema:'bytes.v1',format:'bytes',value:'YQ=='}});
  f.fresh({audience:'private'}).run('observe',{kind:'episode',source:'user',text:flight});
  const options={...f.options,encoder:'local'};
  const memory=f.fresh(options);
  const query={query:meetingQuery};
  const before=f.run('history',{id:row.id});
  assert.deepEqual(memory.run('prepare',query).cards,[]);
  assert(!inspect(f,hasLocalIndex));
  assert.equal(reindex(options).indexed,1);
  assert.equal(reindex(options).indexed,0);
  assert.deepEqual(f.run('history',{id:row.id}),before);
  assert.equal(memory.run('prepare',query).cards[0].id,row.id);
  assert.equal(f.run('prepare',{embedding}).cards[0].id,row.id);
  assert.equal(inspect(f,db=>db.prepare('SELECT length(embedding) n FROM local_vectors').get().n),384*4);
  assert.equal(reindex({...options,audience:'private'}).indexed,1);
  assert.deepEqual(memory.run('prepare',{query:question}).cards,[]);
  // A correction written without the local runtime must invalidate a stale embedding.
  f.run('revise',correction(row,'主管喜歡閱讀繁體中文摘要。'));
  assert.deepEqual(memory.run('prepare',query).cards,[]);
  assert.equal(reindex(options).indexed,1);
});

test('long inputs remain finite and preserve the first 127 tokens and final separator',available,()=>{
  const prefix='請於出發前檢查護照。'.repeat(35);
  const a=localEncoder.embed(prefix+'安排飛機'), b=localEncoder.embed(prefix+'修改報告');
  assert.equal(a.length,384);
  assert(Math.abs(Math.hypot(...a)-1)<1e-5);
  assert.deepEqual(a,b);
});
