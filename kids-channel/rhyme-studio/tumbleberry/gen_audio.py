"""script.json -> data/mix.wav + data/timing.json. Voice: Kokoro, one line per bar pair; music: numpy music-box lullaby."""
import json, sys, os, re
from pathlib import Path
import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly
from kokoro_onnx import Kokoro
P = Path(sys.argv[1]); S = json.load(open(P/'script.json'))
K = Path.home()/'.faceless-shorts/kokoro'
kk = Kokoro(str(K/'kokoro-v1.0.onnx'), str(K/'voices-v1.0.bin'))
SR = 48000
def trim(x, thr=0.008):
    i = np.where(np.abs(x) > thr)[0]; return x[max(0,i[0]-200): i[-1]+800]
beat = 60/S['bpm']; bar = 4*beat
lead = 2*bar           # 2-bar intro
slot = bar
voc = []
for ln in S['lines']:
    a, sr = kk.create(ln['text'], voice=S['voice'], speed=S['speed'], lang='en-us')
    a = trim(a); a = resample_poly(a, SR, sr).astype(np.float32)
    voc.append(a)
n = len(S['lines']); dur = lead + n*slot + 2*bar
N = int(dur*SR); vox = np.zeros(N, np.float32); timing = []
for i,(ln,a) in enumerate(zip(S['lines'],voc)):
    st = lead + i*slot + beat*0.25
    L = len(a)/SR
    if L > slot - 0.3: raise SystemExit(f'line {i} too long {L:.2f}')
    s = int(st*SR); vox[s:s+len(a)] += a
    # word timing estimate by character weight (incl. punctuation pauses)
    words = ln['text'].split(); wts = [len(re.sub(r'[^A-Za-z]','',w))+1.5+(3 if w[-1] in ',!.' else 0) for w in words]
    tot = sum(wts); t = st; ws = []
    for w,wt in zip(words,wts):
        d = L*wt/tot; ws.append({'w':w,'s':round(t,3),'e':round(t+d,3)}); t += d
    timing.append({'i':i,'text':ln['text'],'act':ln.get('act'),'slot':round(lead+i*slot,3),'s':round(st,3),'e':round(st+L,3),'words':ws})
# ---- music ----
t = np.arange(N)/SR
def note(f, d, amp=0.2, kind='box'):
    m = int(d*SR); tt = np.arange(m)/SR
    if kind=='box':
        env = np.exp(-tt*4.5); y = (np.sin(2*np.pi*f*tt) + 0.35*np.sin(2*np.pi*2*f*tt)*np.exp(-tt*8) + 0.15*np.sin(2*np.pi*3.01*f*tt)*np.exp(-tt*12))*env
    elif kind=='pad':
        env = np.minimum(1, tt/0.4)*np.minimum(1,(d-tt)/0.5); y = (np.sin(2*np.pi*f*tt)+0.5*np.sin(2*np.pi*f*1.003*tt)+0.3*np.sin(2*np.pi*2*f*tt))*env/1.8
    elif kind=='bass':
        env = np.exp(-tt*2.5)*np.minimum(1,tt/0.01); y = np.sin(2*np.pi*f*tt)*env
    return (y*amp).astype(np.float32)
def put(buf, y, at):
    s = int(at*SR); e = min(len(buf), s+len(y)); buf[s:e] += y[:e-s]
hz = lambda m: 440*2**((m-69)/12)
mus = np.zeros(N, np.float32)
# chords per bar: C G Am F (I V vi IV) in C major, lullaby
prog = [[60,64,67],[55,59,62],[57,60,64],[53,57,60]]
mel_pat = [[0,2,1,2],[2,1,0,1],[0,1,2,1],[1,2,0,2]]  # chord-tone indices per beat (arpeggio)
nb = int(dur/bar)
for b in range(nb):
    ch = prog[b%4]; at = b*bar
    for m in ch: put(mus, note(hz(m), bar, 0.035, 'pad'), at)
    put(mus, note(hz(ch[0]-12), bar, 0.10, 'bass'), at)
    put(mus, note(hz(ch[0]-12), beat*2, 0.06, 'bass'), at+2*beat)
    loud = 0.11 if (b*bar < lead or b*bar >= lead+n*slot) else 0.055
    for k in range(4):
        put(mus, note(hz(ch[mel_pat[b%4][k]]+12), beat*1.5, loud), at+k*beat)
        put(mus, note(hz(ch[(mel_pat[b%4][k]+1)%3]+24), beat, loud*0.35), at+k*beat+beat/2)
# soft shaker on off-beats
rng = np.random.default_rng(1)
for k in range(int(dur/beat)):
    m = int(0.05*SR); y = rng.standard_normal(m).astype(np.float32)*np.exp(-np.arange(m)/SR*60)*0.012
    put(mus, y, k*beat+beat/2)
# sparkle chime when each star appears
for tm in timing:
    for j,f in enumerate([84,88,91]): put(mus, note(hz(f), 0.8, 0.05), tm['s']+0.03*j)
# fade out
fo = int(2*bar*SR); mus[-fo:] *= np.linspace(1,0,fo)
mix = vox*0.95 + mus
mix /= max(1e-6, np.abs(mix).max()/0.89)
st = np.stack([mix,mix],1)
wavfile.write(P/'data/mix.wav', SR, (st*32767).astype(np.int16))
json.dump({'dur':round(dur,3),'bpm':S['bpm'],'beat':beat,'bar':bar,'lead':lead,'lines':timing}, open(P/'data/timing.json','w'), indent=1)
print('dur', round(dur,2), [round(x['e']-x['s'],2) for x in timing])
