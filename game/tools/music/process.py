# Cut the VSCO 2 CE subset into a small web sample set: mono, trimmed, pitch-checked, seamless loops for sustains, OGG Vorbis.
import json, os, re, sys, glob
import numpy as np, soundfile as sf
OUT = sys.argv[1]
SR = 44100
NAMES = {'C':0,'C#':1,'D':2,'D#':3,'E':4,'F':5,'F#':6,'G':7,'G#':8,'A':9,'A#':10,'B':11}
# kind: sus (loop) or one (one-shot); max seconds kept; naming offset guess list
KIND = {'violins':('sus',6),'celli':('sus',6),'basses':('sus',6),'horns':('sus',6),'brass':('sus',6),'trombone':('sus',6),
        'flute':('sus',6),'clarinet':('sus',6),'oboe':('sus',6),'timproll':('sus',5),
        'spic':('one',1.2),'pizz':('one',1.6),'harp':('one',4),'piano':('one',6),'timpani':('one',4),'celesta':('one',3)}
PIANO = {int(l.split('=')[0]): int(l.split('=')[1]) for l in open('piano_map.txt').read().split() if '=' in l and l[0].isdigit()}

def f0(x):   # autocorrelation pitch on a steady window
  n = len(x); seg = x[int(0.25*n):int(0.25*n)+8192] if n > 12000 else x[:8192]
  seg = seg - seg.mean()
  if len(seg) < 2048: return None
  w = seg * np.hanning(len(seg))
  ac = np.fft.irfft(np.abs(np.fft.rfft(w, 2*len(w)))**2)[:len(w)]
  lo, hi = int(SR/2200), int(SR/25)
  k = lo + int(np.argmax(ac[lo:hi]))
  # prefer the shortest lag with a near-max peak (avoid octave-down errors)
  for d in (4, 3, 2):
    kk = int(round(k/d))
    if kk >= lo and ac[kk-2:kk+3].max() > 0.85*ac[k]: k = kk - 2 + int(np.argmax(ac[kk-2:kk+3])); break
  if 1 <= k < len(ac)-1:
    a, b, c = ac[k-1], ac[k], ac[k+1]; k = k + 0.5*(a-c)/(a-2*b+c) if (a-2*b+c) else k
  return SR / k if k > 0 else None

def drum_f0(x):   # timpani: strongest spectral peak between 70 and 200 Hz, 50-600 ms in
  seg = x[int(0.05*SR):int(0.6*SR)]; seg = seg*np.hanning(len(seg))
  sp = np.abs(np.fft.rfft(seg, 1<<17)); fr = np.fft.rfftfreq(1<<17, 1/SR)
  band = (fr > 70) & (fr < 200)
  return float(fr[band][np.argmax(sp[band])])

def midi_of(f): return 69 + 12*np.log2(f/440)

def name_midi(inst, fn):
  if inst == 'piano': return PIANO[int(re.search(r'_(\d{3})\.wav', fn).group(1))]
  m = re.search(r'_([A-G]#?)(-?\d)_', fn.replace('.wav', '_'))
  if not m: return None
  return NAMES[m.group(1)], int(m.group(2))

OCT = {}
for inst in KIND:
  if inst in ('piano', 'timpani', 'timproll'): continue
  votes = {}
  for path in glob.glob(f'raw/{inst}/*.wav'):
    x, _ = sf.read(path, always_2d=True); x = x.mean(axis=1)
    f = f0(x[int(np.argmax(np.abs(x) > np.abs(x).max()*0.02)):]); pc, octv = name_midi(inst, os.path.basename(path))
    if f: o = int(round((midi_of(f) - pc) / 12 - octv)); votes[o] = votes.get(o, 0) + 1
  OCT[inst] = max(votes, key=votes.get); print('octave offset', inst, OCT[inst], votes)

manifest = {}
for inst, (kind, cap) in KIND.items():
  for path in sorted(glob.glob(f'raw/{inst}/*.wav')):
    fn = os.path.basename(path)
    x, sr = sf.read(path, always_2d=True); x = x.mean(axis=1)
    assert sr == SR, (path, sr)
    pk = np.abs(x).max(); th = pk * 0.02
    st = max(0, int(np.argmax(np.abs(x) > th)) - int(0.004*SR))   # trim leading silence, keep 4 ms
    x = x[st:]
    f = drum_f0(x) if inst in ('timpani','timproll') else f0(x); det = midi_of(f) if f else None
    nm = name_midi(inst, fn)
    if inst == 'piano': m = nm
    elif inst in ('timpani', 'timproll'): m = int(round(det))
    else:
      pc, octv = nm
      m = 12*(octv + OCT[inst]) + pc   # the instrument's naming convention, by majority vote below
    off = (det - m) if det else None
    x = x[:int(cap*SR)]
    entry = {'f': f'{inst}/{m}.ogg', 'cents': 0}
    if off is not None and abs(off) < 0.5 and inst not in ('timpani','timproll','celesta'): entry['cents'] = round(-off*100)   # retune small errors
    if kind == 'sus' and len(x) > 2.5*SR:
      ls, le, xf = int(1.0*SR), len(x) - int(0.35*SR), int(0.25*SR)
      y = x[:le].copy()
      w = np.linspace(0, 1, xf)
      y[le-xf:le] = x[le-xf:le]*(1-w) + x[ls-xf:ls]*w   # crossfade the end into the bit before the loop start
      x = y; entry['ls'] = round(ls/SR, 5); entry['le'] = round(le/SR, 5)
    else:
      fo = int(0.25*SR); x[-fo:] *= np.linspace(1, 0, fo)
    # loudness: RMS of the first 1.5 s
    r = np.sqrt(np.mean(x[:int(1.5*SR)]**2)) + 1e-9
    entry['rms'] = float(r)
    manifest.setdefault(inst, {})
    if str(m) in manifest[inst]: continue   # one sample per note
    manifest[inst][str(m)] = entry
    entry['_det'] = None if det is None else round(det, 2)
    entry['_x'] = x

# normalise each instrument to one loudness, write files
os.makedirs(OUT, exist_ok=True)
total = 0
for inst, notes in manifest.items():
  ref = np.median([e['rms'] for e in notes.values()])
  for m, e in notes.items():
    x = e.pop('_x') * (ref / e['rms']) ** 0.7 * (0.12 / ref)   # even out notes, one level per instrument
    x = np.clip(x, -0.98, 0.98)
    p = os.path.join(OUT, e['f']); os.makedirs(os.path.dirname(p), exist_ok=True)
    sf.write(p, x.astype(np.float32), SR, format='OGG', subtype='VORBIS')
    total += os.path.getsize(p)
    del e['rms']
  print(inst, sorted(int(k) for k in notes), [(k, v['_det']) for k, v in list(notes.items())[:3]])
for notes in manifest.values():
  for e in notes.values(): e.pop('_det', None)
json.dump(manifest, open(os.path.join(OUT, 'manifest.json'), 'w'), separators=(',', ':'))
print('total', round(total/1e6, 2), 'MB')
