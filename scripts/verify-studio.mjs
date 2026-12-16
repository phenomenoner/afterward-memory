// Real headless browser with a disposable profile. No download, cookies from a user profile or live memory.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename, isAbsolute } from 'node:path';
import { startStudio } from '../plugins/afterward/lib/studio.mjs';

const executable=[process.env.AFTERWARD_BROWSER,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/chromium','/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(path=>path && isAbsolute(path) && existsSync(path));
assert(executable,'Set AFTERWARD_BROWSER to your Chromium executable.');
const parent=realpathSync(tmpdir());
const dir=mkdtempSync(join(parent,'afterward-browser-'));
const keep=process.env.AFTERWARD_KEEP_TEST_OUTPUT==='1';
const path=join(dir,'profile');
const studio=await startStudio({}, {demo:true});
const proc=spawn(executable,['--headless=new','--remote-debugging-port=0','--user-data-dir='+path,
  '--disable-background-networking','--disable-component-update','--no-default-browser-check',
  '--no-first-run','--disable-extensions','--disable-sync','--disable-gpu','about:blank'],
  {windowsHide:true,stdio:['ignore','ignore','pipe']});
let socket;
const errors=[];
const requests=new Map();
let count=0;
function call(method,params={}) {
  const id=++count;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{requests.delete(id);reject(new Error('No browser response to '+method));},18000);
    requests.set(id,{resolve,reject,timer});
    socket.send(JSON.stringify({id,method,params}));
  });
}
async function evaluate(expression) {
  const reply=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description??reply.exceptionDetails.text);
  return reply.result.value;
}
// One finite check window per UI action. No retries of the underlying write.
const until=async condition=>{
  const ok=await evaluate(`(async()=>{ for(let n=0;n<120;n++){
    if(${condition})return true; await new Promise(r=>setTimeout(r,50));
  }return false;})()`);
  if(!ok) {
    const shown=await evaluate(`document.body.innerText.slice(0,540)`);
    throw new Error('UI did not reach '+condition+' / '+shown);
  }
};
const click=async selector=>evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const set=async(selector,value)=>evaluate(`document.querySelector(${JSON.stringify(selector)}).value=${JSON.stringify(value)}`);
const viewport=async(width,height)=>call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<700});
async function capture(name) {
  const overflow=await evaluate(`document.documentElement.scrollWidth-innerWidth`);
  assert(overflow<=1,'Unexpected horizontal overflow at '+name+' by '+overflow+' pixels.');
  if(keep) {
    const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    writeFileSync(join(dir,name+'.png'),Buffer.from(shot.data,'base64'));
  }
}
async function scenario() {
  const port=await new Promise((resolve,reject)=>{
    const limit=setTimeout(()=>reject(new Error('Browser did not provide its debugging endpoint.')),20000);
    proc.on('error',reject);
    proc.once('exit',()=>{clearTimeout(limit);reject(new Error('Browser exited early.'));});
    let log='';
    proc.stderr.on('data',data=>{
      log=(log+data.toString()).slice(-4096);
      const found=log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/u);
      if(found) {clearTimeout(limit); resolve(found[1]);}
    });
  });
  const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  const tab=pages.find(p=>p.type==='page' && p.url==='about:blank');
  assert(tab && new URL(tab.webSocketDebuggerUrl).hostname==='127.0.0.1');
  socket=new WebSocket(tab.webSocketDebuggerUrl);
  socket.addEventListener('message',event=>{
    const msg=JSON.parse(event.data);
    if(msg.method==='Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text);
    if(msg.method==='Network.requestWillBeSent' && !msg.params.request.url.startsWith(new URL(studio.url).origin+'/'))
      errors.push('unexpected request');
    if(!requests.has(msg.id)) return;
    const task=requests.get(msg.id);requests.delete(msg.id);clearTimeout(task.timer);
    if(msg.error)task.reject(new Error(msg.error.message)); else task.resolve(msg.result);
  });
  await once(socket,'open');
  await call('Runtime.enable');await call('Page.enable');await call('Network.enable');
  const browser=await call('Browser.getVersion');
  console.log(browser.product);
  await viewport(1360,920);
  await call('Page.navigate',{url:studio.url});
  await until(`document.querySelectorAll('#entry .evidence').length===2`);
  assert.equal(await evaluate('location.hash'), '');
  await capture('desktop');
  await click('[data-query="家族影片的片頭要配什麼音樂？"]');
  await until(`document.querySelector('#result')?.innerText.includes('試查') && document.querySelectorAll('.record').length>0`);
  await set('#audience','public');
  await evaluate("document.querySelector('#audience').dispatchEvent(new Event('change'))");
  await until(`document.querySelector('#records .empty')?.innerText.includes('沒有適用')`);
  assert(!await evaluate("document.body.innerText.includes('阿嬤')"));
  await click('#clear');
  await until("document.querySelectorAll('#records .record').length>=8");
  await click('[data-mode="intents"]');
  await until(`document.querySelector('[data-action="signal"]')`);
  await click('[data-action="signal"]');
  await evaluate("document.querySelectorAll('#decision input').forEach(x=>x.checked=true)");
  await click('#confirm');
  await until(`document.querySelector('[data-action="done"]') && !document.querySelector('#decision').open`);
  await click('[data-action="edit"]');
  await until("document.querySelector('#editor').open");
  assert(await evaluate("['event','all'].every(k=>document.querySelector('#editform').elements[k].readOnly)"));
  await set('#text','收到素材後一起看第一版。');
  await set('[name="reason"]','修正提醒文案');
  await click('#save');
  await until(`document.querySelector('.statement')?.textContent==='收到素材後一起看第一版。' && document.querySelector('[data-action="done"]') && !document.querySelector('#editor').open`);
  assert.equal(await evaluate(`document.querySelector('[data-action="signal"]')===null`),true);
  await click('[data-action="done"]');
  await set('[name="evidence"]','全家一起看完。');
  await click('#confirm');
  await until("document.querySelector('#records .empty') && !document.querySelector('#decision').open");
  await click('[data-mode="inactive"]');
  await until("document.querySelector('#records .record')");
  await click('.record');
  await until("document.querySelector('#entry').innerText.includes('全家一起看完')");
  await click('[data-mode="current"]');
  await until("document.querySelectorAll('.evidence').length===2");
  await evaluate("Array.from(document.querySelectorAll('.record')).find(x=>x.innerText.includes('audio/peaks')).click()");
  await until(`document.querySelector('[data-action="payload"]')`);
  await click('[data-action="payload"]');
  await until("document.querySelector('#entry pre')?.innerText.includes('00 05 10')");
  await click('#new');
  await set('#text','<strong id="untrusted">保留原樣</strong>');
  await set('[name="cues"]','會議摘要');
  await click('#save');
  await until("document.querySelector('.statement')?.textContent.includes('保留原樣')");
  assert(!await evaluate("document.getElementById('untrusted')!==null"));
  await click('[data-action="edit"]');
  await set('#text','先核對原始逐字稿');
  await set('[name="reason"]','使用者修正');
  await click('#save');
  await until("document.querySelector('.statement')?.textContent==='先核對原始逐字稿'");
  await click('[data-action="history"]');
  await until("document.querySelector('#entry')?.innerText.includes('使用者修正')");
  await click('[data-action="forget"]');
  await until("document.querySelector('#decision').open");
  assert.equal(await evaluate("document.querySelector('#decision-body li')!==null"),true);
  await click('#confirm');
  await until("!document.querySelector('#decision').open && document.querySelector('#notice').innerText.includes('移除') && document.querySelectorAll('.evidence').length===2");
  assert(!await evaluate("document.body.innerText.includes('核對原始逐字稿')"));
  await call('Page.reload',{ignoreCache:true});
  await until("document.querySelectorAll('.evidence').length===2");
  await viewport(390,844);
  await capture('mobile');
  await click('.record');
  await until("getComputedStyle(document.getElementById('collection')).display==='none'");
  await capture('mobile-detail');
  await click('#back');
  await viewport(320,720);
  await click('#new');
  await capture('mobile-editor');
  await click('#editor .dismiss');
  await viewport(810,860);
  await capture('tablet');
  assert.deepEqual(errors,[]);
  console.log('PASS desktop/mobile / audience / reminder / history / binary / untrusted text / edit / scoped removal / reload');
  if(keep) console.log('Screenshots:',dir);
}
try {await scenario();}
finally {
  const exited=proc.exitCode===null && proc.pid?once(proc,'exit'):Promise.resolve();
  if (socket?.readyState===WebSocket.OPEN) {
    socket.send(JSON.stringify({id:++count,method:'Browser.close'}));
    socket.close();
  } else if (proc.pid && proc.exitCode===null) proc.kill();
  const timeout=setTimeout(()=>proc.kill(),9000);
  try {await exited;} finally {clearTimeout(timeout);await studio.close();}
  if (!keep) {
    const real=realpathSync(dir);
    assert(real===dir && dirname(real)===parent && basename(real).startsWith('afterward-browser-'));
    rmSync(real,{recursive:true,maxRetries:3});
  }
}
