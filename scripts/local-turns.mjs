// Optional offline app-server check. Only talks to a synthetic loopback Responses endpoint.
// The installed test plugin and the disposable home are verified by verify-codex.mjs first.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { zstdDecompressSync, gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { readFileSync, realpathSync } from 'node:fs';

export async function fixtureProvider() {
  const observations=[];
  let scenario=null;
  const errors=[];
  const server=createServer(async (req,res)=>{
    try {
      assert(req.socket.remoteAddress==='127.0.0.1');
      if (req.method!=='POST' || req.url!=='/v1/responses') {res.writeHead(404);res.end();return;}
      assert(!req.headers.authorization,'Credentials are not allowed in the fixture.');
      const chunks=[];
      for await (const c of req) chunks.push(c);
      const data=Buffer.concat(chunks);
      const encoding=req.headers['content-encoding'];
      const content=encoding==='zstd'?zstdDecompressSync(data):encoding==='gzip'?gunzipSync(data):data;
      const body=JSON.parse(content);
      assert.equal(body.model,'afterward-fixture');
      assert(scenario && observations.length<19,'Unexpected request or fixture budget exceeded.');
      const input=JSON.stringify(body.input);
      const hint=input.includes('Afterward found a potentially relevant local record');
      const seen=input.includes('在看不到原始素材的電腦上試開一次');
      observations.push({hint,seen,off:input.includes('[[afterward:off]]')});
      const id='resp_local_'+observations.length;
      if(scenario.at>0) {
        const previous=scenario.steps[scenario.at-1];
        const output=body.input.findLast(x=>x.type==='function_call_output' && x.call_id===previous.callId);
        assert(output,'Expected the native tool result for '+previous.op);
        const result=JSON.stringify(output.output).replaceAll('\\"','"');
        assert(result.includes(previous.expect),'Unexpected '+previous.op+' result '+result.slice(-360));
        assert(!result.includes('在看不到原始素材的電腦上試開一次'),'References unexpectedly carried memory text');
      }
      const step=scenario.steps[scenario.at++];
      if (step) {
        const namespace=body.tools.find(t=>t.type==='namespace' && t.name==='mcp__afterward');
        assert(namespace?.tools?.some(t=>t.name==='afterward_'+step.op),'Missing tool '+step.op);
        step.callId='call_'+id;
      }
      const item=step?{
        type:'function_call',id:'fc_'+id,call_id:step.callId,namespace:'mcp__afterward',
        name:'afterward_'+step.op,arguments:JSON.stringify(step.args),status:'completed',
      }:{type:'message',id:'msg_'+id,role:'assistant',status:'completed',
        content:[{type:'output_text',text:'Local fixture complete.',annotations:[]}]};
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
      const emit=(type,fields)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...fields})+'\n\n');
      emit('response.created',{response:{id,status:'in_progress',output:[]}});
      emit('response.output_item.done',{output_index:0,item});
      emit('response.completed',{response:{id,status:'completed',output:[item]}});
      res.end();
    } catch(error) {
      errors.push(error.message);
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/v1';
  const config=[
    'model="afterward-fixture"','model_provider="afterward_fixture"','project_doc_max_bytes=0',
    'model_providers.afterward_fixture={name="Afterward offline fixture",base_url="'+url+'",wire_api="responses",requires_openai_auth=false,request_max_retries=0,stream_max_retries=0,supports_websockets=false}',
  ];
  const events=[];
  const pending=new Map();
  return {
    flags:config.flatMap(s=>['-c',s]),
    notify({method,params}) {
      if(method==='hook/completed' && params.run.status!=='completed')
        console.log('Hook details',params.run.eventName,JSON.stringify(params.run.entries).slice(0,800));
      if (method==='hook/completed') events.push({event:params.run.eventName,status:params.run.status,ms:params.run.durationMs,threadId:params.threadId});
      if (method==='turn/completed') pending.get(params.threadId)?.(params.turn);
    },
    async verify({request,direct,first,other,plugin,declared,home,query,write,inside,t1,view,release}) {
      const start=async cwd=>{
        const thread=await request('thread/start',{ephemeral:true,cwd,model:'afterward-fixture',
          modelProvider:'afterward_fixture',approvalPolicy:'never',sandbox:'read-only'});
        assert.equal(thread.modelProvider,'afterward_fixture');
        return thread.thread.id;
      };
      const turn=async(threadId,prompt,steps,{session=true,trusted=true}={})=>{
        const checkpoint=observations.length;
        const offset=events.length;
        scenario={at:0,steps};
        const {promise,resolve}=Promise.withResolvers();
        pending.set(threadId,resolve);
        const timer=setTimeout(()=>resolve({status:'fixture_timeout'}),150000);
        try {
          const {turn:started}=await request('turn/start',{threadId,input:[{type:'text',text:prompt}]});
          const result=await promise;
          const ran=events.slice(offset).filter(e=>e.threadId===threadId).map(({event,status,ms})=>[event,status,ms]);
          console.log('Local turn',result.status,'tools',steps.map(s=>s.op).join(','),'hooks',JSON.stringify(ran));
          if(errors.length) throw new Error(errors[0]);
          assert.equal(result.status,'completed',JSON.stringify(result.error??{}).slice(0,360));
          assert.equal(result.id,started.id);
          assert.equal(scenario.at,steps.length+1);
          if(trusted) {
            const required=session?['sessionStart','userPromptSubmit']:['userPromptSubmit'];
            for(const event of required) assert(ran.some(([k,v])=>k===event && v==='completed'),event);
          } else assert(!ran.some(([k,v])=>k==='userPromptSubmit' && v==='completed'));
          // A client cannot use the previous grant after the actual model turn.
          await direct(threadId,'list');
          return observations[checkpoint];
        } finally { clearTimeout(timer);pending.delete(threadId);scenario=null; }
      };
      // A previous synthetic grant exists for this thread. With the next hook
      // still untrusted, a genuine in-turn request must not inherit that grant.
      await turn(t1,'Check binding.',[{op:'list',args:{},expect:'UNBOUND'}],{trusted:false});
      // Trust is scoped to these two exact definitions inside a brand new test CODEX_HOME.
      assert(inside(home) && inside(plugin) && home===realpathSync(home));
      assert.equal(declared.length,2);
      const hooks=JSON.parse(readFileSync(join(plugin,'hooks','hooks.json'),'utf8')).hooks;
      assert.deepEqual(Object.keys(hooks).sort(),['SessionStart','UserPromptSubmit']);
      const state=Object.create(null);
      for(const h of declared) {
        assert.equal(h.trustStatus,'untrusted');
        assert.equal(h.pluginId,'afterward@afterward-local');
        assert(h.key && h.currentHash && inside(h.sourcePath));
        assert.equal(realpathSync(h.sourcePath),realpathSync(join(plugin,'hooks','hooks.json')));
        const k=h.eventName[0].toUpperCase()+h.eventName.slice(1);
        const [group]=hooks[k];
        assert.equal(hooks[k].length,1);
        assert.deepEqual(group.hooks,[{type:'command',command:"node --disable-warning=ExperimentalWarning --input-type=module -e \"import {pathToFileURL} from 'node:url';import {isAbsolute} from 'node:path';const p=process.env.PLUGIN_ROOT;if(isAbsolute(p))await import(pathToFileURL(p+'/bin/afterward.mjs'));else process.exit(1)\" afterward hook",timeout:25}]);
        state[h.key]={trusted_hash:h.currentHash};
      }
      const configFile=join(home,'config.toml');
      assert(inside(configFile));
      await request('config/batchWrite',{filePath:configFile,reloadUserConfig:true,
        edits:[{keyPath:'hooks.state',mergeStrategy:'upsert',value:state}]});
      const hooksNow=(await request('hooks/list',{cwds:[first]})).data.flatMap(d=>d.hooks)
        .filter(h=>h.pluginId==='afterward@afterward-local');
      assert.equal(hooksNow.length,2);
      assert(hooksNow.every(h=>h.trustStatus==='trusted' && state[h.key].trusted_hash===h.currentHash));
      const t=await start(first);
      const key='fixture/in-turn';
      const observe={kind:'episode',source:'tool',key,payload:{format:'bytes',schema:'cursor.v1',value:'QUJEAA=='}};
      const regular=await turn(t,query,[
        {op:'prepare',args:{query,view:'refs'},expect:write.id},
        {op:'observe',args:observe,expect:'"duplicate":false'},
      ]);
      assert.deepEqual(regular,{hint:true,seen:false,off:false});
      const quiet=await turn(t,'[[afterward:off]] '+query,[
        {op:'list',args:{},expect:'PRIVACY'},
        {op:'observe',args:{...observe,key:'must-not-write'},expect:'PRIVACY'},
      ],{session:false});
      assert(quiet.off && !quiet.seen);
      await turn(await start(first),'Read the cursor.',[{op:'fetch',args:{key},expect:observe.payload.value}]);
      const separate=await turn(await start(other),query,[{op:'prepare',args:{query},expect:'"decision":"ignore"'}]);
      assert.deepEqual(separate,{hint:false,seen:false,off:false});
      assert.equal(observations.length,12);
      const reader=await start(first);
      const blind=await turn(reader,'[[afterward:view='+view.id+']] '+query,[
        {op:'replay',args:{},expect:'"steps":[]'},
        {op:'list',args:{},expect:'RESTRICTED'},
        {op:'judge',args:{stage:'first',expected:1,choice:'inspect',reason:'No evidence yet.'},expect:'"perspectiveRevision":2'},
      ]);
      assert.deepEqual(blind,{hint:false,seen:false,off:false});
      await release();
      await turn(reader,'Continue.',[
        {op:'replay',args:{},expect:'Verify as the recipient'},
        {op:'fetch',args:{id:write.id,revision:1},expect:'RESTRICTED'},
      ],{session:false});
      assert.equal(observations.length,19);
      console.log('PASS 7 native offline turns / 12 in-turn tool calls / missing hook / privacy change / fresh binary read / workspace isolation / first judgment / method release / late access denied');
    },
    close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}),
  };
}
