import { existsSync } from 'node:fs';
import { scopeOf, ensure, readLevel } from './lib/runtime.mjs';
import { validate, writes } from './lib/contract.mjs';
import { transact, visible, visibleOne, present, erase, summary } from './lib/storage.mjs';
import { encoderStatus, localEncoder, selectEncoder, warmLocalModel } from './lib/model.mjs';
import { prepare } from './lib/recall.mjs';
import { observe, revise, resolve, reflect, signal } from './lib/lifecycle.mjs';
import { fetchValue } from './lib/values.mjs';
import { health, perspectiveVersion } from './lib/database.mjs';
import { openPerspective, perspectives, deliver, judge, replay, compare } from './lib/perspectives.mjs';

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
  const row = db.prepare("SELECT * FROM memory WHERE id=? AND level<=? AND kind<>'perspective'").get(id,level);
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
    this.#encoder=this.#policy.perspective || ['off','withhold'].includes(this.#policy.mode)?undefined:selectEncoder(options.encoder);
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
    if (policy.perspective) {
      if(operation==='status') return {...status,available:true,perspective:policy.perspective,restricted:true};
      if(operation==='prepare') return {decision:'ignore',cards:[],characters:0,restricted:true};
      ensure(['replay','judge'].includes(operation) && (!input.perspective || input.perspective===policy.perspective),
        'RESTRICTED','Use only replay and judge for the bound perspective.');
      input.perspective=policy.perspective;
    }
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
          return { ...status, persisted:!transient, ...health(db),
            sqlite:db.prepare('SELECT sqlite_version() v').get().v, node:process.versions.node };
        }
        case 'observe': return observe(db,policy,now,input,this.#encoder);
        case 'perspective': return openPerspective(db,level,now,input);
        case 'perspectives': return perspectives(db,level,input);
        case 'deliver': return deliver(db,level,now,input);
        case 'judge': return judge(db,level,now,input);
        case 'replay': return replay(db,level,now,input,Boolean(policy.perspective));
        case 'compare': return compare(db,level,now,input);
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
          const rows=db.prepare(visible+`SELECT * FROM memory WHERE level<=? AND kind<>'perspective' AND id NOT IN (SELECT id FROM visible)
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
    },operation==='perspective'?perspectiveVersion:undefined);
  }
}
