import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { fixture, correction, outcome, code } from './fixture.mjs';
import { scopeOf } from '../plugins/afterward/lib/runtime.mjs';
import { handleHook, boundMemory } from '../plugins/afterward/lib/codex.mjs';

const iso=day=>'2026-'+day+'T00:00:00.000Z';
const practice={applies:'Editing a recording',action:'Check the origin of a pause',except:'Generated padding can be removed'};
const first={stage:'first',choice:'cut',reason:'The last word ends here.',check:'What produced the silence?'};
const open=(f,participant,options={})=>f.run('perspective',{subject:'Call',participant,...options});
const deliver=(f,p,expected,r,fields={})=>f.run('deliver',{perspective:p.id,expected,id:r.id,revision:r.revision,share:'history',via:'handoff',...fields});
const view=(f,p,asOf)=>f.run('replay',{perspective:p.id,...(asOf?{asOf}:{})});
const bound=(f,p,more={})=>f.fresh({perspective:p.id,...more});
const erase=(f,id)=>f.run('forget',{id,confirm:f.run('forget',{id}).confirm});

test('the same sound supports opposite outcomes, retaining the first choice and separate clocks',t=>{
  for(const [answer,choice] of [['They waited for each other','keep'],['Exporter generated the silence','cut']]) {
    let when=iso('03-10');
    const f=fixture(t,{clock:()=>Date.parse(when)});
    const audio=f.record('Hang up. Three seconds.',{source:'tool'});
    when=iso('04-01');
    const a=open(f,'A',{exposure:'fresh'}), b=open(f,'B');
    const listener=bound(f,a);
    const raw=deliver(f,a,1,audio,{share:'material',via:'tool'});
    assert.throws(()=>deliver(f,a,2,audio),code('SEALED'));
    const original=listener.run('judge',{...first,expected:2,uses:[raw.id]});
    assert.throws(()=>listener.run('judge',{...first,expected:3}),code('STAGE'));
    assert.throws(()=>listener.run('judge',{...first,stage:'later',expected:3,uses:[raw.id]}),code('BASIS'));
    assert.throws(()=>bound(f,b).run('judge',{...first,expected:1,uses:[raw.id]}),code('BASIS'));
    bound(f,b).run('judge',{...first,expected:1});
    when=iso('06-01');
    const additional=f.record(answer,{happenedAt:iso('03-10')});
    assert(!JSON.stringify(listener.run('replay')).includes(answer));
    when=iso('06-10');
    const reveal=deliver(f,a,3,additional);
    const receipt=listener.run('replay').steps.at(-1);
    assert.deepEqual([receipt.happenedAt,receipt.recordedAt,receipt.deliveredAt],[iso('03-10'),iso('06-01'),when]);
    assert.equal(receipt.text,answer);
    assert(!('sourceId' in receipt));
    assert.throws(()=>listener.run('judge',{...first,stage:'later',expected:3,uses:[reveal.id]}),code('CONFLICT'));
    listener.run('judge',{expected:4,stage:'later',choice,reason:receipt.text,uses:[reveal.id],
      interpretation:'The origin matters more than the duration.'});
    when=iso('07-12');
    deliver(f,b,2,additional);
    const april=view(f,a,iso('04-30'));
    assert.equal(april.steps.length,2);
    assert.equal(april.steps.at(-1).id,original.id);
    assert(!('revision' in april));
    assert(!JSON.stringify(april).includes(answer));
    assert(!JSON.stringify(view(f,b,iso('06-30'))).includes(answer));
    assert.equal(view(f,b).steps.at(-1).text,answer);
    const latest=view(f,a,iso('06-30')).steps.at(-1);
    assert.equal(latest.initial,original.id);
    assert.equal(latest.choice,choice);
    assert.equal(latest.reason,answer);
    assert.throws(()=>view(f,a,iso('03-31')),code('NOT_FOUND'));
    assert.throws(()=>view(f,a,iso('12-31')),code('FUTURE'));
    assert.equal(view(f,b).exposure,'unknown');
    assert.equal(view(f,open(f,'Late',{exposure:'reconstruction'})).initial,'unrecorded');
  }
});

