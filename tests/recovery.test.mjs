import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs';
import { join, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fixture, code, correction, outcome } from './fixture.mjs';
import { digest, scopeOf } from '../plugins/afterward/lib/runtime.mjs';
import { recovery } from '../plugins/afterward/lib/backup.mjs';
import { model } from '../plugins/afterward/lib/model.mjs';

const owner=(f,changes={})=>({...f.options,audience:'private',...changes});
const backup=(f,all=false)=>recovery('backup',owner(f),{all});
const verify=(f,from)=>recovery('verify-backup',owner(f),{from});
const restore=(f,from,home,extra={})=>recovery('import',owner(f,{home}),{from,...extra});
const dbFile=(f,more={})=>scopeOf({...f.options,...more}).file;
const archive=(f,folder)=>join(folder,scopeOf(f.options).scope+'.sqlite');
const snapshotNames=f=>recovery('backups',owner(f)).backups;
const previewRestore=(f,from,home,extra={})=>{
  const preview=restore(f,from,home,extra);
  assert.equal(preview.preview,true);
  assert.match(preview.confirm,/^[0-9a-f]{64}$/u);
  const r=restore(f,from,home,{...extra,confirm:preview.confirm});
  assert.equal(r.restored,preview.missing);
  return r;
};
function sql(file,action) {
  const db=new DatabaseSync(file);
  try { return action(db); } finally {db.close();}
}
function editManifest(folder,modify) {
  const p=join(folder,'manifest.json');
  const m=JSON.parse(readFileSync(p));
  modify(m.entries);
  const content=JSON.stringify(m);
  writeFileSync(p,content);
  writeFileSync(join(folder,'manifest.sha256'),digest(content)+'\n');
}
const observe=(text,extra={})=>({kind:'episode',source:'user',text,...extra});

test('the released 0.2.0 storage format survives backup, import, first perspective and old-format recovery',t=>{
  const f=fixture(t);
  const policy=scopeOf(f.options);
  mkdirSync(policy.folder,{recursive:true});
  sql(policy.file,db=>{
    db.exec(readFileSync(new URL('./fixtures/afterward-v2.sql',import.meta.url),'utf8'));
    db.prepare('INSERT INTO meta VALUES (?,?)').run('scope',policy.scope);
  });
  const original=readFileSync(policy.file);
  const b=backup(f,true);
  assert.deepEqual(b.formats,[2]);
  assert.deepEqual(readFileSync(policy.file),original);
  const check=memory=>{
    assert(memory.run('doctor').integrity && memory.run('doctor').indexAligned);
    const kept=memory.run('list').records.find(row=>row.text==='Keep the pause.');
    assert.equal(kept.revision,2);
    assert.equal(memory.run('history',{id:kept.id}).before[0].version.text,'Keep the first attempt.');
    assert.deepEqual(memory.fetch({key:'audio'}).payload.value,Uint8Array.of(0,1,255));
    assert.equal(memory.run('prepare',{embedding:{space:'v2-test',values:[1,0]}}).cards[0].text,'Audio sample.');
    assert.throws(()=>memory.run('observe',observe('Another text',{sourceId:'archived-guard'})),code('FORGOTTEN'));
  };
  const home=join(f.directory,'imported');
  previewRestore(f,b.backup,home);
  const memory=f.fresh({home});
  check(memory);
  memory.run('perspective',{subject:'Silence',participant:'New listener'});
  check(memory);
  const automatic=recovery('backups',owner(f,{home})).backups;
  assert.equal(automatic.length,1);
  const old=join(f.directory,'before the format change');
  previewRestore(f,join(home,'backups',automatic[0]),old);
  check(f.fresh({home:old}));
  assert.equal(f.fresh({home:old}).run('perspectives').perspectives.length,0);
});

