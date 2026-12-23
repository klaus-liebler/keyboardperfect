import type { Section, Style, SectionId } from './style.ts';

/** Kürzere Schreibweise: B baut auf A auf, C auf B; Intro und Outro auf einer Variation. */
type Over = Partial<Section>;
interface Spec extends Omit<Style, 'sections'> {
  A: Section; B: Over; C: Over; intro: Over; fill1: Over; fill2: Over; break: Over; outro: Over;
}
const PROG = {
  intro: { major: ['0:', '9:m', '5:', '7:7'], minor: ['0:m', '8:', '5:m', '7:7'] },
  outro: { major: ['5:', '7:7', '0:'], minor: ['5:m', '7:7', '0:m'] },
};

function build(s: Spec): Style {
  const { A, B: b, C: c, intro, fill1, fill2, break: brk, outro, ...rest } = s;
  const B = { ...A, ...b };
  const C = { ...B, ...c };
  const sections: Record<SectionId, Section> = {
    A, B, C,
    intro: { ...A, bars: 4, prog: PROG.intro, ...intro },
    fill1: { bars: 1, ...fill1 },
    fill2: { bars: 1, ...fill2 },
    break: { bars: 1, ...brk },
    outro: { ...A, bars: 3, prog: PROG.outro, ...outro },
  };
  return { ...rest, sections };
}

const R4 = '.... .... .... ....';
const HOLD = 'x--- ---- ---- ----';
const HIT = 'X... .... .... ....';