test('a host boundary covers value, search, audit, tools, hints and unrelated writes',t=>{
  const f=fixture(t);
  const secret=f.record('The old cut won',{key:'prior',payload:{schema:'old.v1',format:'json',value:{winner:42}},
    embedding:{space:'hidden',values:[1,0]},offers:['title']});
  const p=open(f,'one'), q=open(f,'two');
  const v=bound(f,p);
  const target={id:secret.id};
  for(const [op,input] of Object.entries({history:target,fetch:{key:'prior'},explain:target,list:{},inventory:{},doctor:{},
    perspectives:{},reflect:{},forget:target,resolve:outcome(secret,'helped'),revise:correction(secret,'other'),
    signal:{event:'test'},replay:{perspective:q.id},judge:{perspective:q.id,expected:1,...first},
    observe:{kind:'fact',source:'user',text:'other'},compare:{perspectives:[p.id,q.id]},
    deliver:{id:secret.id,revision:1,perspective:p.id,expected:1,share:'material',via:'tool'},
    perspective:{subject:'x',participant:'y'}})) assert.throws(()=>v.run(op,input),code('RESTRICTED'),op);
  assert.throws(()=>v.fetch({id:secret.id,revision:1}),code('RESTRICTED'));
  assert.deepEqual(v.run('prepare',{query:'cut',needs:['title'],embedding:{space:'hidden',values:[1,0]}}).cards,[]);
  assert.equal(v.run('replay').steps.length,0);
  assert(!('counts' in v.run('status')));
  assert(!JSON.stringify(v.run('replay')).includes('winner'));
  assert.throws(()=>f.fresh({perspective:''}),code('POLICY'));
  assert.throws(()=>bound(f,p,{profile:'other'}).run('replay'),code('NOT_FOUND'));
  assert.throws(()=>bound(f,p,{mode:'incognito'}).run('judge',{...first,expected:1}),code('PRIVACY'));
  for(const mode of ['off','withhold']) {
    assert.throws(()=>bound(f,p,{mode}).run('replay'),code('PRIVACY'));
    assert.equal(bound(f,p,{mode}).run('status').available,false);
  }
  assert.throws(()=>bound(f,p,{audience:'public'}).run('replay'),code('NOT_FOUND'));
  assert.throws(()=>bound(f,p).run('replay',{audience:'private'}),code('AUDIENCE'));
  assert.deepEqual(f.run('perspectives').perspectives.map(p=>p.participant),['two','one']);
  assert.equal(f.run('perspectives',{audience:'public'}).perspectives.length,0);
  assert.equal(f.run('list').records.length,1);
  assert.deepEqual(f.run('status').counts,{active:1});
  assert.equal(f.run('inventory').records.length,0);
  for(const op of ['history','explain']) assert.throws(()=>f.run(op,{id:p.id}),code('NOT_FOUND'));
  assert.throws(()=>f.run('revise',correction(p,'rewrite')),code('NOT_FOUND'));
  assert.throws(()=>f.record('derive',{basedOn:[p.id]}),code('BASIS'));
  assert.equal(f.run('doctor').indexAligned,true);
});

