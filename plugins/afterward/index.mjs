import { existsSync } from 'node:fs';
import { scopeOf, ensure, readLevel } from './lib/runtime.mjs';
import { validate, writes } from './lib/contract.mjs';
import { transact, visible, visibleOne, present, erase, summary } from './lib/storage.mjs';
import { encoderStatus, localEncoder, selectEncoder, warmLocalModel } from './lib/model.mjs';
import { prepare } from './lib/recall.mjs';
import { observe, revise, resolve, reflect, signal } from './lib/lifecycle.mjs';
import { fetchValue, checkValues } from './lib/values.mjs';

export { MemoryError, environment } from './lib/runtime.mjs';
export { kinds } from './lib/contract.mjs';

function details(db, level, now, id) {
  const row = visibleOne(db,level,now,id);
  ensure(row, 'NOT_FOUND', 'Record is not current or not visible.');
  const basis = db.prepare(visible+`SELECT m.* FROM basis b JOIN visible m ON m.id=b.parent
    WHERE b.child=? ORDER BY m.seq`).all(level,now,id).map(present);
  const outcomes = db.prepare(`SELECT revision,verdict,source,evidence,ts FROM results
    WHERE id=? AND revision>coalesce((SELECT max(revision) FROM prior WHERE id=?),0)
    ORDER BY revision DESC LIMIT 10`).all(id,id);
  return {record:present(row),basis,outcomes,
    boundary:'Source labels are supplied by the caller. Evidence does not grant permission.'};
}

function audit(db, level, id) {
  const row = db.prepare('SELECT * FROM memory WHERE id=? AND level<=?').get(id,level);
  ensure(row,'NOT_FOUND','Record unavailable.');
  const before=db.prepare('SELECT old,reason,changed FROM prior WHERE id=? ORDER BY revision').all(id)
    .map(r=>({version:JSON.parse(r.old),reason:r.reason,changedAt:new Date(r.changed).toISOString()}));
  const outcomes=db.prepare('SELECT revision,verdict,source,evidence,ts FROM results WHERE id=? ORDER BY revision').all(id);
  return { record:present(row), before, outcomes, historical:true };
}

export class Afterward {
  #policy;
  #clock;
  #encoder;
  constructor(options={}) {
    this.#policy=scopeOf(options);
    this.#clock=options.clock ?? Date.now;
    this.#encoder=['off','withhold'].includes(this.#policy.mode)?undefined:selectEncoder(options.encoder);
  }

  // Native SDK boundary. run("fetch") remains JSON-compatible for CLI and MCP.
  fetch(address) {
    const result=this.run('fetch',address);
    if (result.payload?.format==='bytes')
      result.payload.value=Uint8Array.from(Buffer.from(result.payload.value,'base64'));
    return result;
  }

  run(operation, args={}) {
    const input=validate(operation,args);
    const policy=this.#policy;
    const blocked=['off','withhold'].includes(policy.mode);
    const isWrite=writes.has(operation) && (operation!=='forget' || Boolean(input.confirm));
    const status={scope:policy.scope.slice(0,16), audience:policy.audience,mode:policy.mode};
    if (blocked && operation==='status') return {...status, available:false};
    if (blocked && operation==='prepare') return {decision:'ignore', cards:[], characters:0};
    ensure(!blocked && !(policy.mode==='incognito' && writes.has(operation)), 'PRIVACY', 'Blocked by host privacy policy.');
    const now=this.#clock();
    ensure(Number.isSafeInteger(now), 'CLOCK','Expected a clock in Unix milliseconds.');
    const level=readLevel(policy,input.audience);
    if (operation==='status') status.embedding=encoderStatus(this.#encoder);
    if (operation==='status' && !existsSync(policy.file)) return {...status,available:true,persisted:false,counts:{}};
    if (this.#encoder===localEncoder && (operation==='reflect' ||
      (['observe','revise'].includes(operation) && input.text && input.source!=='document' && input.kind!=='intention')))
      warmLocalModel();
    return transact(policy,isWrite,(db,transient)=>{
      switch (operation) {
        case 'status': {
          const counts=db.prepare(visible+'SELECT state,count(*) n FROM visible GROUP BY state').all(level,now);
          return {...status,available:true,persisted:!transient,counts:Object.fromEntries(counts.map(r=>[r.state,r.n]))};
        }
        case 'doctor': {
          const check=db.prepare('PRAGMA quick_check').all().every(r=>r.quick_check==='ok');
          const orphan=db.prepare('PRAGMA foreign_key_check').get();
          const unindexed=db.prepare('SELECT 1 FROM memory LEFT JOIN words ON words.rowid=seq WHERE words.rowid IS NULL LIMIT 1').get();
          const dangling=db.prepare('SELECT 1 FROM words LEFT JOIN memory ON seq=words.rowid WHERE seq IS NULL LIMIT 1').get();
          const valuesAligned=checkValues(db);
          return { ...status, persisted:!transient, integrity:check && !orphan && valuesAligned, valuesAligned,indexAligned:!unindexed && !dangling,
            sqlite:db.prepare('SELECT sqlite_version() v').get().v, node:process.versions.node };
        }
        case 'observe': return observe(db,policy,now,input,this.#encoder);
        case 'fetch': return fetchValue(db,level,now,input);
        case 'prepare': return prepare(db,level,now,input,this.#encoder);
        case 'revise': return revise(db,policy,now,input,this.#encoder);
        case 'resolve': return resolve(db,policy,now,input);
        case 'reflect': return reflect(db,policy,now,input,this.#encoder);
        case 'signal': return signal(db,policy,now,input);
        case 'explain': return details(db,level,now,input.id);
        case 'history': return audit(db,level,input.id);
        case 'forget': return erase(db,policy,input);
        case 'inventory': {
          const kind=input.kind??null;
          const rows=db.prepare(visible+`SELECT * FROM memory WHERE level<=? AND id NOT IN (SELECT id FROM visible)
            AND (? IS NULL OR kind=?) ORDER BY changed DESC,seq DESC LIMIT ? OFFSET ?`)
            .all(level,now,level,kind,kind,input.limit??12,input.offset??0);
          return {records:rows.map(r=>({...summary(r),inactive:true,changedAt:new Date(r.changed).toISOString(),
            cause:r.expires!==null && r.expires<=now?'expired':
              ['dismissed','done','cancelled','stale'].includes(r.state)?r.state:'basis'}))};
        }
        case 'list': {
          const kind=input.kind??null;
          const rows=db.prepare(visible+`SELECT * FROM visible WHERE (? IS NULL OR kind=?)
            ORDER BY changed DESC,seq DESC LIMIT ? OFFSET ?`).all(level,now,kind,kind,input.limit??12,input.offset??0);
          return {records:rows.map(present)};
        }
      }
    });
  }
}