export const STYLES: Style[] = [
  build({
    id: 'pop', name: 'Pop 8-Beat', tempo: 104, beats: 4, grid: 4, kit: 0, drumVol: 83, percVol: 79,
    parts: {
      bass: { program: 33, vol: 89, low: 28 },
      ch1: { program: 25, vol: 70, pan: 40, low: 52, reverb: 40 },
      ch2: { program: 4, vol: 55, pan: 84, low: 55, reverb: 45, chorus: 30 },
      pad: { program: 49, vol: 43, low: 60, reverb: 60, gate: 1 },
      phr: { program: 27, vol: 66, pan: 96, low: 64, reverb: 50, chorus: 30 },
    },
    A: {
      bars: 2,
      drums: { kick: 'X... .... x.x. ....|X... ...x x.x. ....', rim: '.... x... .... x...', hat: 'x.o. x.o. x.o. x.o.' },
      perc: { shaker: 'g.o. g.o. g.o. g.o.' },
      bass: '1--- ---- 1-1- ----|1--- ---1 1-5- 3---',
      ch1: 'x--- x-x- ..x- x-x-', ch2: HOLD,
    },
    B: {
      drums: { kick: 'X... ..x. x.x. ....|X... ..x. x.x. ...x', snare: '.... X... .... X...', hat: 'x.o. x.o. x.o. x.o.|x.o. x.o. x.o. x.x.' },
      perc: { shaker: 'gogo gogo gogo gogo', tamb: '.... o... .... o...' },
      bass: '1--1 --1- 1-1- 5-8-|1--1 --1- 1-5- 3-a-', pad: HOLD,
      ch2: 'x--- ---- ..x- ----',
    },
    C: {
      drums: { kick: 'X.x. ..x. x.x. ..x.', snare: '.... X..g .g.. X..g', ride: 'x.o. x.o. x.o. x.o.', crash: 'x... .... .... ....|' + R4 },
      perc: { shaker: 'gogo gogo gogo gogo', tamb: 'o.x. o.x. o.x. o.x.' },
      bass: '1-1- 1-1- 1-1- 5-8-|1-1- 1-1- 5-5- 3-a-',
      phr: '1-3- 5-3- 4-3- 2-3-|1-3- 5-3- 6-5- 4-2-',
    },
    intro: { drums: { crash: HIT + '|' + R4 + '|' + R4 + '|' + R4, hat: 'x.o. x.o. x.o. x.o.', kick: R4 + '|' + R4 + '|X... .... x.x. ....|X... .... x... ....', snare: R4 + '|' + R4 + '|' + R4 + '|.... .... x.x. xxXX' }, pad: HOLD, phr: '1-3- 5-3- 4-3- 2-3-|1-3- 5-3- 6-5- 4-2-', bass: '1--- ---- ---- ----|1--- ---- ---- ----|1--- ---- 1-1- ----|1--- ---- 5-3- ----' },
    fill1: { drums: { kick: 'X... .... x... ....', snare: '.... X... ..x. xxXX', hat: 'x.o. x.o. x... ....' } },
    fill2: { drums: { kick: 'X... x... x... x...', snare: 'x.xx .... .... ..XX', tomH: '.... xxx. .... ....', tomM: '.... ...x xx.. ....', tomL: '.... .... ..xx x...', floor: '.... .... .... .x..' } },
    break: { drums: { kick: 'X... .... .... ....', crash: HIT, snare: '.... .... .... x.XX' }, bass: '1... .... .... ....', ch1: 'X... .... .... ....' },
    outro: { drums: { crash: HIT + '|' + R4 + '|' + HIT, kick: 'X... .... x.x. ....|X... .... x... ....|' + HIT, snare: '.... X... .... X...|.... X... x.xx XxXX|' + HIT, hat: 'x.o. x.o. x.o. x.o.|x.o. x.o. .... ....|' + R4 }, perc: {}, bass: '1--- ---- 1-1- ----|1--- ---- 5-3- ----|' + '1--- ---- ---- ----', ch1: 'x--- x-x- ..x- x-x-|x--- x-x- x--- x---|' + HOLD, ch2: HOLD, pad: HOLD, phr: '1-3- 5-3- 4-3- 2-3-|1-3- 5-3- 6-5- 4-2-|1-2- 3-4- 5--- ----' },
  }),

  build({
    id: 'ballade', name: 'Ballade 6/8', tempo: 66, beats: 4, grid: 3, kit: 8, drumVol: 103, percVol: 101,
    parts: {
      bass: { program: 35, vol: 73, low: 28 },
      ch1: { program: 0, vol: 74, pan: 52, low: 55, reverb: 50 },
      ch2: { program: 24, vol: 62, pan: 88, low: 52, reverb: 50 },
      pad: { program: 48, vol: 43, low: 57, reverb: 75, gate: 1 },
      phr: { program: 46, vol: 60, pan: 36, low: 60, reverb: 70, gate: 1 },
    },
    A: {
      bars: 2,
      drums: { kick: 'X.. ... x.. ...|X.. ... x.x ...', rim: '... x.. ... x..', hat: 'xoo xoo xoo xoo' },
      bass: '1-- --- 1-- --5|1-- --- 5-- 3--', ch1: '123 432 123 432', pad: 'x-- --- --- ---',
    },
    B: {
      drums: { kick: 'X.. ..x x.. ...|X.. ..x x.x ...', snare: '... X.. ... X..', hat: 'xoo xoo xoo xoo' },
      perc: { tamb: '... o.. ... o..' }, bass: '1-- --1 1-- 5--|1-- --1 5-- 3-a', ch2: 'x-- x-- x-- x--',
    },
    C: {
      drums: { kick: 'X.. x.x x.. ..x', snare: '... X.. ... X.g', ride: 'xoo xoo xoo xoo', crash: 'x.. ... ... ...|... ... ... ...' },
      perc: { tamb: 'g.o x.o g.o x.o' }, phr: '123 456 765 432',
    },
    intro: { drums: { hat: '... ... ... ...|... ... ... ...|xoo xoo xoo xoo|xoo xoo x.. ...', rim: '... ... ... ...|... ... ... ...|... x.. ... x..|... x.. ... ...', snare: '... ... ... ...|... ... ... ...|... ... ... ...|... ... .xx xxX' }, phr: '123 456 765 432', bass: '1-- --- --- ---|1-- --- --- ---|1-- --- 1-- ---|1-- --- 5-- 3--' },
    fill1: { drums: { kick: 'X.. ... x.. ...', snare: '... X.. ..x xxX', hat: 'xoo xoo x.. ...' } },
    fill2: { drums: { kick: 'X.. x.. x.. x..', snare: '..x X.. ... ..X', tomH: '... .xx ... ...', tomM: '... ... xxx ...', floor: '... ... ... xx.' } },
    break: { drums: { kick: 'X.. ... ... ...', crash: 'x.. ... ... ...', snare: '... ... ... .xX' }, bass: '1-- --- --- ---', ch1: 'x-- --- --- ---' },
    outro: { drums: { kick: 'X.. ... x.. ...|X.. ... x.. ...|x.. ... ... ...', rim: '... x.. ... x..|... x.. ... ...|... ... ... ...', hat: 'xoo xoo xoo xoo|xoo xoo ... ...|... ... ... ...', crash: '... ... ... ...|... ... ... ...|o.. ... ... ...' }, bass: '1-- --- 1-- ---|1-- --- --- ---|1-- --- --- ---', ch1: '123 432 123 432|123 4-- x-- ---|x-- --- --- ---', phr: '... ... ... ...|... ... ... ...|123 456 789 ---' },
  }),

  build({
    id: 'rock', name: 'Rock', tempo: 126, beats: 4, grid: 4, kit: 16, drumVol: 68, percVol: 74,
    parts: {
      bass: { program: 34, vol: 96, low: 28 },
      ch1: { program: 29, vol: 66, pan: 30, low: 48, reverb: 30 },
      ch2: { program: 30, vol: 53, pan: 98, low: 48, reverb: 30 },
      pad: { program: 18, vol: 41, low: 60, reverb: 45, gate: 1 },
      phr: { program: 1, vol: 55, pan: 74, low: 67, reverb: 40 },
    },
    A: {
      bars: 2,
      drums: { kick: 'X... .... X.x. ....|X... ..x. X.x. ....', snare: '.... X... .... X...', hat: 'x.x. x.x. x.x. x.x.' },
      bass: '1-1- 1-1- 1-1- 1-1-|1-1- 1-1- 1-1- 5-7-', ch1: 'x.x. x.x. x.x. x.x.',
    },
    B: {
      drums: { kick: 'X... ..x. X.x. ....|X.x. ..x. X.x. ...x', snare: '.... X... .... X...', open: 'x... x... x... x...', hat: '..x. ..x. ..x. ..x.' },
      ch2: 'X--- ---. ..X- ----', pad: HOLD,
    },
    C: {
      drums: { kick: 'X.x. ..x. X.x. ..x.', snare: '.... X... .... X...|.... X... .... X..x', crash: 'X... .... .... ....|' + R4, ride: 'x.x. x.x. x.x. x.x.' },
      perc: { tamb: 'o.x. o.x. o.x. o.x.', cowbell: 'o... o... o... o...' },
      bass: '1-1- 1-1- 8-1- 5-7-|1-1- 1-1- 8-7- 5-a-', ch2: 'X--- --X- --X- ----', phr: 'x.x. x.x. x.x. x.x.',
    },
    intro: { prog: { major: ['0:', '10:', '5:', '7:'], minor: ['0:m', '10:', '8:', '7:7'] }, drums: { crash: 'X... .... .... ....|' + R4 + '|X... .... .... ....|' + R4, kick: 'X... .... X.x. ....', snare: R4 + '|' + R4 + '|.... X... .... X...|.... X... xxxx XXXX', hat: 'x... x... x... x...' }, ch2: 'X--- ---- ---- ----' },
    fill1: { drums: { kick: 'X... .... X... ....', snare: '.... X... xx.x XXXX', hat: 'x.x. x.x. .... ....' } },
    fill2: { drums: { kick: 'X... X... X... X...', snare: 'XxXx .... .... ..XX', tomH: '.... XxXx .... ....', tomL: '.... .... XxXx ....', floor: '.... .... .... Xx..' } },
    break: { drums: { kick: 'X..X ..X. .... ....', crash: 'X..X ..X. .... ....', snare: '.... .... ..x. XXXX' }, bass: '1..1 ..1. .... ....', ch1: 'X..X ..X. .... ....', ch2: 'X..X ..X. .... ....' },
    outro: { drums: { kick: 'X... .... X.x. ....|X..X ..X. X... X...|' + HIT, snare: '.... X... .... X...|X..X ..X. XxXx XXXX|' + HIT, crash: 'X... .... .... ....|X..X ..X. .... ....|' + HIT, hat: 'x.x. x.x. x.x. x.x.|' + R4 + '|' + R4 }, bass: '1-1- 1-1- 1-1- 1-1-|1..1 ..1- 5-5- 7-7-|1--- ---- ---- ----', ch1: 'x.x. x.x. x.x. x.x.|X..X ..X- ---- ----|X--- ---- ---- ----', ch2: 'X--- ---- ---- ----|X..X ..X- ---- ----|X--- ---- ---- ----', pad: HOLD },
  }),

  build({
    id: 'discofox', name: 'Discofox', tempo: 122, beats: 4, grid: 4, kit: 24, drumVol: 76, percVol: 70,
    parts: {
      bass: { program: 38, vol: 82, low: 31, gate: 0.8 },
      ch1: { program: 28, vol: 91, pan: 36, low: 55, reverb: 30 },
      ch2: { program: 62, vol: 76, pan: 90, low: 60, reverb: 45 },
      pad: { program: 50, vol: 46, low: 60, reverb: 60, gate: 1 },
      phr: { program: 81, vol: 70, pan: 80, low: 72, reverb: 60 },
    },
    A: {
      bars: 2,
      drums: { kick: 'X... X... X... X...', snare: '.... x... .... x...', hat: 'o.x. o.x. o.x. o.x.' },
      bass: '1-8- 1-8- 1-8- 1-8-|1-8- 1-8- 5-8- 3-a-', ch1: '..x. ..x. ..x. ..xx', pad: HOLD,
    },
    B: {
      drums: { kick: 'X... X... X... X...', snare: '.... X... .... X...', hat: 'oo.o oo.o oo.o oo.o', open: '..x. ..x. ..x. ..x.', clap: '.... o... .... o...' },
      perc: { tamb: 'g.o. g.o. g.o. g.o.', congaH: '...o .... ..o. o...', congaL: '.... ..o. .... ..o.' },
      ch2: '.... ..x. .... ....|.... ..x. ..x. x...',
    },
    C: {
      drums: { kick: 'X... X... X... X...', snare: '.... X... .... X..o', clap: '.... x... .... x...', hat: 'oo.o oo.o oo.o oo.o', open: '..X. ..X. ..X. ..X.', crash: 'x... .... .... ....|' + R4 },
      phr: '1.2. 3.4. 3.2. 3.2.|1.2. 3.5. 4.3. 2.3.', ch2: 'x..x ..x. .... ....|x..x ..x. ..x. x...',
    },
    intro: { drums: { kick: 'X... X... X... X...', hat: R4 + '|..x. ..x. ..x. ..x.|..x. ..x. ..x. ..x.|..x. ..x. ..x. ..x.', snare: R4 + '|' + R4 + '|.... x... .... x...|x... x... x.x. xxXX', crash: HIT + '|' + R4 + '|' + R4 + '|' + R4 }, phr: '1.2. 3.4. 3.2. 3.2.|1.2. 3.5. 4.3. 2.3.' },
    fill1: { drums: { kick: 'X... X... X... X...', snare: '.... X... ..x. xxXX', open: '..x. ..x. .... ....' } },
    fill2: { drums: { kick: 'X... X... X... X...', snare: 'x.x. x.x. xxxx XXXX', tomH: '.... ..x. x... ....', floor: '.... .... ..x. x.x.' } },
    break: { drums: { kick: HIT, crash: HIT, clap: '.... .... x.x. xxXX' }, bass: '1... .... .... ....', ch2: 'X... .... .... ....' },
    outro: { drums: { kick: 'X... X... X... X...|X... X... X... X...|' + HIT, snare: '.... X... .... X...|.... X... x.xx XXXX|' + HIT, open: '..x. ..x. ..x. ..x.|..x. ..x. .... ....|' + R4, crash: HIT + '|' + R4 + '|' + HIT }, bass: '1-8- 1-8- 1-8- 1-8-|1-8- 1-8- 5-5- 3-a-|1-.. .... .... ....', ch1: '..x. ..x. ..x. ..xx|..x. ..x. x.x. x.x.|X... .... .... ....', ch2: R4 + '|.... .... x.x. x.x.|X--. .... .... ....', phr: '1.2. 3.4. 3.2. 3.2.|1.2. 3.5. 4.3. 2.3.|' + '4... .... .... ....', pad: HOLD + '|' + HOLD + '|x--- ---- .... ....' },
  }),

  build({
    id: 'walzer', name: 'Walzer', tempo: 168, beats: 3, grid: 2, kit: 0, drumVol: 97, percVol: 107,
    parts: {
      bass: { program: 32, vol: 89, low: 28 },
      ch1: { program: 21, vol: 104, pan: 40, low: 55, reverb: 45, gate: 0.7 },
      ch2: { program: 24, vol: 70, pan: 88, low: 52, reverb: 45 },
      pad: { program: 48, vol: 44, low: 60, reverb: 65, gate: 1 },
      phr: { program: 71, vol: 57, pan: 74, low: 67, reverb: 60 },
    },
    A: {
      bars: 2,
      drums: { kick: 'X. .. ..', pedal: '.. x. x.', brush: '.. g. g.' },
      bass: '1- -- ..|l- -- ..', ch1: '.. x. x.', ch2: '.. x. x.',
    },
    B: {
      bars: 4,
      drums: { kick: 'X. .. ..', hat: 'o. x. x.', snare: '.. o. o.' }, perc: { triangle: 'o. .. ..|.. .. ..' },
      bass: '1- -- ..|l- -- ..|1- -- ..|l- 3- a-', pad: 'x- -- --',
    },
    C: {
      drums: { kick: 'X. .. ..', ride: 'x. x. xo', snare: '.. o. o.|.. o. o.|.. o. o.|.. o. xo' }, perc: { tamb: '.. o. o.' },
      phr: '1- 2- 3-|4- -- --|3- 2- 3-|2- -- --',
    },
    intro: { bars: 8, prog: { major: ['0:', '0:', '9:m', '9:m', '5:', '5:', '7:7', '7:7'], minor: ['0:m', '0:m', '8:', '8:', '5:m', '5:m', '7:7', '7:7'] }, drums: { triangle: 'o. .. ..', kick: '.. .. ..|.. .. ..|X. .. ..|X. .. ..', snare: '.. .. ..|.. .. ..|.. .. ..|.. .. ..|.. .. ..|.. .. ..|.. .. ..|o. o. xx' }, phr: '1- 2- 3-|4- -- --|3- 2- 3-|2- -- --', pad: 'x- -- --' },
    fill1: { drums: { kick: 'X. .. ..', snare: '.. xo xx', hat: 'x. .. ..' } },
    fill2: { drums: { kick: 'X. .. ..', snare: 'xx .. .x', tomH: '.. xx ..', floor: '.. .. x.' } },
    break: { drums: { kick: 'X. .. ..', crash: 'o. .. ..' }, bass: '1. .. ..', ch1: 'x. .. ..' },
    outro: { bars: 5, prog: { major: ['5:', '0:', '7:7', '0:', '0:'], minor: ['5:m', '0:m', '7:7', '0:m', '0:m'] }, drums: { kick: 'X. .. ..|X. .. ..|X. .. ..|X. .. x.|.. .. ..', pedal: '.. x. x.|.. x. x.|.. x. x.|.. .. ..|.. .. ..', crash: '.. .. ..|.. .. ..|.. .. ..|.. .. o.|.. .. ..' }, bass: '1- -- ..|1- -- ..|1- -- ..|1. .. 1.|.. .. ..', ch1: '.. x. x.|.. x. x.|.. x. x.|x. .. X.|.. .. ..', ch2: '.. x. x.|.. x. x.|.. x. x.|x. .. X.|.. .. ..', phr: '1- 2- 3-|4- -- --|3- 2- 3-|4. .. 4.|.. .. ..', pad: 'x- -- --|x- -- --|x- -- --|.. .. ..|.. .. ..' },
  }),

  build({
    id: 'polka', name: 'Polka', tempo: 120, beats: 2, grid: 4, kit: 0, drumVol: 76, percVol: 107,
    parts: {
      bass: { program: 58, vol: 127, low: 29, gate: 0.75, reverb: 30 },
      ch1: { program: 21, vol: 111, pan: 40, low: 55, reverb: 40, gate: 0.6 },
      ch2: { program: 57, vol: 91, pan: 88, low: 53, reverb: 40, gate: 0.6 },
      phr: { program: 71, vol: 78, pan: 76, low: 67, reverb: 50 },
    },
    A: {
      bars: 2,
      drums: { kick: 'X... X...', snare: '..x. ..x.', pedal: '..o. ..o.' },
      bass: '1-.. l-..', ch1: '..x. ..x.', ch2: '..x. ..x.',
    },
    B: { bars: 4, drums: { kick: 'X... X...', snare: '..x. ..xo', hat: 'x.x. x.x.' }, perc: { tamb: '..o. ..o.' }, bass: '1-.. l-..|1-.. l-..|1-.. l-..|1-l- 6-7-' },
    C: { drums: { kick: 'X... X...', snare: '..x. ..xo|..x. ..xo|..x. ..xo|..xo xoxx', hat: 'x.xo x.xo', crash: 'x... ....|.... ....|.... ....|.... ....' }, phr: '3.2. 3.4.|5.4. 3...|4.3. 2.3.|4--- ....' },
    intro: { bars: 8, prog: { major: ['0:', '0:', '5:', '5:', '7:7', '7:7', '0:', '7:7'], minor: ['0:m', '0:m', '5:m', '5:m', '7:7', '7:7', '0:m', '7:7'] }, phr: '3.2. 3.4.|5.4. 3...|4.3. 2.3.|4--- ....' },
    fill1: { drums: { kick: 'X... X...', snare: '..x. xxXX' } },
    fill2: { drums: { kick: 'X... X...', snare: 'xxxx ..XX', tomL: '.... xx..', crash: 'x... ....' } },
    break: { drums: { kick: 'X... ....', crash: 'x... ....', snare: '.... ..xx' }, bass: '1... ....', ch1: 'X... ....' },
    outro: { bars: 4, prog: { major: ['5:', '0:', '7:7', '0:'], minor: ['5:m', '0:m', '7:7', '0:m'] }, drums: { kick: 'X... X...|X... X...|X... X...|X... X...', snare: '..x. ..x.|..x. ..x.|..x. xxXX|X... X...', crash: '.... ....|.... ....|.... ....|.... X...' }, bass: '1-.. l-..|1-.. l-..|1-.. 6-7-|1... 1...', ch1: '..x. ..x.|..x. ..x.|..x. ..x.|X... X...', ch2: '..x. ..x.|..x. ..x.|..x. ..x.|X... X...', phr: '3.2. 3.4.|5.4. 3...|4.3. 2.3.|4... 4...' },
  }),

  build({
    id: 'swing', name: 'Swing', tempo: 136, beats: 4, grid: 3, kit: 32, drumVol: 98, percVol: 101,
    parts: {
      bass: { program: 32, vol: 82, low: 28, gate: 0.95 },
      ch1: { program: 26, vol: 57, pan: 38, low: 53, reverb: 35, gate: 0.6 },
      ch2: { program: 0, vol: 83, pan: 84, low: 57, reverb: 40, gate: 0.7 },
      pad: { program: 66, vol: 55, low: 55, reverb: 55, gate: 1 },
      phr: { program: 61, vol: 75, pan: 70, low: 64, reverb: 50, gate: 0.6 },
    },
    A: {
      bars: 2,
      drums: { kick: 'o.. g.. o.. g..', ride: 'x.. x.o x.. x.o', pedal: '... x.. ... x..' },
      bass: '1-- 3-- 5-- 6--|8-- 6-- 5-- a--', ch2: '..x ... x.. ...|... ..x ... ...',
    },
    B: {
      drums: { kick: 'o.. o.. o.. o..', ride: 'x.. x.o x.. x.o', pedal: '... x.. ... x..', rim: '... o.. ... o..' },
      ch1: 'x-- x-- x-- x--', ch2: '..x ... x.. ..x|... ..x ... x..',
    },
    C: {
      drums: { kick: 'x.. o.. x.. o..', ride: 'X.. x.x X.. x.x', pedal: '... x.. ... x..', snare: '... x.g ... x.g|... x.g ..g x.x' },
      phr: '... ..X --- ...|X.. ..X ... ...', pad: 'x-- --- --- ---',
    },
    intro: { prog: { major: ['0:6', '9:m7', '2:m7', '7:7'], minor: ['0:m6', '8:7', '2:m7b5', '7:7'] }, drums: { pedal: '... x.. ... x..', ride: '... ... ... ...|... ... ... ...|x.. x.o x.. x.o|x.. x.o x.. ...', snare: '... ... ... ...|... ... ... ...|... ... ... ...|... ... x.x x.X' } },
    fill1: { drums: { ride: 'x.. x.o ... ...', kick: 'x.. ... ... x..', snare: '... x.. xxx x.X' } },
    fill2: { drums: { kick: 'x.. x.. x.. x..', snare: 'xxx ... ... ..X', tomH: '... xxx ... ...', tomL: '... ... xxx ...', floor: '... ... ... x..' } },
    break: { drums: { kick: 'X.. ... ... ...', crash: 'x.. ... ... ...', snare: '... ... ... x.X' }, bass: '1.. ... ... ...', ch2: 'X.. ... ... ...' },
    outro: { prog: { major: ['2:m7', '7:7', '0:6'], minor: ['2:m7b5', '7:7', '0:m6'] }, drums: { kick: 'x.. o.. x.. o..|x.. ... x.. ..x|... ... ... ...', ride: 'x.. x.o x.. x.o|x.. x.o ... ...|... ... ... ...', snare: '... o.. ... o..|... x.. xxx x.X|... ... ... ...', crash: '... ... ... ...|... ... ... ..X|... ... ... ...' }, bass: '1-- 3-- 5-- 6--|1-- 3-- 5-- a--|1-- --- --- ---', ch1: 'x-- x-- x-- x--|x-- x-- x-- x--|X-- --- --- ---', ch2: '..x ... x.. ...|... ..x x.. ...|X-- --- --- ---', phr: '... ... ... ...|... ... ... ...|X-- --- --- ---' },
  }),

  build({
    id: 'bossa', name: 'Bossa Nova', tempo: 132, beats: 4, grid: 2, kit: 0, drumVol: 106, percVol: 63,
    parts: {
      bass: { program: 32, vol: 84, low: 28 },
      ch1: { program: 24, vol: 61, pan: 44, low: 52, reverb: 40, gate: 0.85 },
      ch2: { program: 4, vol: 53, pan: 86, low: 57, reverb: 50, chorus: 30 },
      pad: { program: 48, vol: 42, low: 60, reverb: 70, gate: 1 },
      phr: { program: 73, vol: 46, pan: 74, low: 67, reverb: 65 },
    },
    A: {
      bars: 2,
      drums: { kick: 'x..o x..o', rim: 'x..x ..x.|..x. .x..', hat: 'oooo oooo' },
      perc: { shaker: 'ogog ogog' },
      bass: '1--5 5--1', ch1: 'x-.x -.x-|.x-. x-x-',
    },
    B: {
      drums: { kick: 'x..o x..o', rim: 'x..x ..x.|..x. .x..', hat: 'oooo oooo', pedal: '..o. ..o.' },
      perc: { shaker: 'ogog ogog', congaM: '..o. ....', congaL: '.... ..xx', triangle: 'o... ....|.... ....' },
      ch2: 'x--- ----',
    },
    C: {
      drums: { kick: 'x..o x..o', rim: 'x..x ..x.|..x. .x..', ride: 'xoxo xoxo', pedal: '..x. ..x.' },
      perc: { cabasa: 'xoxo xoxo', congaM: '.oo. .oo.', congaH: 'x... ....', congaL: '.... ..xx' },
      pad: 'x--- ----|---- ----', phr: '3--4 --5-|---- 4-3-',
    },
    intro: { prog: { major: ['0:maj7', '9:m7', '2:m7', '7:9'], minor: ['0:m7', '8:maj7', '2:m7b5', '7:7b9'] }, drums: { hat: '.... ....|.... ....|oooo oooo|oooo oooo', rim: '.... ....|.... ....|x..x ..x.|..x. .x..' }, phr: '3--4 --5-|---- 4-3-|3--4 --5-|---- ----' },
    fill1: { drums: { kick: 'x..o x..o', rim: 'x..x ....', snare: '.... .xxx', hat: 'oooo o...' }, perc: { shaker: 'ogog ogog' } },
    fill2: { drums: { kick: 'x..o x...', snare: 'x.x. ....', tomH: '...x x...', floor: '.... .xx.', crash: '.... ....' }, perc: { shaker: 'ogog ogog', timbale: '.... ...x' } },
    break: { drums: { kick: 'x... ....', rim: '.... x.x.' }, bass: '1... ....', ch1: 'x... ....' },
    outro: { prog: { major: ['2:m7', '7:9', '0:maj7'], minor: ['2:m7b5', '7:7b9', '0:m7'] }, drums: { kick: 'x..o x..o|x..o x...|x... ....', rim: 'x..x ..x.|..x. x...|.... ....', hat: 'oooo oooo|oooo o...|.... ....' }, perc: { shaker: 'ogog ogog|ogog o...|.... ....', triangle: '.... ....|.... ....|o... ....' }, bass: '1--5 5--1|1--5 5---|1--- ----', ch1: 'x-.x -.x-|.x-. x---|x--- ----', ch2: 'x--- ----', phr: '3--4 --5-|---- 4-3-|5--- ----' },
  }),
];
