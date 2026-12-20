import { randomUUID } from 'node:crypto';
import { ensure, levels, normalize } from './runtime.mjs';
import { visible, invalidate } from './storage.mjs';
import { eligibility } from './recall.mjs';

const iso = n => new Date(n).toISOString();
const missing = 'Perspective unavailable at this scope or time.';
const limit = 64;

// Reuse the evidence graph, so corrections, expiry and confirmed erasure
// propagate through every downstream release. Sealed rows are never indexed.
function seal(db,level,now,body,parents=[]) {
  const id=randomUUID();
  const result=db.prepare(`INSERT INTO memory
    (id,revision,kind,source,state,level,body,happened,created,changed)
    VALUES (?,1,'perspective','host','sealed',?,?,?,?,?)`)
    .run(id,level,JSON.stringify(body),now,now,now);
  db.prepare("INSERT INTO words(rowid,terms) VALUES (?,'')").run(result.lastInsertRowid);
  const link=db.prepare('INSERT INTO basis(child,parent) VALUES(?,?)');
  for(const parent of new Set(parents)) link.run(id,parent);
  return id;
}

export function openPerspective(db,level,now,{subject,participant,exposure='unknown',opening='material'}) {
  const body={type:'view',subject,participant,exposure,opening};
  const id=seal(db,level,now,body);
  return {id,revision:1,subject,participant,exposure,opening,openedAt:iso(now),audience:levels[level]};
}

const views="kind='perspective' AND json_extract(body,'$.type')='view' AND state='sealed'";
function header(row) {
  const {participant,subject,opening,exposure}=JSON.parse(row.body);
  return {id:row.id,subject,participant,opening,exposure,openedAt:iso(row.created),audience:levels[row.level]};
}
export function perspectives(db,level,{limit=12,offset=0}) {
  return {perspectives:db.prepare(`SELECT * FROM memory WHERE `+views+` AND level<=?
    ORDER BY changed DESC,seq DESC LIMIT ? OFFSET ?`).all(level,limit,offset)
    .map(row=>({...header(row),revision:row.revision}))};
}

function view(db,level,id,at) {
  ensure(id,'INPUT','Specify a perspective or use a bound host.');
  const row=db.prepare(`SELECT * FROM memory WHERE `+views+` AND id=? AND level<=? AND created<=?`).get(id,level,at);
  ensure(row,'NOT_FOUND',missing);
  return row;
}

// A version may advance on positive feedback without changing its text.
// A replacement invalidates the receipt itself. Never project newer metadata.
function steps(db,level,now,id,at) {
  return db.prepare(visible+`SELECT c.id,c.body,c.created, json_extract(s.body,'$.text') AS material
    FROM current c LEFT JOIN visible s ON s.id=json_extract(c.body,'$.sourceId')
    WHERE c.kind='perspective' AND json_extract(c.body,'$.perspective')=? AND c.created<=?
    ORDER BY c.seq`).all(level,now,id,at).map(row=>{
    const {perspective, ...body}=JSON.parse(row.body);
    const item={id:row.id,revision:1,...body};
    if(body.type==='receipt') {
      item.deliveredAt=iso(row.created);
      if(body.share!=='method') {
        ensure(row.material,'CORRUPT','Missing receipt source.');
        item.text=row.material;
      }
    } else item.decidedAt=iso(row.created);
    return item;
  });
}

function append(db,level,now,args,create) {
  const row=view(db,level,args.perspective,now);
  ensure(row.level===level,'NOT_FOUND',missing);
  ensure(row.revision===args.expected,'CONFLICT','Perspective changed. Replay before writing.');
  ensure(now>=row.changed,'CLOCK','Clock precedes the last step.');
  ensure(row.revision<=limit,'LIMIT','Open another perspective for a new decision.');
  const events=steps(db,level,now,row.id,now);
  ensure(events.length===row.revision-1,'INCOMPLETE','Evidence is unavailable. Start another perspective and disclose prior exposure.');
  const {body,parents}=create(header(row),events);
  const step=row.revision;
  const id=seal(db,level,now,{...body,perspective:row.id,step},[row.id,...parents]);
  db.prepare('UPDATE memory SET revision=revision+1,changed=? WHERE id=?').run(now,row.id);
  return {id,revision:1,perspective:row.id,perspectiveRevision:step+1,step,at:iso(now)};
}

