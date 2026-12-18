import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, code } from './fixture.mjs';
import { handleHook, boundMemory, promptPolicy } from '../plugins/afterward/lib/codex.mjs';
import { protocol } from '../plugins/afterward/lib/stdio.mjs';

const cli=fileURLToPath(new URL('../plugins/afterward/bin/afterward.mjs',import.meta.url));
const req=(id,method,params={})=>({jsonrpc:'2.0',id,method,params});
const modern={
  'io.modelcontextprotocol/protocolVersion':'2026-07-28',
  'io.modelcontextprotocol/clientInfo':{name:'afterward-tests',version:'1.0.0'},
  'io.modelcontextprotocol/clientCapabilities':{},
};
const client={protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'client',version:'1.0'}};
const invoke=(id,name,args={},meta=modern)=>req(id,'tools/call',{name:'afterward_'+name,arguments:args,_meta:meta});

function command(f,args,input='',fail=false) {
  const r=spawnSync(process.execPath,[cli,...args],{cwd:f.workspace,
    env:{...process.env,AFTERWARD_EMBEDDING:'off',AFTERWARD_HOME:f.home,AFTERWARD_PROFILE:'isolated',AFTERWARD_MODE:'normal',
      AFTERWARD_WORKSPACE:f.workspace,AFTERWARD_AUDIENCE:'project'},encoding:'utf8',windowsHide:true,input});
  assert.equal(r.status,fail?1:0,r.stderr);
  if (fail) return JSON.parse(r.stderr.split('\n').find(x=>x.startsWith('{')));
  return r.stdout;
}
function stdio(f,frames) {
  const input=frames.map(x=>typeof x==='string'?x:JSON.stringify(x)).join('\n')+'\n';
  return command(f,['mcp','--workspace',f.workspace],input).trim().split('\n').map(x=>JSON.parse(x));
}

test('real stdio honors legacy initialization, fields, tool validation, and CLI persistence',t=>{
  const f=fixture(t);
  const a=stdio(f,[req(1,'tools/list'),req(2,'initialize',client),req(3,'ping'),
    {jsonrpc:'2.0',method:'notifications/initialized'},req(4,'tools/list'),
    invoke(5,'observe',{kind:'procedure',source:'user',text:'交付前用全新環境驗證匯出成品。',cues:['匯出流程']},{}),
    invoke(6,'list',{home:'external'},{}),invoke(7,'forget',{},{}),req(8,'no/method')]);
  assert.deepEqual(a.map(x=>x.id),[1,2,3,4,5,6,7,8]);
  assert.equal(a[0].error.code,-32600);
  assert.equal(a[1].result.protocolVersion,'2025-11-25');
  assert.equal(a[3].result.tools.length,10);
  assert(a[3].result.tools.every(x=>x.inputSchema.additionalProperties===false));
  assert.equal(a[4].result.isError,false);
  assert.equal(a[5].result.isError,true);
  assert.equal(a[5].result.structuredContent.error.code,'INVALID');
  assert.equal(a[6].error.code,-32602);
  assert.equal(a[7].error.code,-32601);
  const id=a[4].result.structuredContent.id;
  const b=JSON.parse(command(f,['prepare','匯出流程','--json']));
  assert.equal(b.cards[0].id,id);
  assert.equal(b.cards[0].usage,'apply');
  assert.equal(JSON.parse(command(f,['prepare','匯出流程','--for','public'])).decision,'ignore');
  const cfg=JSON.parse(command(f,['config']));
  assert.equal(cfg.mcpServers.afterward.command,process.execPath);
  const r=JSON.parse(command(f,['forget',id]));
  assert.equal(r.count,1);
  assert.equal(JSON.parse(command(f,['forget',id,'--confirm',r.confirm])).removed,1);
  const after=stdio(f,[invoke(1,'list')])[0];
  assert.deepEqual(after.result.structuredContent.records,[]);
});

