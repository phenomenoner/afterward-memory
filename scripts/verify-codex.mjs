// The default exercises discovery and the installed components with synthetic input.
// --test-turn also uses trusted test hooks and an offline loopback fixture in an isolated home.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, realpathSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, basename, join, resolve, relative, isAbsolute, delimiter } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { createHash } from 'node:crypto';

const win=process.platform==='win32';
function executable() {
  if (process.env.AFTERWARD_CODEX_BIN) return realpathSync(process.env.AFTERWARD_CODEX_BIN);
  for (const dir of process.env.PATH.split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    const arch=process.arch==='arm64'?'aarch64':'x86_64';
    const native=join(dir,'node_modules','@openai','codex','node_modules','@openai','codex-win32-'+process.arch,
      'vendor',arch+'-pc-windows-msvc','bin','codex.exe');
    for (const f of win?[join(dir,'codex.exe'),native]:[join(dir,'codex')]) if(existsSync(f)) return realpathSync(f);
  }
  throw new Error('Supply the absolute path of Codex CLI in AFTERWARD_CODEX_BIN.');
}

const exe=executable();
const base=fileURLToPath(new URL('../',import.meta.url));
const fixture=process.argv.includes('--test-turn');
const root=realpathSync(process.argv.slice(2).find(arg=>arg!=='--test-turn') || base);
const parent=realpathSync(tmpdir());
const dir=mkdtempSync(join(parent,'afterward-host-'));
const home=join(dir,'test home');
const data=join(dir,'test DB');
const first=join(dir,'一號 project');
const other=join(dir,'project B');
for (const p of [first,other,home,data]) mkdirSync(p);
const env={};
for (const k of ['PATH','SystemRoot','WINDIR','PATHEXT','SYSTEMDRIVE','PROGRAMFILES','PROGRAMFILES(X86)',
  'ComSpec','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS','LANG']) if (process.env[k]) env[k]=process.env[k];
Object.assign(env,{CODEX_HOME:home,USERPROFILE:dir,HOME:dir,LOCALAPPDATA:join(dir,'local'),
  APPDATA:join(dir,'roam'),TEMP:dir,TMP:dir,TMPDIR:dir,AFTERWARD_HOME:data});
const settings={env,cwd:first,encoding:'utf8',windowsHide:true,stdio:['pipe','pipe','pipe']};
const cli=(...args)=>execFileSync(exe,args,settings).trim();
const inside=child=>{
  const rel=relative(dir,realpathSync(child));
  return rel && !rel.startsWith('..') && !isAbsolute(rel);
};

