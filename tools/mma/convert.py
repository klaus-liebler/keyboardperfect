"""Wandelt die MMA-Standardbibliothek (stdlib) in public/styles.json um.

Aufruf: python3 convert.py <mma-usr-Verzeichnis> <Ausgabe.json>
Benötigt: mido und das Ubuntu-Paket "mma" 21.09 (entpackt). Jeder Groove wird über CM7 gerendert;
die Anpassung an den gegriffenen Akkord macht die Engine zur Laufzeit.
"""
import collections, concurrent.futures, json, os, re, subprocess, sys, tempfile
import mido
from table import T

USR, OUT = sys.argv[1:3]
LIB = f'{USR}/share/mma/lib/stdlib'
ENV = {**os.environ, 'PYTHONPATH': f'{USR}/share/mma', 'PYTHONWARNINGS': 'ignore'}
K = 480 / 192
PERC = set(range(54, 57)) | set(range(58, 82)) | {39}
POOL = [11, 12, 13, 14, 15, 2, 3, 4, 5, 6, 7, 8]


def grooves(path):
    out, size, beats = {}, 1, 4
    for line in open(path, encoding='latin1'):
        w = line.split()
        if not w: continue
        k = w[0].lower()
        if k == 'seqsize': size = int(w[1])
        elif k == 'time' and w[1].isdigit(): beats = int(w[1])
        elif k == 'defgroove': out.setdefault(w[1].lower(), (w[1], size, beats))
    return out


def pick(g):
    names = list(g)
    tail = lambda kind, n: re.search(kind + r'\d*(sus|plus)*$', n) or (kind == 'intro' and re.search(r'intro|^mil', n))
    main = next(n for n in names if not any(tail(k, n) for k in ('fill', 'intro', 'end')))
    has = lambda *o: next((n for n in o if n in g), None)
    A = main
    B = has(main + 'sus', main + '1', main + 'plus', main + '2', main + 'walk')
    used = {A, B}
    C = next((n for n in [main + 'susplus', main + 'plussus', main + 'plus', main + '1sus', main + '1susplus', main + '2sus', main + '1', main + '2', main + '3', main + 'walksus', main + 'walk'] if n in g and n not in used), None)
    sec = {'A': A, 'B': B or A, 'C': C or B or A}
    for key, pat in (('intro', 'intro'), ('fill1', 'fill'), ('outro', 'end')):
        c = [n for n in names if tail(pat, n)]
        c.sort(key=lambda n: (not n.startswith(main + pat), len(n)))
        if c: sec[key] = c[0]
    if 'outro' in sec and 'fill1' in sec and sec['outro'] == sec['fill1']: del sec['fill1']
    return sec


def group(track, prog, n_chord):
    t = track.lower()
    if t.startswith(('bass', 'walk')): return 'bass'
    if 'sus' in t or prog in range(48, 53) or prog in range(88, 96): return 'pad'
    if t.startswith('chord'): return 'ch1' if n_chord == 0 else 'ch2'
    return 'phr'