test('a complete round trip retains private objects, evidence, revisions, vectors, sealed first and deletion guards',t=>{
  const f=fixture(t);
  const past=f.record('Old title');
  const revised=f.run('revise',correction(past,'Current title'));
  const child=f.record('Check a handoff',{basedOn:[revised.id]});
  f.run('resolve',outcome(child,'helped'));
  const forgotten=f.record('Do not replay',{sourceId:'retired-input'});
  f.run('forget',{id:forgotten.id,confirm:f.run('forget',{id:forgotten.id}).confirm});
  const privateOwner=f.fresh({audience:'private'});
  const embedding={space:'sound',values:[0,1,0]};
  const bytes=Uint8Array.of(0,3,255);
  const secret=privateOwner.run('observe',observe('Private marker',{
    key:'waveform',embedding,payload:{value:bytes,format:'bytes',schema:'recording.v1'}}));
  const p=f.run('perspective',{subject:'Silence',participant:'One'});
  f.fresh({perspective:p.id}).run('judge',{expected:1,stage:'first',choice:'Keep',reason:'A live pause'});
  const entry=backup(f),home=join(f.directory,'recovered');
  assert.equal(verify(f,entry.backup).sha256,entry.sha256);
  assert.deepEqual(entry.formats,[3]);
  assert(!JSON.stringify(entry).includes('Private marker'));
  const preview=restore(f,entry.backup,home);
  assert(!existsSync(home));
  assert.equal(preview.missing,1);
  assert.equal(previewRestore(f,entry.backup,home).restored,1);
  assert.equal(digest(readFileSync(dbFile(f,{home}))),digest(readFileSync(archive(f,entry.backup))));
  const restored=f.fresh({home}),priv=f.fresh({home,audience:'private'});
  for(const [op,input] of [['list',{}],['history',{id:revised.id}],['explain',{id:child.id}],['replay',{perspective:p.id}]])
    assert.deepEqual(restored.run(op,input),f.run(op,input));
  assert.equal(restored.run('doctor').integrity,true);
  assert.equal(restored.run('doctor').indexAligned,true);
  assert(!JSON.stringify(restored.run('list')).includes('Private marker'));
  assert.deepEqual(priv.fetch({key:'waveform'}).payload.value,bytes);
  assert.equal(priv.run('prepare',{embedding,view:'refs'}).cards[0].id,secret.id);
  assert.throws(()=>restored.run('observe',observe('Other text',{sourceId:'retired-input'})),code('FORGOTTEN'));
  assert.throws(()=>restored.run('observe',observe('Do not replay')),code('FORGOTTEN'));
  const hidden=f.fresh({home,perspective:p.id});
  assert.equal(hidden.run('replay').steps[0].choice,'Keep');
  assert.throws(()=>hidden.run('list'),code('RESTRICTED'));
});

test('format 2 stays intact until first perspective, the auto snapshot restores as 2 and a blocked backup stops migration',t=>{
  const f=fixture(t);
  const original=f.record('Before changing the format');
  assert.deepEqual(snapshotNames(f),[]);
  const before=readFileSync(dbFile(f));
  const p={subject:'Case',participant:'A'};
  f.run('perspective',p);
  f.run('perspective',{...p,participant:'B'});
  const names=snapshotNames(f);
  assert.equal(names.length,1);
  const m=verify(f,names[0]);
  assert.equal(m.reason,'migration');
  assert.deepEqual(m.formats,[2]);
  const home=join(f.directory,'previous');
  previewRestore(f,m.backup,home);
  const old=f.fresh({home});
  assert.equal(old.run('list').records[0].id,original.id);
  assert.deepEqual(old.run('perspectives').perspectives,[]);
  assert.equal(sql(dbFile(f,{home}),db=>db.prepare('PRAGMA user_version').get().user_version),2);
  const broken=fixture(t);
  broken.record('Preserve me');
  const bytes=readFileSync(dbFile(broken));
  writeFileSync(join(broken.home,'backups'),'busy');
  assert.throws(()=>broken.run('perspective',p));
  assert.deepEqual(readFileSync(dbFile(broken)),bytes);
  assert.equal(broken.run('list').records[0].text,'Preserve me');
  assert.notDeepEqual(readFileSync(dbFile(f)),before);
});

