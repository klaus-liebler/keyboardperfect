/**
 * Spiel-Engine: verteilt MIDI-Eingaben je Modus auf Stimmen und steuert die Begleitautomatik.
 * Der Klangerzeuger ist nur über `Synth` angebunden und damit austauschbar.
 */
import { Arranger, PART_CH, type ArrangerState } from './arranger.ts';
import { chordName, detectChord, harmonyBelow, type ChordMode } from './chords.ts';
import { PARTS, type Part, type RecTrack, type SectionId, type Style, type Variation } from './style.ts';
import { STYLES } from './styles.ts';

export interface Synth {
  noteOn(ch: number, key: number, vel: number): void;
  noteOff(ch: number, key: number): void;
  control(ch: number, cc: number, value: number): void;
  program(ch: number, font: number, bank: number, program: number): void;
  pitchBend(ch: number, value: number): void;
  soundsOff(ch: number): void;
}

export interface Voice { font: number; bank: number; program: number }
export type MixId = 'right' | 'left' | Part;

export interface Settings {
  /** 1 = ganze Klaviatur, 2 = geteilt, 3 = Begleitautomatik */
  mode: 1 | 2 | 3;
  /** Erste Taste der rechten Hand */
  split: number;
  right: Voice;
  left: Voice;
  octaveRight: number;
  octaveLeft: number;
  transpose: number;
  /** Klangstimmen je Melodietaste in Modus 3: 1 = wie gespielt */
  harmony: number;
  chordMode: ChordMode;
  slashBass: boolean;
  autoFill: boolean;
  /** Linke Hand auch bei laufender Begleitung hören */
  leftAudible: boolean;
  styleId: string;
  tempo: number;
  mix: Record<MixId, number>;
}

export const DEFAULTS: Settings = {
  mode: 1, split: 60,
  right: { font: 0, bank: 0, program: 0 }, left: { font: 0, bank: 0, program: 49 },
  octaveRight: 0, octaveLeft: 0, transpose: 0, harmony: 1, chordMode: 'multi',
  slashBass: true, autoFill: true, leftAudible: false, styleId: 'pop', tempo: 104,
  mix: { right: 100, left: 80, drums: 100, perc: 100, bass: 100, ch1: 100, ch2: 100, pad: 100, phr: 100 },
};

export type Action =
  | 'startstop' | 'sync' | 'intro' | 'outro' | 'fill1' | 'fill2' | 'break' | 'varA' | 'varB' | 'varC' | 'varNext'
  | 'tempoUp' | 'tempoDown' | 'tap' | 'mode1' | 'mode2' | 'mode3' | 'styleNext' | 'stylePrev' | 'panic';

export interface EngineState { settings: Settings; arranger: ArrangerState; chord: string | null }

