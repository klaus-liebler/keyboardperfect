/**
 * Begleitautomatik: spielt Style-Sektionen takt- und tickgenau ab.
 * Kennt weder Web Audio noch Oberfläche; Töne gehen an das `Out`-Interface.
 */
import { bassNote, voicing, type Chord } from './chords.ts';
import { playKey } from './transpose.ts';
import { DRUM_KEYS, PPQ, compile, type CompiledBar, type NoteEvent, type Part, type RecTrack, type Section, type SectionId, type Style, type Variation } from './style.ts';

export interface Out {
  noteOn(ch: number, key: number, vel: number): void;
  noteOff(ch: number, key: number): void;
}

/** Feste MIDI-Kanäle der Begleitstimmen; aufgezeichnete Styles bringen eigene mit */
export const PART_CH: Record<Part, number> = { drums: 9, perc: 10, bass: 11, ch1: 12, ch2: 13, pad: 14, phr: 15 };

export interface ArrangerState {
  playing: boolean;
  syncStart: boolean;
  section: SectionId | null;
  queued: SectionId | null;
  variation: Variation;
  bar: number;
  bars: number;
  beat: number;
}

interface Sounding { part: Part; ch: number; key: number; on: number; off: number; ev: NoteEvent }

/** Wartezeit, bis ein gegriffener Akkord als vollständig gilt. */
const CHORD_SETTLE_MS = 28;
const isFill = (s: SectionId) => s === 'fill1' || s === 'fill2' || s === 'break';

export class Arranger {
  style!: Style;
  tempo = 100;
  slashBass = true;
  autoFill = true;
  onChange: () => void = () => {};
  /** Der Style ist jetzt aktiv: Klänge umschalten */
  onStyle: (s: Style) => void = () => {};
  /** Neue Sektion mit aufgezeichneten Spuren: Klänge der Kanäle prüfen */
  onTracks: (t: RecTrack[]) => void = () => {};
  private nextStyle: Style | null = null;

  playing = false;
  syncStart = false;
  variation: Variation = 'A';
  section: SectionId | null = null;
  queued: SectionId | null = null;

  /** Zuletzt gegriffener Akkord des Spielers */
  chord: Chord | null = null;
  private pendingChord: Chord | null = null;
  private settle = 0;
  private deferred: NoteEvent[] = [];
  /** Tonart, in der Intro und Outro laufen */
  private keyChord: Chord | null = null;

  private bar = 0;
  private tick = 0;
  private absTick = 0;
  private toNext = 0;
  private data!: Section;
  private current: CompiledBar | null = null;
  private fillAtBeat: SectionId | null = null;
  private sounding: Sounding[] = [];
  private seed = 1;
  private out: Out;
  private sampleRate: number;

  constructor(out: Out, sampleRate: number) { this.out = out; this.sampleRate = sampleRate; }

  state(): ArrangerState {
    return {
      playing: this.playing, syncStart: this.syncStart, section: this.section,
      queued: this.fillAtBeat ?? this.queued, variation: this.variation,
      bar: this.bar, bars: this.data?.bars ?? 0,
      beat: this.playing ? Math.floor(this.tick / this.beatTicks) : 0,
    };
  }

  get beatTicks() { return PPQ; }
  private get barTicks() { return this.style.beats * PPQ; }

  setStyle(style: Style) {
    // Läuft die Begleitung, wechselt der Style am nächsten Taktanfang; das Tempo bleibt.
    if (this.playing) this.nextStyle = style;
    else { this.style = style; this.tempo = style.tempo; this.onStyle(style); }
    this.onChange();
  }

  /* ---------- Akkorde ---------- */

  /** Neuer Griff der linken Hand. Wird nach kurzer Ruhezeit übernommen. */
  setChord(c: Chord) {
    this.pendingChord = c;
    this.settle = (CHORD_SETTLE_MS / 1000) * this.sampleRate;
    if (this.syncStart && !this.playing) this.start();
  }

  private commitChord() {
    const c = this.pendingChord!;
    this.pendingChord = null;
    const changed = !this.chord || this.chord.root !== c.root || this.chord.quality !== c.quality || this.chord.bass !== c.bass;
    this.chord = c;
    if (this.section && !this.keyChord) this.keyChord = c;
    if (this.playing && changed && !this.data.prog && !this.data.hold) this.reharmonize();
    for (const ev of this.deferred) this.play(ev);
    this.deferred = [];
    this.onChange();
  }

