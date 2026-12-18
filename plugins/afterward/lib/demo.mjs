import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Afterward } from '../index.mjs';
import { ensure } from './runtime.mjs';

// A worked example against a separate temporary database. Every call opens a fresh SDK instance.
export function demo() {
  const parent=realpathSync(tmpdir());
  const home=mkdtempSync(join(parent,'afterward-demo-'));
  let now=Date.parse('2026-03-01T10:00:00+08:00');
  const run=(operation,params)=>new Afterward({home,workspace:home,encoder:false,clock:()=>now}).run(operation,params);
  const record=(text,extra={})=>run('observe',{text,kind:'episode',source:'user',...extra});
  const q={query:'家族影片的片頭要配什麼音樂？'};
  try {
    const before=run('prepare',q);
    const first=record('阿嬤用筷子輕敲兩下碗，叫大家回家吃飯',{offers:['一聲招呼']});
    now+=183*86400000;
    const second=record('分隔四地的家人各錄了一聲「來了！」',{needs:['一聲招呼'],cues:['片頭']});
    const linked=run('prepare',q);
    const idea=linked.cards.find(x=>x.bridge);
    const proof=run('explain',{id:idea.id});
    const publicResult=run('prepare',{...q,audience:'public'});
    const who=run('revise',{id:first.id,revision:first.revision,text:'阿公用筷子輕敲兩下碗，叫大家回家吃飯',
      offers:['一聲招呼'],reason:'家人更正了敲碗的人'});
    const corrected=run('prepare',q).cards.find(x=>x.bridge);
    run('revise',{id:first.id,revision:who.revision,text:'那兩聲是收音時意外碰到的',reason:'原先的解讀有誤'});
    const withdrawn=run('prepare',q);
    const task=record('提醒我先剪一版給家人試看',{kind:'intention',when:{event:'素材更新',all:['四份人聲','確認觀眾']}});
    const signals=[['四份人聲'],['四份人聲','確認觀眾'],['四份人聲','確認觀眾']]
      .map(facts=>run('signal',{event:'素材更新',facts}).offered);
    run('resolve',{id:task.id,revision:signals[1][0].revision,outcome:'done',source:'user',evidence:'已經試看'});
    const planned=run('forget',{id:first.id});
    const deleted=run('forget',{id:first.id,confirm:planned.confirm});
    const survivors=run('list').records;
    const stats={before:before.cards.length,sources:proof.basis.length,public:publicResult.cards.length,
      corrected:corrected?.text.includes('阿公')===true, withdrawn:!withdrawn.cards.some(x=>x.bridge),
      reminders:signals.map(x=>x.length),deleted:deleted.removed,remaining:survivors.length,
      survivingSource:survivors[0]?.id===second.id};
    ensure(!stats.before && stats.sources===2 && !stats.public && stats.corrected && stats.withdrawn &&
      stats.reminders.join(',')==='0,1,0' && stats.survivingSource,'DEMO','Unexpected behavior in the demonstration.');
    return {stats,story:[
      '後來  /  用臨時 SQLite 資料庫重播一段虛構的合作。沒有呼叫模型。',
      '三月，記住一件事\n'+proof.basis[0].text,
      '半年後，另一段經歷\n'+proof.basis[1].text,
      q.query+'\n本機聯想草案  '+idea.text,
      '改成公開放映後，可用的舊記憶有 '+stats.public+' 條。',
      '更正人物之後\n'+corrected.text,
      '更正聲音的意義之後，依賴舊說法的提案已撤回。原本另一段素材仍可用。',
      '等人聲與觀眾都確認才提醒。條件未齊、到齊、重送，各收到 '+stats.reminders.join('、')+' 次提醒。',
      '忘掉第一筆資料，連同歷次衍生提案共移除 '+stats.deleted+' 筆。沒有修改你的工作區記憶。',
    ]};
  } finally {
    if (process.env.AFTERWARD_KEEP_TEST_OUTPUT!=='1') {
      const actual=realpathSync(home);
      ensure(dirname(actual)===parent && basename(actual).startsWith('afterward-demo-'),'UNSAFE_PATH','Unsafe demonstration directory.');
      rmSync(actual,{recursive:true,maxRetries:2});
    }
  }
}
