import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { dirname, basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { Afterward } from '../plugins/afterward/index.mjs';

const parent=realpathSync(tmpdir());
const home=mkdtempSync(join(parent,'afterward-replay-'));
const query='家族影片的片頭要配什麼音樂？';
let now=Date.parse('2026-03-01T08:00:00Z');
const fresh=profile=>new Afterward({home,workspace:home,profile,encoder:false,clock:()=>now});
const tell=(profile,text,extra={})=>fresh(profile).run('observe',{kind:'episode',source:'user',text,...extra});
const recall=(profile,options={})=>fresh(profile).run('prepare',{query,...options}).cards;
const address=({id,revision})=>({id,revision});

try {
  const greeting=tell('greeting','阿嬤敲兩下碗，叫大家回家吃飯。',{offers:['一聲招呼']});
  tell('accident','阿嬤不小心碰到碗，錄到的那兩下可以剪掉。');
  now+=183*86400000;
  for(const profile of ['greeting','accident']) {
    tell(profile,'分隔四地的家人各錄了一聲「來了！」。',{needs:['一聲招呼'],cues:['家族影片','片頭']});
  }
  const a=recall('greeting').find(r=>r.bridge);
  assert.equal(a.usage,'ask');
  assert(!recall('accident').some(r=>r.bridge));
  assert(!recall('greeting',{exclude:[greeting.id]}).some(r=>r.bridge));
  assert(recall('greeting').some(r=>r.bridge));
  assert.equal(recall('greeting',{audience:'public'}).length,0);
  console.log('同一個問題　'+query);
  console.log('甲的錄音有召喚的意思　'+a.text);
  console.log('乙的錄音只是碰撞聲　沒有提出這項聯想。');
  console.log('當次排除之後可以再想起，公開情境不會帶入私下的素材。');

  tell('greeting','剪家裡的影片時，保留最像本人的小動作。',{
    kind:'relationship',basedOn:[greeting.id],cues:['留那兩下'],requires:['family'],excludes:['tutorial'],
  });
  const shared={query:'爸爸許願前偷看了媽媽一眼，這段剪短，記得留那兩下。',facts:['family']};
  const shorthand=recall('greeting',shared).find(r=>r.kind==='relationship');
  assert.equal(shorthand.usage,'apply');
  assert(!recall('greeting',{...shared,facts:['family','tutorial']}).some(r=>r.kind==='relationship'));
  console.log('\n半年後換成生日影片　'+shared.query);
  console.log('找回曾經約定的原則　'+shorthand.text);
  console.log('加入教學用途後，這個原則就不再套用。');

  // A self-correction is supported by a tool-observed failure and a validated replacement.
  const artifact=tell('work','輸出檔案存在，換到看不到原圖的環境卻沒辦法開啟。',{source:'tool'});
  const result=tell('work','帶走原始素材後，修正版仍能開啟首張照片並播放第一段人聲。',{source:'tool'});
  const rule=tell('work','我曾經只檢查檔案是否產生。下次先在讀不到來源的環境試開照片、試播聲音。',{
    source:'agent',kind:'self',basedOn:[artifact.id,result.id],cues:['離線展覽'],avoid:['線上預覽'],
    payload:{format:'json',schema:'export.checks.v1',value:{checks:['still-image','audio'],sourceAvailable:false}},
  });
  const work={query:'離線展覽要怎麼驗收？'};
  assert.equal(recall('work',work).find(r=>r.id===rule.id).usage,'ask');
  fresh('work').run('resolve',{...address(rule),outcome:'accept',source:'user',evidence:'離線成品今後都採用這套檢查。'});
  const resumed=recall('work',{...work,view:'refs'}).find(r=>r.id===rule.id);
  assert.equal(resumed.usage,'apply');
  const applied=fresh('work').fetch(address(resumed));
  assert.deepEqual(applied.payload.value.checks,['still-image','audio']);
  assert(!recall('work',{query:'離線展覽只做線上預覽'}).some(r=>r.id===rule.id));
  console.log('\n另一次工作　'+applied.text);
  console.log('Agent 取回的檢查資料　'+JSON.stringify(applied.payload.value));
  console.log('反例與修正有兩筆依據，收到採納後才從詢問改成沿用。');
  console.log('\n全部檢查通過。以上是本機合成事件重播，沒有呼叫模型或執行剪輯。');
} finally {
  if(process.env.AFTERWARD_KEEP_TEST_OUTPUT!=='1') {
    const real=realpathSync(home);
    assert(real===home && dirname(real)===parent && basename(real).startsWith('afterward-replay-'));
    rmSync(real,{recursive:true,maxRetries:2});
  }
}
