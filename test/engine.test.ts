import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chordName, detectChord, voicing, harmonyBelow } from '../src/engine/chords.ts';
import { Engine, CH, type Synth } from '../src/engine/engine.ts';
import { STYLES } from '../src/engine/styles.ts';
import { DRUM_KEYS, SECTIONS, compile, splitBars } from '../src/engine/style.ts';

const name = (keys: number[], mode: 'multi' | 'fingered' = 'fingered') => { const c = detectChord(keys, mode); return c && chordName(c); };

test('gegriffene Akkorde und Umkehrungen', () => {
  const cases: Array<[number[], string]> = [
    [[48, 52, 55], 'C'], [[52, 55, 60], 'C/E'], [[55, 60, 64], 'C/G'], [[45, 48, 52], 'Am'], [[48, 52, 57], 'Am/C'],
    [[43, 47, 50, 53], 'G7'], [[43, 47, 53], 'G7'], [[50, 53, 57, 60], 'Dm7'], [[48, 52, 55, 59], 'Cmaj7'], [[48, 52, 55, 57], 'C6'],
    [[47, 50, 53], 'Hdim'], [[47, 50, 53, 57], 'Hm7♭5'], [[48, 52, 56], 'Caug'], [[48, 53, 55], 'Csus4'], [[48, 50, 55], 'Csus2'],
    [[43, 53, 57, 60], 'F/G'], [[46, 50, 53], 'B♭'], [[48, 51, 54, 57], 'Cdim7'],
  ];
  for (const [k, n] of cases) assert.equal(name(k), n, k.join());
  assert.equal(name([48, 52]), null);
});

test('jeder Akkordtyp wird in Grundstellung in allen Tonarten erkannt', () => {
  for (const q of ['', 'm', '7', 'm7', 'maj7', 'm7b5', '9', 'm9', 'maj9', '7b9', '6', 'm6', 'mMaj7', '7sus4', 'dim', 'dim7', 'aug', 'sus4', 'sus2', 'add9'])
    for (let r = 0; r < 12; r++) {
      const v = voicing({ root: r, quality: q, bass: r }, 36 + r);
      const c = detectChord(v, 'fingered');
      assert.equal(c?.root, r, q); assert.equal(c?.quality, q);
    }
});

test('Ein-Finger-Griffe', () => {
  const m = (k: number[]) => name(k, 'multi');
  assert.equal(m([48]), 'C'); assert.equal(m([46, 48]), 'Cm'); assert.equal(m([47, 48]), 'C7'); assert.equal(m([46, 47, 48]), 'Cm7');
  assert.equal(m([53]), 'F'); assert.equal(m([51, 53]), 'Fm'); assert.equal(m([52, 53]), 'F7');
  assert.equal(m([48, 52, 55]), 'C'); assert.equal(m([48, 52]), 'C'); assert.equal(m([48, 51]), 'Cm');
});

test('Harmoniestimmen liegen im Akkord unter der Melodie', () => {
  assert.deepEqual(harmonyBelow(76, { root: 0, quality: '', bass: 0 }, 2), [72, 67]);
});

test('alle Style-Muster sind vollständig und gültig', () => {
  for (const s of STYLES) for (const id of SECTIONS) {
    const sec = s.sections[id];
    const n = s.beats * s.grid;
    const check = (p: string | undefined, chars: RegExp, what: string) => {
      if (!p) return;
      const bars = splitBars(p);
      for (const b of bars) assert.equal(b.length, n, `${s.id}/${id}/${what}: "${b}"`);
      assert.match(bars.join(''), chars, `${s.id}/${id}/${what}`);
      if ('ABCfill1fill2break'.includes(id)) assert.ok(sec.bars % bars.length === 0, `${s.id}/${id}/${what} Taktzahl ${bars.length}/${sec.bars}`);
    };
    for (const g of ['drums', 'perc'] as const) for (const [d, p] of Object.entries(sec[g] ?? {})) {
      assert.ok(DRUM_KEYS[d], d); check(p, /^[Xxog.]+$/, d);
    }
    check(sec.bass, /^[135678lab.-]+$/, 'bass');
    for (const p of ['ch1', 'ch2', 'pad', 'phr'] as const) { check(sec[p], /^[Xx1-9.-]+$/, p); if (sec[p]) assert.ok(s.parts[p], `${s.id} ${p} ohne Klang`); }
    if (sec.prog) assert.equal(sec.prog.major.length, sec.prog.minor.length);
    if (id === 'intro' || id === 'outro') assert.equal(sec.prog!.major.length, sec.bars, `${s.id}/${id}`);
    for (const v of ['A', 'B', 'C'] as const) for (let b = 0; b < sec.bars; b++) compile(s, id, v, b);
  }
});

