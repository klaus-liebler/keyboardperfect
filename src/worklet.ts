/** Läuft im Audio-Thread: Engine + FluidSynth (WASM). */
import { Engine, type Action, type Settings } from './engine/engine.ts';
import type { Style } from './engine/style.ts';
import { FluidSynth, limit } from './engine/fluid.ts';

declare const sampleRate: number;
declare const AudioWorkletGlobalScope: any;
declare class AudioWorkletProcessor { port: MessagePort }
declare function registerProcessor(name: string, c: unknown): void;

export type ToEngine =
  | { t: 'font'; slot: number; data: ArrayBuffer }
  | { t: 'midi'; data: number[] }
  | { t: 'set'; patch: Partial<Settings> }
  | { t: 'action'; id: Action }
  | { t: 'master'; value: number }
  | { t: 'style'; style: Style };

class KeyboardProcessor extends AudioWorkletProcessor {
  private synth!: FluidSynth;
  private engine!: Engine;
  private ready = false;
  private master = 1;
  private peak = 0;
  private blocks = 0;

  constructor(opts: { processorOptions: { settings: Partial<Settings>; master: number; styles: Style[] } }) {
    super();
    this.master = opts.processorOptions.master;
    void this.init(opts.processorOptions.settings, opts.processorOptions.styles);
  }

  private async init(settings: Partial<Settings>, styles: Style[]) {
    try {
      // Das WASM-Modul wird asynchron übersetzt; auf langsamen Rechnern ist es hier noch nicht fertig
      const { Synthesizer } = AudioWorkletGlobalScope.JSSynth;
      await Synthesizer.waitForWasmInitialized();
      this.synth = new FluidSynth(new Synthesizer(), sampleRate);
      this.engine = new Engine(this.synth, sampleRate, settings, styles);
      // Bis hierhin eingetroffene Nachrichten warten im Port und werden jetzt zugestellt
      this.port.onmessage = (e) => this.receive(e.data);
    } catch (err) {
      this.port.postMessage({ t: 'fatal', error: String(err) });
    }
  }

  private async receive(m: ToEngine) {
    switch (m.t) {
      case 'midi': this.engine.midi(m.data); break;
      case 'set': this.engine.configure(m.patch); break;
      case 'action': this.engine.action(m.id); break;
      case 'style': this.engine.addStyle(m.style); this.engine.configure({ styleId: m.style.id }); break;
      case 'master': this.master = m.value; break;
      case 'font':
        try {
          await this.synth.load(m.slot, m.data);
          this.engine.applyVoices();
          this.ready = true;
          this.port.postMessage({ t: 'font', slot: m.slot, ok: true });
        } catch (err) {
          this.port.postMessage({ t: 'font', slot: m.slot, ok: false, error: String(err) });
        }
    }
  }

  process(_in: unknown, outputs: Float32Array[][]) {
    const [l, r] = outputs[0];
    if (!this.ready) return true;
    let done = 0;
    const renderTo = (f: number) => {
      if (f <= done) return;
      this.synth.render([l.subarray(done, f), r.subarray(done, f)]);
      done = f;
    };
    this.engine.run(l.length, renderTo);
    renderTo(l.length);
    this.peak = Math.max(this.peak, limit(l, this.master), limit(r, this.master));
    if (this.engine.dirty) {
      this.engine.dirty = false;
      this.port.postMessage({ t: 'state', state: this.engine.state() });
    }
    if (++this.blocks % 24 === 0) { this.port.postMessage({ t: 'peak', value: this.peak }); this.peak = 0; }
    return true;
  }
}
registerProcessor('keyboardperfect', KeyboardProcessor);
