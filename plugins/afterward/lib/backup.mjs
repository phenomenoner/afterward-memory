// Owner-only recovery. No tool, prompt, Studio request or record chooses a path here.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync, closeSync, constants, copyFileSync, fsyncSync, linkSync, lstatSync, mkdirSync,
  openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join, dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { checkFormat, health, perspectiveVersion, schema, localIndexSchema } from './database.mjs';
import { digest, ensure, privateDir, scopeOf } from './runtime.mjs';
import { decodeVector } from './vectors.mjs';
import { model } from './model.mjs';
import pkg from '../package.json' with {type:'json'};

const format='afterward.recovery.v1';
const hex=s=>typeof s==='string' && /^[a-f0-9]{64}$/u.test(s);
const idPattern=/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9-]{36}$/u;
const valid=ok=>ensure(ok,'BACKUP_INVALID','Incomplete or damaged snapshot. Keep the original and check a trusted copy.');
const stat=p=>lstatSync(p,{throwIfNoEntry:false});
const privateFile={mode:0o600,flag:'wx',flush:true};
const paths=policy=>{
  const spaces=dirname(policy.folder),home=dirname(spaces);
  return {spaces,home,backups:join(home,'backups')};
};

// Bind the preview to a physical destination, including the closest existing
// directory above a new home. A later symlink/junction must not redirect it.
function anchor(p) {
  const chain=[];
  for(let dir=resolve(p);;) {
    const s=lstatSync(dir,{throwIfNoEntry:false,bigint:true});
    if(s) {
      ensure(s.isDirectory() && !s.isSymbolicLink(),'UNSAFE_PATH','Use private directories without aliased ancestors.');
      if(!chain.length) {
        const canonical=realpathSync.native(dir);
        ensure(!relative(dir,canonical),'UNSAFE_PATH','Use the canonical path to the private directory.');
      }
      chain.push([dir,String(s.dev),String(s.ino)]);
    }
    const parent=dirname(dir);
    if(parent===dir) break;
    dir=parent;
  }
  ensure(chain.length,'UNSAFE_PATH','Cannot resolve the storage volume.');
  return {dir:chain[0][0],key:digest(JSON.stringify(chain))};
}
function pinned(location,expected) {
  ensure(anchor(location).key===expected.key,'STALE_PREVIEW','Destination changed. Verify the original parent and preview again.');
}
function outside(parent,child) {
  const rel=relative(parent,child);
  return isAbsolute(rel) || rel==='..' || rel.startsWith('..'+sep);
}

function directory(p,required=true) {
  const s=stat(p);
  if(!s && !required) return false;
  ensure(s?.isDirectory() && !s.isSymbolicLink(),'UNSAFE_PATH','Use an ordinary private directory without links.');
  return true;
}
function file(p) {
  const s=stat(p);
  ensure(s?.isFile() && s.nlink===1 && !s.isSymbolicLink(),'UNSAFE_PATH','Use a regular file without links.');
  return s.size;
}
function hashFile(p) {
  const hash=createHash('sha256'),buffer=Buffer.alloc(65536);
  const fd=openSync(p,'r');
  try {
    for(let n;(n=readSync(fd,buffer))>0;) hash.update(buffer.subarray(0,n));
    return hash.digest('hex');
  } finally {closeSync(fd);}
}
function noSidecars(p) {
  valid(['-shm','-wal','-journal'].every(suffix=>!stat(p+suffix)));
}
function openReadOnly(p,scope,action) {
  ensure(file(p)>0,'FORMAT','Empty database. Inspect the data directory before upgrading.');
  const db=new DatabaseSync(p,{readOnly:true,allowExtension:false,timeout:4500});
  try {
    db.exec('PRAGMA busy_timeout=4500; PRAGMA temp_store=MEMORY; PRAGMA trusted_schema=OFF;');
    const version=checkFormat(db,scope);
    return action(db,version);
  } finally { db.close(); }
}