export const CH: Record<MixId, number> = { right: 0, left: 1, ...PART_CH };
/** Drumkits, die der mitgelieferte Klangsatz hat; andere Nummern spielen das Standard-Kit */
const KITS = [0, 1, 2, 8, 16, 24, 25, 26, 32, 40, 48];
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export class Engine {
  settings: Settings;
  arranger: Arranger;
  dirty = true;
  private synth: Synth;
  private rate: number;
  /** Physische Taste -> ausgelöste Töne, damit jedes Loslassen genau diese beendet */
  private held = new Map<number, Array<[number, number]>>();
  private count = new Map<number, number>();
  private leftKeys = new Set<number>();
  private sinceLeftOn = Infinity;
  private taps: number[] = [];
  private styles: Style[];
  /** Kanäle aufgezeichneter Styles: Klang-Kennung, Gruppe und Grundlautstärke */
  private channels = new Map<number, { sound: string; group: Part; base: number }>();
  private frames = 0;

  constructor(synth: Synth, sampleRate: number, settings: Partial<Settings> = {}, extra: Style[] = []) {
    this.styles = [...STYLES, ...extra];
    this.synth = synth;
    this.rate = sampleRate;
    this.settings = { ...DEFAULTS, ...settings, mix: { ...DEFAULTS.mix, ...settings.mix } };
    this.arranger = new Arranger({
      noteOn: (c, k, v) => synth.noteOn(c, k, v),
      noteOff: (c, k) => synth.noteOff(c, k),
    }, sampleRate);
    this.arranger.onChange = () => { this.dirty = true; };
    this.arranger.onStyle = (s) => this.styleSounds(s);
    this.arranger.onTracks = (t) => this.trackSounds(t);
    this.arranger.setStyle(this.findStyle(this.settings.styleId));
    this.arranger.tempo = this.settings.tempo;
    this.applyFlags();
    this.applyVoices();
  }

  state(): EngineState {
    const c = this.arranger.chord;
    return { settings: { ...this.settings, tempo: this.arranger.tempo }, arranger: this.arranger.state(), chord: c && chordName(c) };
  }

  private findStyle = (id: string): Style => this.styles.find((s) => s.id === id) ?? this.styles[0];

  addStyle(s: Style) { this.styles = [...this.styles.filter((x) => x.id !== s.id), s]; }

  /** Alle Klänge neu setzen, z. B. nach dem Laden eines Klangsatzes. */
  applyVoices() {
    for (const id of ['right', 'left'] as const) {
      const v = this.settings[id];
      this.synth.program(CH[id], v.font, v.bank, v.program);
      this.synth.control(CH[id], 91, 50);
    }
    this.styleSounds(this.arranger.style);
  }

  private styleSounds(s: Style) {
    this.channels.clear();
    if (s.sections.A.rec) {
      this.trackSounds(s.sections.A.rec.tracks);
      return;
    }
    for (const p of ['drums', 'perc'] as const) {
      this.synth.program(CH[p], 0, 128, s.kit);
      this.synth.control(CH[p], 91, 25);
    }
    for (const p of ['bass', 'ch1', 'ch2', 'pad', 'phr'] as const) {
      const snd = s.parts[p];
      if (!snd) continue;
      this.synth.program(CH[p], 0, snd.bank ?? 0, snd.program);
      this.synth.control(CH[p], 10, snd.pan ?? 64);
      this.synth.control(CH[p], 91, snd.reverb ?? 15);
      this.synth.control(CH[p], 93, snd.chorus ?? 0);
    }
    this.applyMix();
  }

  private trackSounds(tracks: RecTrack[]) {
    const s = this.arranger.style;
    for (const t of tracks) {
      const base = t.vol ?? s.vol?.[t.group] ?? 90;
      const drums = t.group === 'drums' || t.group === 'perc';
      const sound = [t.bank, t.program, t.pan, base, t.reverb, t.chorus].join();
      if (this.channels.get(t.channel)?.sound === sound) continue;
      this.channels.set(t.channel, { sound, group: t.group, base });
      if (drums) this.synth.program(t.channel, 0, 128, KITS.includes(t.program) ? t.program : 0);
      else this.synth.program(t.channel, 0, t.bank, t.program);
      this.synth.control(t.channel, 10, t.pan);
      this.synth.control(t.channel, 91, t.reverb ?? (t.group === 'bass' ? 12 : drums ? 25 : 45));
      this.synth.control(t.channel, 93, t.chorus ?? 0);
    }
    this.applyMix();
  }

  private applyMix() {
    const s = this.arranger.style;
    const { mix } = this.settings;
    const vol = (id: MixId, base: number) => clamp(Math.round((base * mix[id]) / 100), 0, 127);
    const set = (id: MixId, base: number) => this.synth.control(CH[id], 7, vol(id, base));
    set('right', 127);
    set('left', 116);
    if (s.sections.A.rec) { for (const [ch, c] of this.channels) this.synth.control(ch, 7, vol(c.group, c.base)); }
    else for (const p of PARTS) set(p, p === 'drums' ? s.drumVol : p === 'perc' ? s.percVol : s.parts[p]?.vol ?? 0);
  }

  private applyFlags() {
    this.arranger.slashBass = this.settings.slashBass;
    this.arranger.autoFill = this.settings.autoFill;
  }

  configure(patch: Partial<Omit<Settings, 'mix'>> & { mix?: Partial<Settings['mix']> }) {
    const old = this.settings;
    const s: Settings = { ...old, ...patch, mix: { ...old.mix, ...patch.mix } };
    s.split = clamp(Math.round(s.split), 1, 127);
    this.settings = s;
    if (s.mode !== old.mode) {
      this.arranger.stop();
      this.releaseAll();
    }
    if (patch.right || patch.left) this.applyVoicesOf(patch);
    if (patch.mix) this.applyMix();
    if (patch.styleId && patch.styleId !== old.styleId) {
      this.arranger.setStyle(this.findStyle(s.styleId));
      s.tempo = this.arranger.tempo;
    }
    if (patch.tempo !== undefined) this.arranger.tempo = s.tempo = clamp(Math.round(patch.tempo), 40, 260);
    this.applyFlags();
    this.dirty = true;
  }

  private applyVoicesOf(patch: { right?: Voice; left?: Voice }) {
    for (const id of ['right', 'left'] as const) {
      const v = patch[id];
      if (v) this.synth.program(CH[id], v.font, v.bank, v.program);
    }
  }

  action(a: Action) {
    const arr = this.arranger;
    const s = this.settings;
    if (a.startsWith('mode')) return this.configure({ mode: Number(a[4]) as 1 | 2 | 3 });
    switch (a) {
      case 'panic': arr.stop(); this.releaseAll(); for (let c = 0; c < 16; c++) this.synth.soundsOff(c); return;
      case 'tap': return this.tap();
      case 'tempoUp': return this.configure({ tempo: arr.tempo + 2 });
      case 'tempoDown': return this.configure({ tempo: arr.tempo - 2 });
      case 'styleNext': case 'stylePrev': {
        const all = this.styles;
        const i = all.findIndex((x) => x.id === s.styleId) + (a === 'styleNext' ? 1 : all.length - 1);
        return this.configure({ styleId: all[i % all.length].id });
      }
    }
    if (s.mode !== 3) return;
    switch (a) {
      case 'startstop': return arr.playing ? arr.stop() : arr.start();
      case 'sync': return arr.toggleSync();
      case 'intro': return arr.intro();
      case 'outro': return arr.outro();
      case 'fill1': case 'fill2': case 'break': return arr.fill(a);
      case 'varA': case 'varB': case 'varC': return arr.selectVariation(a[3] as Variation);
      case 'varNext': return arr.selectVariation(({ A: 'B', B: 'C', C: 'A' } as const)[arr.variation]);
    }
  }

  private tap() {
    const now = this.frames / this.rate;
    if (this.taps.length && now - this.taps[this.taps.length - 1] > 2) this.taps = [];
    this.taps.push(now);
    if (this.taps.length > 5) this.taps.shift();
    if (this.taps.length >= 3) this.configure({ tempo: (60 * (this.taps.length - 1)) / (now - this.taps[0]) });
  }

  /* ---------- MIDI ---------- */

  midi(data: ArrayLike<number>) {
    const type = data[0] & 0xf0;
    const chan = data[0] & 0x0f;
    const a = data[1];
    const b = data[2] ?? 0;
    if (type === 0x90 && b > 0) this.keyOn(chan, a, b);
    else if (type === 0x80 || type === 0x90) this.keyOff(chan, a);
    else if (type === 0xe0) {
      this.synth.pitchBend(CH.right, (b << 7) | a);
      if (this.settings.mode === 2) this.synth.pitchBend(CH.left, (b << 7) | a);
    } else if (type === 0xb0) {
      if (a === 123 || a === 120) { this.releaseAll(); return; }
      if (![1, 2, 11, 64, 66, 67, 71, 74].includes(a)) return;
      this.synth.control(CH.right, a, b);
      if (this.settings.mode === 2 && a !== 1) this.synth.control(CH.left, a, b);
    }
  }

  private sound(out: Array<[number, number]>, ch: number, key: number, vel: number) {
    if (key < 0 || key > 127) return;
    const id = ch * 128 + key;
    this.count.set(id, (this.count.get(id) ?? 0) + 1);
    this.synth.noteOn(ch, key, vel);
    out.push([ch, key]);
  }

  private keyOn(chan: number, key: number, vel: number) {
    const s = this.settings;
    const id = chan * 128 + key;
    if (this.held.has(id)) this.keyOff(chan, key);
    const out: Array<[number, number]> = [];
    this.held.set(id, out);
    // Schlagflächen senden auf Kanal 10 direkt ans Schlagzeug
    if (chan === 9) return this.sound(out, CH.drums, key, vel);

    const right = s.mode === 1 || key >= s.split;
    const k = key + s.transpose;
    if (right) {
      const n = k + 12 * s.octaveRight;
      this.sound(out, CH.right, n, vel);
      const c = this.arranger.chord;
      if (s.mode === 3 && s.harmony > 1 && c) {
        for (const h of harmonyBelow(n, c, s.harmony - 1)) this.sound(out, CH.right, h, Math.round(vel * 0.8));
      }
      return;
    }
    if (s.mode === 2) return this.sound(out, CH.left, k + 12 * s.octaveLeft, vel);

    // Modus 3, linke Hand: Akkord
    if (s.leftAudible || (!this.arranger.playing && !this.arranger.syncStart)) this.sound(out, CH.left, k + 12 * s.octaveLeft, vel);
    this.leftKeys.add(key);
    this.sinceLeftOn = 0;
    this.readChord();
  }

  private readChord() {
    const c = detectChord([...this.leftKeys].map((k) => k + this.settings.transpose), this.settings.chordMode);
    if (c) this.arranger.setChord(c);
  }

  private keyOff(chan: number, key: number) {
    const id = chan * 128 + key;
    const out = this.held.get(id);
    if (!out) return;
    this.held.delete(id);
    for (const [ch, k] of out) {
      const cid = ch * 128 + k;
      const n = (this.count.get(cid) ?? 1) - 1;
      if (n <= 0) { this.count.delete(cid); this.synth.noteOff(ch, k); } else this.count.set(cid, n);
    }
    // Wird direkt nach einem neuen Griff noch eine alte Taste gelöst, zählt der verbleibende Griff.
    if (chan !== 9 && this.leftKeys.delete(key) && this.leftKeys.size && this.sinceLeftOn < 0.12 * this.rate) this.readChord();
  }

  private releaseAll() {
    for (const id of [...this.held.keys()]) this.keyOff(id >> 7, id & 127);
    this.leftKeys.clear();
    for (const ch of [CH.right, CH.left]) this.synth.control(ch, 64, 0);
  }

  run(frames: number, renderTo: (frame: number) => void) {
    this.arranger.run(frames, renderTo);
    this.frames += frames;
    this.sinceLeftOn += frames;
  }
}
export type { SectionId };
