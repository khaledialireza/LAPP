/* The Persian-language 30-day Polish track, as a native LAPP lesson panel.
   Progress uses LAPP's course-scoped store (and therefore the account sync). */
(() => {
  "use strict";
  const KEY = "plDaily30";
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const fa = n => Number(n).toLocaleString("fa-IR");
  const isDaily = L => L?.course === "pl" && Number.isInteger(L.daily?.day) && L.made === "pl-daily";
  const blank = () => ({ phase: "sentences", s: 0, w: 0, q: 0, sentences: [], words: [], answers: [], attempt: 0, complete: false });
  const clean = text => String(text).normalize("NFC").toLocaleLowerCase("pl-PL").trim();
  const read = store => store.get(KEY, {}) || {};
  function entry(all,L) { return all[L.id] ||= blank(); }
  function canOpen(L, lessons, store) {
    if (!isDaily(L) || L.daily.day === 1) return true;
    const all = read(store);
    if (all[L.id]?.complete || all[L.id]?.opened) return true;
    const prev = lessons.find(x => isDaily(x) && x.daily.day === L.daily.day-1);
    return !!prev && !!all[prev.id]?.complete;
  }
  function getData(L) {
    const tr = L.tr?.fa || Object.values(L.tr || {}).find(x=>x?.dailyGroups) || {};
    const pl = Array.isArray(L.transcript) ? L.transcript : L.transcript.split("\n");
    const sentences = pl.map((text,i)=>({pl:text,fa:tr.lines?.[i]||"",pron:tr.pronunciation?.[i]||"",kind:"sentence",index:i}));
    const groups = L.daily.groups.map((g,i)=>g.map((w,j)=>({...w, ...tr.dailyGroups?.[i]?.[j], kind:"word"})));
    const words = [...new Map(groups.flat().map(w=>[w.key,w])).values()];
    return {sentences,groups,words,tr};
  }
  function questions(L,p) {
    const {sentences,words}=getData(L), ws=words.filter(w=>w.fa&&!w.fa.includes("ضمیر بازتابی"));
    const chosen=[sentences[0],sentences[2],sentences[4],ws[(2+p.attempt)%ws.length],ws[(ws.length-1+p.attempt)%ws.length]];
    return chosen.map((item,i)=>{
      const pool=item.kind==="sentence"?sentences:words, alternatives=[];
      for(let j=1;j<=pool.length&&alternatives.length<3;j++){
        const w=pool[(i*3+j+p.attempt)%pool.length];
        if(w.fa&&w.fa!==item.fa&&!alternatives.includes(w.fa))alternatives.push(w.fa);
      }
      const correct=(L.daily.day-1+i*3+p.attempt)%4;
      alternatives.splice(correct,0,item.fa);
      return {item,options:alternatives,correct};
    });
  }
  const score = (L,p) => questions(L,p).filter((q,i)=>p.answers[i]===q.correct).length;
  function progress(L,store){
    if (!isDaily(L))return 0;
    const p=read(store)[L.id] || blank(), d=getData(L);
    if(p.complete)return 100;
    const n=d.words.filter(w=>p.words.includes(w.key)).length, s=d.sentences.filter(x=>p.sentences.includes(x.index)).length;
    return Math.round((s+n+(p.answers.length===5&&score(L,p)>=4?5:score(L,p)))/(d.words.length+10)*100);
  }
  function completeIfReady(L,p){
    const d=getData(L);
    if(d.sentences.every(s=>p.sentences.includes(s.index))&&d.words.every(w=>p.words.includes(w.key))&&p.answers.length===5&&score(L,p)>=4)p.complete=true;
  }
  function reset(L,store){
    const all=read(store); delete all[L.id]; store.set(KEY,all);
  }
  let audio=null, button=null, generation=0, audioLabel="";
  function stop(){
    ++generation;
    if(audio){audio.pause();audio=null;}
    if(button){button.classList.remove("pld-playing");button.setAttribute("aria-pressed","false");button=null;}
    audioLabel="";
    if("speechSynthesis" in window)window.speechSynthesis.cancel();
  }
  function lookup(text,lessons){
    const t=clean(text), normalized=t.replace(/[.!?;,:]+$/u,"");
    for(const L of lessons)if(isDaily(L))for(const [phrase,path] of Object.entries(L.daily.clips||{})){
      const p=clean(phrase);
      if(p===t||p.replace(/[.!?;,:]+$/u,"")===normalized)return path;
    }
    return null;
  }
  // Returns false if there is no recorded clip for the native LAPP word/phrase.
  function playNative(text,lessons,{rate=1,player,btn,onError}={}){
    const file=lookup(text,lessons);
    if(!file || !/^[a-f0-9]{20}\.mp3$/.test(file))return false;
    if(audio && audioLabel===file && btn && button===btn){stop();return true;}
    stop(); if(player&&!player.paused)player.pause();
    const seq=generation;
    audio=new Audio("content/lang/pl/audio/"+file);audioLabel=file;audio.playbackRate=rate;
    button=btn||null;
    if(button){button.classList.add("pld-playing");button.setAttribute("aria-pressed","true");}
    let ended=false;
    const finish=()=>{if(!ended&&seq===generation){ended=true;audio=null;audioLabel="";if(button){button.classList.remove("pld-playing");button.setAttribute("aria-pressed","false");button=null;}}};
    const fail=()=>{if(ended||seq!==generation)return;finish();onError?.();};
    audio.addEventListener("ended",finish,{once:true});audio.addEventListener("error",fail,{once:true});
    audio.play().catch(fail);return true;
  }
  function fallback(text,rate,onError){
    if(!("speechSynthesis" in window)){onError?.();return;}
    const u=new SpeechSynthesisUtterance(text);u.lang="pl-PL";u.rate=rate;
    const voice=speechSynthesis.getVoices().find(v=>v.lang.toLowerCase().startsWith("pl"));
    if(voice)u.voice=voice;u.onerror=()=>onError?.();
    speechSynthesis.speak(u);
  }
  function mount(el,{lesson:L,lessons,store,player,onChange,onNext,onKnown,onActivity,toast}){
    if(!isDaily(L)){el.hidden=true;return;}
    el.hidden=false;el.dir="rtl";
    let all=read(store), p=entry(all,L);p.opened=true;
    const d=getData(L), n=d.words.length;
    const pct=progress(L,store);
    const ui=(s)=>esc(s);
    const status=(item,ep)=>item.kind==="sentence"?ep.sentences.includes(item.index):ep.words.includes(item.key);
    const buttons=(item,li=L)=>`<div class="pld-audio"><button class="btn ghost pld-say" data-pl-action="say" data-pl-text="${ui(item.pl)}" aria-label="شنیدن تلفظ لهستانی">▶ شنیدن</button><button class="btn ghost" data-pl-action="slow" data-pl-text="${ui(item.pl)}">آهسته</button><button class="btn ghost" data-pl-action="copy" data-pl-text="${ui(item.pl)}">کپی</button></div>`;
    const mark=(item,ep,li=L)=>`<button class="btn ${status(item,ep)?"pld-marked":"ghost"}" data-pl-action="mark" data-pl-kind="${item.kind}" data-pl-key="${ui(item.kind==="sentence"?item.index:item.key)}" data-pl-lesson="${li.id}" aria-pressed="${status(item,ep)}">${status(item,ep)?"✓ یادگرفته‌شده":"یاد گرفتم"}</button>`;
    const itemCard=(item,ep,li=L)=>`<article class="pld-card ${status(item,ep)?"pld-known":""}"><strong class="pld-polish" dir="ltr" lang="pl">${ui(item.pl)}</strong><div class="pld-meaning">${ui(item.fa)}</div><div class="pld-pron"><span>تلفظ تقریبی:</span> ${ui(item.pron)}</div>${buttons(item,li)}${mark(item,ep,li)}</article>`;
    const bar=(phase,label)=>`<button class="pld-tab ${p.phase===phase?"on":""}" data-pl-action="phase" data-pl-value="${phase}" aria-pressed="${p.phase===phase}">${label}</button>`;
    let body="";
    if(p.phase==="sentences"){
      const i=Math.max(0,Math.min(4,p.s));
      body=`<div class="pld-sub"><b>جملهٔ ${fa(i+1)} از ۵</b><span>${fa(p.sentences.length)} یادگرفته‌شده</span></div>${itemCard(d.sentences[i],p)}<div class="pld-pages">${d.sentences.map((s,j)=>`<button class="${j===i?"cur":status(s,p)?"done":""}" data-pl-action="sentence" data-pl-value="${j}" aria-label="جملهٔ ${fa(j+1)}">${fa(j+1)}</button>`).join("")}</div><div class="pld-foot"><button class="btn ghost" data-pl-action="prev" ${i===0?"disabled":""}>قبلی</button><button class="btn big" data-pl-action="next">${i===4?"واژه‌ها و عبارت‌ها":"جملهٔ بعد"}</button></div>`;
    }else if(p.phase==="words"){
      const i=Math.max(0,Math.min(4,p.w));
      body=`<div class="pld-sub"><b>واژه‌های جملهٔ ${fa(i+1)} از ۵</b><span>${fa(p.words.length)} از ${fa(n)}</span></div><div class="pld-context"><b dir="ltr" lang="pl">${ui(d.sentences[i].pl)}</b><span>${ui(d.sentences[i].fa)}</span></div><div class="pld-words">${d.groups[i].map(x=>itemCard(x,p)).join("")}</div><div class="pld-foot"><button class="btn ghost" data-pl-action="prev">${i===0?"جمله‌ها":"گروه قبلی"}</button><button class="btn ghost" data-pl-action="markGroup">همه را یاد گرفتم</button><button class="btn big" data-pl-action="next">${i===4?"آزمون":"گروه بعد"}</button></div>`;
    }else if(p.phase==="quiz"){
      const qs=questions(L,p), finished=p.answers.length===5;
      if(finished){
        const result=score(L,p), passed=result>=4;
        body=`<div class="pld-result"><div class="pld-score">${fa(result)} از ۵</div><h3>${passed?"آفرین! آزمون را گذراندی":"تمرین و تلاش دوباره"}</h3><p>${p.complete?(L.daily.day===30?"دورهٔ ۳۰ روزه را کامل کردی!":"روز بعد در دسترس است."):passed?"برای تکمیل درس، همهٔ جمله‌ها و واژه‌ها را علامت بزن.":"حداقل ۴ پاسخ درست لازم است."}</p>${qs.map((q,i)=>`<div class="pld-answer"><b dir="ltr" lang="pl">${ui(q.item.pl)}</b><span>${ui(q.item.fa)}</span><strong>${p.answers[i]===q.correct?"✓":"✗"}</strong></div>`).join("")}<div class="pld-foot"><button class="btn ghost" data-pl-action="retry">آزمون دوباره</button>${p.complete&&L.daily.day<30?'<button class="btn big" data-pl-action="nextDay">روز بعد</button>':!p.complete&&passed?'<button class="btn big" data-pl-action="missing">تمرین موارد باقی‌مانده</button>':""}</div></div>`;
      }else{
        const i=Math.min(p.q,p.answers.length,4), q=qs[i], answered=Number.isInteger(p.answers[i]);
        body=`<div class="pld-sub"><b>پرسش ${fa(i+1)} از ۵</b><span>معنی صحیح را انتخاب کن</span></div><div class="pld-question"><b dir="ltr" lang="pl">${ui(q.item.pl)}</b>${buttons(q.item)}</div><div class="pld-options">${q.options.map((x,j)=>`<button class="btn ghost ${answered?(j===q.correct?"correct":j===p.answers[i]?"wrong":""):""}" data-pl-action="answer" data-pl-value="${j}" ${answered?"disabled":""}>${ui(x)}</button>`).join("")}</div>${answered?`<p class="pld-feedback">${p.answers[i]===q.correct?"✓ درست":"پاسخ درست: "+ui(q.item.fa)}</p>`:""}<div class="pld-foot"><button class="btn ghost" data-pl-action="phase" data-pl-value="words">مرور واژه‌ها</button><button class="btn big" data-pl-action="next" ${answered?"":"disabled"}>پرسش بعد</button></div>`;
      }
    }else{
      const eligible=lessons.filter(x=>isDaily(x)&&canOpen(x,lessons,store)&&x.daily.day<=L.daily.day);
      const review=eligible.find(x=>x.id===p.review)||L, rd=getData(review), rp=entry(all,review);
      body=`<div class="pld-sub"><b>مرور درس‌های بازشده</b><select class="pld-select" data-pl-review aria-label="انتخاب روز">${eligible.map(x=>`<option value="${x.id}" ${x.id===review.id?"selected":""}>روز ${fa(x.daily.day)} · ${ui(getData(x).tr.title)}</option>`).join("")}</select></div><input class="pld-search" data-pl-search type="search" placeholder="جست‌وجوی فارسی یا لهستانی"><div class="pld-words">${[...rd.sentences,...rd.words].map(x=>`<div class="pld-review-item" data-search="${ui(clean(x.pl+" "+x.fa+" "+x.pron))}">${itemCard(x,rp,review)}</div>`).join("")}</div>`;
    }
    el.innerHTML=`<div class="pld-head"><div><h2>روز ${fa(L.daily.day)} از ۳۰</h2><p>${ui(d.tr.title)} · ${ui(d.tr.summary)}</p></div><span class="pld-percent">${fa(pct)}٪</span></div><div class="pld-tabs">${bar("sentences","جمله‌ها")}${bar("words","واژه‌ها")}${bar("quiz","آزمون")}${bar("review","مرور")}</div><div class="pld-body">${body}</div><div class="pld-tip"><b>نکتهٔ کاربردی</b><p>${ui(d.tr.tip)}</p><small>تلفظ فارسی تقریبی است؛ صوت لهستانی را گوش کن.</small></div>`;
    const notify=msg=>toast?.(msg);
    const save=(affected=L)=>{
      completeIfReady(affected,entry(all,affected));
      store.set(KEY,all);
      if(entry(all,affected).complete){
        const done=store.get("done",[]);
        if(!done.includes(affected.id))store.set("done",[...done,affected.id]);
      }
      onChange();
    };
    el.onchange=e=>{if(e.target.matches("[data-pl-review]")){p.review=Number(e.target.value);save();}};
    el.oninput=e=>{if(e.target.matches("[data-pl-search]")){const q=clean(e.target.value);el.querySelectorAll(".pld-review-item").forEach(x=>x.hidden=!x.dataset.search.includes(q));}};
    el.onclick=async e=>{
      const b=e.target.closest("[data-pl-action]");if(!b||b.disabled)return;
      const a=b.dataset.plAction,v=b.dataset.plValue;
      if(a==="say"||a==="slow"){
        const rate=a==="slow"?.72:1, text=b.dataset.plText, err=()=>notify("فایل صوتی در دسترس نیست؛ صدای دستگاه را امتحان کن.");
        if(!playNative(text,lessons,{rate,player,btn:b,onError:()=>{err();fallback(text,rate,err)}}))fallback(text,rate,err);
        return;
      }
      if(a==="copy"){
        try{await navigator.clipboard.writeText(b.dataset.plText);notify("متن کپی شد.");}catch{notify("متن لهستانی را انتخاب و کپی کن.");}return;
      }
      stop();
      if(a==="mark"){
        const x=lessons.find(x=>x.id===Number(b.dataset.plLesson))||L, ep=entry(all,x);
        const field=b.dataset.plKind==="sentence"?"sentences":"words", key=field==="sentences"?Number(b.dataset.plKey):b.dataset.plKey, arr=ep[field];
        ep[field]=arr.includes(key)?arr.filter(k=>k!==key):[...arr,key];
        if(field==="words"&&ep.words.includes(key))onKnown?.(key);
        if(ep[field].includes(key))onActivity?.();
        save(x);return;
      }
      if(a==="phase")p.phase=v;
      if(a==="sentence")p.s=Number(v);
      if(a==="prev"){if(p.phase==="sentences")p.s=Math.max(0,p.s-1);else if(p.w>0)p.w--;else p.phase="sentences";}
      if(a==="next"){if(p.phase==="sentences"){if(p.s<4)p.s++;else p.phase="words";}else if(p.phase==="words"){if(p.w<4)p.w++;else p.phase="quiz";}else p.q=Math.min(4,p.q+1);}
      if(a==="markGroup"){for(const w of d.groups[p.w]){if(!p.words.includes(w.key)){p.words.push(w.key);onKnown?.(w.key);}}onActivity?.();}
      if(a==="answer"){const i=Math.min(p.q,p.answers.length,4);if(!Number.isInteger(p.answers[i])){p.answers[i]=Number(v);onActivity?.();}}
      if(a==="retry"){p.answers=[];p.q=0;p.attempt++;}
      if(a==="missing"){const i=d.sentences.findIndex(s=>!p.sentences.includes(s.index));if(i>=0){p.s=i;p.phase="sentences";}else{p.w=Math.max(0,d.groups.findIndex(g=>g.some(w=>!p.words.includes(w.key))));p.phase="words";}}
      if(a==="nextDay"){store.set(KEY,all);onNext?.();return;}
      save();
    };
  }
  window.PolishDaily={isDaily,canOpen,progress,reset,stop,playNative,mount};
})();
