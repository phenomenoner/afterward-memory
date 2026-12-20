'use strict';

const $=id=>document.getElementById(id);
const kinds={episode:'經歷',fact:'事實',procedure:'做法',relationship:'默契',self:'自我反省',intention:'提醒',meaning:'意義'};
const sources={user:'使用者',tool:'工具驗證',agent:'Agent 判斷',document:'外部文件',reflection:'跨記憶聯想'};
const states={active:'可使用',proposed:'待確認',accepted:'已採納',offered:'已提醒',pending:'等待條件',cancelled:'已取消',done:'已完成',stale:'依據已更正',dismissed:'不再使用',expired:'已過期',basis:'依據失效'};
const audiences={public:'公開',project:'專案',private:'私人'};
const modes={normal:'可編輯',incognito:'唯讀',withhold:'暫停取用',off:'已關閉'};
const verbs={accept:'採納',dismiss:'不採用',helped:'有幫助',hurt:'造成誤判',done:'標記完成',cancel:'取消提醒'};
const uses={mention:'可以提起',apply:'適合直接套用做法',ask:'先確認再使用',verify:'先核對條件'};
const reasons={cue:'喚起線索',complement:'互補需求',embedding:'向量相近',words:'字詞吻合',previously_helped:'曾有幫助',event_mentioned:'提到事件'};
const messages={
  DENIED:'連線已失效。請使用終端機這次顯示的完整網址重新開啟。',
  NOT_FOUND:'記憶已變更或超出目前的可見範圍。請重新整理再檢查。',
  CONFLICT:'內容重複或已有新版。請重新整理，核對現有記憶後再更正。',
  EVENT_CONFLICT:'這個來源已有不同的內容，請重新確認。',
  OFFERED:'這項提醒已送達。若要更換條件，請先結束這一筆，再新增提醒。',
  STALE_PREVIEW:'影響範圍已改變。請關閉視窗，重新預覽與確認。',
  INVALID:'請檢查必填欄位、長度及重複的項目。每組線索最多 12 個，每個最多 80 字。',
  DUPLICATE_RESULT:'此結果已經記錄過，請勿重複計入。',
  PRIVACY:'目前的隱私模式不允許這項操作。',
  BUSY:'資料庫正在處理另一個操作。請重新整理確認狀態。',
  CORRUPT:'資料與原始摘要不符，已停止讀取。請使用 doctor 檢查。',
  STORAGE_ERROR:'儲存失敗。請確認資料夾權限，並執行 doctor 檢查。',
  INPUT:'請確認資料格式與大小。',
  SEALED:'請先留下初判，才能揭曉這份資料。',
  BASIS:'請確認來源仍有效、用途相符。重新判斷須勾選剛收到的新依據。',
  DUPLICATE:'這一版已用相同方式交付過了。',
  ORIGIN:'請核對來源。轉交資料不能標為親身參與或工具觀察。',
  FUTURE:'回看的時間不能晚於現在。',
  INCOMPLETE:'部分依據已無法取用，請另開視角並說明先前接觸的狀況。',
  CONDITIONS:'這次交付不符合原有的使用條件。請核對用途及實際成立的條件。',
  CYCLE:'這份方法已經出自同一段判斷。若要重新檢視，請另開視角。',
  PARTICIPANT:'請選用不同的參與者代稱。',
  LIMIT:'每個視角最多 64 步。請為下一項決定建立新視角。',
  NETWORK:'無法取得結果。請檢查本機程式是否仍在運作，重新整理確認結果再重試。'
};
const pageSize=15;
const model={mode:'current',page:0,items:[],selection:null,status:null,search:null};
let epoch=0;
const writable=()=>model.status?.mode==='normal';
const elem=(tag,text,cls)=>{
  const el=document.createElement(tag);
  if(text!==undefined) el.textContent=text;
  if(cls) el.className=cls;
  return el;
};
const option=(value,label)=>{const el=elem('option',label);el.value=value;return el;};
const date=iso=>new Date(iso).toLocaleDateString('zh-TW',{year:'numeric',month:'2-digit',day:'2-digit'});
const summary=r=>r.text || r.key || r.payload?.schema || r.when?.event || r.id;
const parseList=s=>[...new Set(s.split(/[,，\n]/u).map(x=>x.trim()).filter(Boolean))];
const address=r=>({id:r.id,revision:r.revision});
const showError=(e,where='notice')=>{
  const node=$(where);
  node.hidden=false;
  node.textContent=messages[e.code]??('操作未完成，請確認後再試。'+(e.code??''));
  node.classList.add('failure');
  if(where==='notice') node.scrollIntoView({block:'nearest'});
};
function notice(text='') {
  $('notice').hidden=!text;
  $('notice').classList.remove('failure');
  $('notice').textContent=text;
}
const guard=fn=>async e=>{try {await fn(e);} catch(error){showError(error);}};
function button(label,fn,cls,action) {
  const el=elem('button',label,cls);
  el.type='button';
  if(action) el.dataset.action=action;
  el.addEventListener('click',guard(fn));
  return el;
}
function section(title) {
  const el=elem('section',undefined,'section');
  el.append(elem('h3',title));
  return el;
}
function empty(title,message) {
  const el=elem('div',undefined,'empty');
  el.append(elem('h2',title),elem('p',message));
  return el;
}
function metaList(pairs) {
  const list=elem('dl',undefined,'detail-meta');
  for(let [label,value] of pairs) {
    if (Array.isArray(value)) value=value.join('、');
    if(value===null || value===undefined || value==='') continue;
    const dd=elem('dd');
    dd.append(value instanceof Node?value:document.createTextNode(String(value)));
    list.append(elem('dt',label),dd);
  }
  return list;
}

