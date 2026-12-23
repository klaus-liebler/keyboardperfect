/**
 * Gleicht die Lautstärken der MMA-Styles an: rendert jede Stimmgruppe einzeln und trägt je Gruppe
 * einen Grundwert in public/styles.json ein. Aufruf: node tools/mma/balance.ts [Anzahl Prozesse]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fork } from 'node:child_process';
import { Engine } from '../../src/engine/engine.ts';
import { FluidSynth } from '../../src/engine/fluid.ts';
import { fromMma, type MmaStyle } from '../../src/engine/recorded.ts';
import { PARTS, type Part } from '../../src/engine/style.ts';

const root = path.resolve(import.meta.dirname, '../..');
const file = path.join(root, 'public/styles.json');
const all: MmaStyle[] = JSON.parse(fs.readFileSync(file, 'utf8'));
const TARGET: Record<Part, number> = { drums: -25, perc: -34, bass: -26, ch1: -31, ch2: -32, pad: -35, phr: -32 };
const RATE = 22050;

if (process.send) {
  const [i, n] = process.argv.slice(2).map(Number);
  const require = createRequire(import.meta.url);
  const JSSynth = require(path.join(root, 'vendor/js-synthesizer.node.cjs'));
  JSSynth.Synthesizer.initializeWithFluidSynthModule(require(path.join(root, 'vendor/libfluidsynth.cjs')));
  await JSSynth.waitForReady();
  const sf = fs.readFileSync(path.join(root, 'public/GeneralUser-GS.sf2'));
  const synth = new FluidSynth(new JSSynth.Synthesizer(), RATE);
  await synth.load(0, sf.buffer.slice(sf.byteOffset, sf.byteOffset + sf.length));
  const res: Record<string, Partial<Record<Part, number>>> = {};
  for (const m of all.filter((_, k) => k % n === i)) {
    const vol: Partial<Record<Part, number>> = {};
    const style = fromMma({ ...m, vol: undefined });
    const used = new Set((['A', 'B', 'C'] as const).flatMap((v) => style.sections[v].rec!.tracks.map((t) => t.group)));
    for (const p of PARTS) {
      if (!used.has(p)) continue;
      const v = (['A', 'B', 'C'] as const).find((x) => style.sections[x].rec!.tracks.some((t) => t.group === p))!;
      const mix = Object.fromEntries(['right', 'left', ...PARTS].map((x) => [x, x === p ? 100 : 0])) as never;
      const e = new Engine(synth, RATE, { mode: 3, styleId: m.id, tempo: m.tempo, mix }, [style]);
      e.arranger.variation = v;
      e.action('sync');
      for (const k of [48, 52, 55]) e.midi([0x90, k, 90]);
      let sum = 0, cnt = 0;
      const blocks = Math.round((Math.min(2, style.sections[v].bars) * m.beats * 60 / m.tempo) * RATE / 128);
      for (let b = 0; b < blocks; b++) {
        const l = new Float32Array(128), r = new Float32Array(128);
        let done = 0;
        const to = (f: number) => { if (f > done) { synth.render([l.subarray(done, f), r.subarray(done, f)]); done = f; } };
        e.run(128, to); to(128);
        for (let k = 0; k < 128; k++) sum += l[k] ** 2 + r[k] ** 2;
        cnt += 256;
      }
      e.action('panic');
      const db = 10 * Math.log10(sum / cnt + 1e-12);
      const d = db < -75 ? 0 : Math.max(-10, Math.min(8, TARGET[p] - db));
      vol[p] = Math.round(Math.max(25, Math.min(127, 90 * 10 ** (d / 40))));
    }
    res[m.id] = vol;
  }
  process.send(res, () => process.exit(0));
} else {
  const n = Number(process.argv[2] ?? 4);
  const parts = await Promise.all(Array.from({ length: n }, (_, i) => new Promise<object>((ok, fail) => {
    const c = fork(import.meta.filename, [String(i), String(n)], { silent: true });
    c.on('message', (m) => ok(m as object));
    let err = '';
    c.stderr!.on('data', (d) => { err += d; });
    c.on('exit', (code) => { if (code) fail(new Error(err.slice(-800))); });
  })));
  const vol = Object.assign({}, ...parts);
  fs.writeFileSync(file, JSON.stringify(all.map((s) => ({ ...s, vol: vol[s.id] }))));
  console.log(Object.keys(vol).length, 'Styles angeglichen, z. B.', JSON.stringify(vol['mma-swing']));
}