function sameTree(src,dst) {
  const paths=readdirSync(src,{recursive:true,withFileTypes:true}).filter(x=>x.isFile())
    .map(x=>relative(src,join(x.parentPath,x.name))).sort();
  const inventory=readdirSync(dst,{recursive:true,withFileTypes:true});
  assert(!inventory.some(x=>x.isSymbolicLink()),'Unexpected link in installed plugin.');
  assert.deepEqual(inventory.filter(x=>x.isFile()).map(x=>relative(dst,join(x.parentPath,x.name))).sort(),paths);
  const hash=createHash('sha256');
  for (const name of paths) {
    const expected=readFileSync(join(src,name));
    assert.deepEqual(readFileSync(join(dst,name)),expected,name);
    hash.update(name.replaceAll('\\','/')).update('\0').update(expected).update('\0');
  }
  return {files:paths.length,sha256:hash.digest('hex')};
}
async function verify() {
  console.log('CLI',cli('--version'));
  cli('plugin','marketplace','add',root);
  const installed=JSON.parse(cli('plugin','add','afterward@afterward-local','--json'));
  assert(inside(installed.installedPath));
  const plugin=installed.installedPath;
  console.log('installed',installed.pluginId,installed.version,sameTree(join(root,'plugins','afterward'),plugin));
  if(fixture) sameTree(join(base,'plugins','afterward'),plugin);
  const provider=fixture?await (await import('./local-turns.mjs')).fixtureProvider():null;
  const app=spawn(exe,['app-server',...(provider?.flags??[])],settings);
  let next=0, err='';
  const inflight=new Map();
  const startup=new Map();
  app.stderr.on('data',chunk=>{err=(err+chunk).slice(-2600)});
  const request=(method,params={},notification=false)=>new Promise((resolveRequest,reject)=>{
    const msg={jsonrpc:'2.0',method,params};
    if (!notification) {
      msg.id=++next;
      inflight.set(msg.id,{resolveRequest,reject});
    }
    app.stdin.write(JSON.stringify(msg)+'\n');
    if (notification) resolveRequest();
  });
  const lines=createInterface({input:app.stdout});
  lines.on('line',line=>{
    const msg=JSON.parse(line);
    if (msg.params?.name==='afterward' && msg.params?.status) {
      startup.set(msg.params.threadId,{status:msg.params.status,error:msg.params.error,reason:msg.params.failureReason});
    }
    if(msg.method && msg.id===undefined) provider?.notify(msg);
    if (msg.method && msg.id!==undefined) {
      app.stdin.write(JSON.stringify({jsonrpc:'2.0',id:msg.id,error:{code:-32601,message:'No client capabilities'}})+'\n');
      return;
    }
    const promise=inflight.get(msg.id);
    if (!promise) return;
    inflight.delete(msg.id);
    if (msg.error) promise.reject(new Error(JSON.stringify(msg.error)));
    else promise.resolveRequest(msg.result);
  });
  app.once('exit',()=>{for (const p of inflight.values()) p.reject(new Error('Codex exited. '+err));inflight.clear()});
  try {
    await request('initialize',{clientInfo:{name:'afterward_check',version:'1.0.0'},capabilities:{experimentalApi:true}});
    await request('initialized',{},true);
    const all=await request('plugin/installed',{cwds:[first]});
    const found=all.marketplaces.flatMap(m=>m.plugins).find(p=>p.id===installed.pluginId);
    assert(found?.enabled && found.installed);
    const skills=await request('skills/list',{cwds:[first],forceReload:true});
    const skill=skills.data.flatMap(d=>d.skills).find(s=>s.pluginId===installed.pluginId);
    assert(skill?.enabled,JSON.stringify(skills.data.map(d=>d.errors)));
    console.log('skill',skill.name,'enabled',skill.enabled);
    const hooks=await request('hooks/list',{cwds:[first]});
    const declared=hooks.data.flatMap(d=>d.hooks).filter(h=>h.pluginId===installed.pluginId);
    console.log('hook registration',declared.map(h=>[h.eventName,h.trustStatus]));
    assert.equal(declared.length,2,JSON.stringify(hooks.data.map(d=>d.errors)));
    const start=async cwd=>(await request('thread/start',{cwd,ephemeral:true,approvalPolicy:'never',sandbox:'read-only'})).thread.id;
    const t1=await start(first);
    const inspect=async()=>{
      const info=await request('mcpServerStatus/list',{threadId:t1,serverName:'afterward',detail:'full'});
      const entry=info.data.find(s=>s.name==='afterward');
      assert(entry,JSON.stringify(info.data.map(e=>e.name))+' '+err.slice(-300));
      if(!Object.keys(entry.tools).length)
        console.log('Startup',JSON.stringify({state:entry.runtimeStatus,error:entry.toolsError,
          event:startup.get(t1),info:entry.serverInfo,notes:err.slice(-320)}).slice(0,970));
      return entry;
    };
    let server=await inspect();
    // Some hosts return inventory before the thread has bound its deferred MCP client.
    // A real read-only call forces the host to settle startup; the hook has not run yet.
    if (!Object.keys(server.tools).length && ['notStarted','starting','connected'].includes(server.runtimeStatus)) {
      const probe=await request('mcpServer/tool/call',{threadId:t1,server:'afterward',tool:'afterward_status',arguments:{}});
      assert.equal((probe.structuredContent??JSON.parse(probe.content[0].text))?.error?.code,'UNBOUND');
      server=await inspect();
    }
    console.log('tools',Object.keys(server.tools).length);
    assert(Object.keys(server.tools).includes('afterward_prepare'));
    assert(Object.keys(server.tools).includes('afterward_fetch'));
    assert(!Object.keys(server.tools).includes('afterward_inventory'));
    const direct=async (threadId,op,args={},expectedCode='UNBOUND')=>{
      const r=await request('mcpServer/tool/call',{threadId,server:'afterward',tool:'afterward_'+op,arguments:args});
      const x=r.structuredContent??JSON.parse(r.content[0].text);
      if (expectedCode) assert.equal(x.error?.code,expectedCode);
      else assert(!r.isError,JSON.stringify(x));
      return x;
    };
    await direct(t1,'status');
    const {protocol}=await import(pathToFileURL(join(plugin,'lib','stdio.mjs')));
    const {boundMemory}=await import(pathToFileURL(join(plugin,'lib','codex.mjs')));
    const dispatch=protocol(meta=>boundMemory(meta,env));
    const turns=new Map();
    let syntheticTurn=0;
    // Simulate the reserved envelope at the installed component boundary only.
    // Real app-server calls never accept this envelope from a client here.
    const call=async(threadId,op,args={},expectedCode=null)=>{
      const _meta={threadId,'x-codex-turn-metadata':{thread_id:threadId,turn_id:turns.get(threadId)},
        'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientCapabilities':{}};
      const r=dispatch({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'afterward_'+op,arguments:args,_meta}});
      const x=r.result.structuredContent;
      if(expectedCode)assert.equal(x.error?.code,expectedCode);
      else assert(!r.result.isError,JSON.stringify(x));
      return x;
    };
    const pluginData=join(home,'plugins','data','afterward-afterward-local');
    mkdirSync(pluginData,{recursive:true});
    assert(inside(pluginData));
    const {hooks:defs}=JSON.parse(readFileSync(join(plugin,'hooks','hooks.json'),'utf8'));
    function hook(thread,cwd,prompt) {
      const key=prompt===undefined?'SessionStart':'UserPromptSubmit';
      const hook=defs[key][0].hooks[0];
      const turn_id='component-'+String(++syntheticTurn);
      if(prompt)turns.set(thread,turn_id);
      const payload={hook_event_name:key,session_id:thread,cwd,...(prompt?{turn_id,prompt}:{source:'startup'})};
      const envHook={...env,PLUGIN_ROOT:plugin,PLUGIN_DATA:pluginData};
      const opts={...settings,cwd,env:envHook,input:JSON.stringify(payload)};
      const output=win?execFileSync(env.ComSpec||'cmd.exe',['/d','/s','/c',hook.commandWindows??hook.command],{...opts,windowsVerbatimArguments:true})
        :execFileSync('/bin/sh',['-c',hook.command],opts);
      return JSON.parse(output);
    }

    hook(t1,first);
    hook(t1,first,'記得下次離線交付要先試開檔案');
    const userClaim='在看不到原始素材的電腦上試開一次。';
    const write=await call(t1,'observe',{text:userClaim,source:'user',kind:'procedure',cues:['離線交付']});
    assert.equal(write.duplicate,false);
    const key='cursor/frame';
    const payload={format:'bytes',schema:'frame.v1',value:'AAEC/w=='};
    const embedding={space:'test.v1',values:[0,1,0]};
    const raw=await call(t1,'observe',{kind:'episode',source:'tool',key,payload,embedding});
    const query='這次離線交付前要確認什麼？';
    const t2=await start(first);
    hook(t2,first);
    const hint=hook(t2,first,query);
    assert(hint.hookSpecificOutput?.additionalContext);
    assert(!JSON.stringify(hint).includes(userClaim));
    const second=await call(t2,'prepare',{query});
    assert.equal(second.cards[0].id,write.id);
    assert.equal(second.cards[0].text,userClaim);
    const ref=(await call(t2,'prepare',{embedding,view:'refs'})).cards[0];
    assert.equal(ref.id,raw.id);
    assert.equal(ref.payload,undefined);
    assert.equal((await call(t2,'fetch',{id:ref.id,revision:ref.revision})).payload.value,payload.value);
    const t3=await start(other);
    hook(t3,other);
    hook(t3,other,query);
    assert.equal((await call(t3,'prepare',{query})).cards.length,0);
    await call(t3,'fetch',{key},'NOT_FOUND');
    hook(t2,first,'[[afterward:off]] '+query);
    assert.equal((await call(t2,'prepare',{query})).cards.length,0);
    await call(t2,'list',{},'PRIVACY');
    assert.equal((await call(t1,'prepare',{query})).cards[0].id,write.id);
    hook(t2,first,'[[afterward:incognito]] '+query);
    await call(t2,'observe',{text:'scratch',source:'user',kind:'fact'},'PRIVACY');
    hook(t2,first,'[[afterward:public]] '+query);
    assert.equal((await call(t2,'prepare',{query})).cards.length,0);
    const cli=JSON.parse(execFileSync(process.execPath,[join(plugin,'bin','afterward.mjs'),'list','--json'],settings));
    assert(cli.records.some(r=>r.id===write.id));
    assert(cli.records.some(r=>r.id===raw.id && !r.payload.value));
    console.log('PASS binary state / embedding / reference / scoped fetch');
    await direct(t1,'list');
    console.log('PASS discovery / 3 ephemeral threads / 2 workspaces / synthetic prompt envelopes / direct access denied / CLI readback');
    await provider?.verify({request,direct,first,other,plugin,declared,home,query,write,inside,t1});
  } finally {
    const done=once(app,'exit');
    app.stdin.end();
    if (app.exitCode===null) {
      const timer=setTimeout(()=>app.kill(),8000);
      try {await done;}finally {clearTimeout(timer);}
    }
    lines.close();
    await provider?.close();
  }
}

try {await verify();} finally {
  if (process.env.AFTERWARD_KEEP_TEST_OUTPUT!=='1') {
    const target=realpathSync(dir);
    assert.equal(dirname(target),parent);
    assert(basename(target).startsWith('afterward-host-'));
    rmSync(target,{recursive:true,maxRetries:3});
  }
}
