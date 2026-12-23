/** Anpassung aufgezeichneter Begleitspuren an den gegriffenen Akkord. */
import { QUALITIES, type Chord } from './chords.ts';

/** Notentabellen nach dem Vorbild der Yamaha-Styles */
export type Table = 'bypass' | 'melody' | 'chord' | 'bass' | 'melodicMinor' | 'harmonicMinor';

export interface Rule {
  /** Akkord, über dem die Spur aufgezeichnet wurde */
  root: number;
  quality: string;
  /** root = Spur mitverschieben, near = nächstliegender Ton (enge Akkordwechsel) */
  move: 'root' | 'near';
  table: Table;
  /** Höchster Grundton, bis zu dem nach oben verschoben wird, sonst eine Oktave tiefer */
  high: number;
  lo: number;
  hi: number;
  /** 0 = Ton endet beim Akkordwechsel, sonst wird er im neuen Akkord weitergespielt */
  rtr?: number;
}

const mod = (n: number) => ((n % 12) + 12) % 12;
const pick = (iv: number[], ...c: number[]) => c.find((x) => iv.includes(x));

/** Terz, Quinte und Septime eines Akkordtyps; Sus-Töne zählen als Terz. */
function degrees(quality: string) {
  const iv = QUALITIES[quality];
  return { iv, third: pick(iv, 4, 3, 5, 2), fifth: pick(iv, 7, 6, 8), seventh: pick(iv, 10, 11, 9) };
}

/** Abstand zum Grundton im Quellakkord -> Abstand im Zielakkord */
export function mapInterval(rel: number, rule: Rule, target: string): number {
  if (rule.table === 'bypass') return rel;
  const s = degrees(rule.quality);
  const t = degrees(target);
  const minor = t.iv.includes(3);
  if (rule.table === 'melodicMinor' || rule.table === 'harmonicMinor') {
    if (!minor) return rel;
    if (rel === 4) return 3;
    return rel === 9 && rule.table === 'harmonicMinor' ? 8 : rel;
  }
  if (rel === 0) return 0;
  if (rel === s.third) return t.third ?? 7;
  if (rel === s.fifth) return t.fifth ?? 7;
  if (rel === s.seventh && rel >= 10) return t.seventh ?? (rule.table === 'chord' ? 12 : minor ? 10 : 11);
  if (rel === 2) return t.iv.includes(1) ? 1 : 2;
  if (rel === 4 && minor) return 3;
  if (rel === 9) return t.fifth === 6 || t.fifth === 8 ? 8 : 9;
  return rel;
}

export function playKey(key: number, rule: Rule, chord: Chord, slashBass: boolean): number {
  const rel = mod(key - rule.root);
  const iv = mapInterval(rel, rule, chord.quality);
  let root = chord.root;
  if (rule.table === 'bass' && rel === 0 && slashBass) root = chord.bass;
  let out: number;
  if (rule.move === 'near') out = key + mod(root + iv - key + 6) - 6;
  else {
    let shift = mod(root - rule.root);
    if (root > rule.high) shift -= 12;
    out = key + shift + iv - rel;
  }
  while (out < rule.lo) out += 12;
  while (out > rule.hi) out -= 12;
  return out;
}
