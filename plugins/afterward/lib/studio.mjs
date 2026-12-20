import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { once } from 'node:events';
import { Afterward } from '../index.mjs';
import { ensure, publicError } from './runtime.mjs';

const resources=new Map([
  ['/', ['index.html','text/html']],
  ['/studio.css', ['studio.css','text/css']],
  ['/studio.js', ['studio.js','text/javascript']],
  ['/perspectives.js', ['perspectives.js','text/javascript']],
]);
const allowed=new Set(['status','list','inventory','explain','observe','history','forget','resolve',
  'prepare','revise','signal','fetch','reflect','perspective','perspectives','replay','deliver','judge','compare']);
const maxBytes=1024*1024;

function seed(memory,daysAgo) {
  const add=(kind,text,extra={})=>memory.run('observe',{kind,text,source:'user',...extra});
  daysAgo(90);
  const sound=add('episode','「掛囉」之後，還有三秒安靜。',{source:'tool'});
  daysAgo(60);
  for(const participant of ['阿川','小禾']) {
    const {id:perspective}=memory.run('perspective',{participant,subject:'家庭短片的片尾',exposure:'reconstruction'});
    const clip=memory.run('deliver',{perspective,expected:1,id:sound.id,revision:1,share:'material',via:'tool'});
    const cut=participant==='小禾';
    memory.run('judge',{perspective,expected:2,stage:'first',uses:[clip.id],choice:cut?'剪在「掛囉」之後':'先留三秒',
      reason:cut?'說話已經結束。':'還不知道這段安靜從何而來。',check:'原檔也有這三秒嗎？'});
    if(cut) {
      daysAgo(35);
      const reply=add('episode','女兒後來說，兩人都在等對方先掛。',{happenedAt:new Date(Date.now()-90*86400000).toISOString()});
      daysAgo(30);
      const clue=memory.run('deliver',{perspective,expected:3,id:reply.id,revision:1,share:'history',via:'handoff'});
      daysAgo(29);
      memory.run('judge',{perspective,expected:4,stage:'later',uses:[clip.id,clue.id],choice:'先留三秒',
        reason:'女兒指出了這段等待的意義。',interpretation:'也許那三秒也是告別的一部分。',check:'對照原始錄音。'});
    }
  }
  daysAgo(0);
  const first=add('episode','阿嬤會用筷子輕敲兩下碗，叫大家回家吃飯。',{
    offers:['一聲招呼'],cues:['敲碗','留那兩下'],reference:'三月的餐桌錄音',avoid:['公開放映'],
    happenedAt:new Date(Date.now()-183*86400000).toISOString()});
  add('relationship','剪家裡的影片時，我們說「留那兩下」，就是留住那些最像本人的小動作。',{
    cues:['留那兩下','家庭短片'],basedOn:[first.id],avoid:['公開放映','操作教學']});
  add('fact','這一版只放給家人看。',{cues:['放映對象'],avoid:['公開放映']});
  add('intention','先剪一版給家人試看。',{when:{event:'素材更新',all:['四份人聲','確認觀眾']}});
  const lesson=add('procedure','離線交付前，在讀不到原始素材的環境試開成品。',{
    cues:['交付檢查','匯出'],reference:'上次匯出後的修正',avoid:['線上預覽']});
  memory.run('resolve',{id:lesson.id,revision:1,source:'tool',outcome:'helped',evidence:'離線重開時，找出了遺漏的音訊檔。'});
  add('self','上次我太早建議替素材配樂。這次先聽完現場的聲音。',{source:'agent',cues:['配樂']});
  memory.run('observe',{source:'tool',kind:'episode',key:'audio/edits',
    payload:{format:'json',schema:'edit.v1',value:{sampleRate:48000,range:[19200,38400],channels:2}}});
  memory.run('observe',{source:'tool',kind:'episode',key:'audio/peaks',
    payload:{format:'bytes',schema:'pcm8.v1',value:new Uint8Array([0,5,16,25,237,210,0,5,33,1,255,0])},
    embedding:{space:'peaks.example.v1',values:[0.12,0.97,0.04]},cues:['波形']});
  add('episode','分隔四地的家人，各錄了一聲「來了！」。',{
    needs:['一聲招呼'],cues:['家族影片','片頭'],reference:'九月收齊的四段人聲',avoid:['公開放映']});
}

