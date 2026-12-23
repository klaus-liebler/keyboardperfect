/** Erzeugt eine kleine Style-Datei nach der Formatbeschreibung, damit keine fremden Dateien nötig sind. */
export const str = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const chunk = (id: string, body: number[]) => [...str(id), ...u32(body.length), ...body];
const vl = (n: number) => (n < 128 ? [n] : n < 16384 ? [128 | (n >> 7), n & 127] : [128 | (n >> 14), 128 | ((n >> 7) & 127), n & 127]);

export function yamahaFile(sff2: boolean) {
  const Q = 1920, ev: number[] = [];
  const meta = (d: number, t: number, b: number[]) => ev.push(...vl(d), 0xff, t, ...vl(b.length), ...b);
  meta(0, 0x58, [4, 2, 24, 8]); meta(0, 0x51, [0x07, 0xa1, 0x20]); meta(0, 0x03, str('Testpop'));
  meta(0, 0x06, str(sff2 ? 'SFF2' : 'SFF1')); meta(0, 0x06, str('SInt'));
  ev.push(0, 0xca, 33, 0, 0xba, 7, 88, 0, 0xcb, 25, 0, 0xcc, 48);
  let gap = Q * 4;
  for (const name of ['Main A', 'Main B', 'Fill In AA', 'Intro A', 'Ending A']) {
    meta(gap, 0x06, str(name));
    // Kick, Bass C, Akkord C E G H; danach ein Takt Länge
    ev.push(0, 0x99, 36, 100, 0, 0x9a, 36, 100, 0, 0x9b, 60, 80, 0, 64, 80, 0, 67, 80, 0, 71, 80, 0, 0x9c, 63, 70);
    ev.push(...vl(Q), 0x89, 36, 0, 0, 0x8a, 36, 0, 0, 0x9b, 60, 0, 0, 64, 0, 0, 67, 0, 0, 71, 0, 0, 0x8c, 63, 0);
    gap = Q * 3;
  }
  meta(gap, 0x2f, []);
  const ctab = (ch: number, dest: number, ntr: number, ntt: number, chords: number[]) => {
    const head = [ch, ...str('Spur    '), dest, 1, 0x0f, 0xff, ...chords, 0, 2];
    const z = [ntr, ntt, 6, 0, 127, 1];
    return sff2 ? chunk('Ctb2', [...head, 0, 127, ...z, ...z, ...z, 0, 0, 0, 0, 128, 0, 0]) : chunk('Ctab', [...head, ...z, 0]);
  };
  const ALL = [3, 255, 255, 255, 255], MINOR = [0, 0, 0, 255, 0];
  const casm = chunk('CASM', chunk('CSEG', [...chunk('Sdec', str('Main A,Main B,Fill In AA,Intro A,Ending A')),
    ...ctab(9, 9, 1, 0, ALL), ...(sff2 ? ctab(10, 10, 0, 0x81, ALL) : ctab(10, 10, 0, 3, ALL)), ...ctab(11, 11, 1, 2, ALL), ...ctab(12, 13, 0, 0, MINOR)]));
  return new Uint8Array([...chunk('MThd', [0, 0, 0, 1, Q >> 8, Q & 255]), ...chunk('MTrk', ev), ...casm]);
}
