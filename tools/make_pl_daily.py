"""Generate LAPP Polish daily lesson metadata from the reviewed bilingual source."""
from pathlib import Path
import json, hashlib, re
ROOT=Path(__file__).resolve().parents[1]
src=(ROOT/"tools/pl_daily_source.txt").read_text("utf-8").splitlines()
titles=["Powitania i pożegnania","Uprzejme prośby","Przedstawianie się","W kawiarni","Codzienne zakupy","Liczby i ceny","Pytanie o drogę","Transport publiczny","Czas i spotkania","W restauracji","Mieszkanie","Telefon i internet","W aptece","U lekarza","W urzędzie","Karta pobytu","Poczta i paczki","Bank i płatności","Kupowanie ubrań","Pogoda i pory roku","Przyjaciele i rodzina","Czas wolny i zaproszenia","Codzienne czynności","Szukanie pracy","Rozmowa kwalifikacyjna","W pracy","Rozmowa telefoniczna","W podróży","Przeszłość i przyszłość","Samodzielna rozmowa"]
dictionary, fa_dict={},{}
days=[]
def write(path,data):
    p=ROOT/path
    p.parent.mkdir(parents=True,exist_ok=True)
    p.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n","utf-8")
def audio(text):
    return hashlib.sha256(text.casefold().encode("utf-8")).hexdigest()[:20]+".mp3"
def key(word):return word.casefold()
def pos(word):
    if " " in word:return "عبارت"
    if word.lower() in ["czy","jak","gdzie","ile","kiedy","co","jaki","jakie","która","którym","której"]:return "کلمهٔ پرسشی"
    if word.lower() in ["w","na","z","do","od","za","o","dla","bez","nad","po"]:return "حرف اضافه"
    if word.lower() in ["i","ale"]:return "حرف ربط"
    if word.lower() in ["się","to","mnie","mi","tobą","pan","pana","panem","moje","mój","ten","coś"]:return "ضمیر"
    return "واژه"
for line in src:
    if line.startswith("#"):
        title,summary,tip=line[1:].split("|")
        days.append(dict(title=title,summary=summary,tip=tip,rows=[]))
    else:
        pl,fa,pron,terms=line.split("|")
        items=[]
        for entry in terms.split(";"):
            text,meaning,p=entry.split("~")
            k=key(text)
            dictionary.setdefault(k,{"p":pos(text),"f":[]})
            old=fa_dict.setdefault(k,{"m":meaning,"g":"تلفظ تقریبی: "+p})
            if meaning not in old["m"].split(" | "):old["m"]+=" | "+meaning
            items.append({"key":k,"pl":text,"fa":meaning,"pron":p})
        days[-1]["rows"].append(dict(pl=pl,fa=fa,pron=pron,items=items))
assert len(days)==30 and all(len(d["rows"])==5 for d in days)
index_path=ROOT/"content/index.json"
index_text=index_path.read_text("utf-8")
idx=json.loads(index_text)
pl_course=next(c for c in idx["courses"] if c["code"]=="pl")
assert not pl_course["lessons"],"Polish lessons exist: do not overwrite"
for i,d in enumerate(days,1):
    # The original nine shipped German lessons use IDs 1–9.
    lid=9+i
    folder=f"{lid:02d}-pl-daily-{i:02d}"
    pl_course["lessons"].append(folder)
    rows=d["rows"]
    keys=list(dict.fromkeys(t["key"] for row in rows for t in row["items"]))
    utterances={}
    for row in rows:
        utterances[row["pl"]]=audio(row["pl"])
        for t in row["items"]:utterances[t["pl"]]=audio(t["pl"])
    lesson={
        "id":lid,"course":"pl","type":"lesson","title":titles[i-1],
        "level":"A1" if i<=20 else "A2","audio":"audio.mp3","made":"pl-daily",
        "phrases":[r["pl"] for r in rows],"transcript":[r["pl"] for r in rows],"timings":[],
        "words":keys,"focus":[],"speak":{"topics":[],"cues":[]},
        "daily":{"day":i,"groups":[[{"key":t["key"],"pl":t["pl"]} for t in r["items"]] for r in rows],"clips":utterances}
    }
    tr={
        "title":d["title"],"summary":d["summary"],"tip":d["tip"],
        "phrases":[r["fa"] for r in rows],"phraseNotes":["تلفظ تقریبی: "+r["pron"] for r in rows],
        "lines":[r["fa"] for r in rows],"pronunciation":[r["pron"] for r in rows],
        "dailyGroups":[[{"fa":t["fa"],"pron":t["pron"]} for t in r["items"]] for r in rows],
        "scenes":[],"topics":[],"cues":[],"focus":[]
    }
    write(Path("content/lessons")/folder/"lesson.json",lesson)
    write(Path("content/lessons")/folder/"fa.json",tr)
pattern=r'(\{"code":"pl"[^\n]*?"lessons":\s*)\[\s*\]'
new_text,count=re.subn(pattern,lambda m:m.group(1)+json.dumps(pl_course["lessons"],ensure_ascii=False),index_text,count=1)
assert count==1 and json.loads(new_text)==idx,"Unexpected index format; update manually without reformatting"
index_path.write_text(new_text,"utf-8")
write(Path("content/lang/pl/dict.json"),dictionary)
write(Path("content/lang/fa/dict.pl.json"),fa_dict)
print(f"{len(days)} lessons; {sum(len(d['rows']) for d in days)} sentences; {len(dictionary)} dictionary entries; {len(set(audio(t) for d in days for r in d['rows'] for t in [r['pl']]+[x['pl'] for x in r['items']]))} audio clips")
