/** Rendert jeden Style (Intro, A, B, C, Fill, Outro) mit FluidSynth in eine WAV-Datei: `npm run render -- <Ordner>` */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Engine } from '../src/engine/engine.ts';
import { FluidSynth, limit } from '../src/engine/fluid.ts';
import { STYLES } from '../src/engine/styles.ts';

const root = path.resolve(import.meta.dirname, '..');
const dir = process.argv[2] ?? 'render';
const only = process.argv[3];
fs.mkdirSync(dir, { recursive: true });
const require = createRequire(import.meta.url);
const JSSynth = require(path.join(root, 'vendor/js-synthesizer.node.cjs'));
JSSynth.Synthesizer.initializeWithFluidSynthModule(require(path.join(root, 'vendor/libfluidsynth.cjs')));
await JSSynth.waitForReady();
const RATE = 44100;
const file = fs.readFileSync(path.join(root, 'public/GeneralUser-GS.sf2'));
const font = file.buffer.slice(file.byteOffset, file.byteOffset + file.length);

for (const s of STYLES.filter((x) => !only || x.id === only)) {
  const synth = new FluidSynth(new JSSynth.Synthesizer(), RATE);
  await synth.load(0, font);
  const e = new Engine(synth, RATE, { mode: 3, styleId: s.id, tempo: s.tempo, right: { font: 0, bank: 0, program: 73 } });
  const chunks: Float32Array[][] = [];
  let peak = 0, cpu = 0, audio = 0;
  const seg: Record<string, { sum: number; n: number; peak: number }> = {};
  const run = (beats: number) => {
    const blocks = Math.round((beats * 60 / s.tempo) * RATE / 128);
    for (let b = 0; b < blocks; b++) {
      const l = new Float32Array(128), r = new Float32Array(128);
      let done = 0;
      const to = (f: number) => { if (f > done) { synth.render([l.subarray(done, f), r.subarray(done, f)]); done = f; } };
      const t0 = performance.now();
      e.run(128, to); to(128);
      cpu += performance.now() - t0; audio += 128 / RATE * 1000;
      const p = Math.max(limit(l, 1), limit(r, 1));
      peak = Math.max(peak, p);
      const k = e.arranger.section ?? 'aus';
      const g = (seg[k] ??= { sum: 0, n: 0, peak: 0 });
      for (const x of l) g.sum += x * x; g.n += 128; g.peak = Math.max(g.peak, p);
      chunks.push([l, r]);
    }
  };
  let held: number[] = [];
  const chord = (...k: number[]) => { held.forEach((x) => e.midi([0x80, x, 0])); k.forEach((x) => e.midi([0x90, x, 90])); held = k; };
  const B = s.beats;
  const cycle = [[48, 52, 55], [45, 48, 52], [41, 45, 48], [43, 47, 50, 53]];
  const play = () => { for (const c of cycle) { chord(...c); run(B); } };
  e.action('intro'); chord(...cycle[0]); run(B * s.sections.intro.bars); play();
  e.action('varB'); play(); play();
  e.action('varC'); play(); play();
  e.action('fill2'); chord(...cycle[0]); run(B); e.action('outro'); run(B * (s.sections.outro.bars + 1) + 4);
  const n = chunks.length * 128;
  const pcm = Buffer.alloc(44 + n * 4);
  pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + n * 4, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22);
  pcm.writeUInt32LE(RATE, 24); pcm.writeUInt32LE(RATE * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(n * 4, 40);
  let o = 44;
  for (const [l, r] of chunks) for (let i = 0; i < 128; i++) { pcm.writeInt16LE(Math.round(l[i] * 32767), o); pcm.writeInt16LE(Math.round(r[i] * 32767), o + 2); o += 4; }
  fs.writeFileSync(path.join(dir, `${s.id}.wav`), pcm);
  const db = (x: number) => (10 * Math.log10(x)).toFixed(1);
  console.log(s.id.padEnd(9), `Spitze ${peak.toFixed(2)}`, `CPU ${(cpu / audio * 100).toFixed(1)}%`, Object.entries(seg).map(([k, g]) => `${k} ${db(g.sum / g.n)}dB/${g.peak.toFixed(2)}`).join('  '));
}