const RATE = 48000;
function rig(settings = {}) {
  const log: Array<{ on: boolean; ch: number; key: number; at: number }> = [];
  const on = new Map<string, number>();
  let at = 0;
  const synth: Synth = {
    noteOn(ch, key) { log.push({ on: true, ch, key, at }); on.set(`${ch}:${key}`, 1); },
    noteOff(ch, key) { log.push({ on: false, ch, key, at }); on.delete(`${ch}:${key}`); },
    control() {}, program() {}, pitchBend() {}, soundsOff() {},
  };
  const e = new Engine(synth, RATE, settings);
  let t = 0;
  const run = (sec: number) => { for (const end = t + sec * RATE; t < end; t += 128) { e.run(128, (f) => { at = t + f; }); at = t + 128; } };
  const down = (...k: number[]) => k.forEach((x) => e.midi([0x90, x, 100]));
  const up = (...k: number[]) => k.forEach((x) => e.midi([0x80, x, 0]));
  return { e, log, on, run, down, up, ons: (ch: number) => log.filter((l) => l.on && l.ch === ch) };
}

test('Modus 1: ganze Klaviatur ein Klang; Modus 2: Hände getrennt', () => {
  const a = rig({ mode: 1 }); a.down(36, 60, 96); assert.equal(a.ons(CH.right).length, 3); a.up(36, 60, 96); assert.equal(a.on.size, 0);
  const b = rig({ mode: 2, split: 60 }); b.down(59, 60); assert.deepEqual(b.ons(CH.left).map((x) => x.key), [59]); assert.deepEqual(b.ons(CH.right).map((x) => x.key), [60]);
  b.e.configure({ split: 40 }); b.up(59, 60); assert.equal(b.on.size, 0, 'kein Hänger nach Verschieben des Splitpunkts');
});

test('Modus 3: Synchronstart, Akkordwechsel, Intro, Fill, Outro bis Stopp, keine Hänger', () => {
  for (const s of STYLES) {
    const r = rig({ mode: 3, styleId: s.id, tempo: s.tempo });
    const bar = (60 / s.tempo) * s.beats;
    r.e.action('intro');
    assert.equal(r.e.arranger.syncStart, true);
    r.run(0.5); assert.equal(r.log.length, 0);
    r.down(48, 52, 55);
    assert.equal(r.e.arranger.section, 'intro');
    r.run(bar * s.sections.intro.bars - 0.05); assert.equal(r.e.arranger.section, 'intro', s.id);
    r.run(0.1); assert.equal(r.e.arranger.section, 'A', s.id);
    assert.ok(r.ons(CH.bass).every((x) => x.key >= 22 && x.key <= 62), s.id + ' Basslage');
    r.up(48, 52, 55); r.run(bar); r.down(45, 48, 52); r.run(0.05);
    assert.equal(chordName(r.e.arranger.chord!), 'Am');
    r.e.action('varB'); r.run(bar); assert.ok(['fill1', 'B'].includes(r.e.arranger.section!));
    r.run(bar); assert.equal(r.e.arranger.section, 'B', s.id);
    r.e.action('fill2'); r.run((60 / s.tempo) * 1.05); assert.equal(r.e.arranger.section, 'fill2', s.id);
    r.run(bar * 1.5); assert.equal(r.e.arranger.section, 'B');
    r.e.action('outro'); r.run(bar * (s.sections.outro.bars + 1) + 0.1);
    assert.equal(r.e.arranger.playing, false, s.id);
    r.up(45, 48, 52); assert.equal(r.on.size, 0, s.id + ' hängende Töne');
  }
});

test('Akkord vor dem Schlag: Harmonietöne sofort im neuen Akkord, Bass wechselt mit', () => {
  const r = rig({ mode: 3, styleId: 'pop', tempo: 104, slashBass: true });
  r.e.action('sync'); r.down(48, 52, 55); r.run(0.5);
  const n = r.log.length;
  r.up(48, 52, 55); r.down(53, 57, 60); r.run(0.06);
  const bass = r.log.slice(n).filter((l) => l.on && l.ch === CH.bass);
  assert.equal(bass[0]?.key % 12, 5);
});

test('Tempo stimmt samplegenau', () => {
  const r = rig({ mode: 3, styleId: 'pop', tempo: 104 });
  r.e.action('startstop'); r.run(10);
  const kicks = r.ons(CH.drums).filter((x) => x.key === 36);
  const bar = (60 / 104) * 4 * RATE;
  const firstOfBar3 = kicks.find((k) => k.at > bar * 1.9)!;
  assert.ok(Math.abs(firstOfBar3.at - bar * 2) < 130, `${firstOfBar3.at} statt ${bar * 2}`);
});

test('Tap-Tempo und Style-Wechsel im Lauf am Taktanfang', () => {
  const r = rig({ mode: 3, styleId: 'pop', tempo: 104 });
  for (let i = 0; i < 4; i++) { r.e.action('tap'); r.run(0.5); }
  assert.ok(Math.abs(r.e.arranger.tempo - 120) <= 1);
  r.e.action('startstop'); r.run(0.3); r.e.configure({ styleId: 'rock' });
  assert.equal(r.e.arranger.style.id, 'pop'); r.run(2); assert.equal(r.e.arranger.style.id, 'rock');
});
