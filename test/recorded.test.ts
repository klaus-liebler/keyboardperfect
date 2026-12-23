import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Engine, type Synth } from '../src/engine/engine.ts';
import { QUALITIES } from '../src/engine/chords.ts';
import { fromMma, fillFor, type MmaStyle } from '../src/engine/recorded.ts';
import { SECTIONS, compile, splitBars } from '../src/engine/style.ts';
import { playKey, type Rule } from '../src/engine/transpose.ts';
import { str, yamahaFile } from './yamaha-file.ts';
import { parseYamaha } from '../src/engine/yamaha.ts';

const RATE = 48000;
const mma = (JSON.parse(fs.readFileSync(new URL('../public/styles.json', import.meta.url), 'utf8')) as MmaStyle[]).map(fromMma);
const chordRule: Rule = { root: 0, quality: 'maj7', move: 'near', table: 'chord', high: 6, lo: 36, hi: 96 };
const bassRule: Rule = { ...chordRule, move: 'root', table: 'bass', lo: 28, hi: 67 };

function rig(style: ReturnType<typeof fromMma>) {
  const on = new Set<string>();
  const log: Array<{ ch: number; key: number }> = [];
  const synth: Synth = {
    noteOn(c, k) { assert.ok(k >= 0 && k <= 127 && Number.isInteger(k), `Taste ${k}`); on.add(`${c}:${k}`); log.push({ ch: c, key: k }); },
    noteOff(c, k) { on.delete(`${c}:${k}`); }, control(_c, _n, v) { assert.ok(v >= 0 && v <= 127); }, program() {}, pitchBend() {}, soundsOff() {},
  };
  const e = new Engine(synth, RATE, { mode: 3, styleId: style.id, tempo: style.tempo }, [style]);
  const run = (sec: number) => { for (let t = 0; t < sec * RATE; t += 128) e.run(128, () => {}); };
  return { e, on, log, run, down: (...k: number[]) => k.forEach((x) => e.midi([0x90, x, 90])), up: (...k: number[]) => k.forEach((x) => e.midi([0x80, x, 0])) };
}

test('Akkordtöne landen bei jedem Akkordtyp auf Akkordtönen', () => {
  for (const [q, iv] of Object.entries(QUALITIES)) for (let root = 0; root < 12; root++) for (const key of [48, 52, 55, 59, 60, 64, 67, 71]) {
    const pc = ((playKey(key, chordRule, { root, quality: q, bass: root }, true) - root) % 12 + 12) % 12;
    assert.ok(iv.some((i) => i % 12 === pc), `${q} ${key} -> ${pc}`);
  }
  assert.equal(playKey(36, bassRule, { root: 0, quality: '', bass: 4 }, true) % 12, 4, 'Slash-Bass');
  assert.equal(playKey(40, bassRule, { root: 9, quality: 'm', bass: 9 }, true) % 12, 0, 'Mollterz im Bass');
});

test('Fill-in-Tabellen passen zur Taktart', () => {
  for (const b of [2, 3, 4, 5, 6]) for (const f of ['straight', 'triplet']) {
    const s = fillFor(b, f);
    for (const id of ['fill1', 'fill2', 'break'] as const) for (const [d, p] of Object.entries(s[id])) assert.equal(splitBars(p)[0].length, b * s.grid, `${b}${f} ${id} ${d}`);
  }
});

test('alle MMA-Styles: Sektionen vollständig, Intro bis Outro ohne Hänger', () => {
  assert.ok(mma.length > 100);
  assert.equal(new Set(mma.map((s) => s.id)).size, mma.length);
  for (const s of mma) {
    for (const id of SECTIONS) {
      const x = s.sections[id];
      let n = 0;
      for (let b = 0; b < x.bars; b++) for (const [t, evs] of compile(s, id, 'A', b)) { assert.ok(t >= 0 && t < s.beats * 480, `${s.id}/${id} Tick ${t}`); n += evs.length; }
      assert.ok(n > 0, `${s.id}/${id} leer`);
      if (x.prog) assert.equal(x.prog.major.length, x.bars, `${s.id}/${id}`);
    }
    const r = rig(s);
    const bar = (60 / s.tempo) * s.beats;
    r.e.action('intro'); r.down(45, 48, 52);
    r.run(bar * s.sections.intro.bars + 0.05);
    assert.equal(r.e.arranger.section, 'A', s.id);
    r.up(45, 48, 52); r.run(bar * 0.6); r.down(43, 47, 50, 53); r.run(bar);
    r.e.action('varC'); r.run(bar * 2.1); assert.equal(r.e.arranger.section, 'C', s.id);
    r.e.action('fill2'); r.run(bar * 2);
    r.e.action('outro'); r.run(bar * (s.sections.outro.bars + 1.2));
    assert.equal(r.e.arranger.playing, false, s.id);
    r.up(43, 47, 50, 53);
    assert.equal(r.on.size, 0, `${s.id} hängende Töne`);
  }
});

/* ---------- Yamaha: künstlich erzeugte Datei nach Formatbeschreibung ---------- */

test('Yamaha-Import (SFF1 und SFF2) liest Sektionen, Klänge und Akkordregeln', () => {
  for (const sff2 of [false, true]) {
    const s = parseYamaha(yamahaFile(sff2), 'test.sty');
    assert.equal(s.name, 'Testpop'); assert.equal(s.tempo, 120); assert.equal(s.beats, 4);
    const a = s.sections.A.rec!;
    assert.equal(s.sections.A.bars, 1);
    assert.equal(a.tracks.find((t) => t.group === 'bass')!.program, 33);
    assert.equal(a.tracks.find((t) => t.group === 'bass')!.vol, 88);
    assert.equal(s.sections.intro.hold, true);
    const r = rig(s);
    r.e.action('sync'); r.down(53, 57, 60); r.run(0.2);
    const pcs = (ch: number) => [...new Set(r.log.filter((l) => l.ch === ch).map((l) => l.key % 12))].sort((x, y) => x - y);
    assert.deepEqual(pcs(11), [5]); assert.deepEqual(pcs(12), [0, 5, 9]); assert.deepEqual(pcs(14), [], 'Moll-Spur schweigt bei Dur');
    const m = rig(s);
    m.e.action('sync'); m.down(45, 48, 52); m.run(0.2);
    assert.ok(m.log.some((l) => l.ch === 14), 'Moll-Spur spielt bei Moll');
    r.up(53, 57, 60); r.e.action('outro'); r.run(6); assert.equal(r.on.size, 0);
  }
});

test('Yamaha-Import meldet fremde und abgeschnittene Dateien verständlich', () => {
  assert.throws(() => parseYamaha(new Uint8Array(str('RIFFxxxx')), 'x.sty'), /keine Yamaha/);
  assert.throws(() => parseYamaha(yamahaFile(false).slice(0, 90), 'x.sty'));
});