// Materialize the product's own DDL once. A healthy SQLite file can still
// lack columns used by history, reminders or a future correction.
function layout(db,table) {
  const columns=db.prepare('SELECT name,type,"notnull",dflt_value,pk,hidden FROM pragma_table_xinfo(?) ORDER BY cid').all(table);
  const parents=db.prepare('SELECT "table","from","to",on_update,on_delete FROM pragma_foreign_key_list(?) ORDER BY "from"').all(table);
  const unique=db.prepare(`SELECT group_concat(c.name,',') names FROM pragma_index_list(?) i
    JOIN pragma_index_info(i.name) c WHERE i."unique"=1 GROUP BY i.name ORDER BY names`).all(table);
  return JSON.stringify([columns,parents,unique]);
}
const layoutByVersion=new Map();
const normalizeDDL=sql=>sql.trim().replace(/\s+/gu,' ').toLowerCase();
const ddl=(db,name)=>normalizeDDL(db.prepare("SELECT sql FROM sqlite_schema WHERE name=?").get(name)?.sql??'');
function expectedLayout(version) {
  if(!layoutByVersion.has(version)) {
    const ref=new DatabaseSync(':memory:');
    try {
      ref.exec(schema+localIndexSchema);
      if(version===1) ref.exec(`DROP TABLE objects; DROP TABLE vectors;
        CREATE TABLE vectors(owner TEXT PRIMARY KEY REFERENCES memory(id) ON DELETE CASCADE,
          space TEXT NOT NULL, embedding TEXT NOT NULL CHECK(json_valid(embedding))) STRICT;`);
      const tables=ref.prepare(`SELECT name FROM sqlite_schema WHERE type='table'
        AND name NOT GLOB 'words_*' AND name NOT GLOB 'sqlite_*'`).all().map(r=>r.name);
      layoutByVersion.set(version,{tables:new Map(tables.map(name=>[name,layout(ref,name)])),
        words:ddl(ref,'words'),trigger:ddl(ref,'invalidate_local_vector')});
    } finally {ref.close();}
  }
  return layoutByVersion.get(version);
}

function checkLayout(db,version) {
  const expected=expectedLayout(version);
  const tables=new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(r=>r.name));
  const indexed=tables.has('local_vectors');
  for(const [name,shape] of expected.tables) {
    if(name==='local_vectors' && !indexed) continue;
    valid(tables.has(name) && layout(db,name)===shape);
  }
  valid(tables.has('objects')===(version>=2) && ddl(db,'words')===expected.words);
  const programs=db.prepare("SELECT name FROM sqlite_schema WHERE type IN ('trigger','view')").all();
  valid(indexed ? programs.length===1 && programs[0].name==='invalidate_local_vector'
    && ddl(db,'invalidate_local_vector')===expected.trigger : programs.length===0);
  for(const table of indexed?['vectors','local_vectors']:['vectors']) {
    const dimensions=new Map();
    for(const row of db.prepare('SELECT space,embedding,level,kind FROM '+table+' JOIN memory ON owner=id').iterate()) {
      let vector;
      try {vector=decodeVector(row.embedding);} catch {valid(false);}
      const key=row.level+'|'+row.space;
      valid(row.kind!=='perspective' && vector.every(Number.isFinite) && vector.some(x=>x!==0));
      valid(!dimensions.has(key) || dimensions.get(key)===vector.length);
      dimensions.set(key,vector.length);
      if(table==='local_vectors' && row.space===model.space) valid(vector.length===model.dimensions);
    }
  }
  // A withdrawn receipt or dependent judgment is deliberately stale.
  // Keep it unavailable after recovery. Only a view root must stay sealed.
  valid(!db.prepare(`SELECT 1 FROM memory WHERE kind='perspective' AND
    (?<>? OR source<>'host' OR state NOT IN ('sealed','stale') OR
     coalesce(json_extract(body,'$.type'),'') NOT IN ('view','receipt','judgment') OR
     (json_extract(body,'$.type')='view' AND state<>'sealed')) LIMIT 1`).get(version,perspectiveVersion));
}

function inspect(p,scope,expected) {
  noSidecars(p);
  const bytes=file(p),sha256=hashFile(p);
  if(expected) valid(expected.sha256===sha256 && expected.bytes===bytes);
  const result=openReadOnly(p,scope,(db,version)=>{
    db.exec('PRAGMA query_only=ON; BEGIN');
    checkLayout(db,version);
    valid(hex(db.prepare("SELECT value FROM meta WHERE name='salt'").get()?.value));
    const status=health(db,true);
    valid(status.integrity && status.indexAligned);
    const records=db.prepare('SELECT count(*) n FROM memory').get().n;
    if(expected) valid(expected.version===version && expected.records===records);
    return {scope,version,records,bytes,sha256};
  });
  noSidecars(p);
  return result;
}