test('hand over a method without an answer, including its limits and no inferred identity',t=>{
  const f=fixture(t);
  const source=f.record('Private family story',{key:'hidden',reference:'do not show',cues:['private title']});
  const a=open(f,'director',{opening:'full',exposure:'exposed'});
  const evidence=deliver(f,a,1,source);
  const judgment=bound(f,a).run('judge',{...first,expected:2,uses:[evidence.id]});
  const b=open(f,'successor',{opening:'method',subject:'New project'});
  const handoff={share:'method',method:practice};
  assert.throws(()=>deliver(f,b,1,source,{...handoff,via:'participated'}),code('INPUT'));
  assert.throws(()=>deliver(f,b,1,source,{share:'method',method:{action:'cut'}}),code('INVALID'));
  assert.throws(()=>deliver(f,b,1,source),code('SEALED'));
  assert.throws(()=>deliver(f,b,1,source,{...handoff,revision:22}),code('CONFLICT'));
  const receipt=deliver(f,b,1,{id:judgment.id,revision:1},handoff);
  const result=bound(f,b).run('replay');
  assert.deepEqual(result.steps[0].method,practice);
  assert.equal(result.steps[0].via,'handoff');
  for(const detail of ['director','Private family','hidden','private title','do not show',source.id,judgment.id,'cut','sourceRevision'])
    assert(!JSON.stringify(result).includes(detail),detail);
  assert.equal(view(f,b).steps[0].sourceId,judgment.id);
  assert.throws(()=>deliver(f,b,2,{id:judgment.id,revision:1},handoff),code('DUPLICATE'));
  const initial=bound(f,b).run('judge',{...first,expected:2,uses:[receipt.id]});
  const changed=bound(f,b).run('judge',{...first,stage:'correction',expected:3,choice:'check',reason:'Original had not been checked.'});
  assert.equal(view(f,b).steps.at(-1).previous,initial.id);
  assert.equal(changed.perspectiveRevision,4);
  assert.equal(f.run('forget',{id:source.id}).count,6);
  f.run('revise',correction(source,'No longer correct'));
  assert.equal(view(f,b).coverage,'incomplete');
  assert.deepEqual(view(f,b).steps,[]);
  assert.throws(()=>bound(f,b).run('judge',{...first,expected:4}),code('INCOMPLETE'));
  assert.equal(f.run('inventory').records.length,0);
  assert.equal(erase(f,source.id).removed,6);
  assert.equal(view(f,b).coverage,'incomplete');
  assert.equal(erase(f,a.id).removed,1);
  assert.throws(()=>view(f,a),code('NOT_FOUND'));
  assert(f.run('doctor').integrity);
});

test('compare common roots, declared experience, dissent and a genuinely new observation',t=>{
  const f=fixture(t);
  const shot=f.record('Screenshot',{source:'tool'});
  const note=f.record('Summary',{basedOn:[shot.id]});
  const other=f.record('Other wording',{basedOn:[note.id]});
  const repeat=f.record('Second computer',{source:'tool'});
  const people=['A','B','C'].map(n=>open(f,n,{opening:'full'}));
  const compare=()=>f.run('compare',{perspectives:people.map(p=>p.id)});
  assert.equal(compare().comparison,'incomplete');
  for(const [index,p] of people.entries()) {
    const source=[shot,note,other][index];
    const e=deliver(f,p,1,source,{via:['tool','handoff','inference'][index]});
    bound(f,p).run('judge',{...first,expected:2,uses:[e.id],choice:index===2?'wait':'retry'});
  }
  assert.equal(compare().distinctSources,1);
  assert.deepEqual(compare().roots,[{id:shot.id,source:'tool',participants:['A','B','C']}]);
  assert.equal(compare().comparison,'different-choices');
  assert.equal(compare().positions[2].check,first.check);
  const newEvidence=deliver(f,people[2],3,repeat,{via:'tool'});
  bound(f,people[2]).run('judge',{...first,stage:'later',choice:'retry',expected:4,uses:[newEvidence.id]});
  assert.equal(compare().distinctSources,2);
  assert.equal(compare().comparison,'same-wording');
  assert.throws(()=>f.run('compare',{perspectives:[people[0].id,open(f,'a').id]}),code('PARTICIPANT'));
  assert.throws(()=>f.run('compare',{perspectives:[people[0].id,open(f,'D',{subject:'Other'}).id]}),code('SUBJECT'));
  const preview=f.run('forget',{id:shot.id});
  const next=deliver(f,people[0],3,note,{share:'method',method:practice});
  assert.equal(next.step,3);
  assert.throws(()=>f.run('forget',{id:shot.id,confirm:preview.confirm}),code('STALE_PREVIEW'));
  f.run('resolve',outcome(shot,'hurt'));
  assert.equal(compare().comparison,'incomplete');
  assert.equal(compare().distinctSources,0);
});

test('a corrected judgment retires its handoffs without rewriting the first impression',t=>{
  const f=fixture(t);
  const a=open(f,'one',{opening:'method'}),b=open(f,'two',{opening:'method'}),c=open(f,'three',{opening:'method'});
  const original=bound(f,a).run('judge',{...first,expected:1});
  const source={id:original.id,revision:1};
  const transfer={share:'method',method:practice};
  const e=deliver(f,b,1,source,transfer);
  const used=bound(f,b).run('judge',{...first,expected:2,uses:[e.id]});
  assert.throws(()=>deliver(f,a,2,used,transfer),code('CYCLE'));
  const revised=bound(f,a).run('judge',{...first,stage:'correction',choice:'check',expected:2});
  assert.equal(view(f,b).coverage,'incomplete');
  assert.deepEqual(view(f,b).steps,[]);
  assert.throws(()=>deliver(f,c,1,source,transfer),code('BASIS'));
  assert.throws(()=>deliver(f,c,1,{id:used.id,revision:1},transfer),code('BASIS'));
  assert.deepEqual(view(f,a).steps.map(e=>e.choice),['cut','check']);
  deliver(f,c,1,{id:revised.id,revision:1},transfer);
  assert.equal(view(f,c).steps.length,1);
});

