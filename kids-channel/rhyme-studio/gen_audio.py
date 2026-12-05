"""build.json + rhymes.json -> data/mix.wav + data/timing.json
build.json: {"voice": "af_heart", "speed": 0.85, "segments": ["stars", ...], "channel_intro": true}
Each segment: 2-bar intro (title spoken), 6 lines one per bar, 2-bar outro. Music is numpy-synth, key/tempo/instrument vary per segment."""
import json, sys, re
from pathlib import Path
import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly
from kokoro_onnx import Kokoro

P = Path(sys.argv[1]); B = json.load(open(P / 'build.json'))
R = {r['id']: r for r in json.load(open(P / 'rhymes.json'))}
K = Path.home() / '.faceless-shorts/kokoro'
kk = Kokoro(str(K / 'kokoro-v1.0.onnx'), str(K / 'voices-v1.0.bin'))
SR = 48000
VOICE, SPEED = B.get('voice', 'af_heart'), B.get('speed', 0.85)


def trim(x, thr=0.008):
    i = np.where(np.abs(x) > thr)[0]
    return x[max(0, i[0] - 200): i[-1] + 800]


def say(text, maxlen):
    sp = SPEED
    for _ in range(6):
        a, sr = kk.create(text, voice=VOICE, speed=sp, lang='en-us')
        a = resample_poly(trim(a), SR, sr).astype(np.float32)
        if len(a) / SR <= maxlen: return a
        sp += 0.06
    return a[: int(maxlen * SR)]


def note(f, d, amp, kind):
    m = int(d * SR); tt = np.arange(m) / SR
    if kind == 'box':
        y = (np.sin(2*np.pi*f*tt) + 0.35*np.sin(2*np.pi*2*f*tt)*np.exp(-tt*8) + 0.15*np.sin(2*np.pi*3.01*f*tt)*np.exp(-tt*12)) * np.exp(-tt*4.5)
    elif kind == 'marimba':
        y = (np.sin(2*np.pi*f*tt) + 0.25*np.sin(2*np.pi*4*f*tt)*np.exp(-tt*20)) * np.exp(-tt*7) * np.minimum(1, tt/0.003)
    elif kind == 'pluck':
        y = sum(np.sin(2*np.pi*f*h*tt)/h**1.3 for h in range(1, 6)) * np.exp(-tt*5.5) * np.minimum(1, tt/0.002)
    elif kind == 'pad':
        env = np.minimum(1, tt/0.4) * np.minimum(1, np.maximum(0, (d - tt)/0.5))
        y = (np.sin(2*np.pi*f*tt) + 0.5*np.sin(2*np.pi*f*1.003*tt) + 0.3*np.sin(2*np.pi*2*f*tt)) * env / 1.8
    elif kind == 'bass':
        y = np.sin(2*np.pi*f*tt) * np.exp(-tt*2.5) * np.minimum(1, tt/0.01)
    return (y * amp).astype(np.float32)


def put(buf, y, at):
    s = int(at * SR); e = min(len(buf), s + len(y))
    if e > s: buf[s:e] += y[:e - s]


hz = lambda m: 440 * 2 ** ((m - 69) / 12)
PROGS = [[[0, 4, 7], [-5, -1, 2], [-3, 0, 4], [-7, -3, 0]],   # I V vi IV
         [[0, 4, 7], [-7, -3, 0], [-5, -1, 2], [0, 4, 7]],    # I IV V I
         [[0, 4, 7], [-3, 0, 4], [-7, -3, 0], [-5, -1, 2]],   # I vi IV V
         [[0, 4, 7], [2, 5, 9], [-7, -3, 0], [-5, -1, 2]]]    # I ii IV V
INST = ['box', 'marimba', 'pluck']
PATS = [[0, 2, 1, 2], [0, 1, 2, 1], [2, 1, 0, 1], [0, 2, 0, 1]]
rng = np.random.default_rng(7)

# ---- layout ----
segs, t = [], 0.0
plan = []
if B.get('channel_intro'):
    plan.append(('intro', None))
for sid in B['segments']: plan.append(('seg', R[sid]))
if B.get('channel_intro'):
    plan.append(('outro', None))
