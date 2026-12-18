#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Afterward, environment, MemoryError } from '../index.mjs';
import { publicError, ensure } from '../lib/runtime.mjs';
import { definitions } from '../lib/contract.mjs';
import pkg from '../package.json' with {type:'json'};

const help=`後來 Afterward ${pkg.version}  |  本機 Agent 記憶

  afterward demo                       隔離的跨工作階段示範
  afterward studio [--demo]            手動啟動本機管理頁，--demo 使用隔離資料
  afterward observe "一件事" --kind episode --source user [--cues 片頭,開場]
  afterward prepare "要做的決定" [--for public] [--limit 4] [--budget 1400]
  afterward list [--kind intention]    查看目前記憶
  afterward fetch --key KEY            讀取現行值，也可指定 --id ID --revision N
  afterward inventory                  查看非現行記憶的識別碼與狀態
  afterward explain ID                 查看直接證據與回饋
  afterward revise ID --revision N --text "完整新內容" --reason "更正原因"
  afterward reflect                    將互補的素材整理成待確認的提案
  afterward signal EVENT [--facts 標籤1,標籤2]
  afterward resolve ID --revision N --outcome done --source tool --evidence "完成依據"
  afterward history ID                 僅限管理端的版本紀錄
  afterward forget ID                  先預覽，核對後附 --confirm DIGEST
  afterward model                      檢查本機多語模型和實際推論狀態
  afterward reindex                    為目前工作區與可見層級的舊文字補建向量
  afterward doctor | status            健康檢查或範圍摘要
  afterward config                     列印本工作區的 stdio MCP 設定
  afterward mcp --workspace PATH        啟動獨立 MCP

設定  --workspace PATH  --home PATH  --profile NAME  --audience project|private|public
      --mode normal|off|incognito|withhold   --json
資料  可改用 --input - 從標準輸入讀 JSON。用 schema COMMAND 查看欄位。
`;

const kebab=s=>s.replace(/[A-Z]/gu,c=>'-'+c.toLowerCase());
const list=s=>s.split(/[,，]/u).map(t=>t.trim());
const positional={observe:'text',prepare:'query',signal:'event',explain:'id',revise:'id',resolve:'id',forget:'id',history:'id'};

function parse(op,args) {
  const options={json:{type:'boolean'},help:{type:'boolean'}};
  if (op==='studio') options.demo={type:'boolean'};
  const flags={};
  for (const key of ['workspace','home','profile','audience','mode','input']) options[key]={type:'string'};
  if (Object.hasOwn(definitions,op)) {
    for (const [key,field] of Object.entries(definitions[op][1].properties)) {
      if (key==='when') {
        options.event={type:'string'};options.all={type:'string'};
        continue;
      }
      const flag=key==='audience'?'for':kebab(key);
      options[flag]={type:'string'};
      flags[flag]={key,type:field.type};
    }
  }
  let parsed;
  try { parsed=parseArgs({args, options, strict:true, allowPositionals:true}); }
  catch { throw new MemoryError('ARGUMENT','Invalid option. Run help or schema COMMAND.'); }
  const {positionals,values}=parsed;
  const config=environment();
  for (const k of ['workspace','home','profile','audience','mode']) {
    if (values[k]!==undefined) config[k]=['workspace','home'].includes(k)?resolve(values[k]):values[k];
  }
  const params={};
  if (positionals.length) {
    ensure(positionals.length===1 && Object.hasOwn(positional,op),'ARGUMENT','Unexpected positional arguments.');
    params[positional[op]]=positionals[0];
  }
  for (const [flag,{key,type}] of Object.entries(flags)) {
    if (values[flag]===undefined) continue;
    ensure(!(key in params),'ARGUMENT','Field supplied twice: '+flag);
    ensure(type!=='object','ARGUMENT','Use --input - to supply structured fields.');
    params[key]=type==='integer'?Number(values[flag]):type==='array'?list(values[flag]):values[flag];
  }
  if (Object.hasOwn(options,'all') && (values.event!==undefined || values.all!==undefined)) {
    params.when={event:values.event,...(values.all!==undefined?{all:list(values.all)}:{})};
  }
  if (values.input!==undefined) ensure(values.input==='-' && !Object.keys(params).length && Object.hasOwn(definitions,op),
    'ARGUMENT','Use --input - instead of inline fields.');
  return {params,values,config};
}