test('stdio accepts speech-free binary and feature vectors, returns compact references and audited fetch',t=>{
  const f=fixture(t);
  const value=Buffer.from([0,0,244,255,0,43]).toString('base64');
  const key='dsp/window',embedding={space:'timbre.v1',values:[0,0.2,1]};
  const payload={schema:'pcm8.v1',format:'bytes',value};
  const replies=stdio(f,[invoke(1,'observe',{kind:'episode',source:'tool',key,payload,embedding}),
    invoke(2,'prepare',{embedding,view:'refs'}),invoke(3,'fetch',{key}),invoke(4,'list'),invoke(5,'inventory')]);
  const [write,search,fetch,list]=replies.slice(0,4).map(r=>r.result.structuredContent);
  assert.equal(search.cards[0].id,write.id);
  assert.equal(fetch.payload.value,value);
  assert.equal(list.records[0].payload.bytes,6);
  assert(!JSON.stringify([write,search,list]).includes(value));
  assert.equal(replies[4].error.code,-32602);
  assert.equal(JSON.parse(command(f,['fetch','--key',key])).payload.value,value);
});

test('modern metadata on every call, discovery, input framing, errors and no handshake side effects',t=>{
  const f=fixture(t);
  const input=['{bad json','x'.repeat(1024*1024+4),req('d','server/discover',{_meta:modern}),
    invoke('x','list',{}, {...modern,'io.modelcontextprotocol/protocolVersion':'2099-04-01'}),
    invoke('m','status'),req('a','tools/list'),req('b','tools/list',{_meta:modern}),req('q','server/discover')];
  const a=stdio(f,input);
  assert.equal(a[0].error.code,-32700);
  assert.equal(a[1].error.code,-32600);
  assert.equal(a[2].result.resultType,'complete');
  assert(a[2].result.supportedVersions.includes('2026-07-28'));
  assert.equal(a[2].result._meta['io.modelcontextprotocol/serverInfo'].name,'afterward');
  assert.equal(a[3].error.code,-32022);
  assert.equal(a[4].result.structuredContent.persisted,false);
  assert.equal(a[5].error.code,-32600);
  assert.equal(a[6].result.tools.length,10);
  for (const item of a.filter(x=>x.result?.supportedVersions || x.result?.tools)) {
    assert.equal(item.result.ttlMs,0);
    assert.equal(item.result.cacheScope,'private');
  }
  assert.equal(a[7].error.code,-32602);
});

test('privacy controls are applied before recall; no stored text or user prompt in hook output or binding',t=>{
  const f=fixture(t);
  const env={AFTERWARD_HOME:f.home};
  const common={session_id:'thread-1',cwd:f.workspace};
  const now=Date.now();
  const prompt=text=>handleHook({...common,hook_event_name:'UserPromptSubmit',turn_id:'t1',prompt:text},env,now);
  const active={threadId:'thread-1','x-codex-turn-metadata':{thread_id:'thread-1',turn_id:'t1'}};
  const m=()=>boundMemory(active,env,now);
  assert.throws(m,code('UNBOUND'));
  assert.throws(()=>boundMemory({},env,now),code('UNBOUND'));
  handleHook({...common,hook_event_name:'SessionStart',source:'startup'},env,now);
  assert.throws(m,code('UNBOUND'));
  prompt('start');
  m().run('observe',{source:'user',kind:'meaning',text:'OnlyInTheRecord',cues:['sharedcue']});
  const alert=prompt('sharedcue OnlyInPrompt');
  assert.equal(alert.hookSpecificOutput.hookEventName,'UserPromptSubmit');
  assert.doesNotMatch(JSON.stringify(alert),/OnlyInTheRecord|OnlyInPrompt/);
  const root=join(f.home,'threads');
  const paths=readdirSync(root,{recursive:true}).filter(x=>x.endsWith('.json'));
  assert.equal(paths.length,1);
  assert.doesNotMatch(readFileSync(join(root,paths[0]),'utf8'),/OnlyInTheRecord|OnlyInPrompt|thread-1/);
  assert.throws(()=>boundMemory({threadId:'thread-2'},env,now),code('UNBOUND'));
  assert.throws(()=>boundMemory({threadId:'thread-1',turnId:'stale'},env,now),code('UNBOUND'));
  assert.throws(()=>boundMemory(active,env,now+6*3600000),code('UNBOUND'));
  for (const phrase of ['[[afterward:off]]','這次別用記憶','ignore my saved memory']) {
    assert.deepEqual(prompt(phrase+' sharedcue'),{});
    assert.deepEqual(m().run('prepare',{query:'sharedcue'}).cards,[]);
    handleHook({...common,hook_event_name:'SessionStart',source:'compact'},env,now);
    assert.throws(()=>m().run('list'),code('PRIVACY'));
  }
  prompt('[[afterward:incognito]]');
  assert.throws(()=>m().run('observe',{source:'user',kind:'fact',text:'do not store'}),code('PRIVACY'));
  assert.equal(m().run('list').records.length,1);
  prompt('[[afterward:public]]');
  assert.deepEqual(m().run('list').records,[]);
  prompt('normal');
  assert.equal(m().run('list').records.length,1);
  assert.throws(()=>boundMemory(active,{...env,AFTERWARD_MODE:'off'},now).run('list'),code('PRIVACY'));
  assert.equal(boundMemory(active,{...env,AFTERWARD_AUDIENCE:'public'},now).run('list').records.length,0);
  handleHook({...common,hook_event_name:'SessionStart',source:'resume'},env,now);
  assert.throws(m,code('UNBOUND'));
  assert.equal(promptPolicy('[[afterward:public]]',{mode:'off'}).mode,'off');
});

