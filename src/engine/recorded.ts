/** Baut aus aufgezeichneten Sektionen (MMA-Sammlung, Yamaha-Import) einen vollständigen Style. */
import { splitBars, type Part, type RecTrack, type Section, type SectionId, type Style, type Variation } from './style.ts';
import type { Rule } from './transpose.ts';

/** Form der Einträge in public/styles.json, erzeugt von tools/mma/convert.py */
export interface MmaStyle {
  id: string; name: string; group: string; tempo: number; beats: number; feel: 'straight' | 'triplet';
  vol?: Partial<Record<Part, number>>;
  sec: Partial<Record<SectionId, { bars: number; tr: Array<[Part, number, number, number]>; ev: number[][] }>>;
}

type Drums = Record<string, string>;
interface FillSet { grid: 2 | 3 | 4; fill1: Drums; fill2: Drums; break: Drums }

/** Fill-ins für Styles, die selbst keine haben, passend zu Taktart und Rhythmusgefühl */
const FILLS: Record<string, FillSet> = {
  '4straight': {
    grid: 4,
    fill1: { kick: 'X... .... x... ....', snare: '.... X... ..x. xxXX', hat: 'x.x. x.x. x... ....' },
    fill2: { kick: 'X... x... x... x...', snare: 'x.xx .... .... ..XX', tomH: '.... xxx. .... ....', tomL: '.... .... x.xx ....', floor: '.... .... .... xx..' },
    break: { kick: 'X... .... .... ....', crash: 'x... .... .... ....', snare: '.... .... .... x.XX' },
  },
  '4triplet': {
    grid: 3,
    fill1: { ride: 'x.. x.o ... ...', kick: 'x.. ... ... x..', snare: '... x.. x.x x.X' },
    fill2: { kick: 'x.. x.. x.. x..', snare: 'x.x ... ... ..X', tomH: '... x.x ... ...', tomL: '... ... xxx ...', floor: '... ... ... x..' },
    break: { kick: 'X.. ... ... ...', crash: 'x.. ... ... ...', snare: '... ... ... x.X' },
  },
  '3straight': {
    grid: 2,
    fill1: { kick: 'X. .. ..', snare: '.. xo xx', hat: 'x. .. ..' },
    fill2: { kick: 'X. .. ..', snare: 'xx .. .x', tomH: '.. xx ..', floor: '.. .. x.' },
    break: { kick: 'X. .. ..', crash: 'o. .. ..' },
  },
  '3triplet': {
    grid: 3,
    fill1: { ride: 'x.. ... ...', kick: 'x.. ... ...', snare: '... x.x x.x' },
    fill2: { kick: 'x.. ... ...', snare: 'x.x ... ..x', tomH: '... x.x ...', floor: '... ... x..' },
    break: { kick: 'X.. ... ...', crash: 'o.. ... ...' },
  },
  '6straight': {
    grid: 2,
    fill1: { kick: 'X. .. .. x. .. ..', snare: '.. .. .. X. xx xx', hat: 'x. x. x. .. .. ..' },
    fill2: { kick: 'X. .. .. x. .. ..', snare: 'x. x. xx .. .. .X', tomH: '.. .. .. x. x. ..', floor: '.. .. .. .. .. x.' },
    break: { kick: 'X. .. .. .. .. ..', crash: 'x. .. .. .. .. ..', snare: '.. .. .. .. .. xx' },
  },
  '2straight': {
    grid: 4,
    fill1: { kick: 'X... X...', snare: '..x. xxXX' },
    fill2: { kick: 'X... X...', snare: 'xxxx ..XX', tomL: '.... xx..' },
    break: { kick: 'X... ....', crash: 'x... ....', snare: '.... ..xx' },
  },
};
FILLS['6triplet'] = FILLS['6straight'];
FILLS['2triplet'] = FILLS['2straight'];

/** Fill-in für ungewöhnliche Taktarten: Kick auf der Eins, Wirbel auf dem letzten Schlag */
function plainFill(beats: number): FillSet {
  const row = (first: string, last: string) => Array.from({ length: beats }, (_, i) => (i === 0 ? first : i === beats - 1 ? last : '....')).join('');
  const f = { kick: row('X...', '....'), snare: row('....', 'xxXX') };
  return { grid: 4, fill1: f, fill2: f, break: f };
}
export const fillFor = (beats: number, feel: string): FillSet => FILLS[`${beats}${feel}`] ?? plainFill(beats);

