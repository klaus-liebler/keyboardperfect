/** Verbindung zum Windows-Programm: Es spielt selbst, die Oberfläche steuert und zeigt an. */
import type { EngineState, Settings, Action } from '../engine/engine.ts';
import type { Style } from '../engine/style.ts';
import { toNative } from '../engine/native.ts';

export type Driver = 'exclusive' | 'shared' | 'asio';
export interface AudioConfig { driver: Driver; device: string; bufferMs: number; auto: boolean }
export interface AudioReport {
  info: { driver: string; deviceName: string; bluetooth: boolean; sampleRate: number; bufferFrames: number; latencyMs: number; note: string };
  config: AudioConfig;
  dropouts: number;
  devices: Array<{ id: string; name: string; bluetooth: boolean }>;
  asio: string[];
}
export interface Inputs { all: string[]; used: string[]; error: string }
export interface KeyResult { driver: string; deviceName: string; shownMs: number; used: number; of: number; totalMs: number; minMs: number; maxMs: number; split: boolean; keyboardMs: number; outputMs: number; microphoneMs: number; windowsMs: number; microphone: string }
export type Measure = { phase: 'hit'; step: number; hits: number; of: number } | { phase: 'result'; result: KeyResult } | { phase: 'failed'; text: string } | { phase: 'end' };
export const AUDIO_DEFAULT: AudioConfig = { driver: 'exclusive', device: '', bufferMs: 0, auto: true };

export class NativeHost {
  private ws!: WebSocket;
  private font: { ok: () => void; fail: (e: Error) => void } | null = null;
  report: AudioReport | null = null;
  inputs: Inputs = { all: [], used: [], error: '' };
  onState: (s: EngineState) => void = () => {};
  onError: (msg: string) => void = () => {};
  onAudio: (r: AudioReport) => void = () => {};
  onInputs: (i: Inputs) => void = () => {};
  onMeasure: (m: Measure) => void = () => {};
  /** Meldung vom Keyboard. Nicht zugeordnete Noten und Regler hat das Programm da schon gespielt. */
  onMidi: (d: number[]) => void = () => {};

  start(init: { settings: Partial<Settings>; master: number; audio: AudioConfig; input: string; claims: string[]; styles: Style[] }): Promise<void> {
    return new Promise((ok, fail) => {
      this.ws = new WebSocket(`ws://${location.host}/`);
      this.ws.onopen = () => { this.post({ t: 'init', ...init, styles: init.styles.map(toNative) }); ok(); };
      this.ws.onclose = () => { fail(new Error('Das Programm antwortet nicht.')); this.onError('KeyboardPerfect läuft nicht mehr. Bitte dieses Fenster schließen und das Programm neu starten.'); };
      this.ws.onmessage = ({ data }) => {
        const m = JSON.parse(data);
        if (m.t === 'state') this.onState(m.state);
        else if (m.t === 'midi') this.onMidi(m.data);
        else if (m.t === 'audio') this.onAudio(this.report = m);
        else if (m.t === 'dropouts') { if (this.report) this.onAudio(this.report = { ...this.report, dropouts: m.count }); }
        else if (m.t === 'measure') this.onMeasure(m);
        else if (m.t === 'inputs') this.onInputs(this.inputs = m);
        else if (m.t === 'error') this.onError(m.message);
        else if (m.t === 'font') { if (m.ok) this.font?.ok(); else this.font?.fail(new Error(m.error)); }
      };
    });
  }

  private post(m: object) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }

  loadFont(_slot: number, data: ArrayBuffer): Promise<void> {
    return new Promise((ok, fail) => { this.font = { ok, fail }; this.ws.send(data); });
  }
  midi(data: number[]) { this.post({ t: 'midi', data }); }
  set(patch: object) { this.post({ t: 'set', patch }); }
  style(style: Style) { this.post({ t: 'style', style: toNative(style) }); }
  action(id: Action) { this.post({ t: 'action', id }); }
  master(value: number) { this.post({ t: 'master', value }); }
  /** Diese Tasten und Regler nicht spielen, sondern nur melden */
  claims(ids: string[]) { this.post({ t: 'claims', ids }); }
  /** Beim Anlernen nichts spielen */
  capture(on: boolean) { this.post({ t: 'capture', on }); }
  input(name: string) { this.post({ t: 'input', name }); }
  measure() { this.post({ t: 'measure' }); }
  measureStop() { this.post({ t: 'measureStop' }); }
  audio(config: AudioConfig) { this.post({ t: 'audio', config }); }
}