  /** Der gerade klingende Akkord: gegriffen, oder Stufe der Intro-/Outro-Folge. */
  private activeChord(): Chord | null {
    const prog = this.data?.prog;
    if (this.data?.hold) return this.keyChord ?? this.chord;
    if (!prog) return this.chord;
    const key = this.keyChord ?? this.chord;
    if (!key) return null;
    const minor = key.quality.startsWith('m') && !key.quality.startsWith('maj');
    const bar = (minor ? prog.minor : prog.major)[this.bar % prog.major.length].split('/');
    const step = bar[Math.min(bar.length - 1, Math.floor((this.tick / this.barTicks) * bar.length))];
    const [deg, quality] = step.split(':');
    const root = (key.root + Number(deg)) % 12;
    return { root, quality, bass: root };
  }

  /** Klingende Töne nach einem Akkordwechsel auf den neuen Akkord ziehen. */
  private reharmonize() {
    const held = this.sounding.filter((s) => s.part !== 'drums' && s.part !== 'perc');
    this.sounding = this.sounding.filter((s) => s.part === 'drums' || s.part === 'perc');
    const seen = new Set<NoteEvent>();
    for (const s of held) this.out.noteOff(s.ch, s.key);
    for (const s of held) {
      if (seen.has(s.ev)) continue;
      seen.add(s.ev);
      const left = s.off - this.absTick;
      if (left > PPQ / 8 && s.ev.track?.rule?.rtr !== 0) this.play({ ...s.ev, len: left });
    }
  }

  /* ---------- Bedienung ---------- */

  start(section?: SectionId) {
    if (this.playing) return;
    const first = section ?? this.queued ?? this.variation;
    this.queued = null;
    this.playing = true;
    this.syncStart = false;
    this.absTick = 0;
    this.toNext = 0;
    this.keyChord = null;
    this.enter(first);
    this.onChange();
  }

  stop() {
    this.silence();
    this.playing = false;
    this.syncStart = false;
    this.section = null;
    this.queued = null;
    this.fillAtBeat = null;
    this.deferred = [];
    this.bar = this.tick = 0;
    if (this.nextStyle) { const s = this.nextStyle; this.nextStyle = null; this.setStyle(s); }
    this.onChange();
  }

  toggleSync() {
    if (this.playing) this.stop();
    else { this.syncStart = !this.syncStart; if (!this.syncStart) this.queued = null; }
    this.onChange();
  }

  intro() {
    if (this.playing) { this.queued = this.queued === 'intro' ? null : 'intro'; }
    else if (this.queued === 'intro') { this.queued = null; this.syncStart = false; }
    else { this.queued = 'intro'; this.syncStart = true; }
    this.onChange();
  }

  outro() {
    if (!this.playing) return;
    this.fillAtBeat = null;
    this.queued = 'outro';
    this.onChange();
  }

  selectVariation(v: Variation) {
    const changed = v !== this.variation;
    this.variation = v;
    if (this.playing && this.section !== 'intro' && this.section !== 'outro') {
      if (this.queued === 'outro') this.queued = null;
      if (this.autoFill && !isFill(this.section!)) this.requestFill(changed && v === 'C' ? 'fill2' : 'fill1');
      else if (!isFill(this.section!)) this.queued = v;
    } else if (this.section === 'outro') { this.queued = v; }
    this.onChange();
  }

  fill(id: 'fill1' | 'fill2' | 'break') {
    if (!this.playing || this.section === 'intro' || this.section === 'outro') return;
    this.requestFill(id);
    this.onChange();
  }

  /** Fill-in setzt auf dem nächsten Schlag ein; auf dem letzten Schlag eines Takts erst im nächsten Takt. */
  private requestFill(id: SectionId) {
    this.queued = null;
    if (this.tick < this.barTicks - PPQ) this.fillAtBeat = id;
    else this.queued = id;
  }

  /* ---------- Ablauf ---------- */

  private enter(id: SectionId) {
    const was = this.section;
    this.section = id;
    this.data = this.style.sections[id];
    this.bar = 0;
    this.tick = 0;
    if (id === 'intro' || id === 'outro') this.keyChord = this.pendingChord ? null : this.chord;
    if (was === 'intro' || this.data.prog || this.data.rec) this.releasePitched();
    if (this.data.rec) this.onTracks(this.data.rec.tracks);
    this.current = compile(this.style, id, this.variation, 0);
  }

  private nextBar() {
    this.tick = 0;
    this.bar++;
    if (this.nextStyle) {
      this.silence();
      this.style = this.nextStyle;
      this.nextStyle = null;
      this.onStyle(this.style);
      this.enter(this.queued ?? this.variation);
      this.queued = null;
      this.onChange();
      return;
    }
    if (this.queued && (this.section !== 'outro' || this.queued !== 'outro')) {
      const q = this.queued;
      this.queued = null;
      this.enter(q);
    } else if (this.bar >= this.data.bars) {
      if (this.section === 'outro') { this.stop(); return; }
      this.enter(this.variation);
    } else {
      this.current = compile(this.style, this.section!, this.variation, this.bar);
      if (this.data.prog) this.releasePitched();
    }
    this.onChange();
  }

