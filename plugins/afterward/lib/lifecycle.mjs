import { randomUUID } from 'node:crypto';
import { ensure, digest, normalize } from './runtime.mjs';
import { fingerprint, visible, visibleOne, invalidate, summary, present } from './storage.mjs';
import { eligibility, indexRecord } from './recall.mjs';
import { pack, putValue, normalized, encodeVector } from './values.mjs';

function initial(kind, source) {
  if (kind === 'intention') return 'pending';
  if (source === 'agent' || source === 'reflection') return 'proposed';
  return 'active';
}
function validateContent(kind, source, value, now) {
  ensure(value.text || value.payload,'CONTENT','Supply text, a typed payload or both.');
  const required=new Set((value.requires??[]).map(normalize));
  ensure(!(value.excludes??[]).some(s=>required.has(normalize(s))),'CONDITIONS','A fact cannot be both required and excluded.');
  ensure((kind === 'intention') === Boolean(value.when), 'WHEN', 'Only intentions require a trigger.');
  if (kind === 'intention') ensure(source === 'user', 'ORIGIN', 'An intention must be explicitly user-directed.');
  if (value.happenedAt) ensure(Date.parse(value.happenedAt) <= now, 'FUTURE', 'Experience cannot be in the future.');
  if (value.expiresAt) ensure(Date.parse(value.expiresAt) > now, 'EXPIRED', 'Expiry must be in the future.');
}
function bodyOf(value,payload) {
  const {text,key,reference,cues,avoid,requires,excludes,offers,needs,when,bridge}=value;
  const vector=value.embedding && {space:value.embedding.space,dimensions:value.embedding.values.length,
    sha256:digest(encodeVector(normalized(value.embedding.values)))};
  return JSON.parse(JSON.stringify({text,key,payload,vector,reference,cues,avoid,requires,excludes,offers,needs,when,bridge}));
}
function bodyKey(db, level, {text,key,payload}) {
  if (payload) return fingerprint(db,'value',level,key??null,normalize(text??''),payload.schema,payload.format,payload.sha256);
  return fingerprint(db, 'content', level, normalize(text));
}
function owner(db, key) {
  return db.prepare('SELECT owner FROM seen WHERE fingerprint=?').get(key);
}
function rememberKey(db, key, id) {
  db.prepare('INSERT INTO seen(fingerprint,owner) VALUES(?,?)').run(key,id);
}

function checkParents(db, level, now, ids) {
  for (const id of ids) {
    const parent = visibleOne(db,level,now,id);
    ensure(parent && ['active','accepted'].includes(parent.state) &&
      !['document','reflection'].includes(parent.source), 'BASIS', 'A basis must be current, established and accessible.');
  }
}

function store(db, policy, now, input, encoder, specialKey) {
  const {kind,source,sourceId,basedOn=[]} = input;
  const level = policy.clearance;
  validateContent(kind,source,input,now);
  checkParents(db,level,now,basedOn);
  const packed=input.payload && pack(input.payload);
  const body=bodyOf(input,packed?.meta);
  const content = specialKey ? fingerprint(db,'derived',specialKey) : bodyKey(db,level,body);
  const eventKey = sourceId ? fingerprint(db,'event',level,sourceId) : specialKey;
  const prior = owner(db,content);
  const event = eventKey ? owner(db,eventKey) : undefined;
  ensure(prior?.owner !== null && event?.owner !== null, 'FORGOTTEN', 'A removed event cannot be replayed.');
  if (event) ensure(event.owner === prior?.owner, 'EVENT_CONFLICT', 'That source ID was already used for other content.');
  if (prior) {
    const row = db.prepare('SELECT * FROM memory WHERE id=? AND level=?').get(prior.owner,level);
    ensure(row, 'NOT_FOUND', 'Record unavailable.');
    const parents = db.prepare('SELECT parent FROM basis WHERE child=? ORDER BY parent').all(row.id);
    ensure(row.kind===kind && row.source===source &&
      row.body===JSON.stringify(body) &&
      row.expires===(input.expiresAt ? Date.parse(input.expiresAt) : null) &&
      (!input.happenedAt || Date.parse(input.happenedAt)===row.happened) &&
      JSON.stringify(parents.map(p=>p.parent))===JSON.stringify([...basedOn].sort()),
      event?'EVENT_CONFLICT':'CONFLICT','That statement already has different evidence or context. Review it before revising.');
    if (eventKey && !event) rememberKey(db,eventKey,row.id);
    return {...summary(row), duplicate:true};
  }
  if (input.key) {
    const occupied=db.prepare(visible+`SELECT id FROM visible WHERE level=? AND json_extract(body,'$.key')=?`)
      .get(level,now,level,input.key);
    ensure(!occupied,'KEY_CONFLICT','This key already exists. Fetch its current revision and revise it.');
  }
  const id = randomUUID();
  const result = db.prepare(`INSERT INTO memory
    (id,revision,kind,source,state,level,body,happened,created,changed,expires)
    VALUES (?,1,?,?,?,?,?,?,?,?,?) RETURNING *`).get(
      id,kind,source,initial(kind,source),level,JSON.stringify(body),
      input.happenedAt ? Date.parse(input.happenedAt) : now,now,now,
      input.expiresAt ? Date.parse(input.expiresAt) : null);
  const link = db.prepare('INSERT INTO basis(child,parent) VALUES(?,?)');
  for (const parent of basedOn) link.run(id,parent);
  rememberKey(db,content,id);
  if (eventKey) rememberKey(db,eventKey,id);
  putValue(db,id,packed);
  indexRecord(db,id,body,encoder,input.embedding);
  return {...summary(result),duplicate:false};
}

