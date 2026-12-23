/**
 * Style-Format der Begleitautomatik.
 *
 * Muster sind Zeichenketten, ein Zeichen je Rasterschritt; Leerzeichen sind egal, `|` trennt Takte.
 *   Schlagzeug:  X = Akzent, x = normal, o = leise, g = Ghost-Note, . = Pause
 *   Bass:        1 3 5 6 7 = Stufe des Akkords, 8 = Oktave, l = Quinte darunter,
 *                a / b = Halb- / Ganzton unter dem Grundton
 *   Akkorde:     x / X = ganzer Akkord, 1..9 = einzelner Ton der Akkordlage
 *   - hält den vorherigen Ton (auch über den Taktstrich)
 * Kürzere Muster werden wiederholt, bis die Sektion voll ist.
 */

import type { Rule } from './transpose.ts';

export const PPQ = 480;

export const PARTS = ['drums', 'perc', 'bass', 'ch1', 'ch2', 'pad', 'phr'] as const;
export type Part = (typeof PARTS)[number];
export type PitchedPart = Exclude<Part, 'drums' | 'perc'>;
export type Variation = 'A' | 'B' | 'C';
export type SectionId = 'intro' | Variation | 'fill1' | 'fill2' | 'break' | 'outro';
export const SECTIONS: SectionId[] = ['intro', 'A', 'B', 'C', 'fill1', 'fill2', 'break', 'outro'];

/** General-MIDI-Schlagzeugtasten */
export const DRUM_KEYS: Record<string, number> = {
  kick: 36, snare: 38, rim: 37, clap: 39, hat: 42, pedal: 44, open: 46, crash: 49, ride: 51, bell: 53, splash: 55,
  tomL: 45, tomM: 47, tomH: 50, floor: 41, brush: 38, swish: 40,
  tamb: 54, cowbell: 56, congaM: 62, congaH: 63, congaL: 64, shaker: 70, cabasa: 69, clave: 75, guiro: 73, triangle: 81, triangleM: 80,
  bongoH: 60, bongoL: 61, timbale: 65,
};

type Patterns = Record<string, string>;

export interface Section {
  bars: number;
  drums?: Patterns;
  perc?: Patterns;
  bass?: string;
  ch1?: string;
  ch2?: string;
  pad?: string;
  phr?: string;
  /** Aufgezeichnete Spuren (MMA, Yamaha) statt Textmuster */
  rec?: Recording;
  /** Akkordwechsel ignorieren: Yamaha-Intros und -Endings bringen ihre Harmonien selbst mit */
  hold?: boolean;
  /** Eigene Akkordfolge relativ zur Tonart, je Takt "Halbtöne:Typ", halbe Takte mit "/" */
  prog?: { major: string[]; minor: string[] };
}

export interface RecTrack {
  group: Part;
  channel: number;
  bank: number;
  program: number;
  pan: number;
  /** Überschreibt die Lautstärke der Gruppe */
  vol?: number;
  reverb?: number;
  chorus?: number;
  rule?: Rule;
  /** Spur spielt nur bei diesen Akkordtypen / Grundtönen */
  chords?: Set<string>;
  roots?: Set<number>;
}
/** Je Takt flache Fünfergruppen: Tick, Spur, Taste, Anschlag, Länge */
export interface Recording { tracks: RecTrack[]; bars: number[][] }

export interface PartSound {
  program: number;
  bank?: number;
  vol: number;
  pan?: number;
  reverb?: number;
  chorus?: number;
  /** Unterste Taste des Oktavfensters, in dem die Akkordlage liegt */
  low: number;
  /** Anteil der notierten Länge, der klingt */
  gate?: number;
}

export interface Style {
  id: string;
  name: string;
  tempo: number;
  beats: number;
  /** Rasterschritte je Schlag: 4 = Sechzehntel, 3 = Triolen/Swing, 2 = Achtel */
  grid: 2 | 3 | 4;
  kit: number;
  drumVol: number;
  percVol: number;
  parts: Partial<Record<PitchedPart, PartSound>>;
  sections: Record<SectionId, Section>;
  /** Gruppe in der Style-Auswahl */
  group?: string;
  /** Grundlautstärke je Stimmgruppe für aufgezeichnete Styles */
  vol?: Partial<Record<Part, number>>;
}

export interface NoteEvent { part: Part; ch: string; vel: number; len: number; drum?: string; track?: RecTrack; key?: number }
export type CompiledBar = Map<number, NoteEvent[]>;

const DRUM_VEL: Record<string, number> = { X: 118, x: 98, o: 72, g: 42 };

export const splitBars = (p: string) => p.split('|').map((b) => b.replace(/\s/g, ''));

export const isVariation = (s: SectionId): s is Variation => s === 'A' || s === 'B' || s === 'C';

/** Einen Takt einer Sektion in Tick-Ereignisse übersetzen. */
export function compile(style: Style, id: SectionId, variation: Variation, bar: number): CompiledBar {
  const sec = style.sections[id];
  const out: CompiledBar = new Map();
  const step = PPQ / style.grid;
  const add = (i: number, ev: NoteEvent) => {
    const t = Math.round(i * step);
    const l = out.get(t);
    if (l) l.push(ev); else out.set(t, [ev]);
  };
  for (const part of ['drums', 'perc'] as const) {
    for (const [drum, pat] of Object.entries(sec[part] ?? {})) {
      const bars = splitBars(pat);
      [...bars[bar % bars.length]].forEach((ch, i) => {
        if (ch !== '.') add(i, { part, ch, drum, vel: DRUM_VEL[ch], len: step });
      });
    }
  }
  const main = style.sections[variation];
  const fill = id === 'fill1' || id === 'fill2';
  const rec = sec.rec ?? (fill ? main.rec : undefined);
  if (rec) {
    const e = rec.bars[bar % rec.bars.length];
    for (let i = 0; i < e.length; i += 5) {
      const track = rec.tracks[e[i + 1]];
      const drums = track.group === 'drums' || track.group === 'perc';
      if (drums && rec !== sec.rec) continue;
      const ev: NoteEvent = { part: track.group, ch: '', track, key: e[i + 2], vel: e[i + 3], len: e[i + 4] };
      const l = out.get(e[i]);
      if (l) l.push(ev); else out.set(e[i], [ev]);
    }
  }
  // Fill-ins ohne eigene Tonspuren lassen die laufende Variation weiterspielen.
  for (const part of ['bass', 'ch1', 'ch2', 'pad', 'phr'] as const) {
    const pat = sec[part] ?? (fill ? main[part] : undefined);
    const sound = style.parts[part];
    if (!pat || !sound) continue;
    const bars = splitBars(pat);
    const all = bars.join('');
    const n = style.beats * style.grid;
    const from = (bar % bars.length) * n;
    for (let i = 0; i < n; i++) {
      const ch = all[from + i];
      if (ch === '.' || ch === '-') continue;
      let len = 1;
      while (from + i + len < all.length && all[from + i + len] === '-') len++;
      const onBeat = i % style.grid === 0;
      const vel = (ch === 'X' ? 108 : i === 0 ? 98 : onBeat ? 90 : 82);
      add(i, { part, ch, vel, len: Math.max(1, Math.round(len * step * (sound.gate ?? 0.92))) });
    }
  }
  return out;
}