function collect(policy,all) {
  const {home,spaces}=paths(policy);
  anchor(spaces);
  directory(home);
  directory(spaces);
  const scopes=all?readdirSync(spaces).filter(hex).sort():[policy.scope];
  return scopes.map(scope=>{
    const folder=join(spaces,scope),source=join(folder,'memory.sqlite');
    directory(folder);
    ensure(stat(source),'MISSING','Missing database. Check the intended data home and workspace before upgrading.');
    for(const suffix of ['-shm','-wal','-journal']) if(stat(source+suffix)) file(source+suffix);
    return {source,scope};
  });
}

// An install should not edit persistent bytes. Include committed WAL pages
// and rollback journals but not the volatile shared-memory lock index.
export function liveFingerprint(policy) {
  return digest(JSON.stringify(collect(policy,true).map(({source,scope})=>{
    file(source);
    return [scope,hashFile(source),...['-wal','-journal'].map(ext=>stat(source+ext)?hashFile(source+ext):null)];
  })));
}

function readSnapshot(folder) {
  anchor(folder);
  directory(folder);
  const path=join(folder,'manifest.json'),checksum=join(folder,'manifest.sha256');
  valid(file(path)<=8*1024*1024 && file(checksum)===65);
  const bytes=readFileSync(path),sha256=digest(bytes);
  valid(readFileSync(checksum,'utf8')===sha256+'\n');
  let m;
  try { m=JSON.parse(bytes); } catch { valid(false); }
  valid(m?.format===format && typeof m.producer==='string' && /^\d+\.\d+\.\d+$/u.test(m.producer)
    && typeof m.createdAt==='string' && Number.isFinite(Date.parse(m.createdAt))
    && ['upgrade','manual','migration'].includes(m.reason) && Array.isArray(m.entries) && m.entries.length>0);
  let last='';
  for(const e of m.entries) {
    valid(hex(e?.scope) && e.scope>last && hex(e.sha256));
    last=e.scope;
    inspect(join(folder,e.scope+'.sqlite'),e.scope,e);
  }
  valid(readdirSync(folder).length===m.entries.length+2);
  const {createdAt,producer,reason,entries}=m;
  const receipt={backup:folder,sha256,createdAt,producer,reason,scopes:entries.length,
    records:entries.reduce((sum,e)=>sum+e.records,0),formats:[...new Set(entries.map(e=>e.version))].sort(),verified:true};
  return {receipt,entries};
}

// A separate connection sees only the committed pre-migration image while
// the upgrading connection holds BEGIN IMMEDIATE. Never copy a live main file.
export function snapshot(policy,all,reason) {
  const sources=collect(policy,all);
  ensure(sources.length,'EMPTY','No saved scopes found. Verify your data home before upgrading.');
  const {backups}=paths(policy);
  privateDir(backups);
  const createdAt=new Date().toISOString(),name=createdAt.replace(/[:.]/gu,'-')+'-'+randomUUID();
  const pending=join(backups,'.pending-'+name),folder=join(backups,name);
  mkdirSync(pending,{mode:0o700});
  const entries=sources.map(({source,scope})=>{
    const target=join(pending,scope+'.sqlite');
    openReadOnly(source,scope,db=>{
      db.exec('PRAGMA synchronous=FULL');
      db.prepare('VACUUM INTO ?').run(target);
    });
    if(process.platform!=='win32') chmodSync(target,0o600);
    return inspect(target,scope);
  });
  const bytes=JSON.stringify({format,producer:pkg.version,createdAt,reason,entries},null,2)+'\n';
  writeFileSync(join(pending,'manifest.json'),bytes,privateFile);
  writeFileSync(join(pending,'manifest.sha256'),digest(bytes)+'\n',privateFile);
  readSnapshot(pending);
  renameSync(pending,folder);
  return readSnapshot(folder).receipt;
}