test('a new explicit memory request needs no database; a reminder mention is a prompt to verify, never evidence',t=>{
  const f=fixture(t);
  const env={AFTERWARD_HOME:f.home};
  const hook=prompt=>handleHook({session_id:'demo',hook_event_name:'UserPromptSubmit',turn_id:'first',cwd:f.workspace,prompt},env);
  const request=hook('請記住只有提示才有的原話');
  assert.match(request.hookSpecificOutput.additionalContext,/afterward_observe/u);
  assert(!JSON.stringify(request).includes('只有提示才有的原話'));
  assert.equal(f.run('status').persisted,false);
  assert.deepEqual(hook('[[afterward:incognito]] please remember this'),{});
  const r=f.record('不要把這句塞進提示',{kind:'intention',when:{event:'素材更新',all:['人聲']}});
  const cue=hook('素材更新還沒發生');
  assert.match(cue.hookSpecificOutput.additionalContext,/afterward_signal/u);
  assert(!JSON.stringify(cue).includes('素材更新'));
  assert(!JSON.stringify(cue).includes('不要把這句'));
  assert.equal(f.run('list').records[0].state,'pending');
  const found=f.run('prepare',{kind:'intention',query:'等素材更新'});
  assert.equal(found.cards[0].usage,'verify');
  assert.equal(found.cards[0].text,undefined);
  assert.deepEqual(found.cards[0].when.all,['人聲']);
  assert.equal(f.run('signal',{event:'素材更新',facts:['人聲']}).offered[0].id,r.id);
  assert.deepEqual(hook('素材更新'),{});
});

test('the Codex transport never trusts a scope in model arguments or exposes a path',t=>{
  const f=fixture(t), env={AFTERWARD_HOME:f.home};
  const dispatch=protocol(meta=>boundMemory(meta,env));
  const r=dispatch(invoke('n','list',{workspace:f.workspace}));
  assert.equal(r.result.structuredContent.error.code,'UNBOUND');
  assert(!JSON.stringify(r).includes(f.workspace));
  const input={session_id:'some-thread',cwd:f.workspace,hook_event_name:'SessionStart'};
  handleHook(input,env);
  const meta={...modern,threadId:input.session_id,'x-codex-turn-metadata':{thread_id:input.session_id,turn_id:'turn-1'}};
  assert.equal(dispatch(invoke(0,'status',{},meta)).result.structuredContent.error.code,'UNBOUND');
  handleHook({...input,hook_event_name:'UserPromptSubmit',prompt:'first task',turn_id:'turn-1'},env);
  assert.equal(dispatch(invoke(1,'status',{},meta)).result.isError,false);
  assert.equal(dispatch(invoke(2,'list',{workspace:'other'},meta)).result.structuredContent.error.code,'INVALID');
  assert.equal(dispatch(invoke(3,'observe',{source:'agent',kind:'fact',text:'a'},meta)).result.structuredContent.state,'proposed');
});

