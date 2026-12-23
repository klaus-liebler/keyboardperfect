/** Akkorderkennung: gegriffene Akkorde inkl. Umkehrungen sowie Ein-Finger-Griffe. */

export interface Chord {
  /** Grundton 0..11 (C = 0) */
  root: number;
  quality: string;
  /** Tiefster gegriffener Ton 0..11, für Basstöne wie C/G */
  bass: number;
}

export type ChordMode = 'multi' | 'fingered';

/** Intervalle je Akkordtyp. Reihenfolge = Priorität, wenn der Basston nicht der Grundton ist. */
export const QUALITIES: Record<string, number[]> = {
  '': [0, 4, 7],
  m: [0, 3, 7],
  '7': [0, 4, 7, 10],
  m7: [0, 3, 7, 10],
  maj7: [0, 4, 7, 11],
  m7b5: [0, 3, 6, 10],
  '9': [0, 4, 7, 10, 2],
  m9: [0, 3, 7, 10, 2],
  maj9: [0, 4, 7, 11, 2],
  '7b9': [0, 4, 7, 10, 1],
  '6': [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  mMaj7: [0, 3, 7, 11],
  '7sus4': [0, 5, 7, 10],
  '7#5': [0, 4, 8, 10],
  '7b5': [0, 4, 6, 10],
  add9: [0, 4, 7, 2],
  madd9: [0, 3, 7, 2],
  dim: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  aug: [0, 4, 8],
  sus4: [0, 5, 7],
  sus2: [0, 2, 7],
};

/** Griffe ohne Quinte, wie sie in der linken Hand üblich sind. */
const SHORTHAND: Array<[string, number[]]> = [
  ['7', [0, 4, 10]],
  ['m7', [0, 3, 10]],
  ['maj7', [0, 4, 11]],
  ['9', [0, 4, 10, 2]],
  ['m9', [0, 3, 10, 2]],
  ['5', [0, 7]],
];
QUALITIES['5'] = [0, 7, 12];

const mask = (iv: number[]) => iv.reduce((m, i) => m | (1 << (i % 12)), 0);
const TABLE: Array<[string, number]> = [
  ...Object.entries(QUALITIES).map(([q, iv]) => [q, mask(iv)] as [string, number]),
  ...SHORTHAND.map(([q, iv]) => [q, mask(iv)] as [string, number]),
];

const SHARP = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'H'];
export const noteName = (pc: number) => SHARP[((pc % 12) + 12) % 12];

export function chordName(c: Chord): string {
  const q = c.quality.replace(/b(\d)/g, '♭$1').replace('#', '♯');
  return noteName(c.root) + q + (c.bass !== c.root ? '/' + noteName(c.bass) : '');
}

const mod = (n: number) => ((n % 12) + 12) % 12;

export function detectChord(keys: number[], mode: ChordMode): Chord | null {
  if (!keys.length) return null;
  const s = [...new Set(keys)].sort((a, b) => a - b);
  const low = s[0];
  const mk = (note: number, quality: string, bass = note): Chord => ({ root: mod(note), quality, bass: mod(bass) });

  if (mode === 'multi') {
    const e = easy(s);
    if (e) return e;
  }
  const pcs = [...new Set(s.map(mod))];
  if (pcs.length < (mode === 'multi' ? 2 : 3)) return null;

  const rel = (root: number) => pcs.reduce((m, p) => m | (1 << mod(p - root)), 0);
  const inBass = rel(low);
  for (const [q, m] of TABLE) if (m === inBass) return mk(low, q);
  // add9 nur in Grundstellung, sonst würde F über G als Fadd9 gelesen
  for (const [q, m] of TABLE) if (!q.endsWith('add9')) for (const p of pcs) if (rel(p) === m) return mk(p, q, low);
  // Fremder Basston unter einem vollständigen Akkord, z. B. F über G
  const upper = s.slice(1);
  if (new Set(upper.map(mod)).size >= 3) {
    const c = detectChord(upper, 'fingered');
    if (c) return { ...c, bass: mod(low) };
  }
  return null;

  /**
   * Ein-Finger-Griffe: Der höchste Ton ist der Grundton.
   * + schwarze Taste direkt links = Moll, + weiße Taste direkt links = 7, beide = m7.
   */
  function easy(k: number[]): Chord | null {
    const top = k[k.length - 1];
    if (new Set(k.map(mod)).size === 1) return mk(top, '');
    const black = (n: number) => [1, 3, 6, 8, 10].includes(mod(n));
    if (k.length === 2) {
      const d = top - k[0];
      if (d <= 2) return mk(top, black(k[0]) ? 'm' : '7');
      const byInterval: Record<number, [number, string]> = {
        3: [k[0], 'm'], 4: [k[0], ''], 5: [top, ''], 7: [k[0], ''],
        8: [top, ''], 9: [top, 'm'], 10: [k[0], '7'], 11: [k[0], 'maj7'],
      };
      const r = byInterval[d];
      return r ? mk(r[0], r[1], r[0]) : null;
    }
    if (k.length === 3 && top - k[0] <= 3) return mk(top, 'm7');
    return null;
  }
}

/** Akkordtöne als Tonklassen, aufsteigend ab Grundton. */
export const chordPcs = (c: Chord): number[] =>
  [...new Set(QUALITIES[c.quality].map((i) => mod(c.root + i)))];

/** Akkordlage im Fenster [low, low+11]. Dadurch bleiben Wechsel automatisch eng geführt. */
export const voicing = (c: Chord, low: number): number[] =>
  chordPcs(c).map((p) => low + mod(p - low)).sort((a, b) => a - b);

/** Basston je Stufenzeichen im Style-Muster. */
export function bassNote(c: Chord, ch: string, low: number, useSlash: boolean): number {
  const iv = QUALITIES[c.quality];
  const has = (...o: number[]) => o.find((x) => iv.includes(x));
  const rootPc = useSlash ? c.bass : c.root;
  const base = low + mod(rootPc - low);
  const chordBase = low + mod(c.root - low);
  const fifth = has(7, 6, 8) ?? 7;
  switch (ch) {
    case '1': return base;
    case '8': return base + 12;
    case '3': return chordBase + (has(4, 3, 5, 2) ?? 7);
    case '5': return chordBase + fifth;
    case 'l': return chordBase + fifth - 12 >= low - 5 ? chordBase + fifth - 12 : chordBase + fifth;
    case '6': return chordBase + (has(9) ?? (has(3) ? 10 : 9));
    case '7': return chordBase + (has(10, 11, 9) ?? 10);
    case 'a': return base - 1;
    case 'b': return base - 2;
    default: throw new Error(`Unbekannte Bassstufe "${ch}"`);
  }
}

/** Töne für eine Harmoniestimme unter der Melodie. */
export function harmonyBelow(note: number, c: Chord, count: number): number[] {
  const pcs = chordPcs(c);
  const out: number[] = [];
  let last = note;
  for (let n = note - 3; n > note - 24 && out.length < count; n--) {
    if (pcs.includes(mod(n)) && last - n >= 3) { out.push(n); last = n; }
  }
  return out;
}