test('handoffs respect purpose and ancestor conditions, including when only a method is shared',t=>{
  const f=fixture(t);
  const parent=f.record('Limited to family',{requires:['family'],excludes:['guest'],avoid:['public event']});
  const r=f.record('Summary',{basedOn:[parent.id]});
  const p=open(f,'viewer',{opening:'method'}),pub=open(f,'guest',{opening:'method',subject:'Public event'});
  const hand={share:'method',method:practice};
  assert.throws(()=>deliver(f,p,1,r,hand),code('CONDITIONS'));
  assert.throws(()=>deliver(f,p,1,r,{...hand,facts:['family','guest']}),code('CONDITIONS'));
  assert.throws(()=>deliver(f,pub,1,r,{...hand,facts:['family']}),code('CONDITIONS'));
  deliver(f,p,1,r,{...hand,facts:['family']});
  assert(!JSON.stringify(bound(f,p).run('replay')).includes('family'));
});

test('scope, expiry and a correction still apply at old cutoffs, without losing an earlier independent choice',t=>{
  let time=iso('04-10');
  const f=fixture(t,{clock:()=>Date.parse(time)});
  const x=open(f,'First');
  const v=bound(f,x);
  v.run('judge',{...first,expected:1});
  const old=f.record('Old answer',{expiresAt:iso('06-10')});
  const derived=f.record('Take your time',{basedOn:[old.id]});
  const unsafe=f.record('Proposed idea',{source:'agent'});
  const privateSource=f.fresh({audience:'private'}).run('observe',{source:'user',kind:'episode',text:'Other audience'});
  for(const source of [unsafe,privateSource]) assert.throws(()=>deliver(f,x,2,source),code('BASIS'));
  assert.throws(()=>deliver(f,x,2,derived,{share:'material'}),code('BASIS'));
  assert.throws(()=>deliver(f,x,2,old,{via:'tool'}),code('ORIGIN'));
  const e=deliver(f,x,2,derived);
  v.run('judge',{...first,stage:'later',expected:3,choice:'keep',uses:[e.id]});
  f.run('resolve',outcome(derived,'helped'));
  assert.equal(view(f,x).steps[1].sourceRevision,1);
  time=iso('06-11');
  const after=v.run('replay',{asOf:iso('04-10')});
  assert.equal(after.steps.length,1);
  assert.equal(after.steps[0].choice,'cut');
  assert.equal(view(f,x).coverage,'incomplete');
  assert(!JSON.stringify(after).includes('Take your time'));
  assert.throws(()=>deliver(f,x,4,old),code('INCOMPLETE'));
  assert.equal(erase(f,x.id).removed,4);
  assert.equal(f.run('doctor').indexAligned,true);
});