async function readJson() {
  const parts=[];
  let size=0;
  for await (const c of process.stdin) {
    size+=c.length;
    ensure(size<=1024*1024,'INPUT','Maximum JSON input is 1 MiB.');
    parts.push(c);
  }
  try { return JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(parts))); }
  catch { throw new MemoryError('INPUT','Expected a UTF-8 JSON object on stdin.'); }
}

export async function main(argv=process.argv.slice(2)) {
  const [op='help',...args]=argv;
  if (['help','--help','-h'].includes(op)) { console.log(help);return; }
  if (['--version','version'].includes(op)) {console.log(pkg.version);return;}
  if (op==='schema') {
    ensure(args.length===1&&Object.hasOwn(definitions,args[0]),'METHOD','Expected a memory command.');
    console.log(JSON.stringify(definitions[args[0]][1],null,2));return;
  }
  if (op==='hook') {
    const {handleHook}=await import('../lib/codex.mjs');
    console.log(JSON.stringify(handleHook(await readJson())));return;
  }
  if (op==='codex-mcp') {
    const {serve}=await import('../lib/stdio.mjs');
    const {boundMemory}=await import('../lib/codex.mjs');
    await serve(meta=>{
      const memory=boundMemory(meta);
      return {run(op,input) {
        const result=memory.run(op,input);
        return op==='status'?{...result,binding:'codex-turn',version:pkg.version}:result;
      }};
    });
    return;
  }
  const {params,values,config}=parse(op,args);
  if (values.help) {console.log(help);return;}
  if (op==='model') {
    const {modelStatus}=await import('../lib/model.mjs');
    const result=modelStatus();
    console.log(JSON.stringify(result,null,values.json?0:2));
    if (result.state==='failed') process.exitCode=1;
    return;
  }
  if (op==='reindex') {
    const {reindex}=await import('../lib/local-index.mjs');
    console.log(JSON.stringify(reindex(config),null,values.json?0:2));
    return;
  }
  if (op==='studio') {
    const {startStudio}=await import('../lib/studio.mjs');
    const studio=await startStudio(config,{demo:!!values.demo});
    console.log('後來 · '+(values.demo?'獨立示範資料':'目前工作區')+'\n'+studio.url+
      '\n請用本機瀏覽器開啟，網址含本次存取金鑰，請勿轉傳。按 Ctrl+C 結束。');
    const close=()=>studio.close().catch(e=>{console.error(JSON.stringify({error:publicError(e)}));process.exitCode=1;});
    process.once('SIGINT',close);
    process.once('SIGTERM',close);
    return;
  }
  if (op==='mcp') {
    ensure(isAbsolute(values.workspace??process.env.AFTERWARD_WORKSPACE??''),'WORKSPACE','Pin standalone MCP with --workspace ABSOLUTE_PATH.');
    const {serve}=await import('../lib/stdio.mjs');
    const memory=new Afterward(config);
    await serve(()=>memory);return;
  }
  if (op==='config') {
    const entry=fileURLToPath(new URL('./afterward.mjs',import.meta.url));
    const server={command:process.execPath,args:['--disable-warning=ExperimentalWarning',entry,'mcp',
      '--workspace',config.workspace,'--home',config.home,'--profile',config.profile,'--audience',config.audience,'--mode',config.mode]};
    console.log(JSON.stringify({mcpServers:{afterward:server}},null,2));return;
  }
  if (op==='demo') {
    const {demo}=await import('../lib/demo.mjs');
    const report=demo();
    console.log(values.json?JSON.stringify(report):report.story.join('\n\n'));return;
  }
  const memory=new Afterward(config);
  const result=memory.run(op,values.input?await readJson():params);
  console.log(JSON.stringify(result,null,values.json?0:2));
  if (op==='doctor' && (!result.integrity||!result.indexAligned)) process.exitCode=1;
}

try { await main(); } catch (e) {
  const detail=publicError(e);
  console.error(JSON.stringify({error:detail}));
  process.exitCode=1;
}
