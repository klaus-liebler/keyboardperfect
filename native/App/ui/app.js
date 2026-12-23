"use strict";
(() => {
  // src/ui/audio.ts
  async function asset(name) {
    const el = document.getElementById(`asset:${name}`);
    if (el) {
      const b64 = el.textContent.trim();
      el.remove();
      const native2 = Uint8Array.fromBase64;
      if (native2) return native2.call(Uint8Array, b64);
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    const res = await fetch(name);
    if (!res.ok) throw new Error(`${name} fehlt (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  }
  var AudioHost = class {
    ctx;
    node;
    fontDone = /* @__PURE__ */ new Map();
    onState = () => {
    };
    onError = () => {
    };
    onPeak = () => {
    };
    async start(settings2, master2, latency2, loadStyles) {
      this.ctx = new AudioContext({ latencyHint: latency2 });
      const resumed = this.ctx.resume();
      for (const name of ["libfluidsynth.js", "js-synthesizer.worklet.js", "worklet.js"]) {
        const embedded = document.getElementById(`asset:${name}`)?.textContent?.trim();
        await this.ctx.audioWorklet.addModule(embedded ? `data:text/javascript;base64,${embedded}` : name);
      }
      const styles2 = await loadStyles();
      this.node = new AudioWorkletNode(this.ctx, "keyboardperfect", {
        numberOfInputs: 0,
        outputChannelCount: [2],
        processorOptions: { settings: settings2, master: master2, styles: styles2 }
      });
      this.node.onprocessorerror = () => this.crash("Der Audio-Prozess ist abgestürzt. Bitte die Seite neu laden.");
      this.node.port.onmessage = ({ data }) => {
        if (data.t === "state") this.onState(data.state);
        else if (data.t === "fatal") this.crash(data.error);
        else if (data.t === "peak") this.onPeak(data.value);
        else if (data.t === "font") {
          const w = this.fontDone.get(data.slot);
          if (data.ok) w?.ok();
          else w?.fail(new Error(data.error));
        }
      };
      this.node.connect(this.ctx.destination);
      await resumed;
    }
    crash(msg) {
      for (const w of this.fontDone.values()) w.fail(new Error(msg));
      this.onError(msg);
    }
    post(m, transfer = []) {
      this.node?.port.postMessage(m, transfer);
    }
    loadFont(slot, data) {
      return new Promise((ok, fail) => {
        this.fontDone.set(slot, { ok, fail });
        this.post({ t: "font", slot, data }, [data]);
      });
    }
    midi(data) {
      this.post({ t: "midi", data });
    }
    set(patch) {
      this.post({ t: "set", patch });
    }
    style(style) {
      this.post({ t: "style", style });
    }
    action(id) {
      this.post({ t: "action", id });
    }
    master(value) {
      this.post({ t: "master", value });
    }
    get latencyMs() {
      return Math.round(((this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0)) * 1e3);
    }
  };

  // src/engine/native.ts
  function toNative(s) {
    const { parts, ...rest } = s;
    return JSON.parse(JSON.stringify({ ...rest, sounds: parts }, (_k, v) => v instanceof Set ? [...v] : v));
  }

  // src/ui/native.ts
  var AUDIO_DEFAULT = { driver: "exclusive", device: "", bufferMs: 0, auto: true };
  var NativeHost = class {
    ws;
    font = null;
    report = null;
    inputs = { all: [], used: [], error: "" };
    onState = () => {
    };
    onError = () => {
    };
    onAudio = () => {
    };
    onInputs = () => {
    };
    onMeasure = () => {
    };
    /** Meldung vom Keyboard. Nicht zugeordnete Noten und Regler hat das Programm da schon gespielt. */
    onMidi = () => {
    };
    start(init) {
      return new Promise((ok, fail) => {
        this.ws = new WebSocket(`ws://${location.host}/`);
        this.ws.onopen = () => {
          this.post({ t: "init", ...init, styles: init.styles.map(toNative) });
          ok();
        };
        this.ws.onclose = () => {
          fail(new Error("Das Programm antwortet nicht."));
          this.onError("KeyboardPerfect läuft nicht mehr. Bitte dieses Fenster schließen und das Programm neu starten.");
        };
        this.ws.onmessage = ({ data }) => {
          const m = JSON.parse(data);
          if (m.t === "state") this.onState(m.state);
          else if (m.t === "midi") this.onMidi(m.data);
          else if (m.t === "audio") this.onAudio(this.report = m);
          else if (m.t === "dropouts") {
            if (this.report) this.onAudio(this.report = { ...this.report, dropouts: m.count });
          } else if (m.t === "measure") this.onMeasure(m);
          else if (m.t === "inputs") this.onInputs(this.inputs = m);
          else if (m.t === "error") this.onError(m.message);
          else if (m.t === "font") {
            if (m.ok) this.font?.ok();
            else this.font?.fail(new Error(m.error));
          }
        };
      });
    }
    post(m) {
      if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m));
    }
    loadFont(_slot, data) {
      return new Promise((ok, fail) => {
        this.font = { ok, fail };
        this.ws.send(data);
      });
    }
    midi(data) {
      this.post({ t: "midi", data });
    }
    set(patch) {
      this.post({ t: "set", patch });
    }
    style(style) {
      this.post({ t: "style", style: toNative(style) });
    }
    action(id) {
      this.post({ t: "action", id });
    }
    master(value) {
      this.post({ t: "master", value });
    }
    /** Diese Tasten und Regler nicht spielen, sondern nur melden */
    claims(ids) {
      this.post({ t: "claims", ids });
    }
    /** Beim Anlernen nichts spielen */
    capture(on2) {
      this.post({ t: "capture", on: on2 });
    }
    input(name) {
      this.post({ t: "input", name });
    }
    measure() {
      this.post({ t: "measure" });
    }
    measureStop() {
      this.post({ t: "measureStop" });
    }
    audio(config) {
      this.post({ t: "audio", config });
    }
  };

  // src/ui/controls.ts
  var on = (target) => ({ target, trigger: "any" });
  var DEFAULT_BINDINGS = {
    // Transporttasten nach MIDI Machine Control, laut Handbuch Voreinstellung der ersten Axiom-Serie
    "mmc:1": on("startstop"),
    "mmc:2": on("startstop"),
    "mmc:3": on("startstop"),
    "mmc:4": on("fill1"),
    "mmc:5": on("intro"),
    "mmc:6": on("outro"),
    "key:Space": on("startstop"),
    "key:Enter": on("sync"),
    "key:KeyI": on("intro"),
    "key:KeyO": on("outro"),
    "key:KeyF": on("fill1"),
    "key:KeyG": on("fill2"),
    "key:KeyB": on("break"),
    "key:KeyT": on("tap"),
    "key:Digit1": on("varA"),
    "key:Digit2": on("varB"),
    "key:Digit3": on("varC"),
    "key:PageDown": on("varNext"),
    "key:PageUp": on("fill2"),
    "key:F1": on("mode1"),
    "key:F2": on("mode2"),
    "key:F3": on("mode3"),
    "key:ArrowUp": on("tempoUp"),
    "key:ArrowDown": on("tempoDown"),
    "key:ArrowRight": on("styleNext"),
    "key:ArrowLeft": on("stylePrev"),
    "key:Escape": on("panic")
  };
  var MMC = { 1: "Stop", 2: "Play", 3: "Play 2", 4: "Vorlauf", 5: "Rücklauf", 6: "Aufnahme" };
  var KEYS = { Space: "Leertaste", Enter: "Eingabe", PageDown: "Bild ab", PageUp: "Bild auf", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Escape: "Esc" };
  function sourceLabel(id) {
    const [kind, a, b] = id.split(":");
    if (kind === "key") return KEYS[a] ?? a.replace(/^(Key|Digit)/, "");
    if (kind === "mmc") return MMC[Number(a)] ?? `MMC ${a}`;
    if (kind === "cc") return b === "64" ? "Haltepedal" : `CC ${b}`;
    if (kind === "note") return a === "9" ? `Pad ${b}` : `Taste ${b}`;
    if (kind === "rt") return REALTIME[Number(a)];
    if (kind === "sx") return "SysEx";
    return `Programm ${Number(b) + 1}`;
  }
  var REALTIME = { 250: "MIDI-Start", 251: "MIDI-Weiter", 252: "MIDI-Stopp" };
  var hex = (d) => Array.from(d, (b) => b.toString(16).padStart(2, "0")).join(" ").toUpperCase();
  function describe(d) {
    if (d[0] === 240) return d[1] === 127 && d[3] === 6 ? `Transporttaste ${MMC[d[4]] ?? d[4]} (MMC)` : `SysEx, ${d.length} Bytes`;
    if (d[0] >= 240) return REALTIME[d[0]] ?? "Systemmeldung";
    const note = `${["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][d[1] % 12]}${Math.floor(d[1] / 12) - 1}`;
    switch (d[0] & 240) {
      case 144:
        return d[2] ? `Note ${note} (${d[1]}) an, Anschlag ${d[2]}` : `Note ${note} (${d[1]}) aus`;
      case 128:
        return `Note ${note} (${d[1]}) aus`;
      case 160:
        return `Tastendruck ${note}: ${d[2]}`;
      case 176:
        return `Regler CC ${d[1]}: ${d[2]}`;
      case 192:
        return `Programmwechsel ${d[1] + 1}`;
      case 208:
        return `Tastendruck gesamt: ${d[1]}`;
      default:
        return `Tonhöhenrad: ${(d[1] | d[2] << 7) - 8192}`;
    }
  }
  function sourceOf(d) {
    if (d[0] === 240) return { id: d[1] === 127 && d[3] === 6 ? `mmc:${d[4]}` : `sx:${hex(d)}`, value: 127 };
    if (d[0] >= 250 && d[0] <= 252) return { id: `rt:${d[0]}`, value: 127 };
    const ch = d[0] & 15;
    switch (d[0] & 240) {
      case 144:
        return { id: `note:${ch}:${d[1]}`, value: d[2] };
      case 128:
        return { id: `note:${ch}:${d[1]}`, value: 0 };
      case 176:
        return { id: `cc:${ch}:${d[1]}`, value: d[2] };
      case 192:
        return { id: `pc:${ch}:${d[1]}`, value: 127 };
    }
    return null;
  }
  var isFader = (t) => t === "master" || t.startsWith("mix:");
  var LEARN_MS = 900;
  var Controls = class {
    bindings;
    /** Funktion, die gerade angelernt wird */
    learning = null;
    onAction = () => {
    };
    onFader = () => {
    };
    onLearned = () => {
    };
    last = /* @__PURE__ */ new Map();
    capture = null;
    constructor(bindings) {
      this.bindings = bindings;
    }
    /** Gibt true zurück, wenn die Meldung verbraucht ist und nicht gespielt werden soll. */
    midi(d) {
      const s = sourceOf(d);
      if (!s) return d[0] >= 240;
      if (this.learning) {
        this.learn(s);
        return true;
      }
      const b = this.bindings[s.id];
      const prev = this.last.get(s.id) ?? (b?.trigger === "down" ? 127 : 0);
      this.last.set(s.id, s.value);
      if (!b) return d[0] >= 240;
      if (isFader(b.target)) {
        if (!s.id.startsWith("note")) this.onFader(b.target, s.value);
        return true;
      }
      const fire = b.trigger === "any" ? !(s.id.startsWith("note") && s.value === 0) : b.trigger === "up" ? s.value >= 64 && prev < 64 : s.value < 64 && prev >= 64;
      if (s.id.startsWith("note") ? s.value > 0 : fire) this.onAction(b.target);
      return true;
    }
    key(code) {
      if (this.learning) {
        this.assign(`key:${code}`, "any");
        return true;
      }
      const b = this.bindings[`key:${code}`];
      if (!b || isFader(b.target)) return false;
      this.onAction(b.target);
      return true;
    }
    /** Kurz beobachten, was die Taste sendet, um Taster, Umschalter und verpolte Pedale zu unterscheiden. */
    learn(s) {
      if (this.capture) {
        if (this.capture.id === s.id) this.capture.values.push(s.value);
        return;
      }
      this.capture = { id: s.id, values: [s.value] };
      const wait = s.id.startsWith("cc") ? LEARN_MS : 150;
      setTimeout(() => {
        const c = this.capture;
        this.capture = null;
        if (!c || !this.learning) return;
        this.last.set(c.id, c.values[c.values.length - 1]);
        this.assign(c.id, classify(c.id, c.values));
      }, wait);
    }
    assign(id, trigger2) {
      this.bindings = { ...this.bindings, [id]: { target: this.learning, trigger: trigger2 } };
      this.learning = null;
      this.onLearned();
    }
    cancel() {
      this.learning = null;
      this.capture = null;
    }
    clear(target) {
      this.bindings = Object.fromEntries(Object.entries(this.bindings).filter(([, b]) => b.target !== target));
      this.onLearned();
    }
    sourcesFor(target) {
      return Object.entries(this.bindings).filter(([, b]) => b.target === target).map(([id]) => id);
    }
  };
  function classify(id, values) {
    if (!id.startsWith("cc") || values.length < 2) return "any";
    return values[0] < 64 && values.some((v) => v >= 64) && values.length === 2 ? "down" : "up";
  }

  // src/ui/soundfont.ts
  function readPresets(data, font) {
    const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const id = (o) => String.fromCharCode(data[o], data[o + 1], data[o + 2], data[o + 3]);
    if (id(0) !== "RIFF" || id(8) !== "sfbk") throw new Error("Das ist keine SoundFont-Datei (.sf2 oder .sf3).");
    for (let o = 12; o + 8 <= data.length; ) {
      const size = v.getUint32(o + 4, true);
      if (id(o) === "LIST" && id(o + 8) === "pdta") {
        for (let p = o + 12; p < o + 8 + size; ) {
          const n = v.getUint32(p + 4, true);
          if (id(p) === "phdr") {
            const out = [];
            for (let q = p + 8; q + 38 < p + 8 + n; q += 38) {
              const raw = new TextDecoder("latin1").decode(data.subarray(q, q + 20));
              out.push({ font, name: raw.split("\0")[0].trim(), program: v.getUint16(q + 20, true), bank: v.getUint16(q + 22, true) });
            }
            return out.sort((a, b) => a.program - b.program || a.bank - b.bank);
          }
          p += 8 + n + (n & 1);
        }
      }
      o += 8 + size + (size & 1);
    }
    throw new Error("In der Datei wurden keine Klänge gefunden.");
  }
  var CATEGORIES = [
    "Klavier",
    "Glocken & Mallets",
    "Orgel & Akkordeon",
    "Gitarre",
    "Bass",
    "Streicher solo",
    "Streicher & Chor",
    "Blech",
    "Saxofon & Rohrblatt",
    "Flöten",
    "Synth-Lead",
    "Synth-Fläche",
    "Synth-Effekt",
    "Weltinstrumente",
    "Perkussiv",
    "Geräusche"
  ];

  // src/engine/chords.ts
  var QUALITIES = {
    "": [0, 4, 7],
    m: [0, 3, 7],
    "7": [0, 4, 7, 10],
    m7: [0, 3, 7, 10],
    maj7: [0, 4, 7, 11],
    m7b5: [0, 3, 6, 10],
    "9": [0, 4, 7, 10, 2],
    m9: [0, 3, 7, 10, 2],
    maj9: [0, 4, 7, 11, 2],
    "7b9": [0, 4, 7, 10, 1],
    "6": [0, 4, 7, 9],
    m6: [0, 3, 7, 9],
    mMaj7: [0, 3, 7, 11],
    "7sus4": [0, 5, 7, 10],
    "7#5": [0, 4, 8, 10],
    "7b5": [0, 4, 6, 10],
    add9: [0, 4, 7, 2],
    madd9: [0, 3, 7, 2],
    dim: [0, 3, 6],
    dim7: [0, 3, 6, 9],
    aug: [0, 4, 8],
    sus4: [0, 5, 7],
    sus2: [0, 2, 7]
  };
  var SHORTHAND = [
    ["7", [0, 4, 10]],
    ["m7", [0, 3, 10]],
    ["maj7", [0, 4, 11]],
    ["9", [0, 4, 10, 2]],
    ["m9", [0, 3, 10, 2]],
    ["5", [0, 7]]
  ];
  QUALITIES["5"] = [0, 7, 12];
  var mask = (iv) => iv.reduce((m, i) => m | 1 << i % 12, 0);
  var TABLE = [
    ...Object.entries(QUALITIES).map(([q, iv]) => [q, mask(iv)]),
    ...SHORTHAND.map(([q, iv]) => [q, mask(iv)])
  ];
  var SHARP = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "H"];
  var noteName = (pc) => SHARP[(pc % 12 + 12) % 12];

  // src/engine/arranger.ts
  var PART_CH = { drums: 9, perc: 10, bass: 11, ch1: 12, ch2: 13, pad: 14, phr: 15 };

  // src/engine/styles.ts
  var PROG = {
    intro: { major: ["0:", "9:m", "5:", "7:7"], minor: ["0:m", "8:", "5:m", "7:7"] },
    outro: { major: ["5:", "7:7", "0:"], minor: ["5:m", "7:7", "0:m"] }
  };
  function build(s) {
    const { A, B: b, C: c, intro, fill1, fill2, break: brk, outro, ...rest } = s;
    const B = { ...A, ...b };
    const C = { ...B, ...c };
    const sections = {
      A,
      B,
      C,
      intro: { ...A, bars: 4, prog: PROG.intro, ...intro },
      fill1: { bars: 1, ...fill1 },
      fill2: { bars: 1, ...fill2 },
      break: { bars: 1, ...brk },
      outro: { ...A, bars: 3, prog: PROG.outro, ...outro }
    };
    return { ...rest, sections };
  }
  var R4 = ".... .... .... ....";
  var HOLD = "x--- ---- ---- ----";
  var HIT = "X... .... .... ....";
  var STYLES = [
    build({
      id: "pop",
      name: "Pop 8-Beat",
      tempo: 104,
      beats: 4,
      grid: 4,
      kit: 0,
      drumVol: 83,
      percVol: 79,
      parts: {
        bass: { program: 33, vol: 89, low: 28 },
        ch1: { program: 25, vol: 70, pan: 40, low: 52, reverb: 40 },
        ch2: { program: 4, vol: 55, pan: 84, low: 55, reverb: 45, chorus: 30 },
        pad: { program: 49, vol: 43, low: 60, reverb: 60, gate: 1 },
        phr: { program: 27, vol: 66, pan: 96, low: 64, reverb: 50, chorus: 30 }
      },
      A: {
        bars: 2,
        drums: { kick: "X... .... x.x. ....|X... ...x x.x. ....", rim: ".... x... .... x...", hat: "x.o. x.o. x.o. x.o." },
        perc: { shaker: "g.o. g.o. g.o. g.o." },
        bass: "1--- ---- 1-1- ----|1--- ---1 1-5- 3---",
        ch1: "x--- x-x- ..x- x-x-",
        ch2: HOLD
      },
      B: {
        drums: { kick: "X... ..x. x.x. ....|X... ..x. x.x. ...x", snare: ".... X... .... X...", hat: "x.o. x.o. x.o. x.o.|x.o. x.o. x.o. x.x." },
        perc: { shaker: "gogo gogo gogo gogo", tamb: ".... o... .... o..." },
        bass: "1--1 --1- 1-1- 5-8-|1--1 --1- 1-5- 3-a-",
        pad: HOLD,
        ch2: "x--- ---- ..x- ----"
      },
      C: {
        drums: { kick: "X.x. ..x. x.x. ..x.", snare: ".... X..g .g.. X..g", ride: "x.o. x.o. x.o. x.o.", crash: "x... .... .... ....|" + R4 },
        perc: { shaker: "gogo gogo gogo gogo", tamb: "o.x. o.x. o.x. o.x." },
        bass: "1-1- 1-1- 1-1- 5-8-|1-1- 1-1- 5-5- 3-a-",
        phr: "1-3- 5-3- 4-3- 2-3-|1-3- 5-3- 6-5- 4-2-"
      },
      intro: { drums: { crash: HIT + "|" + R4 + "|" + R4 + "|" + R4, hat: "x.o. x.o. x.o. x.o.", kick: R4 + "|" + R4 + "|X... .... x.x. ....|X... .... x... ....", snare: R4 + "|" + R4 + "|" + R4 + "|.... .... x.x. xxXX" }, pad: HOLD, phr: "1-3- 5-3- 4-3- 2-3-|1-3- 5-3- 6-5- 4-2-", bass: "1--- ---- ---- ----|1--- ---- ---- ----|1--- ---- 1-1- ----|1--- ---- 5-3- ----" },
      fill1: { drums: { kick: "X... .... x... ....", snare: ".... X... ..x. xxXX", hat: "x.o. x.o. x... ...." } },
      fill2: { drums: { kick: "X... x... x... x...", snare: "x.xx .... .... ..XX", tomH: ".... xxx. .... ....", tomM: ".... ...x xx.. ....", tomL: ".... .... ..xx x...", floor: ".... .... .... .x.." } },
      break: { drums: { kick: "X... .... .... ....", crash: HIT, snare: ".... .... .... x.XX" }, bass: "1... .... .... ....", ch1: "X... .... .... ...." },
      outro: { drums: { crash: HIT + "|" + R4 + "|" + HIT, kick: "X... .... x.x. ....|X... .... x... ....|" + HIT, snare: ".... X... .... X...|.... X... x.xx XxXX|" + HIT, hat: "x.o. x.o. x.o. x.o.|x.o. x.o. .... ....|" + R4 }, perc: {}, bass: "1--- ---- 1-1- ----|1--- ---- 5-3- ----|1--- ---- ---- ----", ch1: "x--- x-x- ..x- x-x-|x--- x-x- x--- x---|" + HOLD, ch2: HOLD, pad: HOLD, phr: "1-3- 5-3- 4-3- 2-3-|1-3- 5-3- 6-5- 4-2-|1-2- 3-4- 5--- ----" }
    }),
    build({
      id: "ballade",
      name: "Ballade 6/8",
      tempo: 66,
      beats: 4,
      grid: 3,
      kit: 8,
      drumVol: 103,
      percVol: 101,
      parts: {
        bass: { program: 35, vol: 73, low: 28 },
        ch1: { program: 0, vol: 74, pan: 52, low: 55, reverb: 50 },
        ch2: { program: 24, vol: 62, pan: 88, low: 52, reverb: 50 },
        pad: { program: 48, vol: 43, low: 57, reverb: 75, gate: 1 },
        phr: { program: 46, vol: 60, pan: 36, low: 60, reverb: 70, gate: 1 }
      },
      A: {
        bars: 2,
        drums: { kick: "X.. ... x.. ...|X.. ... x.x ...", rim: "... x.. ... x..", hat: "xoo xoo xoo xoo" },
        bass: "1-- --- 1-- --5|1-- --- 5-- 3--",
        ch1: "123 432 123 432",
        pad: "x-- --- --- ---"
      },
      B: {
        drums: { kick: "X.. ..x x.. ...|X.. ..x x.x ...", snare: "... X.. ... X..", hat: "xoo xoo xoo xoo" },
        perc: { tamb: "... o.. ... o.." },
        bass: "1-- --1 1-- 5--|1-- --1 5-- 3-a",
        ch2: "x-- x-- x-- x--"
      },
      C: {
        drums: { kick: "X.. x.x x.. ..x", snare: "... X.. ... X.g", ride: "xoo xoo xoo xoo", crash: "x.. ... ... ...|... ... ... ..." },
        perc: { tamb: "g.o x.o g.o x.o" },
        phr: "123 456 765 432"
      },
      intro: { drums: { hat: "... ... ... ...|... ... ... ...|xoo xoo xoo xoo|xoo xoo x.. ...", rim: "... ... ... ...|... ... ... ...|... x.. ... x..|... x.. ... ...", snare: "... ... ... ...|... ... ... ...|... ... ... ...|... ... .xx xxX" }, phr: "123 456 765 432", bass: "1-- --- --- ---|1-- --- --- ---|1-- --- 1-- ---|1-- --- 5-- 3--" },
      fill1: { drums: { kick: "X.. ... x.. ...", snare: "... X.. ..x xxX", hat: "xoo xoo x.. ..." } },
      fill2: { drums: { kick: "X.. x.. x.. x..", snare: "..x X.. ... ..X", tomH: "... .xx ... ...", tomM: "... ... xxx ...", floor: "... ... ... xx." } },
      break: { drums: { kick: "X.. ... ... ...", crash: "x.. ... ... ...", snare: "... ... ... .xX" }, bass: "1-- --- --- ---", ch1: "x-- --- --- ---" },
      outro: { drums: { kick: "X.. ... x.. ...|X.. ... x.. ...|x.. ... ... ...", rim: "... x.. ... x..|... x.. ... ...|... ... ... ...", hat: "xoo xoo xoo xoo|xoo xoo ... ...|... ... ... ...", crash: "... ... ... ...|... ... ... ...|o.. ... ... ..." }, bass: "1-- --- 1-- ---|1-- --- --- ---|1-- --- --- ---", ch1: "123 432 123 432|123 4-- x-- ---|x-- --- --- ---", phr: "... ... ... ...|... ... ... ...|123 456 789 ---" }
    }),
    build({
      id: "rock",
      name: "Rock",
      tempo: 126,
      beats: 4,
      grid: 4,
      kit: 16,
      drumVol: 68,
      percVol: 74,
      parts: {
        bass: { program: 34, vol: 96, low: 28 },
        ch1: { program: 29, vol: 66, pan: 30, low: 48, reverb: 30 },
        ch2: { program: 30, vol: 53, pan: 98, low: 48, reverb: 30 },
        pad: { program: 18, vol: 41, low: 60, reverb: 45, gate: 1 },
        phr: { program: 1, vol: 55, pan: 74, low: 67, reverb: 40 }
      },
      A: {
        bars: 2,
        drums: { kick: "X... .... X.x. ....|X... ..x. X.x. ....", snare: ".... X... .... X...", hat: "x.x. x.x. x.x. x.x." },
        bass: "1-1- 1-1- 1-1- 1-1-|1-1- 1-1- 1-1- 5-7-",
        ch1: "x.x. x.x. x.x. x.x."
      },
      B: {
        drums: { kick: "X... ..x. X.x. ....|X.x. ..x. X.x. ...x", snare: ".... X... .... X...", open: "x... x... x... x...", hat: "..x. ..x. ..x. ..x." },
        ch2: "X--- ---. ..X- ----",
        pad: HOLD
      },
      C: {
        drums: { kick: "X.x. ..x. X.x. ..x.", snare: ".... X... .... X...|.... X... .... X..x", crash: "X... .... .... ....|" + R4, ride: "x.x. x.x. x.x. x.x." },
        perc: { tamb: "o.x. o.x. o.x. o.x.", cowbell: "o... o... o... o..." },
        bass: "1-1- 1-1- 8-1- 5-7-|1-1- 1-1- 8-7- 5-a-",
        ch2: "X--- --X- --X- ----",
        phr: "x.x. x.x. x.x. x.x."
      },
      intro: { prog: { major: ["0:", "10:", "5:", "7:"], minor: ["0:m", "10:", "8:", "7:7"] }, drums: { crash: "X... .... .... ....|" + R4 + "|X... .... .... ....|" + R4, kick: "X... .... X.x. ....", snare: R4 + "|" + R4 + "|.... X... .... X...|.... X... xxxx XXXX", hat: "x... x... x... x..." }, ch2: "X--- ---- ---- ----" },
      fill1: { drums: { kick: "X... .... X... ....", snare: ".... X... xx.x XXXX", hat: "x.x. x.x. .... ...." } },
      fill2: { drums: { kick: "X... X... X... X...", snare: "XxXx .... .... ..XX", tomH: ".... XxXx .... ....", tomL: ".... .... XxXx ....", floor: ".... .... .... Xx.." } },
      break: { drums: { kick: "X..X ..X. .... ....", crash: "X..X ..X. .... ....", snare: ".... .... ..x. XXXX" }, bass: "1..1 ..1. .... ....", ch1: "X..X ..X. .... ....", ch2: "X..X ..X. .... ...." },
      outro: { drums: { kick: "X... .... X.x. ....|X..X ..X. X... X...|" + HIT, snare: ".... X... .... X...|X..X ..X. XxXx XXXX|" + HIT, crash: "X... .... .... ....|X..X ..X. .... ....|" + HIT, hat: "x.x. x.x. x.x. x.x.|" + R4 + "|" + R4 }, bass: "1-1- 1-1- 1-1- 1-1-|1..1 ..1- 5-5- 7-7-|1--- ---- ---- ----", ch1: "x.x. x.x. x.x. x.x.|X..X ..X- ---- ----|X--- ---- ---- ----", ch2: "X--- ---- ---- ----|X..X ..X- ---- ----|X--- ---- ---- ----", pad: HOLD }
    }),
    build({
      id: "discofox",
      name: "Discofox",
      tempo: 122,
      beats: 4,
      grid: 4,
      kit: 24,
      drumVol: 76,
      percVol: 70,
      parts: {
        bass: { program: 38, vol: 82, low: 31, gate: 0.8 },
        ch1: { program: 28, vol: 91, pan: 36, low: 55, reverb: 30 },
        ch2: { program: 62, vol: 76, pan: 90, low: 60, reverb: 45 },
        pad: { program: 50, vol: 46, low: 60, reverb: 60, gate: 1 },
        phr: { program: 81, vol: 70, pan: 80, low: 72, reverb: 60 }
      },
      A: {
        bars: 2,
        drums: { kick: "X... X... X... X...", snare: ".... x... .... x...", hat: "o.x. o.x. o.x. o.x." },
        bass: "1-8- 1-8- 1-8- 1-8-|1-8- 1-8- 5-8- 3-a-",
        ch1: "..x. ..x. ..x. ..xx",
        pad: HOLD
      },
      B: {
        drums: { kick: "X... X... X... X...", snare: ".... X... .... X...", hat: "oo.o oo.o oo.o oo.o", open: "..x. ..x. ..x. ..x.", clap: ".... o... .... o..." },
        perc: { tamb: "g.o. g.o. g.o. g.o.", congaH: "...o .... ..o. o...", congaL: ".... ..o. .... ..o." },
        ch2: ".... ..x. .... ....|.... ..x. ..x. x..."
      },
      C: {
        drums: { kick: "X... X... X... X...", snare: ".... X... .... X..o", clap: ".... x... .... x...", hat: "oo.o oo.o oo.o oo.o", open: "..X. ..X. ..X. ..X.", crash: "x... .... .... ....|" + R4 },
        phr: "1.2. 3.4. 3.2. 3.2.|1.2. 3.5. 4.3. 2.3.",
        ch2: "x..x ..x. .... ....|x..x ..x. ..x. x..."
      },
      intro: { drums: { kick: "X... X... X... X...", hat: R4 + "|..x. ..x. ..x. ..x.|..x. ..x. ..x. ..x.|..x. ..x. ..x. ..x.", snare: R4 + "|" + R4 + "|.... x... .... x...|x... x... x.x. xxXX", crash: HIT + "|" + R4 + "|" + R4 + "|" + R4 }, phr: "1.2. 3.4. 3.2. 3.2.|1.2. 3.5. 4.3. 2.3." },
      fill1: { drums: { kick: "X... X... X... X...", snare: ".... X... ..x. xxXX", open: "..x. ..x. .... ...." } },
      fill2: { drums: { kick: "X... X... X... X...", snare: "x.x. x.x. xxxx XXXX", tomH: ".... ..x. x... ....", floor: ".... .... ..x. x.x." } },
      break: { drums: { kick: HIT, crash: HIT, clap: ".... .... x.x. xxXX" }, bass: "1... .... .... ....", ch2: "X... .... .... ...." },
      outro: { drums: { kick: "X... X... X... X...|X... X... X... X...|" + HIT, snare: ".... X... .... X...|.... X... x.xx XXXX|" + HIT, open: "..x. ..x. ..x. ..x.|..x. ..x. .... ....|" + R4, crash: HIT + "|" + R4 + "|" + HIT }, bass: "1-8- 1-8- 1-8- 1-8-|1-8- 1-8- 5-5- 3-a-|1-.. .... .... ....", ch1: "..x. ..x. ..x. ..xx|..x. ..x. x.x. x.x.|X... .... .... ....", ch2: R4 + "|.... .... x.x. x.x.|X--. .... .... ....", phr: "1.2. 3.4. 3.2. 3.2.|1.2. 3.5. 4.3. 2.3.|4... .... .... ....", pad: HOLD + "|" + HOLD + "|x--- ---- .... ...." }
    }),
    build({
      id: "walzer",
      name: "Walzer",
      tempo: 168,
      beats: 3,
      grid: 2,
      kit: 0,
      drumVol: 97,
      percVol: 107,
      parts: {
        bass: { program: 32, vol: 89, low: 28 },
        ch1: { program: 21, vol: 104, pan: 40, low: 55, reverb: 45, gate: 0.7 },
        ch2: { program: 24, vol: 70, pan: 88, low: 52, reverb: 45 },
        pad: { program: 48, vol: 44, low: 60, reverb: 65, gate: 1 },
        phr: { program: 71, vol: 57, pan: 74, low: 67, reverb: 60 }
      },
      A: {
        bars: 2,
        drums: { kick: "X. .. ..", pedal: ".. x. x.", brush: ".. g. g." },
        bass: "1- -- ..|l- -- ..",
        ch1: ".. x. x.",
        ch2: ".. x. x."
      },
      B: {
        bars: 4,
        drums: { kick: "X. .. ..", hat: "o. x. x.", snare: ".. o. o." },
        perc: { triangle: "o. .. ..|.. .. .." },
        bass: "1- -- ..|l- -- ..|1- -- ..|l- 3- a-",
        pad: "x- -- --"
      },
      C: {
        drums: { kick: "X. .. ..", ride: "x. x. xo", snare: ".. o. o.|.. o. o.|.. o. o.|.. o. xo" },
        perc: { tamb: ".. o. o." },
        phr: "1- 2- 3-|4- -- --|3- 2- 3-|2- -- --"
      },
      intro: { bars: 8, prog: { major: ["0:", "0:", "9:m", "9:m", "5:", "5:", "7:7", "7:7"], minor: ["0:m", "0:m", "8:", "8:", "5:m", "5:m", "7:7", "7:7"] }, drums: { triangle: "o. .. ..", kick: ".. .. ..|.. .. ..|X. .. ..|X. .. ..", snare: ".. .. ..|.. .. ..|.. .. ..|.. .. ..|.. .. ..|.. .. ..|.. .. ..|o. o. xx" }, phr: "1- 2- 3-|4- -- --|3- 2- 3-|2- -- --", pad: "x- -- --" },
      fill1: { drums: { kick: "X. .. ..", snare: ".. xo xx", hat: "x. .. .." } },
      fill2: { drums: { kick: "X. .. ..", snare: "xx .. .x", tomH: ".. xx ..", floor: ".. .. x." } },
      break: { drums: { kick: "X. .. ..", crash: "o. .. .." }, bass: "1. .. ..", ch1: "x. .. .." },
      outro: { bars: 5, prog: { major: ["5:", "0:", "7:7", "0:", "0:"], minor: ["5:m", "0:m", "7:7", "0:m", "0:m"] }, drums: { kick: "X. .. ..|X. .. ..|X. .. ..|X. .. x.|.. .. ..", pedal: ".. x. x.|.. x. x.|.. x. x.|.. .. ..|.. .. ..", crash: ".. .. ..|.. .. ..|.. .. ..|.. .. o.|.. .. .." }, bass: "1- -- ..|1- -- ..|1- -- ..|1. .. 1.|.. .. ..", ch1: ".. x. x.|.. x. x.|.. x. x.|x. .. X.|.. .. ..", ch2: ".. x. x.|.. x. x.|.. x. x.|x. .. X.|.. .. ..", phr: "1- 2- 3-|4- -- --|3- 2- 3-|4. .. 4.|.. .. ..", pad: "x- -- --|x- -- --|x- -- --|.. .. ..|.. .. .." }
    }),
    build({
      id: "polka",
      name: "Polka",
      tempo: 120,
      beats: 2,
      grid: 4,
      kit: 0,
      drumVol: 76,
      percVol: 107,
      parts: {
        bass: { program: 58, vol: 127, low: 29, gate: 0.75, reverb: 30 },
        ch1: { program: 21, vol: 111, pan: 40, low: 55, reverb: 40, gate: 0.6 },
        ch2: { program: 57, vol: 91, pan: 88, low: 53, reverb: 40, gate: 0.6 },
        phr: { program: 71, vol: 78, pan: 76, low: 67, reverb: 50 }
      },
      A: {
        bars: 2,
        drums: { kick: "X... X...", snare: "..x. ..x.", pedal: "..o. ..o." },
        bass: "1-.. l-..",
        ch1: "..x. ..x.",
        ch2: "..x. ..x."
      },
      B: { bars: 4, drums: { kick: "X... X...", snare: "..x. ..xo", hat: "x.x. x.x." }, perc: { tamb: "..o. ..o." }, bass: "1-.. l-..|1-.. l-..|1-.. l-..|1-l- 6-7-" },
      C: { drums: { kick: "X... X...", snare: "..x. ..xo|..x. ..xo|..x. ..xo|..xo xoxx", hat: "x.xo x.xo", crash: "x... ....|.... ....|.... ....|.... ...." }, phr: "3.2. 3.4.|5.4. 3...|4.3. 2.3.|4--- ...." },
      intro: { bars: 8, prog: { major: ["0:", "0:", "5:", "5:", "7:7", "7:7", "0:", "7:7"], minor: ["0:m", "0:m", "5:m", "5:m", "7:7", "7:7", "0:m", "7:7"] }, phr: "3.2. 3.4.|5.4. 3...|4.3. 2.3.|4--- ...." },
      fill1: { drums: { kick: "X... X...", snare: "..x. xxXX" } },
      fill2: { drums: { kick: "X... X...", snare: "xxxx ..XX", tomL: ".... xx..", crash: "x... ...." } },
      break: { drums: { kick: "X... ....", crash: "x... ....", snare: ".... ..xx" }, bass: "1... ....", ch1: "X... ...." },
      outro: { bars: 4, prog: { major: ["5:", "0:", "7:7", "0:"], minor: ["5:m", "0:m", "7:7", "0:m"] }, drums: { kick: "X... X...|X... X...|X... X...|X... X...", snare: "..x. ..x.|..x. ..x.|..x. xxXX|X... X...", crash: ".... ....|.... ....|.... ....|.... X..." }, bass: "1-.. l-..|1-.. l-..|1-.. 6-7-|1... 1...", ch1: "..x. ..x.|..x. ..x.|..x. ..x.|X... X...", ch2: "..x. ..x.|..x. ..x.|..x. ..x.|X... X...", phr: "3.2. 3.4.|5.4. 3...|4.3. 2.3.|4... 4..." }
    }),
    build({
      id: "swing",
      name: "Swing",
      tempo: 136,
      beats: 4,
      grid: 3,
      kit: 32,
      drumVol: 98,
      percVol: 101,
      parts: {
        bass: { program: 32, vol: 82, low: 28, gate: 0.95 },
        ch1: { program: 26, vol: 57, pan: 38, low: 53, reverb: 35, gate: 0.6 },
        ch2: { program: 0, vol: 83, pan: 84, low: 57, reverb: 40, gate: 0.7 },
        pad: { program: 66, vol: 55, low: 55, reverb: 55, gate: 1 },
        phr: { program: 61, vol: 75, pan: 70, low: 64, reverb: 50, gate: 0.6 }
      },
      A: {
        bars: 2,
        drums: { kick: "o.. g.. o.. g..", ride: "x.. x.o x.. x.o", pedal: "... x.. ... x.." },
        bass: "1-- 3-- 5-- 6--|8-- 6-- 5-- a--",
        ch2: "..x ... x.. ...|... ..x ... ..."
      },
      B: {
        drums: { kick: "o.. o.. o.. o..", ride: "x.. x.o x.. x.o", pedal: "... x.. ... x..", rim: "... o.. ... o.." },
        ch1: "x-- x-- x-- x--",
        ch2: "..x ... x.. ..x|... ..x ... x.."
      },
      C: {
        drums: { kick: "x.. o.. x.. o..", ride: "X.. x.x X.. x.x", pedal: "... x.. ... x..", snare: "... x.g ... x.g|... x.g ..g x.x" },
        phr: "... ..X --- ...|X.. ..X ... ...",
        pad: "x-- --- --- ---"
      },
      intro: { prog: { major: ["0:6", "9:m7", "2:m7", "7:7"], minor: ["0:m6", "8:7", "2:m7b5", "7:7"] }, drums: { pedal: "... x.. ... x..", ride: "... ... ... ...|... ... ... ...|x.. x.o x.. x.o|x.. x.o x.. ...", snare: "... ... ... ...|... ... ... ...|... ... ... ...|... ... x.x x.X" } },
      fill1: { drums: { ride: "x.. x.o ... ...", kick: "x.. ... ... x..", snare: "... x.. xxx x.X" } },
      fill2: { drums: { kick: "x.. x.. x.. x..", snare: "xxx ... ... ..X", tomH: "... xxx ... ...", tomL: "... ... xxx ...", floor: "... ... ... x.." } },
      break: { drums: { kick: "X.. ... ... ...", crash: "x.. ... ... ...", snare: "... ... ... x.X" }, bass: "1.. ... ... ...", ch2: "X.. ... ... ..." },
      outro: { prog: { major: ["2:m7", "7:7", "0:6"], minor: ["2:m7b5", "7:7", "0:m6"] }, drums: { kick: "x.. o.. x.. o..|x.. ... x.. ..x|... ... ... ...", ride: "x.. x.o x.. x.o|x.. x.o ... ...|... ... ... ...", snare: "... o.. ... o..|... x.. xxx x.X|... ... ... ...", crash: "... ... ... ...|... ... ... ..X|... ... ... ..." }, bass: "1-- 3-- 5-- 6--|1-- 3-- 5-- a--|1-- --- --- ---", ch1: "x-- x-- x-- x--|x-- x-- x-- x--|X-- --- --- ---", ch2: "..x ... x.. ...|... ..x x.. ...|X-- --- --- ---", phr: "... ... ... ...|... ... ... ...|X-- --- --- ---" }
    }),
    build({
      id: "bossa",
      name: "Bossa Nova",
      tempo: 132,
      beats: 4,
      grid: 2,
      kit: 0,
      drumVol: 106,
      percVol: 63,
      parts: {
        bass: { program: 32, vol: 84, low: 28 },
        ch1: { program: 24, vol: 61, pan: 44, low: 52, reverb: 40, gate: 0.85 },
        ch2: { program: 4, vol: 53, pan: 86, low: 57, reverb: 50, chorus: 30 },
        pad: { program: 48, vol: 42, low: 60, reverb: 70, gate: 1 },
        phr: { program: 73, vol: 46, pan: 74, low: 67, reverb: 65 }
      },
      A: {
        bars: 2,
        drums: { kick: "x..o x..o", rim: "x..x ..x.|..x. .x..", hat: "oooo oooo" },
        perc: { shaker: "ogog ogog" },
        bass: "1--5 5--1",
        ch1: "x-.x -.x-|.x-. x-x-"
      },
      B: {
        drums: { kick: "x..o x..o", rim: "x..x ..x.|..x. .x..", hat: "oooo oooo", pedal: "..o. ..o." },
        perc: { shaker: "ogog ogog", congaM: "..o. ....", congaL: ".... ..xx", triangle: "o... ....|.... ...." },
        ch2: "x--- ----"
      },
      C: {
        drums: { kick: "x..o x..o", rim: "x..x ..x.|..x. .x..", ride: "xoxo xoxo", pedal: "..x. ..x." },
        perc: { cabasa: "xoxo xoxo", congaM: ".oo. .oo.", congaH: "x... ....", congaL: ".... ..xx" },
        pad: "x--- ----|---- ----",
        phr: "3--4 --5-|---- 4-3-"
      },
      intro: { prog: { major: ["0:maj7", "9:m7", "2:m7", "7:9"], minor: ["0:m7", "8:maj7", "2:m7b5", "7:7b9"] }, drums: { hat: ".... ....|.... ....|oooo oooo|oooo oooo", rim: ".... ....|.... ....|x..x ..x.|..x. .x.." }, phr: "3--4 --5-|---- 4-3-|3--4 --5-|---- ----" },
      fill1: { drums: { kick: "x..o x..o", rim: "x..x ....", snare: ".... .xxx", hat: "oooo o..." }, perc: { shaker: "ogog ogog" } },
      fill2: { drums: { kick: "x..o x...", snare: "x.x. ....", tomH: "...x x...", floor: ".... .xx.", crash: ".... ...." }, perc: { shaker: "ogog ogog", timbale: ".... ...x" } },
      break: { drums: { kick: "x... ....", rim: ".... x.x." }, bass: "1... ....", ch1: "x... ...." },
      outro: { prog: { major: ["2:m7", "7:9", "0:maj7"], minor: ["2:m7b5", "7:7b9", "0:m7"] }, drums: { kick: "x..o x..o|x..o x...|x... ....", rim: "x..x ..x.|..x. x...|.... ....", hat: "oooo oooo|oooo o...|.... ...." }, perc: { shaker: "ogog ogog|ogog o...|.... ....", triangle: ".... ....|.... ....|o... ...." }, bass: "1--5 5--1|1--5 5---|1--- ----", ch1: "x-.x -.x-|.x-. x---|x--- ----", ch2: "x--- ----", phr: "3--4 --5-|---- 4-3-|5--- ----" }
    })
  ];

  // src/engine/engine.ts
  var DEFAULTS = {
    mode: 1,
    split: 60,
    right: { font: 0, bank: 0, program: 0 },
    left: { font: 0, bank: 0, program: 49 },
    octaveRight: 0,
    octaveLeft: 0,
    transpose: 0,
    harmony: 1,
    chordMode: "multi",
    slashBass: true,
    autoFill: true,
    leftAudible: false,
    styleId: "pop",
    tempo: 104,
    mix: { right: 100, left: 80, drums: 100, perc: 100, bass: 100, ch1: 100, ch2: 100, pad: 100, phr: 100 }
  };
  var CH = { right: 0, left: 1, ...PART_CH };

  // src/engine/recorded.ts
  var FILLS = {
    "4straight": {
      grid: 4,
      fill1: { kick: "X... .... x... ....", snare: ".... X... ..x. xxXX", hat: "x.x. x.x. x... ...." },
      fill2: { kick: "X... x... x... x...", snare: "x.xx .... .... ..XX", tomH: ".... xxx. .... ....", tomL: ".... .... x.xx ....", floor: ".... .... .... xx.." },
      break: { kick: "X... .... .... ....", crash: "x... .... .... ....", snare: ".... .... .... x.XX" }
    },
    "4triplet": {
      grid: 3,
      fill1: { ride: "x.. x.o ... ...", kick: "x.. ... ... x..", snare: "... x.. x.x x.X" },
      fill2: { kick: "x.. x.. x.. x..", snare: "x.x ... ... ..X", tomH: "... x.x ... ...", tomL: "... ... xxx ...", floor: "... ... ... x.." },
      break: { kick: "X.. ... ... ...", crash: "x.. ... ... ...", snare: "... ... ... x.X" }
    },
    "3straight": {
      grid: 2,
      fill1: { kick: "X. .. ..", snare: ".. xo xx", hat: "x. .. .." },
      fill2: { kick: "X. .. ..", snare: "xx .. .x", tomH: ".. xx ..", floor: ".. .. x." },
      break: { kick: "X. .. ..", crash: "o. .. .." }
    },
    "3triplet": {
      grid: 3,
      fill1: { ride: "x.. ... ...", kick: "x.. ... ...", snare: "... x.x x.x" },
      fill2: { kick: "x.. ... ...", snare: "x.x ... ..x", tomH: "... x.x ...", floor: "... ... x.." },
      break: { kick: "X.. ... ...", crash: "o.. ... ..." }
    },
    "6straight": {
      grid: 2,
      fill1: { kick: "X. .. .. x. .. ..", snare: ".. .. .. X. xx xx", hat: "x. x. x. .. .. .." },
      fill2: { kick: "X. .. .. x. .. ..", snare: "x. x. xx .. .. .X", tomH: ".. .. .. x. x. ..", floor: ".. .. .. .. .. x." },
      break: { kick: "X. .. .. .. .. ..", crash: "x. .. .. .. .. ..", snare: ".. .. .. .. .. xx" }
    },
    "2straight": {
      grid: 4,
      fill1: { kick: "X... X...", snare: "..x. xxXX" },
      fill2: { kick: "X... X...", snare: "xxxx ..XX", tomL: ".... xx.." },
      break: { kick: "X... ....", crash: "x... ....", snare: ".... ..xx" }
    }
  };
  FILLS["6triplet"] = FILLS["6straight"];
  FILLS["2triplet"] = FILLS["2straight"];
  function plainFill(beats) {
    const row = (first, last) => Array.from({ length: beats }, (_, i) => i === 0 ? first : i === beats - 1 ? last : "....").join("");
    const f = { kick: row("X...", "...."), snare: row("....", "xxXX") };
    return { grid: 4, fill1: f, fill2: f, break: f };
  }
  var fillFor = (beats, feel) => FILLS[`${beats}${feel}`] ?? plainFill(beats);
  var INTRO = {
    1: [["7:7"], ["7:7"]],
    2: [["0:", "7:7"], ["0:m", "7:7"]],
    3: [["0:", "5:", "7:7"], ["0:m", "5:m", "7:7"]],
    4: [["0:", "9:m", "5:", "7:7"], ["0:m", "8:", "5:m", "7:7"]]
  };
  var OUTRO = {
    1: [["0:"], ["0:m"]],
    2: [["7:7", "0:"], ["7:7", "0:m"]],
    3: [["5:", "7:7", "0:"], ["5:m", "7:7", "0:m"]],
    4: [["0:", "5:", "7:7", "0:"], ["0:m", "5:m", "7:7", "0:m"]]
  };
  var progFor = (table, bars) => {
    const [major, minor] = table[bars];
    return { major, minor };
  };
  var RULES = {
    bass: { root: 0, quality: "maj7", move: "root", table: "bass", high: 6, lo: 28, hi: 67 },
    phr: { root: 0, quality: "maj7", move: "root", table: "melody", high: 6, lo: 36, hi: 103 },
    ch1: { root: 0, quality: "maj7", move: "near", table: "chord", high: 6, lo: 36, hi: 96 },
    ch2: { root: 0, quality: "maj7", move: "near", table: "chord", high: 6, lo: 36, hi: 96 },
    pad: { root: 0, quality: "maj7", move: "near", table: "chord", high: 6, lo: 36, hi: 96 }
  };
  function fromMma(m) {
    const sections = {};
    for (const [id, s] of Object.entries(m.sec)) {
      const tracks = s.tr.map(([group, ch, program, pan]) => ({
        group,
        program,
        pan,
        bank: 0,
        rule: RULES[group],
        channel: group === "drums" ? 9 : group === "perc" ? 10 : ch
      }));
      sections[id] = { bars: s.bars, rec: { tracks, bars: s.ev } };
    }
    if (sections.intro) sections.intro.prog = progFor(INTRO, sections.intro.bars);
    if (sections.outro) sections.outro.prog = progFor(OUTRO, sections.outro.bars);
    return complete({ id: m.id, name: m.name, group: m.group, tempo: m.tempo, beats: m.beats, vol: m.vol }, sections, m.feel);
  }
  function complete(head, sec, feel) {
    const A = sec.A;
    const f = fillFor(head.beats, feel);
    const cut = (bars) => A.rec && { tracks: A.rec.tracks, bars: Array.from({ length: bars }, (_, i) => A.rec.bars[i % A.rec.bars.length]) };
    const B = sec.B ?? A;
    return {
      ...head,
      grid: f.grid,
      kit: 0,
      drumVol: 100,
      percVol: 100,
      parts: {},
      sections: {
        A,
        B,
        C: sec.C ?? B,
        intro: sec.intro ?? { bars: 4, rec: cut(4), prog: progFor(INTRO, 4) },
        outro: sec.outro ?? { bars: 3, rec: { tracks: A.rec.tracks, bars: [...cut(2).bars, finalBar(A)] }, prog: progFor(OUTRO, 3) },
        fill1: sec.fill1 ?? { bars: 1, drums: f.fill1 },
        fill2: sec.fill2 ?? { bars: 1, drums: f.fill2 },
        break: sec.break ?? { bars: 1, drums: f.break }
      }
    };
  }
  function finalBar(a) {
    const e = a.rec.bars[0];
    const out = [];
    for (let i = 0; i < e.length; i += 5) if (e[i] < 30) out.push(0, e[i + 1], e[i + 2], e[i + 3], 1400);
    return out;
  }

  // src/engine/yamaha.ts
  var TYPES = [
    [""],
    ["6"],
    ["maj7"],
    [],
    ["add9"],
    ["maj9"],
    [],
    ["aug"],
    ["m"],
    ["m6"],
    ["m7"],
    ["m7b5"],
    ["madd9"],
    ["m9"],
    [],
    ["mMaj7"],
    [],
    ["dim"],
    ["dim7"],
    ["7"],
    ["7sus4"],
    ["7b5"],
    ["9"],
    [],
    [],
    ["7b9"],
    [],
    [],
    [],
    ["7#5"],
    [],
    ["5"],
    ["sus4"],
    ["sus2"]
  ];
  var sourceQuality = (t) => TYPES[t]?.[0] ?? (t === 3 || t === 28 ? "maj7" : t === 14 ? "m7" : t === 16 ? "mMaj7" : t >= 23 && t <= 27 ? "7" : t < 8 ? "" : "maj7");
  var DEST = [["perc", 10], ["drums", 9], ["bass", 11], ["ch1", 12], ["ch2", 13], ["pad", 14], ["phr", 15], ["phr", 2]];
  var Reader = class {
    p;
    d;
    constructor(d, p = 0) {
      this.d = d;
      this.p = p;
    }
    u8() {
      if (this.p >= this.d.length) throw new Error("Die Datei endet unerwartet.");
      return this.d[this.p++];
    }
    u16() {
      return this.u8() << 8 | this.u8();
    }
    u32() {
      return this.u16() * 65536 + this.u16();
    }
    text(n) {
      let s = "";
      while (n-- > 0) s += String.fromCharCode(this.u8());
      return s;
    }
    varlen() {
      let v = 0, b;
      do {
        b = this.u8();
        v = v << 7 | b & 127;
      } while (b & 128);
      return v;
    }
  };
  function parseYamaha(data, fileName) {
    const r = new Reader(data);
    if (r.text(4) !== "MThd") throw new Error("Das ist keine Yamaha-Style-Datei.");
    const headLen = r.u32();
    r.u16();
    r.u16();
    const ppq = r.u16();
    r.p = 8 + headLen;
    if (r.text(4) !== "MTrk") throw new Error("Die Style-Datei enthält keine Spur.");
    const len = r.u32();
    const trackEnd = r.p + len;
    const { sections, tempo, beats, name } = readTrack(data.subarray(r.p, trackEnd), 480 / ppq);
    const casm = readCasm(data, trackEnd);
    const byName = new Map(sections.map((s) => [s.name.toLowerCase(), s]));
    const find = (...n) => n.map((x) => byName.get(x.toLowerCase())).find((x) => x && x.notes.length);
    const wanted = [
      ["A", find("Main A", "Main B", "Main C", "Main D")],
      ["B", find("Main B", "Main C")],
      ["C", find("Main D", "Main C", "Main B")],
      ["intro", find("Intro B", "Intro A", "Intro C", "Intro D")],
      ["outro", find("Ending B", "Ending A", "Ending C", "Ending D")],
      ["fill1", find("Fill In AA", "Fill In BB", "Fill In AB")],
      ["fill2", find("Fill In DD", "Fill In CC", "Fill In BB", "Fill In AB")],
      ["break", find("Fill In BA")]
    ];
    if (!wanted[0][1]) throw new Error("In der Datei fehlt eine Hauptvariation (Main A bis D).");
    const sec = {};
    for (const [id, raw] of wanted) if (raw) sec[id] = section(raw, casm.get(raw.name.toLowerCase()) ?? [], beats * 480, id === "intro" || id === "outro");
    const title = name || fileName.replace(/\.[^.]+$/, "");
    return complete({ id: `own-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, name: title, group: "Eigene Styles", tempo, beats }, sec, "straight");
  }
  function readTrack(d, scale) {
    const r = new Reader(d);
    const sections = [];
    const setup = /* @__PURE__ */ new Map();
    const get = (ch) => setup.get(ch) ?? { msb: 0, program: 0, vol: 100, pan: 64, rev: 40, cho: 0 };
    const open2 = /* @__PURE__ */ new Map();
    let t = 0, status = 0, tempo = 100, beats = 4, name = "", cur = null;
    while (r.p < d.length) {
      t += r.varlen();
      const now = Math.round(t * scale);
      let b = r.u8();
      if (b === 255) {
        const type = r.u8(), n = r.varlen(), at = r.p;
        if (type === 81 && !sections.length) tempo = Math.round(6e7 / (d[at] << 16 | d[at + 1] << 8 | d[at + 2]));
        else if (type === 88 && !sections.length) beats = d[at + 1] === 3 && d[at] % 3 === 0 && d[at] > 3 ? d[at] / 2 : d[at] * (4 / 2 ** d[at + 1]);
        else if (type === 3 && !name) name = r.text(n).replace(/\0/g, "").trim();
        else if (type === 6) {
          const label = r.text(n).trim();
          if (cur) cur.end = now;
          cur = null;
          if (/^(Main|Intro|Ending|Fill In)\b/i.test(label)) {
            cur = { name: label, start: now, end: now, notes: [], setup: new Map(setup) };
            sections.push(cur);
          }
        }
        r.p = at + n;
        continue;
      }
      if (b === 240 || b === 247) {
        r.p += r.varlen();
        continue;
      }
      if (b & 128) {
        status = b;
        b = r.u8();
      }
      const ch = status & 15, kind = status & 240;
      const v = kind === 192 || kind === 208 ? 0 : r.u8();
      if (kind === 144 && v) {
        const ev = { t: now, ch, key: b, vel: v, len: 60 };
        const k = ch * 128 + b;
        open2.set(k, [...open2.get(k) ?? [], ev]);
        cur?.notes.push(ev);
      } else if (kind === 128 || kind === 144) {
        const ev = open2.get(ch * 128 + b)?.shift();
        if (ev) ev.len = Math.max(20, now - ev.t);
      } else if (kind === 176 || kind === 192) {
        const s = { ...get(ch) };
        if (kind === 192) s.program = b;
        else if (b === 0) s.msb = v;
        else if (b === 7) s.vol = v;
        else if (b === 10) s.pan = v;
        else if (b === 91) s.rev = v;
        else if (b === 93) s.cho = v;
        setup.set(ch, s);
        if (cur && (now - cur.start < 480 || !cur.setup.has(ch))) cur.setup.set(ch, s);
      }
    }
    if (cur) cur.end = Math.max(cur.end, Math.round(t * scale));
    if (!Number.isInteger(beats) || beats < 1) throw new Error("Diese Taktart wird nicht unterstützt.");
    return { sections, tempo, beats, name };
  }
  function readCasm(d, from) {
    const out = /* @__PURE__ */ new Map();
    const r = new Reader(d, from);
    while (r.p + 8 <= d.length) {
      const id = r.text(4), n = r.u32(), end = r.p + n;
      if (id !== "CASM") {
        r.p = end;
        continue;
      }
      while (r.p + 8 <= end) {
        const seg = r.text(4), sn = r.u32(), segEnd = r.p + sn;
        if (seg === "CSEG") {
          let names = [];
          while (r.p + 8 <= segEnd) {
            const id2 = r.text(4), m = r.u32(), at = r.p;
            if (id2 === "Sdec") names = r.text(m).split(",").map((x) => x.replace(/\0/g, "").trim().toLowerCase());
            else if (id2 === "Ctab" || id2 === "Ctb2") {
              const c = channel(d.subarray(at, at + m), id2 === "Ctb2");
              for (const s of names) out.set(s, [...out.get(s) ?? [], c]);
            }
            r.p = at + m;
          }
        }
        r.p = segEnd;
      }
      break;
    }
    return out;
  }
  function channel(b, sff2) {
    if (b.length < (sff2 ? 40 : 26)) throw new Error("Der Regelblock (CASM) der Datei ist beschädigt.");
    const roots = /* @__PURE__ */ new Set();
    for (let n = 0; n < 12; n++) if ((n < 8 ? b[12] >> n : b[11] >> n - 8) & 1) roots.add(n);
    const chords = /* @__PURE__ */ new Set();
    TYPES.forEach((qs, n) => {
      if (b[17 - (n >> 3)] >> (n & 7) & 1) qs.forEach((q) => chords.add(q));
    });
    const zone = (o) => {
      const ntt = b[o + 1] & 127;
      let table;
      if (sff2) table = b[o + 1] & 128 ? "bass" : ["bypass", "melody", "chord", "melodicMinor", "melodicMinor", "harmonicMinor", "harmonicMinor", "melodicMinor", "melodicMinor", "melodicMinor", "melodicMinor"][ntt] ?? "melody";
      else table = ["bypass", "melody", "chord", "bass", "melodicMinor", "harmonicMinor"][ntt] ?? "melody";
      if (b[o] === 2) table = "chord";
      return { rule: { root: b[18] % 12, quality: sourceQuality(b[19]), move: b[o] === 0 ? "root" : "near", table, high: b[o + 2] % 12, lo: b[o + 3], hi: Math.max(b[o + 4], b[o + 3] + 11), rtr: b[o + 5] } };
    };
    return {
      src: b[0] & 15,
      dest: b[9] & 15,
      roots,
      chords,
      zones: sff2 ? [zone(22), zone(28), zone(34)] : [zone(20)],
      low: sff2 ? b[20] : 0,
      high: sff2 ? b[21] : 127
    };
  }
  function defaults(ch) {
    const bass = ch === 10;
    const rule = { root: 0, quality: "maj7", move: ch === 14 || ch === 15 || bass ? "root" : "near", table: bass ? "bass" : ch >= 14 ? "melody" : "chord", high: 6, lo: 0, hi: 127 };
    return { src: ch, dest: ch, roots: /* @__PURE__ */ new Set(), chords: /* @__PURE__ */ new Set(), zones: [{ rule }], low: 0, high: 127 };
  }
  function section(raw, casm, barTicks, hold) {
    const bars = Math.max(1, Math.round((raw.end - raw.start) / barTicks));
    const tracks = [];
    const index = /* @__PURE__ */ new Map();
    const out = Array.from({ length: bars }, () => []);
    for (const ev of raw.notes) {
      const rules = casm.filter((c) => c.src === ev.ch);
      if (!rules.length) {
        if (ev.ch < 8) continue;
        rules.push(defaults(ev.ch));
      }
      for (const c of rules) {
        if (c.dest < 8) continue;
        const [group, channelNo] = DEST[c.dest - 8];
        const drums = group === "drums" || group === "perc";
        const z = c.zones.length === 1 ? 0 : ev.key < c.low ? 0 : ev.key <= c.high ? 1 : 2;
        const id = `${casm.indexOf(c)}/${ev.ch}/${z}`;
        if (!index.has(id)) {
          const s = raw.setup.get(ev.ch) ?? { msb: 0, program: 0, vol: 100, pan: 64, rev: 40, cho: 0 };
          index.set(id, tracks.length);
          tracks.push({
            group,
            channel: channelNo,
            bank: 0,
            program: s.program,
            pan: s.pan,
            vol: s.vol,
            reverb: s.rev,
            chorus: s.cho,
            rule: drums ? void 0 : c.zones[z].rule,
            roots: drums || !c.roots.size || c.roots.size === 12 ? void 0 : c.roots,
            chords: drums || !c.chords.size ? void 0 : c.chords
          });
        }
        const t = ev.t - raw.start;
        const bar = Math.floor(t / barTicks);
        if (bar < bars) out[bar].push(t % barTicks, index.get(id), ev.key, ev.vel, ev.len);
      }
    }
    return { bars, rec: { tracks, bars: out }, hold };
  }

  // src/ui/store.ts
  var open = () => new Promise((ok, fail) => {
    const r = indexedDB.open("keyboardperfect", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("styles", { keyPath: "id" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
  async function loadOwnStyles() {
    try {
      const db = await open();
      return await new Promise((ok, fail) => {
        const r = db.transaction("styles").objectStore("styles").getAll();
        r.onsuccess = () => ok(r.result);
        r.onerror = () => fail(r.error);
      });
    } catch {
      return [];
    }
  }
  async function saveOwnStyle(id, file, data) {
    try {
      const db = await open();
      db.transaction("styles", "readwrite").objectStore("styles").put({ id, file, data });
    } catch {
    }
  }

  // src/ui/main.ts
  var read = (k, d) => {
    try {
      return JSON.parse(localStorage.getItem("kp." + k)) ?? d;
    } catch {
      return d;
    }
  };
  var write = (k, v) => {
    try {
      localStorage.setItem("kp." + k, JSON.stringify(v));
    } catch {
    }
  };
  var saved = read("settings", {});
  for (const h2 of ["right", "left"]) if (saved[h2]?.font) saved[h2] = DEFAULTS[h2];
  var settings = { ...DEFAULTS, ...saved, mix: { ...DEFAULTS.mix, ...saved.mix } };
  var master = read("master", 100);
  var latency = read("latency", "interactive");
  var inputId = read("input", "");
  var engine = null;
  var presets = [];
  var styles = STYLES.map((s) => ({ ...s, group: "Standard" }));
  var access = null;
  var midiError = "";
  var mapping = false;
  var splitArmed = false;
  var web = new AudioHost();
  var native = new NativeHost();
  var audio = true ? native : web;
  var audioConfig = { ...AUDIO_DEFAULT, ...read("audio", {}) };
  var controls = new Controls(read("bindings", DEFAULT_BINDINGS));
  var claims = () => Object.keys(controls.bindings).filter((id) => /^(cc|note|pc):/.test(id));
  var syncCapture = () => {
    if (true) native.capture(!!controls.learning || splitArmed);
  };
  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, k.startsWith("aria-") ? "true" : "");
      else if (v !== false && v != null) el.setAttribute(k, String(v));
    }
    el.append(...kids.filter((x) => x !== null));
    return el;
  }
  var app = document.getElementById("app");
  var text = (el, t) => {
    if (el.textContent !== t) el.textContent = t;
  };
  var set = (patch) => audio.set(patch);
  function trigger(t) {
    if (mapping) {
      controls.cancel();
      controls.learning = t;
      renderLearn();
      return;
    }
    if (!isFader(t)) audio.action(t);
  }
  var press = (t) => ({
    "data-target": t,
    onpointerdown: (e) => {
      if (e.button === 0) trigger(t);
    },
    onkeydown: (e) => {
      if (e.code === "Enter" || e.code === "Space") {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) trigger(t);
      }
    }
  });
  controls.onAction = (a) => audio.action(a);
  controls.onFader = (t, v) => setFader(t, v);
  controls.onLearned = () => {
    write("bindings", controls.bindings);
    if (true) native.claims(claims());
    renderLearn();
  };
  function setFader(t, v) {
    if (t === "master") {
      master = v;
      write("master", v);
      audio.master(masterGain());
    } else {
      const id = t.slice(4);
      settings = { ...settings, mix: { ...settings.mix, [id]: v } };
      set({ mix: { [id]: v } });
    }
    const f = faders.get(t);
    if (f) {
      f.input.value = String(v);
      text(f.out, String(v));
    }
  }
  var masterGain = () => (master / 100) ** 2;
  var MODES = [["mode1", "Ein Instrument"], ["mode2", "Zwei Hände"], ["mode3", "Begleitautomatik"]];
  var modeBtns = MODES.map(([a, label]) => h("button", press(a), label));
  var midiDot = h("span", { class: "dot" });
  var midiText = h("span", {}, "Kein Keyboard");
  var mapBtn = h("button", { onclick: () => toggleMapping() }, "Tasten zuordnen");
  var latencyBtn = h("button", { class: "chip", hidden: false, title: "Tonausgabe einstellen", onclick: () => openSettings() }, "Ton startet …");
  var header = h(
    "header",
    {},
    h("div", { class: "brand" }, "KeyboardPerfect"),
    h("div", { class: "modes" }, ...modeBtns),
    h("button", { class: "chip", title: "MIDI-Eingang wählen", onclick: () => openSettings() }, midiDot, midiText),
    latencyBtn,
    mapBtn,
    h("button", { onclick: () => openSettings() }, "Einstellungen")
  );
  var learnText = h("span");
  var learnClear = h("button", { onclick: () => {
    const t = controls.learning;
    if (t) {
      controls.clear(t);
      controls.cancel();
      renderLearn();
    }
  } }, "Zuordnung löschen");
  var learnBar = h("div", { class: "learnbar", role: "status", hidden: true }, learnText, h(
    "div",
    { class: "row" },
    learnClear,
    h("button", { onclick: () => {
      controls.bindings = { ...DEFAULT_BINDINGS };
      controls.cancel();
      controls.onLearned();
    } }, "Werkseinstellung"),
    h("button", { onclick: () => toggleMapping() }, "Fertig")
  ));
  var notice = h("div", { class: "notice", role: "alert", hidden: true });
  function toggleMapping() {
    mapping = !mapping;
    controls.cancel();
    renderLearn();
  }
  function renderLearn() {
    syncCapture();
    app.classList.toggle("learnmode", mapping);
    learnBar.hidden = !mapping;
    text(mapBtn, mapping ? "Zuordnen beenden" : "Tasten zuordnen");
    const t = controls.learning;
    learnClear.hidden = !t;
    text(learnText, t ? isFader(t) ? "Bewege jetzt den Regler oder das Schwellerpedal am Keyboard." : "Drücke jetzt kurz die Zusatztaste, das Pad, den Fußschalter oder eine PC-Taste." : "Tippe auf einen gestrichelten Button oder Regler, dem du eine Taste geben willst.");
    for (const el of document.querySelectorAll("[data-target]")) {
      const target = el.dataset.target;
      el.classList.toggle("armed", target === t);
      const src = el.querySelector(".src");
      if (src) text(src, controls.sourcesFor(target).map(sourceLabel).slice(0, 3).join(", "));
    }
  }
  function showNotice(msg) {
    notice.hidden = !msg;
    text(notice, msg);
  }
  function voicePanel(hand) {
    const right = hand === "right";
    const title = h("h2");
    const name = h("button", { class: "name", onclick: () => openPicker(hand) });
    const oct = h("output");
    const key = right ? "octaveRight" : "octaveLeft";
    const step = (d) => () => set({ [key]: Math.max(-3, Math.min(3, settings[key] + d)) });
    const extra = right ? h("div", { class: "row" }, "Stimmen", h("div", { class: "seg" }, ...[1, 2, 3, 4].map((n) => h("button", { "data-harm": n, title: n === 1 ? "Wie gespielt" : `Melodie mit ${n - 1} Harmoniestimme(n)`, onclick: () => set({ harmony: n }) }, String(n))))) : h("div", { class: "row" }, "Split", h("button", { class: "splitbtn", onclick: () => {
      splitArmed = !splitArmed;
      syncCapture();
      render();
    } }));
    const el = h(
      "section",
      { class: `panel voice ${right ? "r" : "l"}` },
      title,
      name,
      h(
        "div",
        { class: "row" },
        "Oktave",
        h("button", { class: "step", "aria-label": "Oktave tiefer", onclick: step(-1) }, "−"),
        oct,
        h("button", { class: "step", "aria-label": "Oktave höher", onclick: step(1) }, "+")
      ),
      extra
    );
    return { el, title, name, oct, extra };
  }
  var vRight = voicePanel("right");
  var vLeft = voicePanel("left");
  var styleSel = h("button", { class: "stylename", "aria-label": "Style wählen", onclick: () => openStyles() });
  var chordEl = h("strong", { "aria-live": "off" });
  var sectionEl = h("span");
  var beatsEl = h("div", { class: "beats" });
  var tempoOut = h("output");
  var accDisplay = h(
    "section",
    { class: "panel display" },
    h("div", { class: "stylepick" }, h("button", { "aria-label": "Voriger Style", ...press("stylePrev") }, "‹"), styleSel, h("button", { "aria-label": "Nächster Style", ...press("styleNext") }, "›")),
    h("div", { class: "chord" }, chordEl, h("div", {}, sectionEl, beatsEl)),
    h("div", { class: "row tempo" }, "Tempo", h("button", { class: "step", "aria-label": "Langsamer", ...press("tempoDown") }, "−"), tempoOut, h("button", { class: "step", "aria-label": "Schneller", ...press("tempoUp") }, "+"), h("button", press("tap"), "Tap"))
  );
  var soloName = h("div", { class: "big-name" });
  var soloDisplay = h("section", { class: "panel display" }, h("div", { class: "row" }, "Es klingt"), soloName, h("div", { class: "row" }));
  var ARR = [
    ["intro", "Intro", ""],
    ["varA", "A", ""],
    ["varB", "B", ""],
    ["varC", "C", ""],
    ["fill1", "Fill 1", ""],
    ["fill2", "Fill 2", ""],
    ["break", "Break", ""],
    ["outro", "Outro", "end"],
    ["sync", "Sync-Start", "sync"],
    ["startstop", "Start", "go"]
  ];
  var arrBtns = new Map(ARR.map(([a, label, cls]) => [a, h("button", { class: cls, ...press(a) }, h("span", {}, label), h("span", { class: "src" }))]));
  var arrEl = h("section", { class: "arr", "aria-label": "Begleitung steuern" }, ...arrBtns.values());
  var FADERS = [
    ["mix:right", "Rechts"],
    ["mix:left", "Links"],
    ["mix:drums", "Schlagzeug"],
    ["mix:perc", "Percussion"],
    ["mix:bass", "Bass"],
    ["mix:ch1", "Akkorde 1"],
    ["mix:ch2", "Akkorde 2"],
    ["mix:pad", "Fläche"],
    ["mix:phr", "Figur"],
    ["master", "Gesamt"]
  ];
  var faders = new Map(FADERS.map(([t, label]) => {
    const v = t === "master" ? master : settings.mix[t.slice(4)];
    const input = h("input", { type: "range", min: 0, max: 127, value: v, oninput: () => {
      if (!mapping) setFader(t, Number(input.value));
    } });
    const out = h("output", {}, String(v));
    const el = h("label", { "data-target": t, onpointerdown: (e) => {
      if (mapping) {
        e.preventDefault();
        trigger(t);
      }
    } }, h("span", {}, label, out), input, h("span", { class: "src" }));
    return [t, { el, input, out }];
  }));
  var mixEl = h("section", { class: "panel mix", "aria-label": "Lautstärken" }, ...[...faders.values()].map((f) => f.el));
  var LOW = 36;
  var HIGH = 96;
  var isBlack = (n) => [1, 3, 6, 8, 10].includes(n % 12);
  var zoneL = h("div", { class: "l" });
  var zoneR = h("div", { class: "r" });
  var kb = h("div", { class: "kb", "aria-label": "Bildschirmklaviatur" });
  var keyEls = /* @__PURE__ */ new Map();
  var whites = Array.from({ length: HIGH - LOW + 1 }, (_, i) => LOW + i).filter((n) => !isBlack(n));
  var W = 100 / whites.length;
  var keyLeft = (n) => {
    const w = whites.filter((x) => x < n).length * W;
    return isBlack(n) ? w - W * 0.3 : w;
  };
  for (let n = LOW; n <= HIGH; n++) {
    const el = h(
      "div",
      { class: isBlack(n) ? "b" : "w", "data-key": n, style: `left:${keyLeft(n)}%;width:${isBlack(n) ? W * 0.6 : W}%` },
      n % 12 === 0 ? h("span", {}, `C${n / 12 - 1}`) : null
    );
    keyEls.set(n, el);
    kb.append(el);
  }
  var pointers = /* @__PURE__ */ new Map();
  var keyAt = (e) => Number(document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-key]")?.dataset.key) || 0;
  kb.addEventListener("pointerdown", (e) => {
    kb.setPointerCapture(e.pointerId);
    slide(e);
  });
  kb.addEventListener("pointermove", (e) => {
    if (pointers.has(e.pointerId)) slide(e, true);
  });
  function slide(e, moving = false) {
    const k = keyAt(e), old = pointers.get(e.pointerId);
    if (k === old || moving && !k) return;
    if (old) onMidi([128, old, 0]);
    pointers.set(e.pointerId, k);
    if (k) onMidi([144, k, 92]);
  }
  var lift = (e) => {
    const k = pointers.get(e.pointerId);
    if (k) onMidi([128, k, 0]);
    pointers.delete(e.pointerId);
  };
  kb.addEventListener("pointerup", lift);
  kb.addEventListener("pointercancel", lift);
  var midiLog = [];
  var logDrawn = true;
  var logEl = h("div", { class: "midilog" });
  var logLine = (l) => [l.time.toLocaleTimeString("de", { minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3 }), l.data[0] < 240 ? `Kanal ${(l.data[0] & 15) + 1}` : "", describe(l.data), l.target, hex(l.data)];
  function logMidi(d) {
    const src = sourceOf(d);
    const target = src && controls.bindings[src.id]?.target;
    midiLog.push({ time: /* @__PURE__ */ new Date(), data: d, target: target ? targetName(target) : "" });
    if (midiLog.length > 500) midiLog = midiLog.slice(-300);
    if (logDrawn && logEl.isConnected) {
      logDrawn = false;
      requestAnimationFrame(drawLog);
    }
  }
  function drawLog() {
    logDrawn = true;
    logEl.replaceChildren(...midiLog.length ? midiLog.slice(-100).reverse().map((l) => h("div", {}, ...logLine(l).map((c) => h("span", {}, c)))) : ["Noch keine Meldung. Drücke eine Taste oder bewege einen Regler am Keyboard. Kommt hier nichts an, sendet das Bedienelement kein MIDI."]);
  }
  var targetName = (t) => FADERS.find(([x]) => x === t)?.[1] ?? ARR.find(([x]) => x === t)?.[1] ?? MODES.find(([x]) => x === t)?.[1] ?? t;
  function openMonitor() {
    const copy = h("button", { onclick: async () => {
      await navigator.clipboard.writeText(midiLog.map((l) => logLine(l).join("	")).join("\n")).catch(() => {
      });
      text(copy, "Kopiert");
    } }, "Protokoll kopieren");
    drawLog();
    dialog.replaceChildren(dhead("MIDI-Monitor"), h("div", { class: "row" }, copy, h("button", { onclick: () => {
      midiLog = [];
      drawLog();
    } }, "Leeren"), "Neueste Meldung oben"), logEl);
    if (!dialog.open) dialog.showModal();
  }
  function onMidi(d, played = false) {
    const type = d[0] & 240;
    const noteOn = type === 144 && d[2] > 0;
    logMidi(d);
    if (splitArmed && noteOn && (d[0] & 15) !== 9) {
      splitArmed = false;
      syncCapture();
      set({ split: d[1] });
      render();
      return;
    }
    if (controls.midi(d)) return;
    if (type === 144 || type === 128) {
      if ((d[0] & 15) !== 9) {
        const el = keyEls.get(d[1]);
        el?.classList.toggle("down", noteOn);
        if (noteOn) {
          const l = settings.mode > 1 && d[1] < settings.split;
          el?.classList.toggle("l", l);
          el?.classList.toggle("r", !l);
        }
      }
    }
    if (!played) audio.midi(d);
  }
  var hitTimer = 0;
  function hit() {
    midiDot.classList.add("hit");
    clearTimeout(hitTimer);
    hitTimer = window.setTimeout(() => midiDot.classList.remove("hit"), 120);
  }
  function showInputs(names) {
    midiDot.classList.toggle("on", names.length > 0);
    text(midiText, midiError || (names.length ? names.join(", ") : "Kein Keyboard gefunden"));
  }
  function bindInputs() {
    if (!access) return;
    const all = [...access.inputs.values()];
    const names = [];
    for (const i of all) {
      const use = !inputId || i.id === inputId;
      if (use) {
        names.push(i.name ?? "MIDI-Gerät");
        i.onmidimessage = (e) => {
          if (!e.data || e.data[0] === 248 || e.data[0] === 254) return;
          hit();
          onMidi([...e.data]);
        };
        i.open().catch(() => showNotice(`„${i.name}“ lässt sich nicht öffnen. Meist hält ein anderes Musikprogramm das Keyboard belegt: dort schließen, dann das USB-Kabel neu stecken.`));
      } else i.onmidimessage = null;
    }
    showInputs(names);
  }
  native.onMidi = (d) => {
    hit();
    onMidi(d, true);
  };
  native.onInputs = (i) => {
    showInputs(i.used);
    showNotice(i.error);
  };
  native.onAudio = (r) => {
    audioConfig = r.config;
    write("audio", r.config);
    text(latencyBtn, `Ton ${String(r.info.latencyMs).replace(".", ",")} ms`);
    showNotice([r.info.note, r.info.bluetooth ? "Der Ton läuft über Bluetooth. Das verzögert hörbar, egal was hier eingestellt ist. Bitte Lautsprecher oder Klinke wählen." : ""].filter(Boolean).join(" "));
    if (audioBox.isConnected) drawAudio(r);
  };
  async function startMidi() {
    if (!navigator.requestMIDIAccess) midiError = "Browser ohne MIDI: Chrome oder Edge nutzen";
    else {
      try {
        access = await navigator.requestMIDIAccess({ sysex: true }).catch(() => navigator.requestMIDIAccess());
        access.onstatechange = () => bindInputs();
      } catch {
        midiError = "MIDI-Zugriff nicht erlaubt";
      }
    }
    if (access) bindInputs();
    else text(midiText, midiError);
  }
  addEventListener("keydown", (e) => {
    if (!engine || e.ctrlKey || e.altKey || e.metaKey || document.querySelector("dialog[open]")) return;
    const el = e.target;
    if (el.matches("select") || el.matches("input[type=range]") && e.code.startsWith("Arrow") && !controls.learning) return;
    if (el.matches("button") && (e.code === "Space" || e.code === "Enter") && !controls.learning) return;
    if (e.repeat && !e.code.startsWith("Arrow")) {
      e.preventDefault();
      return;
    }
    if (controls.key(e.code)) e.preventDefault();
  });
  addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b && e.detail > 0 && !b.closest("dialog")) b.blur();
  });
  var dialog = h("dialog", { onclick: (e) => {
    if (e.target === dialog) dialog.close();
  } });
  var dhead = (title) => h("div", { class: "dhead" }, h("h2", {}, title), h("button", { onclick: () => dialog.close() }, "Schließen"));
  var presetName = (v) => presets.find((p) => p.font === v.font && p.bank === v.bank && p.program === v.program)?.name ?? `Klang ${v.program + 1}`;
  function openPicker(hand) {
    let cat = Math.floor(settings[hand].program / 8);
    let font = settings[hand].font;
    const list = h("div", { class: "presets", style: `--c:var(--${hand})` });
    const cats = h("div", { class: "cats" });
    const hasOwn = presets.some((p) => p.font === 1);
    const draw = () => {
      cats.replaceChildren(
        ...hasOwn ? [h("button", { "aria-pressed": font === 1, onclick: () => {
          font = 1;
          draw();
        } }, "Eigener Klangsatz")] : [],
        ...CATEGORIES.map((c, i) => h("button", { "aria-pressed": font === 0 && i === cat, onclick: () => {
          font = 0;
          cat = i;
          draw();
        } }, c))
      );
      list.replaceChildren(...presets.filter((p) => p.font === font && p.bank < 120 && (font === 1 || p.program >> 3 === cat)).map((p) => {
        const cur = settings[hand];
        return h("button", {
          "aria-pressed": p.font === cur.font && p.bank === cur.bank && p.program === cur.program,
          onclick: () => {
            const v = { font: p.font, bank: p.bank, program: p.program };
            settings = { ...settings, [hand]: v };
            set({ [hand]: v });
            draw();
          }
        }, p.name);
      }));
    };
    draw();
    dialog.replaceChildren(dhead(settings.mode === 1 ? "Instrument" : hand === "right" ? "Instrument rechte Hand" : "Instrument linke Hand"), h("div", { class: "picker" }, cats, list));
    dialog.showModal();
  }
  function openStyles() {
    const groups = [...new Set(styles.map((s) => s.group))];
    let group = styles.find((s) => s.id === settings.styleId)?.group ?? groups[0];
    const cats = h("div", { class: "cats" });
    const list = h("div", { class: "presets", style: "--c:var(--go)" });
    const msg = h("small", { role: "status" }, "Dateien mit den Endungen .sty, .prs, .sst, .bcs, .pcs, .pst und .fps");
    const file = h("input", { type: "file", accept: ".sty,.prs,.sst,.bcs,.pcs,.pst,.fps", multiple: true, onchange: async () => {
      const ok = [], bad = [];
      for (const f of file.files ?? []) {
        try {
          const data = new Uint8Array(await f.arrayBuffer());
          const st = parseYamaha(data, f.name);
          styles = [...styles.filter((x) => x.id !== st.id), st];
          audio.style(st);
          settings = { ...settings, styleId: st.id };
          group = st.group;
          ok.push(st.name);
          await saveOwnStyle(st.id, f.name, data);
        } catch (e) {
          bad.push(`${f.name}: ${e.message}`);
        }
      }
      text(msg, [ok.length ? `Geladen: ${ok.join(", ")}.` : "", ...bad].filter(Boolean).join(" "));
      draw();
    } });
    const draw = () => {
      cats.replaceChildren(...[...new Set(styles.map((s) => s.group))].map((g) => h("button", { "aria-pressed": g === group, onclick: () => {
        group = g;
        draw();
      } }, g)));
      list.replaceChildren(...styles.filter((s) => s.group === group).map((s) => h("button", {
        "aria-pressed": s.id === settings.styleId,
        onclick: () => {
          settings = { ...settings, styleId: s.id };
          set({ styleId: s.id });
          draw();
        }
      }, s.name, h("span", { class: "meta" }, `${s.beats}er-Takt, Tempo ${s.tempo}`))));
    };
    draw();
    dialog.replaceChildren(dhead("Style"), h("div", { class: "picker" }, cats, list), h("label", { class: "import" }, "Eigene Yamaha-Styles laden", file, msg));
    dialog.showModal();
  }
  var audioBox = h("div");
  function drawAudio(r) {
    if (!r) {
      audioBox.replaceChildren("Ton startet …");
      return;
    }
    const c = r.config;
    const apply = (p) => native.audio({ ...c, ...p });
    const select = (label, val, opts, fn) => {
      const s = h("select", { "aria-label": label, onchange: () => fn(s.value) }, ...opts.map(([v, l]) => h("option", { value: v, selected: v === val }, l)));
      return s;
    };
    const driver = select(
      "Ausgabeart",
      c.driver,
      [["exclusive", "Exklusiv (schnellste, nur dieses Programm hat Ton)"], ["shared", "Gemeinsam mit anderen Programmen"], ...r.asio.length ? [["asio", "ASIO-Treiber"]] : []],
      (v) => apply({ driver: v, device: v === "asio" ? r.asio[0] : c.driver === "asio" ? "" : c.device })
    );
    const device = select("Ausgabegerät", c.device, c.driver === "asio" ? r.asio.map((n) => [n, n]) : [["", "Standardgerät von Windows"], ...r.devices.map((d) => [d.id, d.name + (d.bluetooth ? " (Bluetooth, zu langsam)" : "")])], (v) => apply({ device: v }));
    const buffer = select("Puffer", c.auto && !c.bufferMs ? "0" : String(c.bufferMs), [.../* @__PURE__ */ new Set([0, 3, 5, 10, 20, c.bufferMs])].sort((a, b) => a - b).map((v) => [String(v), v ? `${v} ms Puffer` : "Kleinster Puffer, der ohne Knacken läuft"]), (v) => apply({ bufferMs: Number(v), auto: v === "0" }));
    audioBox.replaceChildren(
      driver,
      device,
      buffer,
      h("small", {}, `${r.info.deviceName}: Puffer ${(1e3 * r.info.bufferFrames / r.info.sampleRate).toFixed(1).replace(".", ",")} ms, vom Tastendruck bis zum Wandler rechnerisch bis zu ${String(r.info.latencyMs).replace(".", ",")} ms. Aussetzer seit dem Start der Ausgabe: ${r.dropouts}.`)
    );
  }
  var measured = [];
  var measureRunning = false;
  var DRIVER = { exclusive: "Exklusiv", shared: "Gemeinsam", asio: "ASIO", silent: "Test" };
  function openMeasure() {
    const de = (n) => String(n).replace(".", ",");
    const status = h("p", { class: "measure", role: "status" }, "Lege das Notebook neben das Keyboard, Mikrofon möglichst nah an den Tasten. Lautstärke etwa halb, im Raum ruhig.");
    const list = h("div", { class: "midilog short" });
    const draw = () => list.replaceChildren(...measured.map((r) => h("p", {}, r.used < 4 ? `${DRIVER[r.driver] ?? r.driver}, ${r.deviceName}: nur ${r.used} von ${r.of} Anschlägen auswertbar. Gehört hat „${r.microphone}“. Bitte kräftiger anschlagen und näher an dieses Mikrofon.` : `${DRIVER[r.driver] ?? r.driver}, ${r.deviceName}: vom Tastenanschlag bis zum Ton ${de(r.totalMs)} ms (${de(r.minMs)} bis ${de(r.maxMs)}, ${r.used} von ${r.of} Anschlägen). ${r.split ? `Davon Keyboard bis Programm ${de(r.keyboardMs)} ms, Programm bis Ton ${de(r.outputMs)} ms. Mikrofonverzögerung ${de(r.microphoneMs)} ms herausgerechnet, in Windows gewartet ${de(r.windowsMs)} ms.` : "Die Notebook-Taste war nicht deutlich genug zu hören, deshalb keine Teilzeiten."}`)));
    const go = h("button", { onclick: () => {
      if (measureRunning) native.measureStop();
      else {
        measureRunning = true;
        text(go, "Abbrechen");
        native.measure();
      }
    } }, "Messung starten");
    native.onMeasure = (m) => {
      if (m.phase === "hit") text(status, m.step ? `Schritt 2 von 2: Schlage jetzt eine Taste am Keyboard kräftig an, halte sie etwa eine Sekunde und lass los. ${m.hits} von ${m.of}` : `Schritt 1 von 2: Schlage die Taste A am Notebook kräftig an, halte sie etwa eine Sekunde und lass los. ${m.hits} von ${m.of}`);
      else if (m.phase === "result") {
        measured.push(m.result);
        draw();
      } else if (m.phase === "failed") list.append(h("p", {}, `Durchgang nicht möglich: ${m.text}`));
      else {
        measureRunning = false;
        text(go, "Noch einmal messen");
        text(status, "Fertig. Für einen Vergleich etwas ändern, zum Beispiel die USB-Buchse, und noch einmal messen.");
      }
    };
    draw();
    dialog.replaceChildren(
      dhead("Verzögerung messen"),
      status,
      h("div", { class: "row" }, go),
      h("small", {}, "Während der Messung hört das Mikrofon mit. Die Aufnahme bleibt im Arbeitsspeicher und wird danach verworfen, nur die Zahlen werden notiert. Statt des Instruments hörst du kurze Klicks."),
      list
    );
    if (!dialog.open) dialog.showModal();
  }
  dialog.addEventListener("close", () => {
    if (measureRunning) native.measureStop();
  });
  function openSettings() {
    const check = (key) => {
      const c = h("input", { type: "checkbox", checked: settings[key], "aria-label": key, onchange: () => set({ [key]: c.checked }) });
      return c;
    };
    const pick = (val, opts, fn) => {
      const s = h("select", { onchange: () => fn(s.value) }, ...opts.map(([v, l]) => h("option", { value: v, selected: v === val }, l)));
      return s;
    };
    const transpose = h("output", {}, String(settings.transpose));
    const tr = (d) => () => {
      const v = Math.max(-12, Math.min(12, Number(transpose.textContent) + d));
      text(transpose, String(v));
      set({ transpose: v });
    };
    const fontMsg = h("small", {}, `Für andere Instrumente eine ${true ? ".sf2-Datei" : ".sf2- oder .sf3-Datei"} laden. Sie bleibt bis zum Schließen aktiv.`);
    const file = h("input", { type: "file", accept: true ? ".sf2" : ".sf2,.sf3", onchange: () => loadOwnFont(file.files?.[0], fontMsg) });
    const row = (label, ...ctl) => [h("div", {}, label), h("div", {}, ...ctl)];
    drawAudio(native.report);
    dialog.replaceChildren(dhead("Einstellungen"), h(
      "div",
      { class: "opts" },
      ...row("MIDI-Eingang", pick(inputId, [["", "Alle angeschlossenen Geräte"], ...true ? native.inputs.all.map((n) => [n, n]) : [...access?.inputs.values() ?? []].map((i) => [i.id, i.name ?? i.id])], (v) => {
        inputId = v;
        write("input", v);
        if (true) native.input(v);
        else bindInputs();
      }), h("small", {}, midiError)),
      ...row("Was sendet mein Keyboard?", h("button", { onclick: () => openMonitor() }, "MIDI-Monitor öffnen")),
      ...row("Transponieren", h("div", { class: "row" }, h("button", { class: "step", "aria-label": "Tiefer", onclick: tr(-1) }, "−"), transpose, h("button", { class: "step", "aria-label": "Höher", onclick: tr(1) }, "+"), "Halbtöne")),
      ...row(
        "Akkorde greifen",
        pick(settings.chordMode, [["multi", "Ein-Finger und gegriffen"], ["fingered", "Nur gegriffen (ab 3 Tönen)"]], (v) => set({ chordMode: v })),
        h("small", {}, "Ein-Finger: Grundton allein = Dur, dazu schwarze Taste direkt links = Moll, weiße Taste direkt links = Septakkord, beide = Mollseptakkord.")
      ),
      ...row("Bass folgt tiefstem Griffton", check("slashBass")),
      ...row("Fill-in beim Wechsel A, B, C", check("autoFill")),
      ...row("Linke Hand zur Begleitung hören", check("leftAudible")),
      ...row("Eigener Klangsatz", file, fontMsg),
      ...true ? [...row("Tonausgabe", audioBox), ...row("Verzögerung", h("button", { onclick: () => openMeasure() }, "Mit Keyboard und Mikrofon messen"))] : row(
        "Audio-Puffer",
        pick(String(latency), [["0", "Kleinster (schnellste Reaktion)"], ["interactive", "Normal"], ["balanced", "Größer (falls es knackt)"]], (v) => {
          latency = v === "0" ? 0 : v;
          write("latency", latency);
        }),
        h("small", {}, `Ausgabeverzögerung jetzt etwa ${web.latencyMs} ms laut Browser. Eine Änderung gilt nach dem Neuladen der Seite.`)
      ),
      ...row("Hängende Töne", h("button", { onclick: () => audio.action("panic") }, "Alles stummschalten"))
    ));
    dialog.showModal();
  }
  async function loadOwnFont(f, msg) {
    if (!f) return;
    text(msg, `${f.name} wird geladen …`);
    try {
      const data = new Uint8Array(await f.arrayBuffer());
      const list = readPresets(data, 1);
      await audio.loadFont(1, data.buffer);
      presets = [...presets.filter((p) => p.font === 0), ...list];
      text(msg, `${f.name}: ${list.length} Klänge geladen. Du findest sie in der Instrumentenauswahl unter „Eigener Klangsatz“.`);
    } catch (e) {
      text(msg, `${f.name} konnte nicht geladen werden: ${e.message}`);
    }
  }
  var SECTION = { intro: "Intro", A: "Variation A", B: "Variation B", C: "Variation C", fill1: "Fill 1", fill2: "Fill 2", break: "Break", outro: "Outro" };
  function render() {
    const s = settings;
    const a = engine.arranger;
    modeBtns.forEach((b, i) => b.setAttribute("aria-pressed", String(s.mode === i + 1)));
    accDisplay.hidden = arrEl.hidden = s.mode !== 3;
    soloDisplay.hidden = s.mode === 3;
    vLeft.el.hidden = s.mode === 1;
    text(vRight.title, s.mode === 1 ? "Ganze Klaviatur" : s.mode === 2 ? "Rechte Hand" : "Rechte Hand: Melodie");
    text(vLeft.title, s.mode === 3 ? "Linke Hand: Akkorde" : "Linke Hand");
    text(vRight.name, presetName(s.right));
    text(vLeft.name, presetName(s.left));
    const sign = (n) => n > 0 ? "+" + n : String(n);
    text(vRight.oct, sign(s.octaveRight));
    text(vLeft.oct, sign(s.octaveLeft));
    vRight.extra.hidden = s.mode !== 3;
    vRight.extra.querySelectorAll("[data-harm]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.harm) === s.harmony)));
    text(vLeft.extra.querySelector(".splitbtn"), splitArmed ? "Jetzt Taste drücken …" : `ab ${noteName(s.split)}${Math.floor(s.split / 12) - 1}, ändern`);
    text(soloName, s.mode === 1 ? presetName(s.right) : `${presetName(s.left)} + ${presetName(s.right)}`);
    const style = styles.find((x) => x.id === s.styleId) ?? styles[0];
    text(styleSel, style.name);
    text(tempoOut, String(Math.round(s.tempo)));
    text(chordEl, engine.chord ?? "–");
    text(sectionEl, a.playing ? `${SECTION[a.section]}, Takt ${a.bar + 1} von ${a.bars}` : a.syncStart ? "Wartet auf Akkord links" : "Gestoppt");
    if (beatsEl.childElementCount !== style.beats) beatsEl.replaceChildren(...Array.from({ length: style.beats }, () => h("i")));
    [...beatsEl.children].forEach((el, i) => el.classList.toggle("on", a.playing && i === a.beat));
    const lit = (id, on2, queued = false) => {
      const b = arrBtns.get(id);
      b.dataset.on = String(on2);
      b.dataset.queued = String(queued && !on2);
    };
    lit("intro", a.section === "intro", a.queued === "intro");
    lit("outro", a.section === "outro", a.queued === "outro");
    for (const f of ["fill1", "fill2", "break"]) lit(f, a.section === f, a.queued === f);
    for (const v of ["A", "B", "C"]) lit(`var${v}`, a.section === v || !a.playing && a.variation === v, a.playing && a.variation === v);
    lit("sync", a.syncStart);
    lit("startstop", a.playing);
    text(arrBtns.get("startstop").firstElementChild, a.playing ? "Stopp" : "Start");
    for (const [t, f] of faders) {
      const id = t.slice(4);
      f.el.hidden = t !== "master" && (s.mode === 1 && id !== "right" || s.mode === 2 && id !== "right" && id !== "left");
      if (t !== "master") {
        const v = String(s.mix[id]);
        if (f.input.value !== v && document.activeElement !== f.input) f.input.value = v;
        text(f.out, v);
      }
    }
    mixEl.classList.toggle("few", s.mode !== 3);
    zoneL.hidden = s.mode === 1;
    const splitPos = s.split <= LOW ? 0 : s.split > HIGH ? 100 : keyLeft(s.split);
    zoneL.style.width = `${splitPos}%`;
    text(zoneL, s.mode === 3 ? "Akkorde" : presetName(s.left));
    text(zoneR, presetName(s.right));
  }
  audio.onState = (s) => {
    const first = !engine;
    engine = s;
    settings = s.settings;
    write("settings", settings);
    if (first) app.replaceChildren(header, learnBar, notice, h("div", { class: "top" }, vLeft.el, accDisplay, soloDisplay, vRight.el), arrEl, mixEl, h("div", { class: "kbwrap" }, h("div", { class: "zones" }, zoneL, zoneR), kb));
    render();
    if (first) renderLearn();
  };
  audio.onError = (m) => {
    if (engine) showNotice(m);
    else text(startMsg, m);
  };
  var startMsg = h("p", { role: "status" }, "Keyboard per USB anschließen und loslegen. Der Browser fragt danach einmal, ob er MIDI-Geräte nutzen darf.");
  var startBtn = h("button", { onclick: () => boot() }, "Starten");
  if (true) text(startMsg, "Klänge werden geladen.");
  app.append(h("main", { class: "start" }, h("h1", {}, "KeyboardPerfect"), startMsg, startBtn));
  document.body.append(dialog);
  async function boot() {
    startBtn.disabled = true;
    text(startBtn, "Klänge laden …");
    try {
      const mma = asset("styles.json").then((d) => JSON.parse(new TextDecoder().decode(d)).map(fromMma));
      const own = loadOwnStyles().then((l) => l.flatMap((x) => {
        try {
          return [parseYamaha(x.data, x.file)];
        } catch {
          return [];
        }
      }));
      if (true) {
        const extra = [...await mma, ...await own];
        styles = [...styles.filter((s) => s.group === "Standard"), ...extra];
        presets = JSON.parse(new TextDecoder().decode(await asset("presets.json")));
        await native.start({ settings, master: masterGain(), audio: audioConfig, input: inputId, claims: claims(), styles: await own });
        return;
      }
      await web.start(settings, masterGain(), latency, async () => {
        const extra = [...await mma, ...await own];
        styles = [...styles.filter((s) => s.group === "Standard"), ...extra];
        return extra;
      });
      const font = await asset("GeneralUser-GS.sf2");
      presets = readPresets(font, 0);
      await web.loadFont(0, font.buffer);
      void startMidi();
      navigator.wakeLock?.request("screen").catch(() => {
      });
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) navigator.wakeLock?.request("screen").catch(() => {
        });
      });
    } catch (e) {
      text(startMsg, `Start fehlgeschlagen: ${e.message}`);
      text(startBtn, "Nochmal versuchen");
      startBtn.disabled = false;
    }
  }
  if (true) void boot();
})();