for(const route of ['direct','method']) test('hard erasure cannot manufacture agreement at a past cutoff via '+route,t=>{
  let time=iso('04-01');
  const f=fixture(t,{clock:()=>Date.parse(time)});
  const x=open(f,'Listener'),peer=open(f,'Peer');
  const v=bound(f,x);
  v.run('judge',{...first,expected:1});
  bound(f,peer).run('judge',{...first,expected:1});
  const compare=()=>f.run('compare',{perspectives:[x.id,peer.id],asOf:iso('04-03')});
  time=iso('04-02');
  const source=f.record('A detail to erase');
  let receipt;
  if(route==='method') {
    const giver=open(f,'Mentor',{opening:'full'});
    const proof=deliver(f,giver,1,source);
    const decision=bound(f,giver).run('judge',{...first,expected:2,uses:[proof.id]});
    receipt=deliver(f,x,2,decision,{share:'method',method:practice});
  } else receipt=deliver(f,x,2,source);
  v.run('judge',{...first,stage:'later',expected:3,choice:'keep',uses:[receipt.id]});
  time=iso('04-04');
  const later=f.record('Independent follow-up');
  deliver(f,x,4,later);
  assert.equal(compare().comparison,'different-choices');
  erase(f,source.id);
  for(const after of [view(f,x,iso('04-03')),v.run('replay',{asOf:iso('04-03')})]) {
    assert.deepEqual(after.steps.map(s=>s.choice),['cut']);
    assert.equal(after.coverage,'incomplete');
    for(const secret of [source.id,receipt.id,practice.action,'A detail','keep','Independent follow-up'])
      assert(!JSON.stringify(after).includes(secret));
  }
  const result=compare();
  assert.equal(result.comparison,'incomplete');
  assert.equal(result.positions[0].first,'cut');
  assert(!('choice' in result.positions[0]));
  assert.equal(result.positions[1].choice,'cut');
  assert.equal(view(f,x).steps.at(-1).text,'Independent follow-up');
  erase(f,later.id);
  assert.equal(compare().comparison,'incomplete');
});

test('a known contiguous prefix before a later gap is replayable and the view tier controls writes',t=>{
  let time=iso('04-01');
  const f=fixture(t,{clock:()=>Date.parse(time),audience:'public'});
  const a=open(f,'Speaker');
  const wider=bound(f,a,{audience:'project'});
  assert.equal(wider.run('replay').audience,'public');
  assert.throws(()=>wider.run('judge',{...first,expected:1}),code('NOT_FOUND'));
  bound(f,a).run('judge',{...first,expected:1});
  time=iso('04-03');
  deliver(f,a,2,f.record('Later receipt'));
  const last=f.record('Withdrawn later');
  deliver(f,a,3,last);
  erase(f,last.id);
  assert.equal(view(f,a,iso('04-02')).coverage,'surviving-only');
  assert.equal(view(f,a).coverage,'incomplete');
});

test('ordinary work stays on v2, the first perspective opts into sealed rows, only bound hook turns can see the release',t=>{
  const f=fixture(t);
  const original=f.record('Owner material');
  const version=()=>{
    const d=new DatabaseSync(scopeOf(f.options).file,{readOnly:true});
    try {return d.prepare('PRAGMA user_version').get().user_version;}finally{d.close();}
  };
  assert.equal(version(),2);
  assert.equal(f.run('perspectives').perspectives.length,0);
  assert.equal(version(),2);
  const p=open(f,'A',{exposure:'reconstruction'}), q=open(f,'B');
  assert.equal(version(),3);
  const env={AFTERWARD_HOME:f.home,AFTERWARD_EMBEDDING:'off'};
  const sub=(turn_id,prompt)=>handleHook({hook_event_name:'UserPromptSubmit',session_id:'case',cwd:f.workspace,turn_id,prompt},env);
  const memory=turn_id=>boundMemory({threadId:'case','x-codex-turn-metadata':{thread_id:'case',turn_id}},env);
  const hint=sub('one','[[afterward:view='+p.id+']] Owner material');
  assert.match(hint.hookSpecificOutput.additionalContext,/afterward_replay/u);
  assert(!JSON.stringify(hint).includes('Owner material'));
  assert.throws(()=>memory('one').run('fetch',{id:original.id,revision:1}),code('RESTRICTED'));
  handleHook({hook_event_name:'SessionStart',session_id:'case',source:'resume',cwd:f.workspace},env);
  sub('two','Next question');
  assert.equal(memory('two').run('replay').id,p.id);
  assert.throws(()=>memory('one'),code('UNBOUND'));
  memory('two').run('judge',{...first,expected:1});
  assert.equal(view(f,p).initial,'reconstruction');
  sub('three','[[afterward:view='+q.id+']]');
  assert.equal(memory('three').run('status').available,false);
  sub('four','[[afterward:incognito]]');
  assert.equal(memory('four').run('replay').id,p.id);
  assert.throws(()=>memory('four').run('judge',{...first,expected:2}),code('PRIVACY'));
  sub('five','[[afterward:view=typo]]');
  assert.equal(memory('five').run('status').available,false);
  sub('six','[[afterward:incognito]] [[afterward:view='+q.id+']]');
  assert.equal(memory('six').run('status').available,false);
});
