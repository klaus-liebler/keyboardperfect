/**
 * Zusatztasten, Regler, Fußschalter und PC-Tasten -> Funktionen.
 * Jede Quelle hat eine Kennung ("cc:0:20", "note:9:36", "pc:0:3", "mmc:2", "rt:250", "sx:F0 …", "key:Space").
 */
import type { Action, MixId } from '../engine/engine.ts';

export type Target = Action | `mix:${MixId}` | 'master';
/** up = beim Überschreiten der Mitte, down = beim Unterschreiten, any = jede Meldung (Umschalttaste) */
export type Trigger = 'up' | 'down' | 'any';
export interface Binding { target: Target; trigger: Trigger }
export type Bindings = Record<string, Binding>;

const on = (target: Target): Binding => ({ target, trigger: 'any' });
export const DEFAULT_BINDINGS: Bindings = {
  // Transporttasten nach MIDI Machine Control, laut Handbuch Voreinstellung der ersten Axiom-Serie
  'mmc:1': on('startstop'), 'mmc:2': on('startstop'), 'mmc:3': on('startstop'), 'mmc:4': on('fill1'), 'mmc:5': on('intro'), 'mmc:6': on('outro'),
  'key:Space': on('startstop'), 'key:Enter': on('sync'), 'key:KeyI': on('intro'), 'key:KeyO': on('outro'),
  'key:KeyF': on('fill1'), 'key:KeyG': on('fill2'), 'key:KeyB': on('break'), 'key:KeyT': on('tap'),
  'key:Digit1': on('varA'), 'key:Digit2': on('varB'), 'key:Digit3': on('varC'),
  'key:PageDown': on('varNext'), 'key:PageUp': on('fill2'),
  'key:F1': on('mode1'), 'key:F2': on('mode2'), 'key:F3': on('mode3'), 'key:ArrowUp': on('tempoUp'), 'key:ArrowDown': on('tempoDown'),
  'key:ArrowRight': on('styleNext'), 'key:ArrowLeft': on('stylePrev'), 'key:Escape': on('panic'),
};

