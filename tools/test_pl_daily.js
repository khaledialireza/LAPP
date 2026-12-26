/* Test the 30-day curriculum, quiz, resume and lock state without browser/network. */
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const root=path.join(__dirname,".."), read=p=>JSON.parse(fs.readFileSync(path.join(root,p),"utf8"));
const lessons=read("content/index.json").courses.find(c=>c.code==="pl").lessons.map(dir=>{let L=read("content/lessons/"+dir+"/lesson.json");return {...L,dir,transcript:L.transcript.join("\n"),tr:{fa:read("content/lessons/"+dir+"/fa.json")}}});
assert.equal(lessons.length,30);
const dict=read("content/lang/pl/dict.json"), fa=read("content/lang/fa/dict.pl.json");
let memory={};
const store={get:(k,d)=>structuredClone(memory[k]??d),set:(k,v)=>memory[k]=structuredClone(v)};
const ctx={window:{},console};vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(root,"ui/polish-daily.js"),"utf8"),ctx);
const api=ctx.window.PolishDaily;
let html="",el={set innerHTML(x){html=x},get innerHTML(){return html},hidden:false};
function mount(lesson){api.mount(el,{lesson,lessons,store,toast:()=>{},onChange:()=>mount(lesson),onKnown:()=>{},onActivity:()=>{},onNext:()=>{}});}
async function click(action,data={}){await el.onclick({target:{closest:()=>({dataset:{plAction:action,...data},disabled:false})}});}
(async()=>{
 for(const L of lessons){
  assert(api.canOpen(L,lessons,store));
  const next=lessons.find(x=>x.daily.day===L.daily.day+1);if(next)assert(!api.canOpen(next,lessons,store));
  assert.equal(L.phrases.length,5);assert.equal(L.daily.groups.length,5);
  for(const [i,g] of L.daily.groups.entries()){
   assert.equal(g.length,L.tr.fa.dailyGroups[i].length);
   for(const w of g){assert(dict[w.key]&&fa[w.key]);assert.match(L.daily.clips[w.pl],/^[a-f0-9]{20}\.mp3$/)}
  }
  mount(L);
  for(let i=0;i<5;i++){await click("mark",{plKind:"sentence",plKey:String(i),plLesson:String(L.id)});await click("next")}
  assert.match(html,/واژه‌های جمله/);
  for(let i=0;i<5;i++){await click("markGroup");await click("next")}
  assert.match(html,/پرسش/);
  for(let i=0;i<5;i++){const correct=(L.daily.day-1+i*3)%4;await click("answer",{plValue:String(correct)});if(i!==4)await click("next")}
  assert.equal(api.progress(L,store),100);assert.match(html,/آفرین/);
  if(next)assert(api.canOpen(next,lessons,store));
  await click("phase",{plValue:"review"});assert.match(html,/مرور درس‌های بازشده/);
  mount(L);assert.match(html,/مرور درس‌های بازشده/);
 }
 assert.equal(Object.keys(memory.plDaily30).filter(k=>memory.plDaily30[k].complete).length,30);
 console.log("PASS: 30 sequential lessons, 150 sentence marks, vocabulary marks, 150 quiz answers, locks/unlocks, review and session restore. Dictionary and clip references verified.");
})().catch(err=>{console.error(err);process.exit(1)});