  /**
   * Zeit um `frames` Samples vorrücken. Vor jedem Ereignis wird `renderTo(frame)` aufgerufen,
   * damit die Töne samplegenau an der richtigen Stelle beginnen.
   */
  run(frames: number, renderTo: (frame: number) => void) {
    let pos = 0;
    while (pos < frames) {
      let next = frames;
      if (this.pendingChord) next = Math.min(next, pos + this.settle);
      if (this.playing) next = Math.min(next, pos + this.toNext);
      const adv = next - pos;
      if (this.pendingChord) this.settle -= adv;
      if (this.playing) this.toNext -= adv;
      pos = next;
      if (pos >= frames) break;
      if (this.pendingChord && this.settle <= 1e-6) { renderTo(Math.floor(pos)); this.commitChord(); }
      if (this.playing && this.toNext <= 1e-6) {
        this.onTick(() => renderTo(Math.floor(pos)));
        this.toNext += (this.sampleRate * 60) / (this.tempo * PPQ);
      }
    }
  }

  private onTick(sync: () => void) {
    if (this.tick >= this.barTicks) { sync(); this.nextBar(); if (!this.playing) return; }
    if (this.tick % PPQ === 0) {
      sync();
      if (this.fillAtBeat) {
        const id = this.fillAtBeat;
        this.fillAtBeat = null;
        const t = this.tick;
        this.enter(id);
        this.tick = t;
        // Lange Töne, die im Fill schon klingen würden, mitten im Takt aufnehmen
        if (this.data.rec) for (const [at, evs] of this.current!) if (at < t) for (const ev of evs) {
          const left = at + ev.len - t;
          if (ev.part !== 'drums' && ev.part !== 'perc' && left > PPQ) this.play({ ...ev, len: left });
        }
      }
      this.onChange();
    }
    // Akkordwechsel innerhalb eines Intro-/Outro-Takts
    if (this.data.prog && this.tick * 2 === this.barTicks) {
      const bar = this.data.prog.major[this.bar % this.data.prog.major.length];
      if (bar.includes('/')) { sync(); this.reharmonize(); }
    }
    if (this.sounding.some((s) => s.off <= this.absTick)) {
      sync();
      this.sounding = this.sounding.filter((s) => {
        if (s.off > this.absTick) return true;
        this.out.noteOff(s.ch, s.key);
        return false;
      });
    }
    const evs = this.current!.get(this.tick);
    if (evs) {
      sync();
      for (const ev of evs) {
        if (this.pendingChord && ev.part !== 'drums' && ev.part !== 'perc') this.deferred.push(ev);
        else this.play(ev);
      }
    }
    this.tick++;
    this.absTick++;
  }

  private play(ev: NoteEvent) {
    const { part, ch } = ev;
    let keys: number[];
    const channel = ev.track?.channel ?? PART_CH[part];
    if (ev.track) {
      const { rule, chords, roots } = ev.track;
      if (!rule) keys = [ev.key!];
      else {
        const chord = this.activeChord();
        if (!chord || (chords && !chords.has(chord.quality)) || (roots && !roots.has(chord.root))) return;
        keys = [playKey(ev.key!, rule, chord, this.slashBass)];
      }
    } else if (part === 'drums' || part === 'perc') keys = [DRUM_KEYS[ev.drum!]];
    else {
      const chord = this.activeChord();
      if (!chord) return;
      const low = this.style.parts[part]!.low;
      if (part === 'bass') keys = [bassNote(chord, ch, low, this.slashBass)];
      else {
        const v = voicing(chord, low);
        if (ch === 'x' || ch === 'X') keys = v;
        else { const i = Number(ch) - 1; keys = [v[i % v.length] + 12 * Math.floor(i / v.length)]; }
      }
    }
    // Kleine, reproduzierbare Anschlagsschwankung gegen den Maschineneindruck
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    const vel = Math.max(1, Math.min(127, ev.vel + ((this.seed >> 16) % 9) - 4));
    for (const key of keys) {
      const dup = this.sounding.findIndex((s) => s.ch === channel && s.key === key);
      if (dup >= 0) {
        // Zwei Töne fallen im Zielakkord zusammen: nur einmal anschlagen
        if (this.sounding[dup].on === this.absTick) continue;
        this.out.noteOff(channel, key);
        this.sounding.splice(dup, 1);
      }
      this.out.noteOn(channel, key, vel);
      this.sounding.push({ part, ch: channel, key, on: this.absTick, off: this.absTick + ev.len, ev });
    }
  }

  private releasePitched() {
    this.sounding = this.sounding.filter((s) => {
      if (s.part === 'drums' || s.part === 'perc') return true;
      this.out.noteOff(s.ch, s.key);
      return false;
    });
  }

  private silence() {
    for (const s of this.sounding) this.out.noteOff(s.ch, s.key);
    this.sounding = [];
  }
}