export function deliver(db,level,now,args) {
  const {id,revision,via,share,method}=args;
  return append(db,level,now,args,(target,events)=>{
    const before=!events.some(e=>e.type==='judgment');
    ensure(!before || share==='material' || target.opening==='full' ||
      (share==='method' && target.opening==='method'),'SEALED','Record a first judgment before this release.');
    ensure(share==='method' ? method && via==='handoff' : !method,'INPUT','Supply a handoff method only for method releases.');
    const source=db.prepare(visible+'SELECT * FROM current WHERE id=?').get(level,now,id);
    const decision=source?.kind==='perspective' && JSON.parse(source.body).type==='judgment';
    ensure(source && (decision ? share==='method' :
      ['active','accepted'].includes(source.state) && !['document','reflection'].includes(source.source)),
      'BASIS','Use a current established source, or a judgment for a method.');
    ensure(source.revision===revision,'CONFLICT','Check the current source revision.');
    ensure(source.changed<=now && source.happened<=now,'CLOCK','Source is newer than the receipt.');
    ensure(!events.some(e=>e.sourceId===id && e.sourceRevision===revision && e.share===share),
      'DUPLICATE','This version was already delivered in this form.');
    const data=JSON.parse(source.body);
    if(decision) {
      const history=replay(db,level,now,{perspective:data.perspective});
      ensure(history.coverage!=='incomplete' && history.steps.findLast(e=>e.type==='judgment')?.id===id,
        'BASIS','A handoff needs the latest judgment with current evidence.');
      // Handing a practice back to one of its own inputs would make a
      // correction withdraw material needed by the correcting participant.
      const circular=db.prepare(`WITH RECURSIVE origins(id) AS (
        SELECT ? UNION SELECT parent FROM basis JOIN origins ON child=origins.id
      ) SELECT 1 FROM origins WHERE id=?`).get(id,target.id);
      ensure(!circular,'CYCLE','Use a separate perspective to revisit this chain.');
    }
    ensure(eligibility(db,{facts:args.facts},normalize(target.subject))(id),
      'CONDITIONS','Check this use against the original conditions.');
    if(share==='material') {
      ensure(['episode','fact'].includes(source.kind) && ['tool','user'].includes(source.source) &&
        !db.prepare('SELECT 1 FROM basis WHERE child=?').get(id),
        'BASIS','Current material must be a direct event or fact. Supply prior conclusions as history.');
    }
    if(via==='tool') ensure(source.source==='tool','ORIGIN','A tool observation needs a tool source.');
    if(via==='participated') ensure(share==='material','ORIGIN','Reading a handoff is not participation.');
    if(share!=='method') ensure(data.text,'CONTENT','Only attributed text can be delivered. No raw objects or vectors.');
    const receipt={type:'receipt',via,share,sourceId:id,sourceRevision:revision};
    if(method) receipt.method=method;
    else Object.assign(receipt,{source:source.source,happenedAt:iso(source.happened),
      recordedAt:iso(source.created),versionAt:iso(source.changed)});
    return {body:receipt,parents:[id]};
  });
}

export function judge(db,level,now,args) {
  const {stage,choice,reason,check,uses=[],interpretation}=args;
  return append(db,level,now,args,(_,events)=>{
    const first=events.find(e=>e.type==='judgment');
    const previous=events.findLast(e=>e.type==='judgment');
    ensure(first ? stage!=='first' : stage==='first','STAGE','Keep the first judgment. Append changes separately.');
    const receipts=events.filter(e=>e.type==='receipt');
    ensure(uses.every(id=>receipts.some(e=>e.id===id)),'BASIS','Cite only receipts from this perspective.');
    if(stage==='later') ensure(receipts.some(e=>e.step>previous.step && uses.includes(e.id)),
      'BASIS','A later reading needs newly delivered evidence. Use correction for an amendment.');
    if(interpretation) ensure(first && uses.length,'BASIS','Connect later interpretations to receipts.');
    // An omitted citation must not let a participant copy withdrawn text into
    // a surviving decision. Protect all available material, count only uses.
    const body={type:'judgment',stage,choice,reason,check,uses,interpretation,initial:first?.id,previous:previous?.id};
    // Retire handoffs based on the old conclusion before linking its successor.
    // The earlier decision itself remains readable on its original timeline.
    if(previous) invalidate(db,previous.id,now);
    return {body,parents:[...receipts.map(e=>e.id),...(previous?[previous.id]:[])]};
  });
}