const MMC: Record<number, string> = { 1: 'Stop', 2: 'Play', 3: 'Play 2', 4: 'Vorlauf', 5: 'Rücklauf', 6: 'Aufnahme' };
const KEYS: Record<string, string> = { Space: 'Leertaste', Enter: 'Eingabe', PageDown: 'Bild ab', PageUp: 'Bild auf', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc' };

export function sourceLabel(id: string): string {
  const [kind, a, b] = id.split(':');
  if (kind === 'key') return KEYS[a] ?? a.replace(/^(Key|Digit)/, '');
  if (kind === 'mmc') return MMC[Number(a)] ?? `MMC ${a}`;
  if (kind === 'cc') return b === '64' ? 'Haltepedal' : `CC ${b}`;
  if (kind === 'note') return a === '9' ? `Pad ${b}` : `Taste ${b}`;
  if (kind === 'rt') return REALTIME[Number(a)];
  if (kind === 'sx') return 'SysEx';
  return `Programm ${Number(b) + 1}`;
}

const REALTIME: Record<number, string> = { 0xfa: 'MIDI-Start', 0xfb: 'MIDI-Weiter', 0xfc: 'MIDI-Stopp' };
export const hex = (d: ArrayLike<number>) => Array.from(d, (b) => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();

/** Klartext einer MIDI-Meldung für den Monitor */
export function describe(d: ArrayLike<number>): string {
  if (d[0] === 0xf0) return d[1] === 0x7f && d[3] === 0x06 ? `Transporttaste ${MMC[d[4]] ?? d[4]} (MMC)` : `SysEx, ${d.length} Bytes`;
  if (d[0] >= 0xf0) return REALTIME[d[0]] ?? 'Systemmeldung';
  const note = `${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][d[1] % 12]}${Math.floor(d[1] / 12) - 1}`;
  switch (d[0] & 0xf0) {
    case 0x90: return d[2] ? `Note ${note} (${d[1]}) an, Anschlag ${d[2]}` : `Note ${note} (${d[1]}) aus`;
    case 0x80: return `Note ${note} (${d[1]}) aus`;
    case 0xa0: return `Tastendruck ${note}: ${d[2]}`;
    case 0xb0: return `Regler CC ${d[1]}: ${d[2]}`;
    case 0xc0: return `Programmwechsel ${d[1] + 1}`;
    case 0xd0: return `Tastendruck gesamt: ${d[1]}`;
    default: return `Tonhöhenrad: ${(d[1] | d[2] << 7) - 8192}`;
  }
}

export interface Source { id: string; value: number }

/** Steuerquelle einer MIDI-Meldung; null, wenn sie keine sein kann (z. B. Pitchbend). */
export function sourceOf(d: ArrayLike<number>): Source | null {
  if (d[0] === 0xf0) return { id: d[1] === 0x7f && d[3] === 0x06 ? `mmc:${d[4]}` : `sx:${hex(d)}`, value: 127 };
  if (d[0] >= 0xfa && d[0] <= 0xfc) return { id: `rt:${d[0]}`, value: 127 };
  const ch = d[0] & 15;
  switch (d[0] & 0xf0) {
    case 0x90: return { id: `note:${ch}:${d[1]}`, value: d[2] };
    case 0x80: return { id: `note:${ch}:${d[1]}`, value: 0 };
    case 0xb0: return { id: `cc:${ch}:${d[1]}`, value: d[2] };
    case 0xc0: return { id: `pc:${ch}:${d[1]}`, value: 127 };
  }
  return null;
}

export const isFader = (t: Target) => t === 'master' || t.startsWith('mix:');

const LEARN_MS = 900;

export class Controls {
  bindings: Bindings;
  /** Funktion, die gerade angelernt wird */
  learning: Target | null = null;
  onAction: (a: Action) => void = () => {};
  onFader: (t: Target, value: number) => void = () => {};
  onLearned: () => void = () => {};
  private last = new Map<string, number>();
  private capture: { id: string; values: number[] } | null = null;

  constructor(bindings: Bindings) { this.bindings = bindings; }

  /** Gibt true zurück, wenn die Meldung verbraucht ist und nicht gespielt werden soll. */
  midi(d: ArrayLike<number>): boolean {
    const s = sourceOf(d);
    if (!s) return d[0] >= 0xf0;
    if (this.learning) { this.learn(s); return true; }
    const b = this.bindings[s.id];
    const prev = this.last.get(s.id) ?? (b?.trigger === 'down' ? 127 : 0);
    this.last.set(s.id, s.value);
    if (!b) return d[0] >= 0xf0;
    if (isFader(b.target)) { if (!s.id.startsWith('note')) this.onFader(b.target, s.value); return true; }
    const fire = b.trigger === 'any' ? !(s.id.startsWith('note') && s.value === 0)
      : b.trigger === 'up' ? s.value >= 64 && prev < 64 : s.value < 64 && prev >= 64;
    // Anschlagdynamische Pads bleiben oft unter 64
    if (s.id.startsWith('note') ? s.value > 0 : fire) this.onAction(b.target as Action);
    return true;
  }

  key(code: string): boolean {
    if (this.learning) { this.assign(`key:${code}`, 'any'); return true; }
    const b = this.bindings[`key:${code}`];
    if (!b || isFader(b.target)) return false;
    this.onAction(b.target as Action);
    return true;
  }

  /** Kurz beobachten, was die Taste sendet, um Taster, Umschalter und verpolte Pedale zu unterscheiden. */
  private learn(s: Source) {
    if (this.capture) { if (this.capture.id === s.id) this.capture.values.push(s.value); return; }
    this.capture = { id: s.id, values: [s.value] };
    const wait = s.id.startsWith('cc') ? LEARN_MS : 150;
    setTimeout(() => {
      const c = this.capture;
      this.capture = null;
      if (!c || !this.learning) return;
      this.last.set(c.id, c.values[c.values.length - 1]);
      this.assign(c.id, classify(c.id, c.values));
    }, wait);
  }

  private assign(id: string, trigger: Trigger) {
    this.bindings = { ...this.bindings, [id]: { target: this.learning!, trigger } };
    this.learning = null;
    this.onLearned();
  }

  cancel() { this.learning = null; this.capture = null; }

  clear(target: Target) {
    this.bindings = Object.fromEntries(Object.entries(this.bindings).filter(([, b]) => b.target !== target));
    this.onLearned();
  }

  sourcesFor(target: Target): string[] {
    return Object.entries(this.bindings).filter(([, b]) => b.target === target).map(([id]) => id);
  }
}

export function classify(id: string, values: number[]): Trigger {
  if (!id.startsWith('cc') || values.length < 2) return 'any';
  return values[0] < 64 && values.some((v) => v >= 64) && values.length === 2 ? 'down' : 'up';
}