test('all includes inactive profiles but no models, thread grants or unrelated files, and existing scopes always win',t=>{
  const f=fixture(t);
  const retire=f.record('Retire later');
  const stable=f.record('Original');
  const other=f.fresh({profile:'elsewhere'});
  const saved=other.run('observe',observe('Alternate profile'));
  for(const dir of ['threads','models']) {
    mkdirSync(join(f.home,dir));
    writeFileSync(join(f.home,dir,'never'),'not memory');
  }
  const b=backup(f,true);
  assert.equal(b.scopes,2);
  assert.equal(readdirSync(b.backup).length,4);
  assert.equal(backup(f).scopes,1);
  f.run('revise',correction(stable,'Keep this newer revision'));
  f.run('forget',{id:retire.id,confirm:f.run('forget',{id:retire.id}).confirm});
  const before=readFileSync(dbFile(f));
  const skip=restore(f,b.backup,f.home,{all:true});
  assert.equal(skip.existing,2);
  assert(!('confirm' in skip));
  assert.throws(()=>restore(f,b.backup,f.home,{all:true,confirm:'guess'}),code('STALE_PREVIEW'));
  assert.deepEqual(readFileSync(dbFile(f)),before);
  assert.throws(()=>f.record('Retire later'),code('FORGOTTEN'));
  const home=join(f.directory,'other home');
  const preview=restore(f,b.backup,home,{all:true});
  assert.throws(()=>restore(f,b.backup,home,{confirm:preview.confirm}),code('STALE_PREVIEW'));
  assert.throws(()=>restore(f,b.backup,f.home,{all:true,confirm:preview.confirm}),code('STALE_PREVIEW'));
  const fresh=f.fresh({home});
  const newId=fresh.run('observe',observe('Written after preview')).id;
  assert.throws(()=>restore(f,b.backup,home,{all:true,confirm:preview.confirm}),code('STALE_PREVIEW'));
  const result=previewRestore(f,b.backup,home,{all:true});
  assert.equal(result.restored,1);
  assert.equal(result.existing,1);
  assert.deepEqual(fresh.run('list').records.map(r=>r.id),[newId]);
  assert.equal(f.fresh({home,profile:'elsewhere'}).run('list').records[0].id,saved.id);
  assert.equal(restore(f,b.backup,home,{all:true}).missing,0);
  assert.deepEqual(readdirSync(home),['spaces']);
});

test('a committed WAL entry survives export while an uncommitted update stays private',t=>{
  const f=fixture(t);
  f.record('Initial');
  sql(dbFile(f),db=>{
    assert.equal(db.prepare('PRAGMA journal_mode=WAL').get().journal_mode,'wal');
    db.exec('PRAGMA wal_autocheckpoint=0; BEGIN; SELECT count(*) FROM memory;');
    const row=f.record('Committed in WAL');
    assert(existsSync(dbFile(f)+'-wal'));
    db.exec('COMMIT; BEGIN IMMEDIATE; UPDATE memory SET utility=99;');
    const b=backup(f);
    db.exec('ROLLBACK');
    const home=join(f.directory,'wal recovery');
    previewRestore(f,b.backup,home);
    const saved=f.fresh({home}).run('list').records.find(r=>r.id===row.id);
    assert.equal(saved.text,'Committed in WAL');
    assert.equal(sql(dbFile(f,{home}),copy=>copy.prepare('SELECT utility FROM memory WHERE id=?').get(row.id).utility),0);
  });
});

