"""Use LAPP Studio's established Polish Piper voice to build daily audio.

All clips are reusable, independently playable MP3 files. Each native lesson
has a 5-line mix and sample-derived timings. No external API key is required.
"""
import json, sys, re, subprocess, tempfile, wave
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"_studio"))
import studio
VOICE="piper:pl_PL-gosia-medium"
CLIPS=ROOT/"content/lang/pl/audio"
CLIPS.mkdir(parents=True,exist_ok=True)
course=next(c for c in json.loads((ROOT/"content/index.json").read_text("utf-8"))["courses"] if c["code"]=="pl")
cache={}
def valid(x):
    # Polish single-consonant prepositions really can last less than 100 ms.
    return len(x) >= studio.RATE * .02 and np.isfinite(x).all() and np.max(np.abs(x)) >= .001

def fallback(text):
    # Polish eSpeak phoneme input avoids saying the alphabet names of "z" and
    # "w": these standalone prepositions are /z/ and /v/, respectively.
    spoken = {"z": "[[z]]", "w": "[[v]]"}.get(text.casefold(), text)
    with tempfile.TemporaryDirectory() as d:
        wav=Path(d)/"clip.wav"
        subprocess.run(["espeak-ng","-v","pl","-s","140","-w",str(wav),spoken],check=True)
        with wave.open(str(wav),"rb") as f:
            sr=f.getframerate()
            assert f.getsampwidth()==2 and f.getnchannels()==1
            x=np.frombuffer(f.readframes(f.getnframes()),dtype="<i2").astype(np.float32)/32768.
        return studio.trim(studio.resample(x,sr))

def generate(text, name):
    assert re.fullmatch(r"[a-f0-9]{20}\.mp3",name)
    if name not in cache:
        if text.casefold() in {"z","w"}:
            x=fallback(text)
        else:
            x=studio.trim(studio.synth(VOICE,text,0.93,lang="pl"))
            if not valid(x):
                print(f"Using Polish eSpeak for short utterance {text!r}",flush=True)
                x=fallback(text)
        if not valid(x):
            raise RuntimeError(f"No usable speech for {text!r}")
        x=x*min(1.0,0.89/float(np.max(np.abs(x))))
        clip=np.concatenate([np.zeros(int(.12*studio.RATE),np.float32),x,np.zeros(int(.12*studio.RATE),np.float32)])
        studio.write_mp3(CLIPS/name,clip)
        if (CLIPS/name).stat().st_size<250:raise RuntimeError("Empty clip")
        cache[name]=x
    return cache[name]
n=0
for folder in course["lessons"]:
    p=ROOT/"content/lessons"/folder/"lesson.json"
    lesson=json.loads(p.read_text("utf-8"))
    if lesson.get("made")!="pl-daily":continue
    for word,name in lesson["daily"]["clips"].items():generate(word,name)
    silence=lambda secs:np.zeros(round(secs*studio.RATE),np.float32)
    parts=[silence(.4)]
    elapsed=len(parts[0]);timings=[]
    for sentence in lesson["transcript"]:
        x=generate(sentence,lesson["daily"]["clips"][sentence])
        start=elapsed; parts.append(x);elapsed+=len(x)
        timings.append([round(start/studio.RATE,3),round(elapsed/studio.RATE,3)])
        gap=silence(.65);parts.append(gap);elapsed+=len(gap)
    studio.write_mp3(p.parent/"audio.mp3",np.concatenate(parts))
    lesson["timings"]=timings
    p.write_text(json.dumps(lesson,ensure_ascii=False,indent=2)+"\n","utf-8")
    n+=1
    print(f"Day {lesson['daily']['day']}: {len(timings)} sentences, {len(cache)} total clips",flush=True)
assert n==30
print(f"Verified {n} lesson tracks and {len(cache)} nonempty Polish speech MP3 clips",flush=True)