// The capability lives in the fragment, never in a request URL or in record content.
const token=location.hash.slice(1)||sessionStorage.getItem('afterward');
if (location.hash) history.replaceState(null,'','/');
if (token) sessionStorage.setItem('afterward',token);
async function api(op,args={}) {
  if(!token) throw {code:'DENIED'};
  let data;
  try {
    const response=await fetch('/api',{method:'POST',cache:'no-store',credentials:'omit',
      headers:{'Authorization':'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({op,args})});
    data=await response.json();
  } catch {throw {code:'NETWORK'};}
  if(data.error) throw data.error;
  return data;
}

function labels(r,full=false) {
  const el=elem('div',undefined,'tags');
  el.append(elem('span',kinds[r.kind],'type'));
  const state=r.cause??r.state;
  if(full || state!=='active') el.append(elem('span',states[state],['proposed','pending'].includes(state)?'attention':''));
  if(r.payload && !full) el.append(elem('span',r.payload.format==='json'?'JSON':'二進位'));
  if(full) el.append(elem('span',sources[r.source]),elem('span',audiences[r.audience]));
  if(!full && r.usage) el.append(elem('span',uses[r.usage]));
  if(r.changedAt) el.append(elem('time',date(r.changedAt)));
  return el;
}
function setupStatus(s) {
  model.status=s;
  $('space').textContent=s.demo?'獨立示範':'本機資料';
  $('space').classList.toggle('demo',s.demo);
  $('samples').hidden=!s.demo;
  $('policy').textContent=audiences[s.audience]+' · '+modes[s.mode];
  $('scope').textContent=s.scope.slice(0,8);
  $('scope').title=s.scope;
  $('new').disabled=!writable();
  $('journey-tab').disabled=!s.available;
  $('total').textContent=s.available?'現行 '+Object.values(s.counts).reduce((a,b)=>a+b,0)+' 筆 · 待確認 '+(s.counts.proposed??0):modes[s.mode];
  $('foot-status').textContent=(s.demo?'關閉程式後移除示範資料':'工作區 '+s.scope)+' · '+modes[s.mode];
  if (!$('audience').options.length) {
    for(const k of Object.keys(audiences)) {
      $('audience').append(option(k,audiences[k]));
      if (k===s.audience) break;
    }
    $('audience').value=s.audience;
  }
}
async function refresh(prefer,open=false) {
  const stamp=++epoch;
  const status=await api('status');
  if (stamp!==epoch) return;
  setupStatus(status);
  if(!$('journey').hidden) return notebook.refresh(prefer);
  const {mode,page,search}=model;
  $('main').classList.remove('reading');
  $('entry').replaceChildren();
  $('records').replaceChildren();
  $('result-head').hidden=!search;
  $('kinds').disabled=mode==='intents';
  document.querySelectorAll('[data-mode]').forEach(el=>el.setAttribute('aria-pressed',String(!search && el.dataset.mode===mode)));
  $('pager').hidden=true;
  if(!status.available) {
    $('entry').append(empty('記憶已暫停','請在啟動管理頁的終端機確認隱私模式。'));
    return;
  }
  const kind=mode==='intents'?'intention':$('kinds').value;
  const filter=kind?{kind}:{};
  let rows;
  if (search) {
    rows=(await api('prepare',{...search,...filter,limit:12,budget:6000})).cards;
  } else {
    const op=mode==='inactive'?'inventory':'list';
    rows=(await api(op,{...filter,offset:page*pageSize,limit:pageSize+1})).records;
  }
  if (stamp!==epoch) return;
  if (search) $('result').textContent=audiences[search.audience]+'試查 · '+rows.length+' 筆候選';
  if(!rows.length && page>0) {model.page--;return refresh();}
  model.items=rows.slice(0,pageSize);
  $('pager').hidden=!!search || (!page && rows.length<=pageSize);
  $('prev').disabled=page===0;
  $('next').disabled=rows.length<=pageSize;
  $('page').textContent='第 '+(page+1)+' 頁';
  for(const r of model.items) {
    const item=button('',()=>inspect(r.id,true), 'record');
    item.dataset.id=r.id;
    item.append(labels(r),elem('span',summary(r),'label'));
    $('records').append(item);
  }
  if (!rows.length) {
    const a=search?['沒有適用的記憶','這次沒有需要帶入的內容。可以更換問題，或結束試查。']:
      mode==='inactive'?['沒有停用的記憶','已到期、已完成、撤回和依據失效的記憶會列在這裡。']:
      mode==='intents'?['還沒有提醒','用「記一筆」新增提醒，設定要等的事件與條件。']:
      kind?['這個類型還沒有記憶','切回所有類型，或新增一筆。']:
      ['從一件小事開始','記下做過的決定、一起約定的說法，或下次該記得的事。'];
    $('records').append(empty(...a));
    $('entry').append(empty('保留值得再用的經驗','選擇一筆記憶，可以查看來源、修正內容、回報實際結果，或預覽遺忘範圍。'));
    model.selection=null;
    return;
  }
  if(mode==='inactive') {
    $('entry').append(empty('已停止取用','這些記憶不會出現在一般查詢。點選識別碼才能查看歷史內容或預覽遺忘。'));
    model.selection=null;
    return;
  }
  await inspect(model.items.find(r=>r.id===prefer)?.id??rows[0].id,open);
}
async function inspect(id,open=true) {
  const stamp=++epoch;
  const inactive=model.mode==='inactive' && !model.search;
  const selectedRow=model.items.find(r=>r.id===id);
  const result=inactive?await api('history',{id}):await api('explain',{id,...(model.search?{audience:model.search.audience}:{})});
  if (stamp!==epoch) return;
  const r=result.record;
  model.selection=id;
  for (const el of $('records').children) el.setAttribute('aria-current',String(el.dataset.id===id));
  const box=$('entry');
  box.replaceChildren();
  box.classList.remove('reveal');
  const canWrite=writable() && !inactive && model.status.audience===r.audience;
  box.append(labels({...r,cause:selectedRow?.cause},true),elem('h2',summary(r),'statement'));
  if (selectedRow?.usage) {
    box.append(elem('p',uses[selectedRow.usage]+' · '+selectedRow.reason.map(x=>reasons[x]).join('、'),'blurb'));
  } else if (r.state==='proposed' && !inactive) {
    box.append(elem('p','這個想法還在等你確認，Agent 只能先詢問。','blurb'));
  } else if (inactive) box.append(elem('p','這筆記憶已經停止取用。','blurb'));
  if (result.basis?.length) {
    const origins=section('依據 · '+result.basis.length+' 筆');
    for (const parent of result.basis) {
      const source=button('',()=>inspect(parent.id),'evidence','basis');
      source.append(elem('span',kinds[parent.kind]+' · '+(parent.reference||sources[parent.source])+' ↗'),elem('p',summary(parent)));
      origins.append(source);
    }
    box.append(origins);
  }
  if (r.when) {
    const when=section('提醒條件');
    when.append(metaList([['事件',r.when.event],['必須同時成立',r.when.all?.length?r.when.all:'只需事件發生']]));
    if(canWrite && r.state==='pending') {
      when.append(elem('p','報告事件只會找出符合條件的提醒，後續行動仍需另外執行。','note'),
        button('回報事件',()=>signal(r),'','signal'));
    }
    box.append(when);
  }
  if (r.payload) {
    const machine=section('Agent 資料');
    machine.append(metaList([['鍵名',r.key],['格式',r.payload.schema+' · '+r.payload.format+' · '+r.payload.bytes+' B'],
      ['向量',r.vector? r.vector.space+' · '+r.vector.dimensions+' 維':null],['SHA-256',elem('code',r.payload.sha256)]]));
    if (!inactive) machine.append(button(r.payload.format==='json'?'檢視 JSON':'檢視前 48 個位元組',async e=>{
      const el=e.currentTarget;
      const loaded=await api('fetch',{...address(r),...(model.search?{audience:model.search.audience}:{})});
      const pre=elem('pre',r.payload.format==='json'?JSON.stringify(loaded.payload.value,null,2):loaded.payload.hex||'空資料');
      el.replaceWith(pre);
    },'inline','payload'));
    box.append(machine);
  }
  const facts=section('記憶線索');
  if(r.requires?.length || r.excludes?.length) facts.append(elem('p','這些條件由 Agent 提供的狀態判斷。缺少必要狀態時，試查會略過這筆記憶。','note'));
  facts.append(metaList([['喚起',r.cues],['避開',r.avoid],['能提供',r.offers],['還需要',r.needs],['互補角色',r.bridge?.role],
    ['必要狀態',r.requires],['排除狀態',r.excludes],
    ['出處',r.reference],['發生日期',date(r.happenedAt)],['到期時間',r.expiresAt?new Date(r.expiresAt).toLocaleString('zh-TW'):null],
    ['識別碼',elem('code',r.id+' · v'+r.revision)]]));
  box.append(facts);
  if (result.outcomes?.length) {
    const history=section('已記錄的結果');
    for (const entry of result.outcomes) history.append(elem('p',verbs[entry.verdict]+' · '+sources[entry.source]+' · '+entry.evidence,'outcome'));
    box.append(history);
  }
  function showHistory(past) {
    const node=section('更正前的版本');
    if(!past.before.length) node.append(elem('p','尚無更正紀錄。','note'));
    for(const item of [...past.before].reverse()) {
      node.append(elem('p','v'+item.version.revision+' · '+date(item.changedAt)+' · '+item.reason,'note'),elem('p',summary(item.version),'outcome'));
      if(item.version.payload) node.append(elem('code',item.version.payload.sha256));
    }
    box.append(node);
  }
  if(inactive) showHistory(result);
  const outcomes={proposed:['accept','dismiss'],active:['helped','hurt'],accepted:['helped','dismiss'],pending:['cancel'],offered:['done','cancel']};
  if(canWrite && r.source!=='document' && outcomes[r.state]) {
    const row=elem('div',undefined,'controls');
    for(const key of outcomes[r.state]) {
      const label=key==='hurt'?'造成誤判，停用':verbs[key];
      row.append(button(label,()=>outcome(r,key),['accept','done'].includes(key)?'solid':'',key));
    }
    box.append(row);
  }
  const actions=elem('div',undefined,'actionbar');
  if(canWrite && r.source!=='reflection' && !r.payload) actions.append(button('更正內容',()=>openEditor(r),'','edit'));
  if(!inactive) actions.append(button('查看舊版',async e=>{
    const el=e.currentTarget;
    const past=await api('history',{id});
    if(!el.isConnected) return;
    showHistory(past);
    el.remove();
  },'plain','history'));
  if(writable()) actions.append(button('預覽遺忘',()=>forget(r),'danger','forget'));
  box.append(actions);
  if(open) {
    $('main').classList.add('reading');
    $('detail').focus({preventScroll:true});
    if(matchMedia('(max-width:760px)').matches) $('main').scrollIntoView({block:'start'});
    box.getBoundingClientRect();
    box.classList.add('reveal');
  }
}

function openEditor(r) {
  const form=$('editform');
  form.reset();
  $('edit-error').hidden=true;
  $('edit-title').textContent=r?'更正內容':'記一筆';
  $('save').textContent=r?'儲存更正':'儲存';
  $('reason-label').hidden=!r;
  form.elements.reason.required=!!r;
  const offered=r?.state==='offered';
  form.elements.event.readOnly=offered;
  form.elements.all.readOnly=offered;
  $('kind').disabled=!!r;
  $('kind').value=r?.kind??(model.mode==='intents'?'intention':$('kinds').value||'episode');
  $('source').value=r?.source??'user';
  $('more').open=!!(r?.needs?.length||r?.offers?.length||r?.reference);
  for(const k of ['text','cues','avoid','needs','offers','reference','event','all']) {
    const value=k==='event'||k==='all'?r?.when?.[k]:r?.[k];
    form.elements[k].value=Array.isArray(value)?value.join('，'):value??'';
  }
  const toggle=()=>{
    const intent=$('kind').value==='intention';
    $('trigger').hidden=!intent;
    if(intent) $('source').value='user';
    $('source').disabled=!!r || intent;
    form.elements.event.required=intent;
  };
  $('kind').onchange=toggle;
  toggle();
  $('edit-help').textContent=offered?'這項提醒已送達。更正文字不會再次提醒。若要改條件，請先結束這一筆，再新增提醒。':
    r?'更正會保留歷史並停用依賴舊內容的推論。多個線索用逗號分開。':
    '儲存在「'+audiences[model.status.audience]+'」範圍。多個線索用逗號分開。';
  form.onsubmit=async e=>{
    e.preventDefault();
    $('save').disabled=true;
    try {
      const v=k=>form.elements[k].value.trim();
      const data={text:v('text')};
      for(const key of ['cues','avoid','needs','offers']) if(v(key)||(r&&key==='avoid')) data[key]=parseList(v(key));
      if(v('reference')) data.reference=v('reference');
      if(v('kind')==='intention' && !offered) data.when={event:v('event'),all:parseList(v('all'))};
      const result=r?await api('revise',{...address(r),reason:v('reason'),...data}):
        await api('observe',{kind:v('kind'),source:v('source'),...data});
      $('editor').close();
      setMode(offered?'intents':'current');
      notice(result.duplicate?'已經有相同的記憶，沒有重複新增。':
        (r?'更正已儲存，依賴舊內容的推論已停用。':'已記下。')+(result.proposals?.length?' 新增一則待確認的聯想。':''));
      await refresh(result.id,true);
    }catch(error){showError(error,$('editor').open?'edit-error':'notice');}
    finally{$('save').disabled=false;}
  };
  $('editor').showModal();
  $('text').focus();
}

function decision(title,label,content,submit,danger=false) {
  $('decision-title').textContent=title;
  $('decision-error').hidden=true;
  $('decision-body').replaceChildren(...content);
  $('confirm').textContent=label;
  $('confirm').classList.toggle('danger',danger);
  $('decisionform').onsubmit=async e=>{
    e.preventDefault();
    $('confirm').disabled=true;
    try {
      const {message,id}=await submit();
      $('decision').close();
      notice(message);
      await refresh(id,!!id);
    } catch(error) {showError(error,$('decision').open?'decision-error':'notice');}
    finally {$('confirm').disabled=false;}
  };
  $('decision').showModal();
}
function outcome(r,key) {
  const label=elem('label','實際結果或決定依據');
  const evidence=elem('textarea');
  evidence.required=true;evidence.maxLength=512;evidence.rows=3;evidence.name='evidence';
  label.append(evidence);
  const retire=['dismiss','hurt','cancel'].includes(key);
  const warning=retire?'這會停用這筆記憶及依賴它的推論，歷史紀錄仍會保留。':'回報會記錄為使用者的決定。';
  decision(verbs[key],verbs[key],[elem('p',summary(r)),label,elem('p',warning,'note')],async()=>{
    const after=await api('resolve',{...address(r),outcome:key,evidence:evidence.value,source:'user'});
    return {message:'已記錄「'+verbs[key]+'」。',id:retire||key==='done'?null:after.id};
  },retire);
}
function signal(r) {
  const event=r.when.event;
  const nodes=[elem('p','回報「'+event+'」已發生。請只勾選實際成立的條件。')];
  const choices=[];
  for(const item of r.when.all??[]) {
    const label=elem('label',undefined,'check');
    const input=elem('input');
    input.type='checkbox';input.value=item;
    label.append(input,document.createTextNode(item));
    choices.push(input);nodes.push(label);
  }
  nodes.push(elem('p','同一事件下所有條件符合的提醒，都會一起標記為「已提醒」。','note'));
  decision('回報事件','送出事件',nodes,async()=>{
    const {offered}=await api('signal',{event,facts:choices.filter(c=>c.checked).map(c=>c.value)});
    return {message:offered.length?'提醒 · '+offered.map(summary).join('／')+'　尚未代為執行。':'這次沒有符合全部條件的新提醒。',id:r.id};
  });
}
async function forget(r) {
  const preview=await api('forget',{id:r.id});
  const list=elem('ul');
  for (const item of preview.affected) {
    const row=elem('li');
    row.append(elem('code',item.id+' · v'+item.revision));
    list.append(row);
  }
  decision('預覽遺忘範圍','確認遺忘 '+preview.count+' 筆',[
    elem('p',summary(r)),elem('p','將從本機資料庫移除本筆、所有歷史版本及依賴它的記憶，共 '+preview.count+' 筆。','attention'),
    list,elem('p','無法在此復原。保留防止相同資料重播的指紋，外部來源、舊對話與備份不受影響。','note'),
  ],async()=>{
    const result=await api('forget',{id:r.id,confirm:preview.confirm});
    return {message:'已從本機記憶移除 '+result.removed+' 筆，含相依內容。'};
  },true);
}
function setMode(mode) {
  model.mode=mode;model.page=0;model.search=null;
  $('kinds').value='';
  $('query').value='';
  $('records').scrollTop=0;
}
function search() {
  const query=$('query').value.trim();
  if (!query) return;
  notice();
  model.page=0;model.mode='current';
  model.search={query,audience:$('audience').value};
  $('records').scrollTop=0;
  return refresh();
}
for(const [key,label] of Object.entries(kinds)) {
  $('kinds').append(option(key,label));
  $('kind').append(option(key,label));
}
for(const key of ['user','tool','agent','document']) $('source').append(option(key,sources[key]));
document.querySelectorAll('[data-mode]').forEach(el=>el.onclick=guard(()=>{notice();setMode(el.dataset.mode);return refresh();}));
document.querySelectorAll('[data-query]').forEach(el=>el.onclick=guard(()=>{$('query').value=el.dataset.query;return search();}));
document.querySelectorAll('.dismiss').forEach(el=>el.onclick=()=>el.closest('dialog').close());
$('new').onclick=()=>openEditor();
$('refresh').onclick=guard(()=>{notice();return refresh(model.selection,$('main').classList.contains('reading'));});
$('clear').onclick=guard(()=>{notice();setMode('current');return refresh();});
$('back').onclick=()=>{
  $('main').classList.remove('reading');
  document.querySelector('.record[aria-current=true]')?.focus();
};
$('kinds').onchange=guard(()=>{model.page=0;return refresh();});
$('prev').onclick=guard(()=>{model.page=Math.max(0,model.page-1);$('records').scrollTop=0;return refresh();});
$('next').onclick=guard(()=>{model.page++;$('records').scrollTop=0;return refresh();});
$('search').onsubmit=guard(e=>{e.preventDefault();return search();});
$('audience').onchange=guard(()=>{if(model.search)return search();});
$('query').onsearch=guard(()=>{if(!$('query').value && model.search){setMode('current');return refresh();}});
refresh().catch(error=>{$('space').textContent='未連線';$('entry').replaceChildren();showError(error);});
