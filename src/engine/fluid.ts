/** Anbindung von FluidSynth (WASM, über js-synthesizer) an das `Synth`-Interface. */
import type { Synth } from './engine.ts';

export interface FluidInstance {
  init(rate: number, settings?: object): void;
  loadSFont(bin: ArrayBuffer): Promise<number>;
  unloadSFont(id: number): void;
  setGain(g: number): void;
  setChannelType(ch: number, drum: boolean): void;
  render(out: Float32Array[]): void;
  midiNoteOn(c: number, k: number, v: number): void;
  midiNoteOff(c: number, k: number): void;
  midiControl(c: number, cc: number, v: number): void;
  midiProgramSelect(c: number, font: number, bank: number, prog: number): void;
  midiPitchBend(c: number, v: number): void;
  midiAllSoundsOff(c: number): void;
}

export class FluidSynth implements Synth {
  /** Index = Klangsatz der Anwendung (0 = mitgeliefert, 1 = eigener), Wert = FluidSynth-Kennung */
  private fonts: number[] = [];
  private s: FluidInstance;

  constructor(s: FluidInstance, rate: number) {
    this.s = s;
    s.init(rate, { polyphony: 160, reverbRoomSize: 0.5, reverbDamp: 0.3, reverbLevel: 0.7, reverbWidth: 0.8, chorusLevel: 1.2, initialGain: 1.1 });
    s.setChannelType(10, true);
  }

  async load(slot: number, data: ArrayBuffer) {
    const id = await this.s.loadSFont(data);
    if (this.fonts[slot] !== undefined) this.s.unloadSFont(this.fonts[slot]);
    this.fonts[slot] = id;
  }

  render(out: Float32Array[]) { this.s.render(out); }
  noteOn(c: number, k: number, v: number) { this.s.midiNoteOn(c, k, v); }
  noteOff(c: number, k: number) { this.s.midiNoteOff(c, k); }
  control(c: number, cc: number, v: number) { this.s.midiControl(c, cc, v); }
  pitchBend(c: number, v: number) { this.s.midiPitchBend(c, v); }
  soundsOff(c: number) { this.s.midiAllSoundsOff(c); }
  program(c: number, font: number, bank: number, prog: number) {
    if (this.fonts[font] !== undefined) this.s.midiProgramSelect(c, this.fonts[font], bank, prog);
    else if (this.fonts[0] !== undefined) this.s.midiProgramSelect(c, this.fonts[0], 0, 0);
  }
}

/** Weiche Begrenzung oberhalb von 0,7, damit laute Stellen nicht hart übersteuern. */
export function limit(buf: Float32Array, gain: number) {
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i] * gain;
    const a = Math.abs(x);
    if (a > peak) peak = a;
    buf[i] = a <= 0.7 ? x : Math.sign(x) * (0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3));
  }
  return peak;
}
