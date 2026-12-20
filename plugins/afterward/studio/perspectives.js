'use strict';

// Owner controls share the existing authenticated API, confirmation dialog
// and memory editor. No stored text is evaluated or used as markup.
const notebook=(()=>{
  const pane=$('journey'), timeline=$('timeline'), picker=$('participant-list');
  const exposure={unknown:'先前接觸情況不明',fresh:'本次尚未接觸舊答案',exposed:'先前看過舊答案',reconstruction:'事後重做'};
  const opening={material:'只給當前素材',method:'也可先給方法',full:'也可先給舊資料'};
  const via={handoff:'他人交接',tool:'工具觀察',participated:'親身參與',inference:'事後推測'};
  const shares={material:'當前素材',history:'揭曉舊資料',method:'只交接方法'};
  const stages={first:'初判',later:'再判斷',correction:'更正'};
  const stamp=s=>new Date(s).toLocaleString('zh-TW',{hour12:false});
  const note=text=>elem('p',text,'note');
  const receiptLabel=e=>e.method?.action??e.text;
  let entries=[], selected, cutoff, generation=0;
  function field(name,label,max,items,required=true) {
    const wrap=elem('label',label);
    const input=elem(items?'select':max>280?'textarea':'input');
    input.required=required;
    input.name=name;
    input.autocomplete='off';
    if(items) for(const [key,text] of Object.entries(items)) input.append(option(key,text));
    else input.maxLength=max;
    wrap.append(input);
    return wrap;
  }
  const values=()=>Object.fromEntries([...new FormData($('decisionform'))].filter(([,v])=>v.trim()));
  function create() {
    const subject=field('subject','要一起看的事',120);
    subject.firstElementChild.value=entries.find(e=>e.id===selected)?.subject??'';
    decision('建立視角','建立',[
      note('同一件事請沿用相同主題，才能比較。用中性名稱，避免主題先透露答案。'),
      subject,field('participant','夥伴代稱',64),
      field('opening','初判前可以交付',0,opening),field('exposure','已知情況',0,exposure),
      note('第一次建立後，這個工作區的資料庫會升級至格式 3。舊版無法開啟，請先確認其他使用者已更新。')
    ],async()=>{
      const {id}=await api('perspective',values());
      cutoff=undefined;
      return {message:'已建立。把開場指令放在新對話的最前面。',id};
    });
  }

  function judgeView(v) {
    const list=v.steps.filter(e=>e.type==='receipt');
    const previous=v.steps.findLast(e=>e.type==='judgment');
    const options=previous?{...(list.some(e=>e.step>previous.step)?{later:stages.later}:{}),correction:stages.correction}:{first:stages.first};
    const checks=list.map(e=>{
      const label=elem('label',undefined,'check');
      const input=elem('input');input.type='checkbox';input.value=e.id;
      label.append(input,document.createTextNode((previous && e.step>previous.step?'新收到 · ':'')+receiptLabel(e)));
      return label;
    });
    const items=[note(v.participant+' · '+v.subject),field('stage','這次記下',0,options),
      field('choice','決定怎麼做',240),field('reason','可核對的簡短理由',480),
      field('check','什麼會讓自己改變主意？（選填）',300,null,false)];
    if(previous && list.length) items.push(field('interpretation','現在怎麼理解當時的事？（選填）',480,null,false));
    if(checks.length) items.push(note('只勾選這次採用的依據。再判斷至少選一項新收到的資料。'),...checks);
    decision(previous?'保留原判，另記變化':'留下初判','記下判斷',items,async()=>{
      const uses=checks.map(el=>el.firstElementChild).filter(e=>e.checked).map(e=>e.value);
      await api('judge',{perspective:v.id,expected:v.revision,...values(),uses});
      return {message:'已記下這次的決定與依據。',id:v.id};
    });
  }

  async function release(v) {
    const ticket=generation;
    const before=v.initial==='unrecorded';
    const allowed=Object.entries(shares).filter(([key])=>!before || key==='material' ||
      v.opening==='full' || (key==='method' && v.opening==='method'));
    const share=field('share','交付內容',0,Object.fromEntries(allowed));
    const channel=field('via','這位夥伴怎麼得知',0,via);
    const source=field('source','來源',0,{});
    const select=source.firstElementChild;
    const next=button('再載入記憶',async()=>{await load();sync();});
    const preview=note('');
    const rows=new Map();
    const add=(item,label)=>{
      rows.set(item.id,item);
      select.append(option(item.id,label));
    };
    let offset=0;
    async function load() {
      next.disabled=true;
      try {
        const {records}=await api('list',{limit:50,offset});
        for(const r of records) if(['active','accepted'].includes(r.state) &&
          !['document','reflection'].includes(r.source)) add(r,kinds[r.kind]+' · '+summary(r).slice(0,80));
        offset+=records.length;
        next.hidden=records.length<50;
      } finally { next.disabled=false; }
    }
    await load();
    if(ticket!==generation) return;
    const from=field('from','也可從另一位夥伴的判斷交接',0,{'':'選用上方記憶'},false);
    const choices=from.firstElementChild;
    for(const entry of entries) if(entry.id!==v.id) choices.append(option(entry.id,entry.participant+' · '+entry.subject));
    const judgment=field('decision','來源判斷',0,{});
    const decisions=judgment.firstElementChild;
    const details=elem('div');
    details.append(from,judgment,field('applies','什麼情況適用',240),
      field('action','可轉交的做法',400),field('except','遇到什麼例外要改變做法',240),
      note('只把以上三欄交給對方。請先確認可以分享，省略姓名、舊答案與個別經歷。'));
    const explain=()=>{
      const row=rows.get(select.value);
      preview.textContent=row?summary(row)+' · 第 '+row.revision+' 版':'找不到合適的來源，請先在「記憶」新增一筆可用資料。';
    };
    function sync() {
      const mode=share.firstElementChild.value, hand=mode==='method';
      const useDecision=hand && Boolean(choices.value);
      channel.hidden=hand;details.hidden=!hand;
      for(const el of details.querySelectorAll('input,textarea,select')) el.disabled=!hand;
      channel.firstElementChild.disabled=hand;
      for(const el of [source,preview]) el.hidden=useDecision;
      select.disabled=useDecision;
      judgment.hidden=!useDecision;decisions.disabled=!useDecision;
      if(!useDecision) {
        for(const el of select.options) {
          const r=rows.get(el.value);
          el.disabled=el.hidden=mode==='material'? !r.text || !['fact','episode'].includes(r.kind) || !['tool','user'].includes(r.source)
            : !hand && !r.text;
        }
        if(!select.selectedOptions[0] || select.selectedOptions[0].disabled)
          select.value=[...select.options].find(e=>!e.disabled)?.value??'';
        const origin=channel.firstElementChild;
        for(const opt of origin.options) opt.disabled=opt.value==='participated' && mode!=='material' ||
          opt.value==='tool' && rows.get(select.value)?.source!=='tool';
        if(origin.selectedOptions[0]?.disabled) origin.value='handoff';
        explain();
      }
    }
    choices.onchange=guard(async()=>{
      const id=choices.value;
      decisions.replaceChildren();
      sync();
      if(!id) return;
      const other=await api('replay',{perspective:id});
      if(choices.value!==id) return;
      const e=other.steps.findLast(e=>e.type==='judgment');
      if(e && other.coverage!=='incomplete') decisions.append(option(e.id,stages[e.stage]+' · '+e.choice));
      else decisions.append(option('','這位夥伴還沒有可交接的判斷'));
    });
    select.onchange=sync;
    share.firstElementChild.onchange=sync;
    sync();
    decision('交付給'+v.participant,'確認交付',[
      note(v.subject+' · 只交付已獲准的內容。這一步會記下交付時間，無法證明對方已讀。'),
      share,source,preview,next,channel,details,field('facts','已核對的適用條件（選填，逗號分隔）',1200,null,false)
    ],async()=>{
      const {share,via,source,decision,applies,action,except,facts}=values();
      const ref=decision?{id:decision,revision:1}:address(rows.get(source));
      await api('deliver',{perspective:v.id,expected:v.revision,...ref,share,via:via??'handoff',
        facts:parseList(facts??''),...(share==='method'?{method:{applies,action,except}}:{})});
      return {message:'已交付。請讓夥伴再讀一次自己的視角。',id:v.id};
    });
  }

  function renderStep(e,v) {
    const item=elem('li');
    if(e.type==='judgment') {
      item.append(note(stages[e.stage]+' · '+stamp(e.decidedAt)),elem('h3',e.choice),elem('p',e.reason));
      if(e.interpretation) item.append(elem('p','後來的理解　'+e.interpretation,'insight'));
      if(e.check) item.append(note('仍待核對　'+e.check));
      if(e.uses.length) item.append(note('採用第 '+e.uses.map(id=>v.steps.find(s=>s.id===id)?.step).join('、')+' 筆'));
    } else {
      item.append(note(via[e.via]+' · '+stamp(e.deliveredAt)+' 收到'));
      if(e.method) item.append(elem('h3',e.method.action),metaList([['適用',e.method.applies],['例外',e.method.except]]));
      else item.append(elem('p',e.text),note(stamp(e.happenedAt)+' 發生　'+stamp(e.recordedAt)+' 收錄'));
      const origin=elem('details');
      origin.append(elem('summary','核對交付來源'),elem('code',e.sourceId+' · v'+e.sourceRevision));
      if(e.versionAt) origin.append(note('這一版的時間　'+stamp(e.versionAt)));
      item.append(origin);
    }
    item.value=e.step;
    return item;
  }

  async function compareViews(v,ids) {
    const ticket=++generation;
    const report=await api('compare',{perspectives:ids,asOf:cutoff});
    if(ticket!==generation) return;
    const result=elem('div',undefined,'comparison');
    const headline={'incomplete':'有人的判斷或依據不完整','same-wording':'現在的選擇相同','different-choices':'現在仍有不同的選擇'};
    result.append(elem('h2',headline[report.comparison]),note('引用的資料可追到 '+report.distinctSources+
      ' 個來源。只交接方法不增加觀察次數，來源不同也不保證獨立。'));
    for(const p of report.positions) {
      const block=section(p.participant);
      block.append(note('初判　'+(p.first??'沒有可用紀錄')),elem('p',p.choice??'無法完整回看','statement'));
      if(p.reason) block.append(elem('p',p.reason));
      if(p.check) block.append(note('可再確認　'+p.check));
      if(p.interpretation) block.append(note('後來的理解　'+p.interpretation));
      result.append(block);
    }
    if(report.roots.length) {
      const origin=section('追到同一份資料的人');
      for(const r of report.roots) origin.append(elem('p',r.participants.join('、')+' · '+sources[r.source]),elem('code',r.id));
      result.append(origin);
    }
    result.append(button('回到'+v.participant+'的歷程',()=>show(v.id)));
    timeline.replaceChildren(result);
    timeline.focus();
  }

  function controls(v) {
    const panel=$('view-controls');
    panel.replaceChildren();
    const peers=entries.filter(e=>e.id!==v.id && e.subject===v.subject);
    if(peers.length) {
      const box=section('和誰比較？');
      const checks=[];
      for(const peer of peers) {
        const label=elem('label',undefined,'check');
        const c=elem('input');c.type='checkbox';c.value=peer.id;c.checked=checks.length<7;
        checks.push(c);
        label.append(c,document.createTextNode(peer.participant));box.append(label);
      }
      const compare=button('比較判斷',()=>compareViews(v,[v.id,...checks.filter(c=>c.checked).map(c=>c.value)]),'','compare');
      const update=()=>{const n=checks.filter(c=>c.checked).length;compare.disabled=n<1 || n>7;};
      for(const input of checks) input.onchange=update;
      box.append(compare,note('可再選 1 至 7 位同主題的夥伴。'));
      panel.append(box);
    }
    if(!cutoff) {
      const start=section('新對話開場指令');
      const prefix='[[afterward:view='+v.id+']]';
      if(model.status.demo) start.append(note('這是獨立示範。使用自己的工作區建立視角後，這裡會顯示可貼入 Codex 的指令。'));
      else {
        start.append(elem('code',prefix));
        if(navigator.clipboard) start.append(button('複製開場指令',async e=>{
          const target=e.currentTarget;
          try { await navigator.clipboard.writeText(prefix); target.textContent='已複製'; }
          catch { target.textContent='請選取上方指令複製'; }
        }));
        start.append(note('貼在同一工作區新對話的開頭，再寫下任務。該對話只會讀取此視角的 Afterward 資料。其他工具與檔案須另行隔離。'));
      }
      panel.append(start);
      if(writable() && v.audience===model.status.audience) panel.append(button('遺忘這個視角',()=>forget({...v,text:v.subject+' · '+v.participant}),'plain danger','forget-view'));
    }
  }
  async function show(id) {
    const ticket=++generation;
    selected=id;
    $('present').disabled=!cutoff;
    $('cutoff').hidden=!id;
    $('view-controls').replaceChildren();
    timeline.replaceChildren();
    if(!id) {
      timeline.append(empty('還沒有視角','為一件事建立兩個視角。各自先留下判斷，再交付新證據，比較誰改變了想法。'));
      return;
    }
    picker.value=id;
    const v=await api('replay',{perspective:id,asOf:cutoff});
    if(ticket!==generation) return;
    const title=elem('div',undefined,'view-title');
    title.append(elem('h2',v.participant+' · '+v.subject),note([exposure[v.exposure],opening[v.opening],audiences[v.audience]].join('　')));
    timeline.append(title);
    if(!cutoff && v.audience!==model.status.audience)
      timeline.append(note('目前只能閱讀。要交付資料或留下判斷，請用「'+audiences[v.audience]+'」層級開啟這個視角。'));
    if(cutoff) timeline.append(elem('p','回看至 '+stamp(cutoff)+'。只顯示仍可取得的紀錄。','insight'));
    if(v.coverage==='incomplete') timeline.append(elem('p','部分內容已更正、過期或移除。請另開視角並標明是否看過舊答案。','attention'));
    if(!cutoff && writable() && v.audience===model.status.audience && v.coverage!=='incomplete' && v.steps.length<64) {
      const actions=elem('div',undefined,'buttons');
      actions.append(button('交付資料',()=>release(v),'','deliver'),button(v.initial==='unrecorded'?'留下初判':'補充或更正',()=>judgeView(v),'solid','judge'));
      timeline.append(actions);
    }
    if(v.initial==='unrecorded') timeline.append(note('尚無初判紀錄。現在重新推想，無法代表當時的決定。'));
    if(!v.steps.length) timeline.append(empty('先讓這一次有自己的開始','可以先交付這次的材料，或直接留下判斷。沒有交付紀錄，表示接觸情況未知。'));
    const history=elem('ol',undefined,'history');
    for(const e of v.steps) history.append(renderStep(e,v));
    timeline.append(history);
    controls(v);
  }
  async function refresh(prefer,more=false) {
    const ticket=++generation;
    const {perspectives}=await api('perspectives',{offset:more?entries.length:0,limit:50});
    if(ticket!==generation) return;
    entries=more?[...entries,...perspectives]:perspectives;
    const id=prefer??selected;
    if(!more && id && !entries.some(e=>e.id===id)) {
      try {
        const v=await api('replay',{perspective:id});
        if(ticket!==generation) return;
        entries.push(v);
      } catch(e) { if(e.code!=='NOT_FOUND') throw e; }
    }
    if(ticket!==generation) return;
    $('more-views').hidden=perspectives.length<50;
    $('create-view').disabled=!writable();
    picker.replaceChildren(...entries.map(e=>option(e.id,e.participant+' · '+e.subject)));
    picker.disabled=!entries.length;
    return show(entries.find(e=>e.id===id)?.id??entries[0]?.id);
  }
  async function change(active) {
    ++generation;
    notice();
    $('main').classList.remove('reading');
    $('journey-tab').setAttribute('aria-pressed',String(active));
    $('library-tab').setAttribute('aria-pressed',String(!active));
    pane.hidden=!active;
    for(const node of [$('desk'),document.querySelector('.heading'),$('new')]) node.hidden=active;
    if(active) {
      ++epoch;
      return refresh();
    }
    timeline.replaceChildren();
    return window.refresh(model.selection);
  }
  $('create-view').onclick=create;
  $('journey-tab').onclick=guard(()=>change(true));
  $('library-tab').onclick=guard(()=>change(false));
  $('more-views').onclick=guard(()=>refresh(selected,true));
  picker.onchange=guard(()=>{notice();return show(picker.value);});
  $('cutoff').onsubmit=guard(e=>{e.preventDefault();notice();cutoff=new Date($('as-of').value).toISOString();return show(selected);});
  $('present').onclick=guard(()=>{notice();cutoff=undefined;$('as-of').value='';return show(selected);});
  return {refresh};
})();