function temporaryDemo() {
  const parent=realpathSync(tmpdir());
  const home=mkdtempSync(join(parent,'afterward-studio-'));
  let offset=0;
  const memory=new Afterward({workspace:home,home,encoder:false,clock:()=>Date.now()-offset});
  const dispose=()=>{
    if(process.env.AFTERWARD_KEEP_TEST_OUTPUT==='1') return;
    const path=realpathSync(home);
    ensure(path===home && dirname(path)===parent && basename(path).startsWith('afterward-studio-'),
      'UNSAFE_PATH','Check the demonstration directory.');
    rmSync(path,{recursive:true,maxRetries:2});
  };
  try { seed(memory,n=>{offset=n*86400000;}); return {memory,dispose}; } catch(e) { dispose(); throw e; }
}

function send(res,code,body,type='application/json') {
  res.writeHead(code,{
    'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store, max-age=0',
    'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'",
    'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
    'Cross-Origin-Resource-Policy':'same-origin','Cross-Origin-Opener-Policy':'same-origin',
  });
  res.end(type==='application/json'?JSON.stringify(body):body);
}

async function parse(req) {
  const parts=[];
  let size=0;
  for await(const c of req) {
    size+=c.length;
    ensure(size<=maxBytes,'INPUT','Request too large.');
    parts.push(c);
  }
  let message;
  try { message=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(parts))); }
  catch { ensure(false,'INPUT','Expected valid JSON.'); }
  ensure(allowed.has(message?.op) && Object.keys(message).every(k=>['op','args'].includes(k)),'METHOD','Invalid operation.');
  return message;
}

export async function startStudio(options={}, {demo=false}={}) {
  ensure(options.perspective===undefined,'RESTRICTED','Studio is an owner interface.');
  const files=new Map([...resources].map(([path,[name,type]])=>[path,[readFileSync(new URL('../studio/'+name,import.meta.url)),type]]));
  const {memory,dispose}=demo?temporaryDemo():{memory:new Afterward(options),dispose:()=>{}};
  const token=randomBytes(32).toString('base64url');
  const expected=Buffer.from('Bearer '+token);
  let host;
  const server=createServer({requestTimeout:15000,headersTimeout:10000,keepAliveTimeout:3000},async(req,res)=>{
    const reject=code=>send(res,code,{error:{code:'DENIED'}});
    try {
      if (!host || req.headers.host!==host || req.socket.remoteAddress!=='127.0.0.1') return reject(403);
      const file=files.get(req.url);
      if (req.method==='GET' && file) return send(res,200,...file);
      if (req.url!=='/api' || req.method!=='POST') return reject(404);
      const auth=Buffer.from(req.headers.authorization??'');
      if (req.headers.origin!=='http://'+host || auth.length!==expected.length || !timingSafeEqual(auth,expected)) return reject(403);
      if (req.headers['content-type']?.split(';')[0].trim()!=='application/json') return reject(415);
      if (Number(req.headers['content-length'])>maxBytes) return reject(413);
      const {op,args}=await parse(req);
      const result=memory.run(op,args);
      if (op==='status') result.demo=demo;
      if (op==='fetch' && result.payload?.format==='bytes') {
        const preview=Buffer.from(result.payload.value,'base64').subarray(0,48).toString('hex');
        result.payload.hex=preview.match(/../gu)?.join(' ')??'';
        delete result.payload.value;
      }
      return send(res,200,result);
    } catch(error) {
      if(!res.headersSent && !res.destroyed) send(res,400,{error:publicError(error)});
    }
  });
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    host='127.0.0.1:'+server.address().port;
  } catch(e) { dispose(); throw e; }
  let closing;
  const close=()=>closing??=new Promise(resolve=>{
    server.close(resolve);
    server.closeAllConnections();
  }).then(dispose);
  return {url:'http://'+host+'/#'+token,close};
}