function current(db, policy, now, input) {
  const row=visibleOne(db,policy.clearance,now,input.id);
  ensure(row && row.level===policy.clearance, 'NOT_FOUND', 'Current record not available at this write level.');
  ensure(row.revision===input.revision, 'CONFLICT', 'Revision changed. Inspect the current record first.');
  return row;
}

export function observe(db, policy, now, input, encoder) {
  const result = store(db,policy,now,input,encoder);
  if (!result.duplicate && result.state === 'active' && (input.offers?.length || input.needs?.length)) {
    result.proposals = reflect(db,policy,now,{limit:1},encoder,result.id).created;
  }
  return result;
}

function triggerKey({event,all=[]}) {
  return JSON.stringify([normalize(event),[...new Set(all.map(normalize))].sort()]);
}

export function revise(db, policy, now, input, encoder) {
  const row=current(db,policy,now,input);
  ensure(row.source !== 'reflection', 'DERIVED', 'Correct the source record or dismiss the suggestion.');
  const old=JSON.parse(row.body);
  ensure(input.text || input.payload || input.embedding,'CONTENT','Provide the corrected value, text or vector.');
  // Safety constraints survive a correction. A new statement needs fresh positive associations.
  const replacement={
    ...old,...(input.text?{cues:undefined,offers:undefined,needs:undefined,reference:undefined}:{}),
    ...(row.expires===null?{}:{expiresAt:new Date(row.expires).toISOString()}),...input,
  };
  validateContent(row.kind,row.source,replacement,now);
  // Delivery belongs to the intention, not to the spelling of its current body.
  if (row.state==='offered')
    ensure(triggerKey(old.when)===triggerKey(replacement.when),'OFFERED',
      'This reminder was already offered. Close it and create a new intention for a different trigger.');
  const nextState=row.state==='offered'?'offered':initial(row.kind,row.source);
  const packed=input.payload && pack(input.payload);
  const body=bodyOf(replacement,packed?.meta??old.payload);
  const key=bodyKey(db,row.level,body);
  const existing=owner(db,key);
  ensure(!existing || existing.owner === row.id, 'CONFLICT', 'This replacement conflicts with an existing or forgotten record.');
  db.prepare('INSERT INTO prior VALUES(?,?,?,?,?)').run(row.id,row.revision,JSON.stringify(present(row)),input.reason,now);
  const after=db.prepare(`UPDATE memory SET body=?,revision=revision+1,state=?,changed=?,expires=?,utility=0
    WHERE id=? RETURNING *`).get(JSON.stringify(body),nextState,now,
      replacement.expiresAt ? Date.parse(replacement.expiresAt) : null,row.id);
  if (!existing) rememberKey(db,key,row.id);
  invalidate(db,row.id,now);
  putValue(db,row.id,packed);
  indexRecord(db,row.id,body,encoder,input.embedding);
  const result = summary(after);
  if (after.state === 'active' && (body.offers?.length || body.needs?.length)) {
    result.proposals=reflect(db,policy,now,{limit:1},encoder,row.id).created;
  }
  return result;
}