test('all files are checked before import, including a second damaged scope and manifest traversal',t=>{
  const f=fixture(t),home=join(f.directory,'untouched');
  f.record('A');
  f.fresh({profile:'b'}).run('observe',observe('B'));
  const b=backup(f,true);
  const preview=restore(f,b.backup,home,{all:true});
  const second=join(b.backup,preview.restore[1]+'.sqlite');
  writeFileSync(second,'truncated');
  assert.throws(()=>restore(f,b.backup,home,{all:true,confirm:preview.confirm}),code('BACKUP_INVALID'));
  assert(!existsSync(home));
  const other=backup(f).backup;
  editManifest(other,entries=>{entries[0].scope='../outside';});
  assert.throws(()=>verify(f,other),code('BACKUP_INVALID'));
  const changed=backup(f).backup;
  writeFileSync(join(changed,'manifest.json'),'{}');
  assert.throws(()=>verify(f,changed),code('BACKUP_INVALID'));
  const dup=backup(f).backup;
  editManifest(dup,entries=>entries.push(entries[0]));
  assert.throws(()=>verify(f,dup),code('BACKUP_INVALID'));
});

test('a rehashed wrong scope, future version or broken payload is still rejected',t=>{
  const f=fixture(t);
  f.record('Private object',{payload:{schema:'test.v1',format:'bytes',value:Uint8Array.of(4,5)}});
  for(const [q,why] of [
    ["UPDATE meta SET value='foreign' WHERE name='scope'",'SCOPE'],
    ['PRAGMA user_version=999','FORMAT'],
    ["UPDATE objects SET data=x'FF00'",'BACKUP_INVALID'],
    ['DELETE FROM words','BACKUP_INVALID'],
    ['DROP TABLE seen','BACKUP_INVALID'],
  ]) {
    const from=backup(f).backup;
    const p=archive(f,from);
    sql(p,db=>db.exec(q));
    const data=readFileSync(p);
    editManifest(from,items=>Object.assign(items[0],{bytes:data.length,sha256:digest(data)}));
    assert.throws(()=>verify(f,from),code(why));
  }
});

test('links, foreign profiles, sidecars and occupied directories cannot redirect a restore',t=>{
  const f=fixture(t);
  f.record('Here');
  const from=backup(f).backup;
  assert.throws(()=>recovery('import',owner(f,{profile:'other'}),{from}),code('SCOPE'));
  const home=join(f.directory,'elsewhere');
  const preview=restore(f,from,home);
  const folder=scopeOf({...f.options,home}).folder;
  mkdirSync(folder,{recursive:true});
  writeFileSync(join(folder,'memory.sqlite-wal'),'unrecovered');
  assert.equal(restore(f,from,home).existing,1);
  assert.throws(()=>restore(f,from,home,{confirm:preview.confirm}),code('STALE_PREVIEW'));
  assert(!existsSync(join(folder,'memory.sqlite')));
  const alias=join(f.directory,'alias');
  symlinkSync(home,alias,process.platform==='win32'?'junction':'dir');
  assert.throws(()=>restore(f,from,alias),code('UNSAFE_PATH'));
  linkSync(archive(f,from),join(f.directory,'extra-link'));
  assert.throws(()=>verify(f,from),code('UNSAFE_PATH'));
  const snapshot=backup(f).backup;
  writeFileSync(archive(f,snapshot)+'-journal','pending');
  assert.throws(()=>verify(f,snapshot),code('BACKUP_INVALID'));
});