export function replay(db,level,now,{perspective,asOf},bound=false) {
  const at=asOf ? Date.parse(asOf) : now;
  ensure(at<=now,'FUTURE','Cannot replay a future horizon.');
  const row=view(db,level,perspective,at);
  const events=steps(db,level,now,row.id,at);
  const meta=header(row);
  // Surviving rows alone cannot establish that nothing was withdrawn before
  // the cutoff. A contiguous prefix ending immediately before the next known
  // step can. Even if the final step was erased, changed dates that last step.
  let count=row.revision-1;
  if(at<row.changed) {
    const next=db.prepare(`SELECT json_extract(body,'$.step') AS step FROM memory
      WHERE kind='perspective' AND json_extract(body,'$.perspective')=? AND created>?
      ORDER BY seq LIMIT 1`).get(row.id,at);
    count=(next?.step ?? count)-1;
  }
  const gaps=events.length!==count || events.some((e,i)=>e.step!==i+1);
  const first=events.find(e=>e.stage==='first');
  const result={...meta,...(asOf ? {asOf:iso(at)} : {revision:row.revision}),
    coverage:gaps?'incomplete':asOf?'surviving-only':'recorded-only',
    initial:!first?'unrecorded':meta.exposure==='reconstruction'?'reconstruction':'recorded',
    steps:events,
    boundary:'Releases are host reports, not proof of reading, adoption or independent experience. Missing history is unknown.'};
  // Method recipients get only the approved practice, not the original event,
  // its stable identifier, the participant who lived it, or its timestamps.
  if(bound) for(const event of events) {
    delete event.sourceId;
    if(event.share==='method') delete event.sourceRevision;
  }
  return result;
}

function roots(db,source) {
  return db.prepare(`WITH RECURSIVE ancestors(id) AS (
    SELECT ? UNION SELECT parent FROM basis JOIN ancestors ON child=ancestors.id
  ) SELECT id,source FROM memory WHERE id IN ancestors AND kind<>'perspective'
    AND NOT EXISTS (SELECT 1 FROM basis WHERE child=memory.id) ORDER BY seq`).all(source);
}

export function compare(db,level,now,{perspectives,asOf}) {
  const cases=perspectives.map(perspective=>replay(db,level,now,{perspective,asOf}));
  const {subject}=cases[0];
  ensure(cases.every(c=>c.subject===subject),'SUBJECT','Compare the same subject.');
  ensure(new Set(cases.map(c=>normalize(c.participant))).size===cases.length,'PARTICIPANT','Choose distinct participants.');
  const sources=new Map();
  const positions=cases.map(c=>{
    const first=c.steps.find(e=>e.stage==='first');
    const last=c.steps.findLast(e=>e.type==='judgment');
    const position={perspective:c.id,participant:c.participant,exposure:c.exposure,
      initial:c.initial,coverage:c.coverage,first:first?.choice};
    if(!last || c.coverage==='incomplete') return position;
    const basis=new Set();
    for(const id of last.uses) {
      const receipt=c.steps.find(e=>e.id===id);
      if(receipt.share==='method') continue;
      for(const {id,source} of roots(db,receipt.sourceId)) {
        if(!sources.has(id)) sources.set(id,{id,source,participants:[]});
        const group=sources.get(id);
        if(!basis.has(id)) group.participants.push(c.participant);
        basis.add(id);
      }
    }
    return {...position,choice:last.choice,reason:last.reason,check:last.check,
      interpretation:last.interpretation,uses:last.uses,roots:[...basis]};
  });
  const choices=new Set(positions.filter(p=>p.choice).map(p=>normalize(p.choice)));
  return {subject,positions,roots:[...sources.values()],distinctSources:sources.size,
    comparison:positions.some(p=>!p.choice)?'incomplete':choices.size>1?'different-choices':'same-wording',
    boundary:'Counts trace cited records to shared origins. Methods are not new observations. Different IDs do not prove independence. No vote or automatic conclusion.'};
}