test('a legacy prompt grant cannot cross a Codex upgrade, even with matching metadata',t=>{
  const f=fixture(t), env={AFTERWARD_HOME:f.home};
  const threadId='upgrade', cwd=f.workspace;
  const metadata=turn_id=>({threadId,'x-codex-turn-metadata':{thread_id:threadId,turn_id}});
  const submit=turn_id=>handleHook({session_id:threadId,cwd,hook_event_name:'UserPromptSubmit',turn_id,prompt:'review'},env);
  submit('previous');
  const root=join(f.home,'threads');
  const files=readdirSync(root,{recursive:true}).filter(name=>name.endsWith('.json'));
  assert.equal(files.length,1);
  const path=join(root,files[0]);
  const stored=()=>JSON.parse(readFileSync(path,'utf8'));
  writeFileSync(path,JSON.stringify({...stored(),v:2}));
  assert.throws(()=>boundMemory(metadata('previous'),env),code('UNBOUND'));
  handleHook({session_id:threadId,cwd,hook_event_name:'SessionStart',source:'compact'},env);
  assert.throws(()=>boundMemory(metadata('previous'),env),code('UNBOUND'));
  submit('current');
  assert.notEqual(stored().v,2);
  assert.equal(boundMemory(metadata('current'),env).run('status').available,true);
  assert.throws(()=>boundMemory(metadata('previous'),env),code('UNBOUND'));
});

test('a thread is not a prompt grant before, between or after turns',t=>{
  const f=fixture(t), env={AFTERWARD_HOME:f.home};
  const threadId='same-thread';
  const thread={...modern,threadId};
  const grant=(turn_id,thread_id=threadId)=>({...thread,'x-codex-turn-metadata':{thread_id,turn_id}});
  const dispatch=protocol(meta=>boundMemory(meta,env));
  const call=(meta,op='list',args={})=>dispatch(invoke(1,op,args,meta)).result.structuredContent;
  const input={session_id:threadId,cwd:f.workspace,hook_event_name:'UserPromptSubmit',prompt:'first'};
  handleHook({...input,turn_id:'one'},env);
  const visible=call(grant('one'),'observe',{kind:'fact',text:'local-only',source:'user'});
  assert.equal(call(grant('one')).records[0].id,visible.id);
  assert.throws(()=>handleHook({...input,turn_id:'two',cwd:'relative'},env));
  for (const missing of [thread,{...thread,turnId:'one'},grant('two'),grant(null),grant(''),
    grant('one','other'),{...grant('one'),turnId:'conflict'},{...thread,'x-codex-turn-metadata':'one'}]) {
    assert.equal(call(missing).error.code,'UNBOUND');
    assert.equal(call(missing,'observe',{kind:'fact',text:'no',source:'user'}).error.code,'UNBOUND');
  }
  assert.equal(call(thread,'list',{turnId:'one'}).error.code,'UNBOUND');
  handleHook({...input,turn_id:'two',prompt:'[[afterward:off]]'},env);
  assert.equal(call(grant('one')).error.code,'UNBOUND');
  assert.equal(call(grant('two')).error.code,'PRIVACY');
  assert.equal(call(thread).error.code,'UNBOUND');
  handleHook({...input,turn_id:'three'},env);
  assert.equal(call(grant('three')).records.length,1);
});

test('CLI validates JSON from stdin, rejects bad flags, runs a separate demo without polluting the workspace',t=>{
  const f=fixture(t);
  const content={kind:'intention',source:'user',text:'等確認收齊再提醒',when:{event:'arrived',all:['甲','乙']}};
  const a=JSON.parse(command(f,['observe','--input','-'],JSON.stringify(content)));
  assert.equal(a.state,'pending');
  assert.equal(command(f,['list','--not-valid'],'',true).error.code,'ARGUMENT');
  const report=JSON.parse(command(f,['demo','--json']));
  assert.equal(report.stats.corrected,true);
  assert.deepEqual(report.stats.reminders,[0,1,0]);
  assert.equal(JSON.parse(command(f,['list'])).records.length,1);
  assert.equal(JSON.parse(command(f,['signal','arrived','--facts','甲,乙'])).offered[0].id,a.id);
});