test('the public CLI previews, confirms and reopens an isolated copy, without an agent recovery route',t=>{
  const f=fixture(t);
  f.record('Command marker');
  const bin=fileURLToPath(new URL('../afterward.mjs',import.meta.url));
  function cli(args,extra={},exit=0) {
    const env={...process.env,AFTERWARD_HOME:f.home,AFTERWARD_WORKSPACE:f.workspace,
      AFTERWARD_AUDIENCE:'project',AFTERWARD_PROFILE:'default',AFTERWARD_MODE:'normal',AFTERWARD_EMBEDDING:'off',NODE_NO_WARNINGS:'1'};
    delete env.AFTERWARD_PERSPECTIVE;
    const p=spawnSync(process.execPath,[bin,...args,'--json'],{cwd:f.workspace,env:{...env,...extra},encoding:'utf8',windowsHide:true});
    assert.equal(p.status,exit,p.stderr);
    return JSON.parse(exit?p.stderr:p.stdout);
  }
  const auth=['--audience','private'];
  for(const [args,env] of [
    [['backup'],{}],[['backup',...auth,'--mode','off'],{}],
    [['backup',...auth,'--mode','normal'],{AFTERWARD_MODE:'incognito'}],
    [['backups',...auth],{AFTERWARD_PERSPECTIVE:'213e5da8-41bc-433e-8b45-8817142b9166'}],
  ]) assert.equal(cli(args,env,1).error.code,'POLICY');
  assert(!existsSync(join(f.home,'backups')));
  const b=cli(['backup','--all',...auth]);
  assert.deepEqual(cli(['backups',...auth]).backups,[basename(b.backup)]);
  assert.equal(cli(['verify-backup','--from',b.backup,...auth]).sha256,b.sha256);
  const home=join(f.directory,'new home');
  const args=['import','--all','--from',b.backup,'--home',home,...auth];
  const preview=cli(args);
  assert.equal(preview.missing,1);
  assert.equal(cli([...args,'--confirm',preview.confirm]).restored,1);
  assert.equal(cli(['list','--home',home]).records[0].text,'Command marker');
  for(const op of ['backup','backups','import','verify-backup']) assert.throws(()=>f.run(op,{}),code('METHOD'));
});

for(const change of ['revise','correction']) test('a retired method stays invisible after recovery via '+change,t=>{
  const f=fixture(t);
  const open=participant=>f.run('perspective',{subject:'Pause',participant,opening:'full'});
  const sender=open('A'),listener=open('B');
  const send=f.fresh({perspective:sender.id}),receive=f.fresh({perspective:listener.id});
  const first={stage:'first',choice:'First',reason:'Independent'};
  const basis=f.record('Original source');
  const given=f.run('deliver',{perspective:sender.id,expected:1,id:basis.id,revision:1,via:'handoff',share:'history'});
  const judgment=send.run('judge',{...first,expected:2,uses:[given.id],choice:'Provisional'});
  receive.run('judge',{...first,expected:1});
  const handoff=f.run('deliver',{perspective:listener.id,expected:2,id:judgment.id,revision:1,via:'handoff',
    share:'method',method:{applies:'Spoken note',action:'Retired approach',except:'Padding'}});
  receive.run('judge',{...first,expected:3,stage:'later',choice:'Retired answer',uses:[handoff.id]});
  if(change==='correction') send.run('judge',{...first,expected:3,stage:'correction',choice:'Check first'});
  else f.run('revise',correction(basis,'Replacement source'));
  const before=receive.run('replay');
  assert.equal(before.coverage,'incomplete');
  const asOf=before.steps[0].decidedAt;
  const history=receive.run('replay',{asOf});
  f.fresh({profile:'regular'}).run('observe',observe('Keep another profile too'));
  const b=backup(f,true),home=join(f.directory,'restore');
  assert.deepEqual(b.formats,[2,3]);
  assert.equal(previewRestore(f,b.backup,home,{all:true}).restored,2);
  const copy=f.fresh({home,perspective:listener.id});
  const after=copy.run('replay');
  assert.deepEqual(after,before);
  assert.deepEqual(copy.run('replay',{asOf}),history);
  assert.deepEqual(after.steps.map(s=>s.choice),['First']);
  assert(!JSON.stringify(after).includes('Retired'));
  assert.equal(f.fresh({home}).run('compare',{perspectives:[listener.id,sender.id]}).comparison,'incomplete');
  assert.throws(()=>copy.run('judge',{...first,expected:4}),code('INCOMPLETE'));
  assert.equal(f.fresh({home}).run('doctor').integrity,true);
});