# total duration
def seglen(kind, r):
    bpm = r['bpm'] if r else 88
    bar = 240 / bpm
    return (10 if kind == 'seg' else 2) * bar
dur = sum(seglen(k, r) for k, r in plan) + 0.5
N = int(dur * SR); vox = np.zeros(N, np.float32); mus = np.zeros(N, np.float32)

t = 0.0
for si, (kind, r) in enumerate(plan):
    bpm = r['bpm'] if r else 88; beat = 60 / bpm; bar = 4 * beat
    key = (r['key'] if r else 0); base = 60 + (key if key <= 6 else key - 12)
    idx = list(R).index(r['id']) if r else 0
    prog = PROGS[idx % len(PROGS)]; inst = INST[idx % len(INST)]; pat = PATS[idx % len(PATS)]
    nbars = 10 if kind == 'seg' else 2
    T0 = t
    entry = {'kind': kind, 't0': round(T0, 3), 'bar': bar, 'beat': beat, 'end': round(T0 + nbars * bar, 3)}
    if kind == 'seg':
        entry.update({'id': r['id'], 'title': r['title'], 'setting': r['setting'], 'object': r['object']})
        a = say(r['title'] + '!', bar * 1.6); put(vox, a, T0 + beat * 0.5)
        lines = []
        for i, (text, act) in enumerate(r['lines']):
            slot = T0 + (2 + i) * bar; st = slot + beat * 0.25
            a = say(text, bar - 0.3); L = len(a) / SR; put(vox, a, st)
            words = text.split(); wts = [len(re.sub(r'[^A-Za-z]', '', w)) + 1.5 + (3 if w[-1] in ',!.' else 0) for w in words]
            tot = sum(wts); tt = st; ws = []
            for w, wt in zip(words, wts):
                d = L * wt / tot; ws.append({'w': w, 's': round(tt, 3), 'e': round(tt + d, 3)}); tt += d
            lines.append({'i': i, 'text': text, 'act': act, 'slot': round(slot, 3), 's': round(st, 3), 'e': round(st + L, 3), 'words': ws})
            for j, f in enumerate([84, 88, 91]): put(mus, note(hz(f + key), 0.8, 0.045, 'box'), st + 0.03 * j)
        entry['lines'] = lines
    elif kind == 'intro':
        entry['say'] = 'Welcome to Tumbleberry Town!'
        a = say(entry['say'], bar * 1.7); put(vox, a, T0 + beat * 0.5)
    else:
        entry['say'] = 'Bye bye, friends! See you soon in Tumbleberry Town!'
        a = say(entry['say'], bar * 1.8); put(vox, a, T0 + beat * 0.25)
    # music for this block
    for b in range(nbars):
        ch = [base + n for n in prog[b % 4]]; at = T0 + b * bar
        for m in ch: put(mus, note(hz(m), bar, 0.032, 'pad'), at)
        put(mus, note(hz(ch[0] - 12), bar, 0.10, 'bass'), at); put(mus, note(hz(ch[0] - 12), beat * 2, 0.06, 'bass'), at + 2 * beat)
        lead = kind != 'seg' or b < 2 or b >= 8
        loud = 0.10 if lead else 0.05
        for k in range(4):
            put(mus, note(hz(ch[pat[k]] + 12), beat * 1.5, loud, inst), at + k * beat)
            if lead or k % 2: put(mus, note(hz(ch[(pat[k] + 1) % 3] + 24), beat, loud * 0.3, 'box'), at + k * beat + beat / 2)
        for k in range(4):
            m = int(0.05 * SR); y = rng.standard_normal(m).astype(np.float32) * np.exp(-np.arange(m) / SR * 60) * 0.011
            put(mus, y, at + k * beat + beat / 2)
    segs.append(entry); t = T0 + nbars * bar

fo = int(2.0 * SR); mus[-fo:] *= np.linspace(1, 0, fo)
mix = vox * 0.95 + mus
mix /= max(1e-6, np.abs(mix).max() / 0.89)
wavfile.write(P / 'data/mix.wav', SR, (np.stack([mix, mix], 1) * 32767).astype(np.int16))
json.dump({'dur': round(dur, 3), 'segs': segs}, open(P / 'data/timing.json', 'w'), indent=1)
print('dur', round(dur, 2), 'segments', len(segs))