const INTRO: Record<number, [string[], string[]]> = {
  1: [['7:7'], ['7:7']], 2: [['0:', '7:7'], ['0:m', '7:7']], 3: [['0:', '5:', '7:7'], ['0:m', '5:m', '7:7']],
  4: [['0:', '9:m', '5:', '7:7'], ['0:m', '8:', '5:m', '7:7']],
};
const OUTRO: Record<number, [string[], string[]]> = {
  1: [['0:'], ['0:m']], 2: [['7:7', '0:'], ['7:7', '0:m']], 3: [['5:', '7:7', '0:'], ['5:m', '7:7', '0:m']],
  4: [['0:', '5:', '7:7', '0:'], ['0:m', '5:m', '7:7', '0:m']],
};
const progFor = (table: typeof INTRO, bars: number) => {
  const [major, minor] = table[bars];
  return { major, minor };
};

/** Regeln für über CM7 gerenderte MMA-Spuren */
const RULES: Partial<Record<Part, Rule>> = {
  bass: { root: 0, quality: 'maj7', move: 'root', table: 'bass', high: 6, lo: 28, hi: 67 },
  phr: { root: 0, quality: 'maj7', move: 'root', table: 'melody', high: 6, lo: 36, hi: 103 },
  ch1: { root: 0, quality: 'maj7', move: 'near', table: 'chord', high: 6, lo: 36, hi: 96 },
  ch2: { root: 0, quality: 'maj7', move: 'near', table: 'chord', high: 6, lo: 36, hi: 96 },
  pad: { root: 0, quality: 'maj7', move: 'near', table: 'chord', high: 6, lo: 36, hi: 96 },
};

export function fromMma(m: MmaStyle): Style {
  const sections: Partial<Record<SectionId, Section>> = {};
  for (const [id, s] of Object.entries(m.sec) as Array<[SectionId, NonNullable<MmaStyle['sec']['A']>]>) {
    const tracks = s.tr.map(([group, ch, program, pan]): RecTrack => ({
      group, program, pan, bank: 0, rule: RULES[group],
      channel: group === 'drums' ? 9 : group === 'perc' ? 10 : ch,
    }));
    sections[id] = { bars: s.bars, rec: { tracks, bars: s.ev } };
  }
  if (sections.intro) sections.intro.prog = progFor(INTRO, sections.intro.bars);
  if (sections.outro) sections.outro.prog = progFor(OUTRO, sections.outro.bars);
  return complete({ id: m.id, name: m.name, group: m.group, tempo: m.tempo, beats: m.beats, vol: m.vol }, sections, m.feel);
}

/** Fehlende Sektionen ergänzen: Intro und Outro aus Variation A, Fill-ins aus der Tabelle. */
export function complete(head: Pick<Style, 'id' | 'name' | 'group' | 'tempo' | 'beats' | 'vol'>, sec: Partial<Record<SectionId, Section>>, feel: string): Style {
  const A = sec.A!;
  const f = fillFor(head.beats, feel);
  const cut = (bars: number): Section['rec'] => A.rec && { tracks: A.rec.tracks, bars: Array.from({ length: bars }, (_, i) => A.rec!.bars[i % A.rec!.bars.length]) };
  const B = sec.B ?? A;
  return {
    ...head, grid: f.grid, kit: 0, drumVol: 100, percVol: 100, parts: {},
    sections: {
      A, B, C: sec.C ?? B,
      intro: sec.intro ?? { bars: 4, rec: cut(4), prog: progFor(INTRO, 4) },
      outro: sec.outro ?? { bars: 3, rec: { tracks: A.rec!.tracks, bars: [...cut(2)!.bars, finalBar(A)] }, prog: progFor(OUTRO, 3) },
      fill1: sec.fill1 ?? { bars: 1, drums: f.fill1 },
      fill2: sec.fill2 ?? { bars: 1, drums: f.fill2 },
      break: sec.break ?? { bars: 1, drums: f.break },
    },
  };
}

/** Schlusstakt: nur was auf der Eins beginnt, ausgehalten */
function finalBar(a: Section): number[] {
  const e = a.rec!.bars[0];
  const out: number[] = [];
  for (let i = 0; i < e.length; i += 5) if (e[i] < 30) out.push(0, e[i + 1], e[i + 2], e[i + 3], 1400);
  return out;
}
export type { Variation };
export { splitBars };