test('a 0.2 local vector index restores with its invalidation trigger, including through format 3',t=>{
  const f=fixture(t);
  const original=f.record('Locally embedded');
  sql(dbFile(f),db=>{
    db.exec(`CREATE TABLE local_vectors (
      owner TEXT PRIMARY KEY REFERENCES memory(id) ON DELETE CASCADE,
      space TEXT NOT NULL, embedding BLOB NOT NULL
    ) STRICT;
    CREATE TRIGGER invalidate_local_vector AFTER UPDATE OF body ON memory
      BEGIN DELETE FROM local_vectors WHERE owner=NEW.id; END;`);
    const embedding=new Float32Array(model.dimensions);
    embedding[0]=1;
    db.prepare('INSERT INTO local_vectors VALUES (?,?,?)').run(original.id,model.space,new Uint8Array(embedding.buffer));
  });
  const old=backup(f,true);
  const corrupt=backup(f).backup;
  const image=archive(f,corrupt);
  sql(image,db=>db.exec("UPDATE local_vectors SET embedding=x'010203'"));
  editManifest(corrupt,items=>{items[0].sha256=digest(readFileSync(image));});
  assert.throws(()=>verify(f,corrupt),code('BACKUP_INVALID'));
  f.run('perspective',{subject:'Listen',participant:'One'});
  const current=backup(f,true);
  for(const b of [old,current]) {
    const home=join(f.directory,'version'+b.formats[0]);
    previewRestore(f,b.backup,home);
    const count=()=>sql(dbFile(f,{home}),db=>db.prepare('SELECT count(*) n FROM local_vectors').get().n);
    assert.equal(count(),1);
    f.fresh({home}).run('revise',correction(original,'Revised locally'));
    assert.equal(count(),0);
  }
  sql(dbFile(f),db=>db.exec(`DROP TRIGGER invalidate_local_vector;
    CREATE TRIGGER invalidate_local_vector AFTER UPDATE OF body ON memory BEGIN DELETE FROM local_vectors; END;`));
  assert.throws(()=>backup(f,true),code('BACKUP_INVALID'));
});

test('a valid SQLite file with a missing recovery column cannot pass as compatible',t=>{
  const f=fixture(t);
  const row=f.record('First version');
  f.run('revise',correction(row,'Second version'));
  sql(dbFile(f),db=>db.exec('ALTER TABLE prior DROP COLUMN reason'));
  assert.throws(()=>backup(f,true),code('BACKUP_INVALID'));
});

