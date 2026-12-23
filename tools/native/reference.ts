/** Gegenstück zu native/Check: dasselbe Drehbuch mit der Web-Engine. */
import fs from 'node:fs';
import { Engine, type Action, type Synth } from '../../src/engine/engine.ts';
import { STYLES } from '../../src/engine/styles.ts';
import { fromMma } from '../../src/engine/recorded.ts';

const mma = JSON.parse(fs.readFileSync(new URL('../../public/styles.json', import.meta.url), 'utf8')).map(fromMma);
const RATE = 48000;
const out: string[] = [];
for (const s of [...STYLES, ...mma]) {
  let at = 0;
  const synth: Synth = {
    noteOn: (c, k, v) => { out.push(`${at} + ${c} ${k} ${v}`); }, noteOff: (c, k) => { out.push(`${at} - ${c} ${k}`); },
    control: (c, n, v) => { out.push(`${at} c ${c} ${n} ${v}`); }, program: (c, f, b, p) => { out.push(`${at} p ${c} ${f} ${b} ${p}`); }, pitchBend() {}, soundsOff() {},
  };
  out.push(`# ${s.id}`);
  const e = new Engine(synth, RATE, { mode: 3, styleId: s.id, tempo: s.tempo }, mma);
  const run = (sec: number) => { for (let n = Math.floor((sec * RATE) / 128); n > 0; n--) { const st = at; e.run(128, (f) => { at = st + f; }); at = st + 128; } };
  const down = (...k: number[]) => k.forEach((x) => e.midi([0x90, x, 90]));
  const up = (...k: number[]) => k.forEach((x) => e.midi([0x80, x, 0]));
  const act = (a: Action) => e.action(a);
  const bar = (60 / s.tempo) * s.beats;
  act('intro'); down(48, 52, 55); run(bar * s.sections.intro.bars + 0.1);
  up(48, 52, 55); run(bar * 0.6); down(45, 48, 52); down(76); run(bar);
  act('varB'); up(45, 48, 52); down(43, 47, 50, 53); run(bar * 2.3);
  act('fill2'); run(bar * 1.4); up(43, 47, 50, 53); down(52, 55, 60); run(bar * 1.1);
  act('varC'); run(bar * 2.7); act('break'); run(bar * 1.5); up(52, 55, 60); down(47, 50, 53, 57); run(bar);
  up(76); act('outro'); run(bar * (s.sections.outro.bars + 1.2)); up(47, 50, 53, 57);
  act('tempoUp'); down(46, 48); run(0.2); up(46, 48);
  const st = e.state();
  out.push(`${st.chord} ${st.arranger.playing ? 'True' : 'False'}`);
}
process.stdout.write(out.join('\n') + '\n');