export function resolve(db, policy, now, input) {
  const row=current(db,policy,now,input);
  const {outcome,source,evidence} = input;
  const transitions = {
    proposed: {accept:'accepted', dismiss:'dismissed'},
    active: {helped:'active', hurt:'dismissed'},
    accepted: {helped:'accepted', hurt:'dismissed', dismiss:'dismissed'},
    pending: {cancel:'cancelled', done:'done'},
    offered: {cancel:'cancelled', done:'done'},
  };
  const next=transitions[row.state]?.[outcome];
  ensure(next && row.source!=='document', 'TRANSITION', 'That outcome is invalid for this record.');
  if (['accept','cancel','dismiss'].includes(outcome)) ensure(source==='user','ORIGIN','This decision belongs to the user.');
  const prior=db.prepare(`SELECT 1 FROM results WHERE id=? AND verdict=? AND evidence=?
      AND revision>coalesce((SELECT max(revision) FROM prior WHERE id=?),0)`).get(row.id,outcome,evidence,row.id);
  ensure(!prior,'DUPLICATE_RESULT','The same result cannot count twice.');
  db.prepare('INSERT INTO results VALUES(?,?,?,?,?,?)').run(row.id,row.revision,outcome,source,evidence,now);
  const change=outcome==='helped' ? 1 : outcome==='hurt' ? -1 : 0;
  const result=db.prepare(`UPDATE memory SET state=?,utility=utility+?,revision=revision+1,changed=?
    WHERE id=? RETURNING *`).get(next,change,now,row.id);
  if (next==='dismissed') invalidate(db,row.id,now);
  return summary(result);
}

export function signal(db, policy, now, {event,facts=[]}) {
  const known=new Set(facts.map(normalize));
  const applicable=eligibility(db,{facts},normalize([event,...facts].join(' ')));
  const pending=db.prepare(visible+`SELECT * FROM visible WHERE level=? AND state='pending' ORDER BY seq`)
    .all(policy.clearance,now,policy.clearance);
  const update = db.prepare(`UPDATE memory SET state='offered', revision=revision+1, changed=?
    WHERE id=? AND state='pending' RETURNING *`);
  const offered=[];
  for (const item of pending) {
    const {when,text,key,payload}=JSON.parse(item.body);
    if (normalize(when.event)!==normalize(event) || !(when.all ?? []).every(v=>known.has(normalize(v)))) continue;
    if (!applicable(item.id)) continue;
    const row=update.get(now,item.id);
    if (row) offered.push({...summary(row),...(text?{text}:{}),...(key?{key}:{}),...(payload?{payload}:{})});
  }
  return {offered, performed:false, note:'Offered is not done. Review outstanding offers with list.'};
}

// Pair explicit complementary roles even when no words from one episode occur in the other.
// Results are derived, scoped, and never used as evidence for another automatic reflection.
export function reflect(db, policy, now, {limit=5}, encoder, focus=null) {
  const available=db.prepare(visible+`
    SELECT a.id aid,b.id bid,r.role,
      (SELECT coalesce(max(revision),0) FROM prior WHERE id=a.id) av,
      (SELECT coalesce(max(revision),0) FROM prior WHERE id=b.id) bv
    FROM roles r JOIN roles s ON s.role=r.role AND s.side='needs'
    JOIN visible a ON a.id=r.owner JOIN visible b ON b.id=s.owner
    WHERE r.side='offers' AND a.id<>b.id AND a.level=? AND b.level=?
      AND a.source NOT IN ('document','reflection') AND b.source NOT IN ('document','reflection')
      AND a.state IN ('active','accepted') AND b.state IN ('active','accepted')
      AND (? IS NULL OR a.id=? OR b.id=?)
    ORDER BY max(a.changed,b.changed) DESC,a.seq DESC,b.seq DESC,r.role`)
    .iterate(policy.clearance,now,policy.clearance,policy.clearance,focus,focus,focus);
  const source=db.prepare('SELECT body FROM memory WHERE id=?');
  const created=[];
  for (const {aid,bid,role,av,bv} of available) {
    if (created.length >= limit) break;
    // Feedback can advance a record revision without changing its meaning.
    // Only a replacement of the source material should allow a new pairing.
    const key=fingerprint(db,'pair',aid,av,bid,bv,role);
    if (owner(db,key)) continue;
    const a=JSON.parse(source.get(aid).body), b=JSON.parse(source.get(bid).body);
    const quote=record=>{
      const value=record.text??record.key??record.payload.schema;
      const clean=value.replace(/[。．.]+$/u,'').replaceAll('「','『').replaceAll('」','』');
      return [...clean].length>400?[...clean].slice(0,399).join('')+'…':clean;
    };
    const text=`能不能把「${quote(a)}」當作${role}，接上「${quote(b)}」？`;
    if (owner(db,bodyKey(db,policy.clearance,{text}))) continue;
    const input={
      kind:'meaning',source:'reflection',text,bridge:{role,offer:aid,need:bid},
      cues:[...new Set([...(b.cues||[]),role,...(a.cues||[])])].slice(0,12),basedOn:[aid,bid],
    };
    const result=store(db,policy,now,input,encoder,key);
    if (!result.duplicate) created.push(result.id);
  }
  return {created};
}
