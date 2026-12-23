/** Startet AudioContext, WASM-Synthesizer und Engine im Audio-Thread. */
import type { EngineState, Settings, Action } from '../engine/engine.ts';
import type { Style } from '../engine/style.ts';
import type { ToEngine } from '../worklet.ts';

/** In der Ein-Datei-Fassung stecken die Dateien im HTML, sonst liegen sie daneben. */
export async function asset(name: string): Promise<Uint8Array<ArrayBuffer>> {
  const el = document.getElementById(`asset:${name}`);
  if (el) {
    const b64 = el.textContent!.trim();
    el.remove();
    const native = (Uint8Array as any).fromBase64;
    if (native) return native.call(Uint8Array, b64);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const res = await fetch(name);
  if (!res.ok) throw new Error(`${name} fehlt (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

export class AudioHost {
  ctx!: AudioContext;
  private node!: AudioWorkletNode;
  private fontDone = new Map<number, { ok: () => void; fail: (e: Error) => void }>();
  onState: (s: EngineState) => void = () => {};
  onError: (msg: string) => void = () => {};
  onPeak: (v: number) => void = () => {};

  async start(settings: Partial<Settings>, master: number, latency: AudioContextLatencyCategory | number, loadStyles: () => Promise<Style[]>) {
    this.ctx = new AudioContext({ latencyHint: latency });
    // Noch innerhalb der Nutzergeste, sonst bleibt der Ton gesperrt
    const resumed = this.ctx.resume();
    for (const name of ['libfluidsynth.js', 'js-synthesizer.worklet.js', 'worklet.js']) {
      // Per Doppelklick geöffnete Dateien (file://) dürfen keine Blob-Module laden, data:-Adressen schon
      const embedded = document.getElementById(`asset:${name}`)?.textContent?.trim();
      await this.ctx.audioWorklet.addModule(embedded ? `data:text/javascript;base64,${embedded}` : name);
    }
    const styles = await loadStyles();
    this.node = new AudioWorkletNode(this.ctx, 'keyboardperfect', {
      numberOfInputs: 0, outputChannelCount: [2], processorOptions: { settings, master, styles },
    });
    this.node.onprocessorerror = () => this.crash('Der Audio-Prozess ist abgestürzt. Bitte die Seite neu laden.');
    this.node.port.onmessage = ({ data }) => {
      if (data.t === 'state') this.onState(data.state);
      else if (data.t === 'fatal') this.crash(data.error);
      else if (data.t === 'peak') this.onPeak(data.value);
      else if (data.t === 'font') {
        const w = this.fontDone.get(data.slot);
        if (data.ok) w?.ok(); else w?.fail(new Error(data.error));
      }
    };
    this.node.connect(this.ctx.destination);
    await resumed;
  }

  private crash(msg: string) {
    for (const w of this.fontDone.values()) w.fail(new Error(msg));
    this.onError(msg);
  }

  private post(m: ToEngine, transfer: Transferable[] = []) { this.node?.port.postMessage(m, transfer); }

  loadFont(slot: number, data: ArrayBuffer): Promise<void> {
    return new Promise((ok, fail) => {
      this.fontDone.set(slot, { ok, fail });
      this.post({ t: 'font', slot, data }, [data]);
    });
  }
  midi(data: number[]) { this.post({ t: 'midi', data }); }
  set(patch: object) { this.post({ t: 'set', patch }); }
  style(style: Style) { this.post({ t: 'style', style }); }
  action(id: Action) { this.post({ t: 'action', id }); }
  master(value: number) { this.post({ t: 'master', value }); }
  get latencyMs() { return Math.round(((this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0)) * 1000); }
}