def convert(fid):
    label, cat, tempo = T[fid].split('|')
    path = f'{LIB}/{fid}.mma'
    g = grooves(path)
    sec = pick(g)
    if 'outro' not in sec: return None, f'{fid}: kein Ending'
    beats = g[sec['A']][2]
    bar = beats * 480
    todo, src = [], 'Tempo 120\n'
    # Alle Sektionen nacheinander rendern; ein stiller Takt dazwischen trennt Ausklänge
    for key, name in sec.items():
        real, size, _ = g[name]
        n = size if key != 'intro' or size > 1 else 2
        src += f'Groove stdlib/{fid}:{real}\n' + 'CM7\n' * n
        keep = {'fill1': 1, 'outro': 4}.get(key, 4)
        todo.append((key, n, min(n, keep)))
    with tempfile.TemporaryDirectory() as d:
        open(f'{d}/a.mma', 'w').write(src)
        r = subprocess.run([sys.executable, f'{USR}/bin/mma', '-f', f'{d}/a.mid', f'{d}/a.mma'], env=ENV, capture_output=True, text=True, cwd=d)
        if not os.path.exists(f'{d}/a.mid'): return None, f'{fid}: {r.stdout[-200:]}'
        mid = mido.MidiFile(f'{d}/a.mid')
    notes = []
    for tr in mid.tracks:
        t, prog, on = 0, {}, collections.defaultdict(list)
        vol, pan = {}, {}
        for m in tr:
            t += m.time
            if m.type == 'program_change': prog[m.channel] = m.program
            elif m.type == 'control_change' and m.control == 7: vol[m.channel] = m.value
            elif m.type == 'control_change' and m.control == 10: pan[m.channel] = m.value
            elif m.type == 'note_on' and m.velocity:
                n = [t * K, None, tr.name, m.channel, prog.get(m.channel, 0), m.note, m.velocity, pan.get(m.channel, 64)]
                on[m.channel, m.note].append(n); notes.append(n)
            elif m.type in ('note_off', 'note_on') and on[m.channel, m.note]:
                n = on[m.channel, m.note].pop(0); n[1] = t * K
    st = {'id': f'mma-{fid}', 'name': label, 'group': cat, 'tempo': int(tempo), 'beats': beats, 'sec': {}}
    chans, chord_no = {}, {}
    start = 0
    for key, n, keep in todo:
        first = start + (n - keep)
        tracks, idx, bars = [], {}, [[] for _ in range(keep)]
        for t0, t1, name, ch, prog, note, vel, pan in sorted(notes, key=lambda x: (x[0], x[5])):
            t = round(t0)
            if (t % bar) > bar - 14: t += bar - t % bar
            b = t // bar - first
            if not 0 <= b < keep: continue
            end = min(round(t1 if t1 is not None else t0 + 120), (first + keep) * bar - 4)
            if ch == 9:
                gname, tid, c, prog = ('perc' if note in PERC else 'drums'), 'perc' if note in PERC else 'drums', 0, prog
            else:
                if name not in chord_no and name.lower().startswith('chord'): chord_no[name] = len(chord_no)
                gname = group(name, prog, chord_no.get(name, 0)); tid = (name, prog)
                if tid not in chans:
                    if len(chans) < len(POOL): chans[tid] = POOL[len(chans)]
                    else: chans[tid] = POOL[-1]
                c = chans[tid]
            if tid not in idx:
                idx[tid] = len(tracks); tracks.append([gname, c, prog, pan])
            bars[b] += [t % bar, idx[tid], note, vel, max(30, end - t)]
        st['sec'][key] = {'bars': keep, 'tr': tracks, 'ev': bars}
        start += n
    if len(chans) > len(POOL): print(fid, 'Kanäle', len(chans))
    pos = collections.Counter()
    for b in st['sec']['A']['ev'] + st['sec']['C']['ev']:
        for i in range(0, len(b), 5):
            r = b[i] % 480
            pos['s' if abs(r - 240) < 30 or abs(r - 120) < 25 else 't' if abs(r - 320) < 30 or abs(r - 160) < 25 else 'x'] += 1
    st['feel'] = 'triplet' if pos['t'] > pos['s'] else 'straight'
    if not any(st['sec']['A']['ev']): return None, f'{fid}: leer'
    return st, None


with concurrent.futures.ThreadPoolExecutor(4) as ex: res = list(ex.map(convert, sorted(T)))
good = [s for s, e in res if s]
for s, e in res:
    if e: print('übersprungen', e.replace('\n', ' '))
good.sort(key=lambda s: (s['group'], s['name']))
json.dump(good, open(OUT, 'w'), separators=(',', ':'), ensure_ascii=False)
ev = sum(len(b) // 5 for s in good for x in s['sec'].values() for b in x['ev'])
print(len(good), 'Styles', ev, 'Noten', os.path.getsize(OUT) // 1024, 'KB', 'eigene Fills', sum('fill1' in s['sec'] for s in good), 'Intros', sum('intro' in s['sec'] for s in good), collections.Counter(s['beats'] for s in good), collections.Counter(s['feel'] for s in good))
print('ohne drei Variationen:', [s['id'] for s in good if s['sec']['C'] == s['sec']['B'] or s['sec']['A'] == s['sec']['B']])