test('a destination appearing during publication is preserved, including an empty directory',t=>{
  const f=fixture(t);
  f.record('Do not publish over a third state');
  const b=backup(f),home=join(f.directory,'race');
  const {folder}=scopeOf({...f.options,home});
  const {confirm}=restore(f,b.backup,home);
  const mk=fs.mkdirSync;
  // Interpose a competing process just before the exclusive reservation.
  const mock=t.mock.method(fs,'mkdirSync',(p,...options)=>{
    if(p===folder) mk(folder);
    return mk(p,...options);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(()=>restore(f,b.backup,home,{confirm}),code('IMPORT_INTERRUPTED'));
    assert.deepEqual(readdirSync(folder),[]);
  } finally {mock.mock.restore(); syncBuiltinESMExports();}
  const retry=restore(f,b.backup,home);
  assert.equal(retry.existing,1);
  assert.deepEqual(retry.needsAttention,[basename(folder)]);
  assert(!('confirm' in retry));
});

test('a competing database between directory reservation and publication wins without modification',t=>{
  const f=fixture(t);
  f.record('Snapshot material');
  const b=backup(f),home=join(f.directory,'occupied');
  const {file}=scopeOf({...f.options,home});
  const {confirm}=restore(f,b.backup,home);
  const link=fs.linkSync;
  const mock=t.mock.method(fs,'linkSync',(from,to)=>{
    if(to===file) writeFileSync(file,'Concurrent data',{flag:'wx'});
    return link(from,to);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(()=>restore(f,b.backup,home,{confirm}),code('IMPORT_INTERRUPTED'));
    assert.equal(readFileSync(file,'utf8'),'Concurrent data');
  } finally {mock.mock.restore(); syncBuiltinESMExports();}
});

test('after one scope commits a fresh preview skips new changes, occupied and incomplete directories',t=>{
  const f=fixture(t);
  const profiles=['alpha','beta','gamma','delta'];
  const byScope=new Map();
  for(const profile of profiles) {
    f.fresh({profile}).run('observe',observe('Initial '+profile));
    byScope.set(scopeOf({...f.options,profile}).scope,profile);
  }
  const b=backup(f,true),home=join(f.directory,'resume');
  const plan=restore(f,b.backup,home,{all:true});
  const [a,busy,empty,last]=plan.restore;
  const dir=scope=>join(home,'spaces',scope);
  const mk=fs.mkdirSync;
  const mock=t.mock.method(fs,'mkdirSync',(p,...options)=>{
    if(p===dir(busy)) throw new Error('Synthetic interruption after one commit');
    return mk(p,...options);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(()=>restore(f,b.backup,home,{all:true,confirm:plan.confirm}),
      err=>err.code==='IMPORT_INTERRUPTED' && err.message.includes('Published 1 scopes'));
  } finally {mock.mock.restore(); syncBuiltinESMExports();}
  const inScope=scope=>f.fresh({home,profile:byScope.get(scope)});
  const committed=inScope(a).run('observe',observe('After the interruption'));
  const occupied=inScope(busy).run('observe',observe('Written elsewhere'));
  mkdirSync(dir(empty));
  const retry=restore(f,b.backup,home,{all:true});
  assert.deepEqual(retry.needsAttention,[empty]);
  assert.deepEqual(retry.restore,[last]);
  assert.throws(()=>restore(f,b.backup,home,{all:true,confirm:plan.confirm}),code('STALE_PREVIEW'));
  assert.equal(restore(f,b.backup,home,{all:true,confirm:retry.confirm}).restored,1);
  assert(inScope(a).run('list').records.some(r=>r.id===committed.id));
  assert.deepEqual(inScope(busy).run('list').records.map(r=>r.id),[occupied.id]);
  assert.deepEqual(readdirSync(dir(empty)),[]);
  assert.equal(inScope(last).run('list').records[0].text,'Initial '+byScope.get(last));
});

test('a confirmation pins the physical parent and cannot restore into the archive through an alias',t=>{
  const f=fixture(t);
  f.record('Keep separate');
  const b=backup(f);
  const parent=join(f.directory,'selected'),home=join(parent,'copy');
  mkdirSync(parent);
  const plan=restore(f,b.backup,home);
  fs.renameSync(parent,join(f.directory,'prior parent'));
  mkdirSync(parent);
  assert.throws(()=>restore(f,b.backup,home,{confirm:plan.confirm}),code('STALE_PREVIEW'));
  const retry=restore(f,b.backup,home);
  fs.renameSync(parent,join(f.directory,'second parent'));
  symlinkSync(b.backup,parent,process.platform==='win32'?'junction':'dir');
  assert.throws(()=>restore(f,b.backup,home,{confirm:retry.confirm}),code('UNSAFE_PATH'));
  assert.throws(()=>restore(f,b.backup,join(b.backup,'nested')),code('UNSAFE_PATH'));
  assert(!existsSync(join(b.backup,'copy')));
  assert.equal(verify(f,b.backup).sha256,b.sha256);
});

test('the originally previewed physical parent stays pinned while creating a new home',t=>{
  const f=fixture(t);
  f.record('Sensitive snapshot');
  const b=backup(f);
  const parent=join(f.directory,'chosen');
  mkdirSync(parent);
  const home=join(parent,'copy');
  const preview=restore(f,b.backup,home);
  const mk=fs.mkdirSync;
  const mock=t.mock.method(fs,'mkdirSync',(p,...options)=>{
    if(p===home) {
      fs.renameSync(parent,join(f.directory,'first parent'));
      mk(parent);
    }
    return mk(p,...options);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(()=>restore(f,b.backup,home,{confirm:preview.confirm}),code('STALE_PREVIEW'));
    assert(!existsSync(dbFile(f,{home})));
  } finally {mock.mock.restore(); syncBuiltinESMExports();}
});