function restore(policy,folder,all,confirm) {
  const {spaces,home}=paths(policy);
  const destinationKey=anchor(spaces);
  ensure(outside(folder,home) && outside(spaces,folder),'UNSAFE_PATH','Keep the archive and destination scopes separate.');
  const {receipt,entries}=readSnapshot(folder);
  const selected=all?entries:entries.filter(e=>e.scope===policy.scope);
  ensure(selected.length,'SCOPE','Snapshot does not include this workspace and profile. No remapping is allowed.');
  directory(home,false);
  directory(spaces,false);
  const pending=[],existing=[],needsAttention=[];
  for(const entry of selected) {
    const occupied=directory(join(spaces,entry.scope),false);
    (occupied?existing:pending).push(entry.scope);
    if(occupied) {
      const s=stat(join(spaces,entry.scope,'memory.sqlite'));
      if(!s?.isFile() || s.nlink!==1 || s.size<100) needsAttention.push(entry.scope);
    }
  }
  const summary={...receipt,destination:home,selected:selected.length,missing:pending.length,existing:existing.length,needsAttention};
  const token=digest(JSON.stringify([folder,receipt.sha256,home,destinationKey,all,existing,pending,needsAttention]));
  if(confirm===undefined) return {...summary,preview:true,restore:pending,skip:existing,
    ...(pending.length?{confirm:token}:{}),
    notice:'Older snapshots can contain subsequently forgotten material. Existing folders are never replaced. Use a separate private --home for comparison.'};
  ensure(pending.length && confirm===token,'STALE_PREVIEW','Check a fresh preview for this snapshot and destination.');
  pinned(spaces,destinationKey);
  privateDir(home);
  pinned(destinationKey.dir,destinationKey);
  const homeKey=anchor(home);
  privateDir(spaces);
  const targetKey=anchor(spaces);
  // Newly created directories cannot replace the original anchor. Keep
  // checking the previewed parent even after a deeper path becomes available.
  function checkDestination() {
    pinned(destinationKey.dir,destinationKey);
    pinned(home,homeKey);
    pinned(spaces,targetKey);
  }
  checkDestination();
  // Prepare all files before publishing any. A scope directory is the atomic
  // unit, never a union of old and new rows. An interrupted batch is resumable.
  const staged=[],missing=new Set(pending);
  for(const entry of selected) {
    if(!missing.has(entry.scope)) continue;
    checkDestination();
    const tmp=join(spaces,'.restore-'+randomUUID());
    mkdirSync(tmp,{mode:0o700});
    const stageKey=anchor(tmp);
    checkDestination();
    const target=join(tmp,'memory.sqlite');
    copyFileSync(join(folder,entry.scope+'.sqlite'),target,constants.COPYFILE_EXCL);
    if(process.platform!=='win32') chmodSync(target,0o600);
    const fd=openSync(target,'r+');
    try {fsyncSync(fd);} finally {closeSync(fd);}
    inspect(target,entry.scope,entry);
    staged.push({tmp,stageKey,dest:join(spaces,entry.scope)});
  }
  let restored=0;
  try {
    for(const {tmp,stageKey,dest} of staged) {
      checkDestination();
      pinned(tmp,stageKey);
      // POSIX rename() can replace a directory that appeared after preview.
      // Reserve the directory exclusively, then publish only if the filename
      // is still free. A racing writer always wins. Never clean up its files.
      mkdirSync(dest,{mode:0o700});
      directory(dest);
      checkDestination();
      pinned(tmp,stageKey);
      const stagedFile=join(tmp,'memory.sqlite');
      linkSync(stagedFile,join(dest,'memory.sqlite'));
      unlinkSync(stagedFile);
      restored++;
      rmdirSync(tmp);
    }
  } catch {
    ensure(false,'IMPORT_INTERRUPTED','Published '+restored+' scopes. Check hard link support and any incomplete folders. Preview again or use another private home.');
  }
  return {...summary,preview:false,restored};
}

export function recovery(op,config,{all=false,from,confirm}={}) {
  const policy=scopeOf(config);
  ensure(!policy.perspective && policy.mode==='normal' && policy.audience==='private',
    'POLICY','Use an unbound owner CLI with --audience private in normal mode.');
  const {backups,home}=paths(policy);
  if(op==='backup') return snapshot(policy,all,'manual');
  if(op==='backups') {
    anchor(backups);
    if(!directory(home,false) || !directory(backups,false)) return {backups:[]};
    return {backups:readdirSync(backups).filter(n=>idPattern.test(n) && directory(join(backups,n))).sort().reverse()};
  }
  ensure(['import','verify-backup'].includes(op) && typeof from==='string' && from.trim(),
    'ARGUMENT','Provide --from with the snapshot directory or backup name.');
  const folder=idPattern.test(from)?join(backups,from):resolve(from);
  if(op==='verify-backup') return readSnapshot(folder).receipt;
  return restore(policy,folder,all,confirm);
}
