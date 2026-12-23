import { AudioHost, asset } from './audio.ts';
import { AUDIO_DEFAULT, NativeHost, type AudioConfig, type AudioReport, type Driver, type KeyResult } from './native.ts';
import { Controls, DEFAULT_BINDINGS, describe, hex, isFader, sourceOf, sourceLabel, type Bindings, type Target } from './controls.ts';
import { CATEGORIES, readPresets, type Preset } from './soundfont.ts';
import { DEFAULTS, type Action, type EngineState, type MixId, type Settings, type Voice } from '../engine/engine.ts';
import { STYLES } from '../engine/styles.ts';
import { fromMma, type MmaStyle } from '../engine/recorded.ts';
import { parseYamaha } from '../engine/yamaha.ts';
import { loadOwnStyles, saveOwnStyle } from './store.ts';
import type { Style } from '../engine/style.ts';
import { noteName } from '../engine/chords.ts';

/** Vom Build gesetzt: true im Windows-Programm, false im Browser */
declare const NATIVE: boolean;

/* ---------- Gespeicherte Einstellungen ---------- */

const read = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem('kp.' + k)!) ?? d; } catch { return d; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem('kp.' + k, JSON.stringify(v)); } catch { /* Speicher gesperrt: läuft ohne Merken weiter */ } };

const saved = read<Partial<Settings>>('settings', {});
// Eigene Klangsätze werden nicht gespeichert: auf den mitgelieferten zurückfallen
for (const h of ['right', 'left'] as const) if (saved[h]?.font) saved[h] = DEFAULTS[h];

let settings: Settings = { ...DEFAULTS, ...saved, mix: { ...DEFAULTS.mix, ...saved.mix } };
let master = read('master', 100);
let latency = read<'interactive' | 'balanced' | 0>('latency', 'interactive');
let inputId = read<string>('input', '');
let engine: EngineState | null = null;
let presets: Preset[] = [];
let styles: Style[] = STYLES.map((s) => ({ ...s, group: 'Standard' }));
let access: MIDIAccess | null = null;
let midiError = '';
let mapping = false;
let splitArmed = false;
const web = new AudioHost();
const native = new NativeHost();
const audio = NATIVE ? native : web;
let audioConfig: AudioConfig = { ...AUDIO_DEFAULT, ...read<Partial<AudioConfig>>('audio', {}) };
const controls = new Controls(read<Bindings>('bindings', DEFAULT_BINDINGS));

const claims = () => Object.keys(controls.bindings).filter((id) => /^(cc|note|pc):/.test(id));
const syncCapture = () => { if (NATIVE) native.capture(!!controls.learning || splitArmed); };

/* ---------- Kleine DOM-Hilfe ---------- */

type Attrs = Record<string, any>;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Array<Node | string | null>): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, k.startsWith('aria-') ? 'true' : '');
    else if (v !== false && v != null) el.setAttribute(k, String(v));
  }
  el.append(...kids.filter((x): x is Node | string => x !== null));
  return el;
}
const app = document.getElementById('app')!;
const text = (el: Element, t: string) => { if (el.textContent !== t) el.textContent = t; };

/* ---------- Bedienung ---------- */

const set = (patch: object) => audio.set(patch);

/** Klick auf eine Funktion: ausführen oder im Zuordnen-Modus anlernen */
function trigger(t: Target) {
  if (mapping) { controls.cancel(); controls.learning = t; renderLearn(); return; }
  if (!isFader(t)) audio.action(t as Action);
}
/** Große Tasten reagieren schon beim Drücken, nicht erst beim Loslassen. */
const press = (t: Target): Attrs => ({
  'data-target': t,
  onpointerdown: (e: PointerEvent) => { if (e.button === 0) trigger(t); },
  onkeydown: (e: KeyboardEvent) => { if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) trigger(t); } },
});

controls.onAction = (a) => audio.action(a);
controls.onFader = (t, v) => setFader(t, v);
controls.onLearned = () => { write('bindings', controls.bindings); if (NATIVE) native.claims(claims()); renderLearn(); };

function setFader(t: Target, v: number) {
  if (t === 'master') { master = v; write('master', v); audio.master(masterGain()); }
  else { const id = t.slice(4) as MixId; settings = { ...settings, mix: { ...settings.mix, [id]: v } }; set({ mix: { [id]: v } }); }
  const f = faders.get(t);
  if (f) { f.input.value = String(v); text(f.out, String(v)); }
}
const masterGain = () => (master / 100) ** 2;

/* ---------- Kopfzeile ---------- */

const MODES: Array<[Action, string]> = [['mode1', 'Ein Instrument'], ['mode2', 'Zwei Hände'], ['mode3', 'Begleitautomatik']];
const modeBtns = MODES.map(([a, label]) => h('button', press(a), label));
const midiDot = h('span', { class: 'dot' });
const midiText = h('span', {}, 'Kein Keyboard');
const mapBtn = h('button', { onclick: () => toggleMapping() }, 'Tasten zuordnen');
const latencyBtn = h('button', { class: 'chip', hidden: !NATIVE, title: 'Tonausgabe einstellen', onclick: () => openSettings() }, 'Ton startet …');
const header = h('header', {},
  h('div', { class: 'brand' }, 'KeyboardPerfect'),
  h('div', { class: 'modes' }, ...modeBtns),
  h('button', { class: 'chip', title: 'MIDI-Eingang wählen', onclick: () => openSettings() }, midiDot, midiText),
  latencyBtn,
  mapBtn,
  h('button', { onclick: () => openSettings() }, 'Einstellungen'),
);

const learnText = h('span');
const learnClear = h('button', { onclick: () => { const t = controls.learning; if (t) { controls.clear(t); controls.cancel(); renderLearn(); } } }, 'Zuordnung löschen');
const learnBar = h('div', { class: 'learnbar', role: 'status', hidden: true }, learnText, h('div', { class: 'row' }, learnClear,
  h('button', { onclick: () => { controls.bindings = { ...DEFAULT_BINDINGS }; controls.cancel(); controls.onLearned(); } }, 'Werkseinstellung'),
  h('button', { onclick: () => toggleMapping() }, 'Fertig')));
const notice = h('div', { class: 'notice', role: 'alert', hidden: true });

function toggleMapping() { mapping = !mapping; controls.cancel(); renderLearn(); }

function renderLearn() {
  syncCapture();
  app.classList.toggle('learnmode', mapping);
  learnBar.hidden = !mapping;
  text(mapBtn, mapping ? 'Zuordnen beenden' : 'Tasten zuordnen');
  const t = controls.learning;
  learnClear.hidden = !t;
  text(learnText, t
    ? isFader(t) ? 'Bewege jetzt den Regler oder das Schwellerpedal am Keyboard.' : 'Drücke jetzt kurz die Zusatztaste, das Pad, den Fußschalter oder eine PC-Taste.'
    : 'Tippe auf einen gestrichelten Button oder Regler, dem du eine Taste geben willst.');
  for (const el of document.querySelectorAll<HTMLElement>('[data-target]')) {
    const target = el.dataset.target as Target;
    el.classList.toggle('armed', target === t);
    const src = el.querySelector('.src');
    if (src) text(src, controls.sourcesFor(target).map(sourceLabel).slice(0, 3).join(', '));
  }
}

function showNotice(msg: string) { notice.hidden = !msg; text(notice, msg); }

/* ---------- Stimmen ---------- */

function voicePanel(hand: 'right' | 'left') {
  const right = hand === 'right';
  const title = h('h2');
  const name = h('button', { class: 'name', onclick: () => openPicker(hand) });
  const oct = h('output');
  const key = right ? 'octaveRight' : 'octaveLeft';
  const step = (d: number) => () => set({ [key]: Math.max(-3, Math.min(3, settings[key] + d)) });
  const extra = right
    ? h('div', { class: 'row' }, 'Stimmen', h('div', { class: 'seg' }, ...[1, 2, 3, 4].map((n) => h('button', { 'data-harm': n, title: n === 1 ? 'Wie gespielt' : `Melodie mit ${n - 1} Harmoniestimme(n)`, onclick: () => set({ harmony: n }) }, String(n)))))
    : h('div', { class: 'row' }, 'Split', h('button', { class: 'splitbtn', onclick: () => { splitArmed = !splitArmed; syncCapture(); render(); } }));
  const el = h('section', { class: `panel voice ${right ? 'r' : 'l'}` }, title, name,
    h('div', { class: 'row' }, 'Oktave',
      h('button', { class: 'step', 'aria-label': 'Oktave tiefer', onclick: step(-1) }, '−'), oct,
      h('button', { class: 'step', 'aria-label': 'Oktave höher', onclick: step(1) }, '+')), extra);
  return { el, title, name, oct, extra };
}
const vRight = voicePanel('right');
const vLeft = voicePanel('left');

/* ---------- Anzeige ---------- */

const styleSel = h('button', { class: 'stylename', 'aria-label': 'Style wählen', onclick: () => openStyles() });
const chordEl = h('strong', { 'aria-live': 'off' });
const sectionEl = h('span');
const beatsEl = h('div', { class: 'beats' });
const tempoOut = h('output');
const accDisplay = h('section', { class: 'panel display' },
  h('div', { class: 'stylepick' }, h('button', { 'aria-label': 'Voriger Style', ...press('stylePrev') }, '‹'), styleSel, h('button', { 'aria-label': 'Nächster Style', ...press('styleNext') }, '›')),
  h('div', { class: 'chord' }, chordEl, h('div', {}, sectionEl, beatsEl)),
  h('div', { class: 'row tempo' }, 'Tempo', h('button', { class: 'step', 'aria-label': 'Langsamer', ...press('tempoDown') }, '−'), tempoOut, h('button', { class: 'step', 'aria-label': 'Schneller', ...press('tempoUp') }, '+'), h('button', press('tap'), 'Tap'), ));
const soloName = h('div', { class: 'big-name' });
const soloDisplay = h('section', { class: 'panel display' }, h('div', { class: 'row' }, 'Es klingt'), soloName, h('div', { class: 'row' }));

/* ---------- Begleittasten ---------- */

const ARR: Array<[Action, string, string]> = [
  ['intro', 'Intro', ''], ['varA', 'A', ''], ['varB', 'B', ''], ['varC', 'C', ''], ['fill1', 'Fill 1', ''], ['fill2', 'Fill 2', ''],
  ['break', 'Break', ''], ['outro', 'Outro', 'end'], ['sync', 'Sync-Start', 'sync'], ['startstop', 'Start', 'go'],
];
const arrBtns = new Map(ARR.map(([a, label, cls]) => [a, h('button', { class: cls, ...press(a) }, h('span', {}, label), h('span', { class: 'src' }))]));
const arrEl = h('section', { class: 'arr', 'aria-label': 'Begleitung steuern' }, ...arrBtns.values());

/* ---------- Mischpult ---------- */

const FADERS: Array<[Target, string]> = [
  ['mix:right', 'Rechts'], ['mix:left', 'Links'], ['mix:drums', 'Schlagzeug'], ['mix:perc', 'Percussion'], ['mix:bass', 'Bass'],
  ['mix:ch1', 'Akkorde 1'], ['mix:ch2', 'Akkorde 2'], ['mix:pad', 'Fläche'], ['mix:phr', 'Figur'], ['master', 'Gesamt'],
];
const faders = new Map(FADERS.map(([t, label]) => {
  const v = t === 'master' ? master : settings.mix[t.slice(4) as MixId];
  const input = h('input', { type: 'range', min: 0, max: 127, value: v, oninput: () => { if (!mapping) setFader(t, Number(input.value)); } });
  const out = h('output', {}, String(v));
  const el = h('label', { 'data-target': t, onpointerdown: (e: Event) => { if (mapping) { e.preventDefault(); trigger(t); } } }, h('span', {}, label, out), input, h('span', { class: 'src' }));
  return [t, { el, input, out }];
}));
const mixEl = h('section', { class: 'panel mix', 'aria-label': 'Lautstärken' }, ...[...faders.values()].map((f) => f.el));

/* ---------- Klaviatur ---------- */

const LOW = 36, HIGH = 96;
const isBlack = (n: number) => [1, 3, 6, 8, 10].includes(n % 12);
const zoneL = h('div', { class: 'l' });
const zoneR = h('div', { class: 'r' });
const kb = h('div', { class: 'kb', 'aria-label': 'Bildschirmklaviatur' });
const keyEls = new Map<number, HTMLElement>();
const whites = Array.from({ length: HIGH - LOW + 1 }, (_, i) => LOW + i).filter((n) => !isBlack(n));
const W = 100 / whites.length;
const keyLeft = (n: number) => { const w = whites.filter((x) => x < n).length * W; return isBlack(n) ? w - W * 0.3 : w; };
for (let n = LOW; n <= HIGH; n++) {
  const el = h('div', { class: isBlack(n) ? 'b' : 'w', 'data-key': n, style: `left:${keyLeft(n)}%;width:${isBlack(n) ? W * 0.6 : W}%` },
    n % 12 === 0 ? h('span', {}, `C${n / 12 - 1}`) : null);
  keyEls.set(n, el);
  kb.append(el);
}
const pointers = new Map<number, number>();
const keyAt = (e: PointerEvent) => Number((document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-key]') as HTMLElement | null)?.dataset.key) || 0;
kb.addEventListener('pointerdown', (e) => { kb.setPointerCapture(e.pointerId); slide(e); });
kb.addEventListener('pointermove', (e) => { if (pointers.has(e.pointerId)) slide(e, true); });
function slide(e: PointerEvent, moving = false) {
  const k = keyAt(e), old = pointers.get(e.pointerId);
  if (k === old || (moving && !k)) return;
  if (old) onMidi([0x80, old, 0]);
  pointers.set(e.pointerId, k);
  if (k) onMidi([0x90, k, 92]);
}
const lift = (e: PointerEvent) => { const k = pointers.get(e.pointerId); if (k) onMidi([0x80, k, 0]); pointers.delete(e.pointerId); };
kb.addEventListener('pointerup', lift);
kb.addEventListener('pointercancel', lift);

/* ---------- MIDI-Eingang ---------- */

/* MIDI-Monitor: zeigt, was jede Taste und jeder Regler wirklich sendet */
interface Logged { time: Date; data: number[]; target: string }
let midiLog: Logged[] = [];
let logDrawn = true;
const logEl = h('div', { class: 'midilog' });
const logLine = (l: Logged) => [l.time.toLocaleTimeString('de', { minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 }), l.data[0] < 0xf0 ? `Kanal ${(l.data[0] & 15) + 1}` : '', describe(l.data), l.target, hex(l.data)];
function logMidi(d: number[]) {
  const src = sourceOf(d);
  const target = src && controls.bindings[src.id]?.target;
  midiLog.push({ time: new Date(), data: d, target: target ? targetName(target) : '' });
  if (midiLog.length > 500) midiLog = midiLog.slice(-300);
  if (logDrawn && logEl.isConnected) { logDrawn = false; requestAnimationFrame(drawLog); }
}
function drawLog() {
  logDrawn = true;
  logEl.replaceChildren(...(midiLog.length ? midiLog.slice(-100).reverse().map((l) => h('div', {}, ...logLine(l).map((c) => h('span', {}, c)))) : ['Noch keine Meldung. Drücke eine Taste oder bewege einen Regler am Keyboard. Kommt hier nichts an, sendet das Bedienelement kein MIDI.']));
}
const targetName = (t: Target) => FADERS.find(([x]) => x === t)?.[1] ?? ARR.find(([x]) => x === t)?.[1] ?? MODES.find(([x]) => x === t)?.[1] ?? t;
function openMonitor() {
  const copy = h('button', { onclick: async () => { await navigator.clipboard.writeText(midiLog.map((l) => logLine(l).join('\t')).join('\n')).catch(() => {}); text(copy, 'Kopiert'); } }, 'Protokoll kopieren');
  drawLog();
  dialog.replaceChildren(dhead('MIDI-Monitor'), h('div', { class: 'row' }, copy, h('button', { onclick: () => { midiLog = []; drawLog(); } }, 'Leeren'), 'Neueste Meldung oben'), logEl);
  if (!dialog.open) dialog.showModal();
}

/** played: Das Windows-Programm hat die Meldung schon selbst gespielt. */
function onMidi(d: number[], played = false) {
  const type = d[0] & 0xf0;
  const noteOn = type === 0x90 && d[2] > 0;
  logMidi(d);
  if (splitArmed && noteOn && (d[0] & 15) !== 9) { splitArmed = false; syncCapture(); set({ split: d[1] }); render(); return; }
  if (controls.midi(d)) return;
  if (type === 0x90 || type === 0x80) {
    if ((d[0] & 15) !== 9) {
      const el = keyEls.get(d[1]);
      el?.classList.toggle('down', noteOn);
      if (noteOn) { const l = settings.mode > 1 && d[1] < settings.split; el?.classList.toggle('l', l); el?.classList.toggle('r', !l); }
    }
  }
  if (!played) audio.midi(d);
}

let hitTimer = 0;
function hit() {
  midiDot.classList.add('hit');
  clearTimeout(hitTimer);
  hitTimer = window.setTimeout(() => midiDot.classList.remove('hit'), 120);
}
function showInputs(names: string[]) {
  midiDot.classList.toggle('on', names.length > 0);
  text(midiText, midiError || (names.length ? names.join(', ') : 'Kein Keyboard gefunden'));
}
function bindInputs() {
  if (!access) return;
  const all = [...access.inputs.values()];
  const names: string[] = [];
  for (const i of all) {
    const use = !inputId || i.id === inputId;
    if (use) {
      names.push(i.name ?? 'MIDI-Gerät');
      i.onmidimessage = (e) => {
        if (!e.data || e.data[0] === 0xf8 || e.data[0] === 0xfe) return;
        hit();
        onMidi([...e.data]);
      };
      i.open().catch(() => showNotice(`„${i.name}“ lässt sich nicht öffnen. Meist hält ein anderes Musikprogramm das Keyboard belegt: dort schließen, dann das USB-Kabel neu stecken.`));
    } else i.onmidimessage = null;
  }
  showInputs(names);
}

native.onMidi = (d) => { hit(); onMidi(d, true); };
native.onInputs = (i) => { showInputs(i.used); showNotice(i.error); };
native.onAudio = (r) => {
  audioConfig = r.config;
  write('audio', r.config);
  text(latencyBtn, `Ton ${String(r.info.latencyMs).replace('.', ',')} ms`);
  showNotice([r.info.note, r.info.bluetooth ? 'Der Ton läuft über Bluetooth. Das verzögert hörbar, egal was hier eingestellt ist. Bitte Lautsprecher oder Klinke wählen.' : ''].filter(Boolean).join(' '));
  if (audioBox.isConnected) drawAudio(r);
};

async function startMidi() {
  if (!navigator.requestMIDIAccess) midiError = 'Browser ohne MIDI: Chrome oder Edge nutzen';
  else {
    try {
      // SysEx ist nötig, um MMC-Transporttasten zu empfangen; ohne Freigabe geht alles andere trotzdem
      access = await navigator.requestMIDIAccess({ sysex: true }).catch(() => navigator.requestMIDIAccess());
      access.onstatechange = () => bindInputs();
    } catch { midiError = 'MIDI-Zugriff nicht erlaubt'; }
  }
  if (access) bindInputs(); else text(midiText, midiError);
}

addEventListener('keydown', (e) => {
  if (!engine || e.ctrlKey || e.altKey || e.metaKey || document.querySelector('dialog[open]')) return;
  const el = e.target as HTMLElement;
  if (el.matches('select') || (el.matches('input[type=range]') && e.code.startsWith('Arrow') && !controls.learning)) return;
  if (el.matches('button') && (e.code === 'Space' || e.code === 'Enter') && !controls.learning) return;
  if (e.repeat && !e.code.startsWith('Arrow')) { e.preventDefault(); return; }
  if (controls.key(e.code)) e.preventDefault();
});
// Nach einem Mausklick soll die Leertaste wieder Start/Stopp sein, nicht den Button wiederholen
addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('button'); if (b && e.detail > 0 && !b.closest('dialog')) b.blur(); });

/* ---------- Dialoge ---------- */

const dialog = h('dialog', { onclick: (e: Event) => { if (e.target === dialog) dialog.close(); } });
const dhead = (title: string) => h('div', { class: 'dhead' }, h('h2', {}, title), h('button', { onclick: () => dialog.close() }, 'Schließen'));

const presetName = (v: Voice) => presets.find((p) => p.font === v.font && p.bank === v.bank && p.program === v.program)?.name ?? `Klang ${v.program + 1}`;

function openPicker(hand: 'right' | 'left') {
  let cat = Math.floor(settings[hand].program / 8);
  let font = settings[hand].font;
  const list = h('div', { class: 'presets', style: `--c:var(--${hand})` });
  const cats = h('div', { class: 'cats' });
  const hasOwn = presets.some((p) => p.font === 1);
  const draw = () => {
    cats.replaceChildren(
      ...(hasOwn ? [h('button', { 'aria-pressed': font === 1, onclick: () => { font = 1; draw(); } }, 'Eigener Klangsatz')] : []),
      ...CATEGORIES.map((c, i) => h('button', { 'aria-pressed': font === 0 && i === cat, onclick: () => { font = 0; cat = i; draw(); } }, c)));
    list.replaceChildren(...presets.filter((p) => p.font === font && p.bank < 120 && (font === 1 || p.program >> 3 === cat)).map((p) => {
      const cur = settings[hand];
      return h('button', {
        'aria-pressed': p.font === cur.font && p.bank === cur.bank && p.program === cur.program,
        onclick: () => { const v = { font: p.font, bank: p.bank, program: p.program }; settings = { ...settings, [hand]: v }; set({ [hand]: v }); draw(); },
      }, p.name);
    }));
  };
  draw();
  dialog.replaceChildren(dhead(settings.mode === 1 ? 'Instrument' : hand === 'right' ? 'Instrument rechte Hand' : 'Instrument linke Hand'), h('div', { class: 'picker' }, cats, list));
  dialog.showModal();
}

function openStyles() {
  const groups = [...new Set(styles.map((s) => s.group!))];
  let group = styles.find((s) => s.id === settings.styleId)?.group ?? groups[0];
  const cats = h('div', { class: 'cats' });
  const list = h('div', { class: 'presets', style: '--c:var(--go)' });
  const msg = h('small', { role: 'status' }, 'Dateien mit den Endungen .sty, .prs, .sst, .bcs, .pcs, .pst und .fps');
  const file = h('input', { type: 'file', accept: '.sty,.prs,.sst,.bcs,.pcs,.pst,.fps', multiple: true, onchange: async () => {
    const ok: string[] = [], bad: string[] = [];
    for (const f of file.files ?? []) {
      try {
        const data = new Uint8Array(await f.arrayBuffer());
        const st = parseYamaha(data, f.name);
        styles = [...styles.filter((x) => x.id !== st.id), st];
        audio.style(st);
        settings = { ...settings, styleId: st.id };
        group = st.group!;
        ok.push(st.name);
        await saveOwnStyle(st.id, f.name, data);
      } catch (e) { bad.push(`${f.name}: ${(e as Error).message}`); }
    }
    text(msg, [ok.length ? `Geladen: ${ok.join(', ')}.` : '', ...bad].filter(Boolean).join(' '));
    draw();
  } });
  const draw = () => {
    cats.replaceChildren(...[...new Set(styles.map((s) => s.group!))].map((g) => h('button', { 'aria-pressed': g === group, onclick: () => { group = g; draw(); } }, g)));
    list.replaceChildren(...styles.filter((s) => s.group === group).map((s) => h('button', {
      'aria-pressed': s.id === settings.styleId,
      onclick: () => { settings = { ...settings, styleId: s.id }; set({ styleId: s.id }); draw(); },
    }, s.name, h('span', { class: 'meta' }, `${s.beats}er-Takt, Tempo ${s.tempo}`))));
  };
  draw();
  dialog.replaceChildren(dhead('Style'), h('div', { class: 'picker' }, cats, list), h('label', { class: 'import' }, 'Eigene Yamaha-Styles laden', file, msg));
  dialog.showModal();
}

/** Tonausgabe des Windows-Programms */
const audioBox = h('div');
function drawAudio(r: AudioReport | null) {
  if (!r) { audioBox.replaceChildren('Ton startet …'); return; }
  const c = r.config;
  const apply = (p: Partial<AudioConfig>) => native.audio({ ...c, ...p });
  const select = (label: string, val: string, opts: Array<[string, string]>, fn: (v: string) => void) => {
    const s = h('select', { 'aria-label': label, onchange: () => fn(s.value) }, ...opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l)));
    return s;
  };
  const driver = select('Ausgabeart', c.driver, [['exclusive', 'Exklusiv (schnellste, nur dieses Programm hat Ton)'], ['shared', 'Gemeinsam mit anderen Programmen'], ...(r.asio.length ? [['asio', 'ASIO-Treiber']] as Array<[string, string]> : [])],
    (v) => apply({ driver: v as Driver, device: v === 'asio' ? r.asio[0] : c.driver === 'asio' ? '' : c.device }));
  const device = select('Ausgabegerät', c.device, c.driver === 'asio' ? r.asio.map((n) => [n, n]) : [['', 'Standardgerät von Windows'], ...r.devices.map((d): [string, string] => [d.id, d.name + (d.bluetooth ? ' (Bluetooth, zu langsam)' : '')])], (v) => apply({ device: v }));
  const buffer = select('Puffer', c.auto && !c.bufferMs ? '0' : String(c.bufferMs), [...new Set([0, 3, 5, 10, 20, c.bufferMs])].sort((a, b) => a - b).map((v) => [String(v), v ? `${v} ms Puffer` : 'Kleinster Puffer, der ohne Knacken läuft']), (v) => apply({ bufferMs: Number(v), auto: v === '0' }));
  audioBox.replaceChildren(driver, device, buffer,
    h('small', {}, `${r.info.deviceName}: Puffer ${(1000 * r.info.bufferFrames / r.info.sampleRate).toFixed(1).replace('.', ',')} ms, vom Tastendruck bis zum Wandler rechnerisch bis zu ${String(r.info.latencyMs).replace('.', ',')} ms. Aussetzer seit dem Start der Ausgabe: ${r.dropouts}.`));
}

/** Geführte Messung vom Tastenanschlag bis zum Ton */
const measured: KeyResult[] = [];
let measureRunning = false;
const DRIVER: Record<string, string> = { exclusive: 'Exklusiv', shared: 'Gemeinsam', asio: 'ASIO', silent: 'Test' };
function openMeasure() {
  const de = (n: number) => String(n).replace('.', ',');
  const status = h('p', { class: 'measure', role: 'status' }, 'Lege das Notebook neben das Keyboard, Mikrofon möglichst nah an den Tasten. Lautstärke etwa halb, im Raum ruhig.');
  const list = h('div', { class: 'midilog short' });
  const draw = () => list.replaceChildren(...measured.map((r) => h('p', {}, r.used < 4
    ? `${DRIVER[r.driver] ?? r.driver}, ${r.deviceName}: nur ${r.used} von ${r.of} Anschlägen auswertbar. Gehört hat „${r.microphone}“. Bitte kräftiger anschlagen und näher an dieses Mikrofon.`
    : `${DRIVER[r.driver] ?? r.driver}, ${r.deviceName}: vom Tastenanschlag bis zum Ton ${de(r.totalMs)} ms (${de(r.minMs)} bis ${de(r.maxMs)}, ${r.used} von ${r.of} Anschlägen). ${r.split ? `Davon Keyboard bis Programm ${de(r.keyboardMs)} ms, Programm bis Ton ${de(r.outputMs)} ms. Mikrofonverzögerung ${de(r.microphoneMs)} ms herausgerechnet, in Windows gewartet ${de(r.windowsMs)} ms.` : 'Die Notebook-Taste war nicht deutlich genug zu hören, deshalb keine Teilzeiten.'}`)));
  const go = h('button', { onclick: () => { if (measureRunning) native.measureStop(); else { measureRunning = true; text(go, 'Abbrechen'); native.measure(); } } }, 'Messung starten');
  native.onMeasure = (m) => {
    if (m.phase === 'hit') text(status, m.step ? `Schritt 2 von 2: Schlage jetzt eine Taste am Keyboard kräftig an, halte sie etwa eine Sekunde und lass los. ${m.hits} von ${m.of}` : `Schritt 1 von 2: Schlage die Taste A am Notebook kräftig an, halte sie etwa eine Sekunde und lass los. ${m.hits} von ${m.of}`);
    else if (m.phase === 'result') { measured.push(m.result); draw(); }
    else if (m.phase === 'failed') list.append(h('p', {}, `Durchgang nicht möglich: ${m.text}`));
    else { measureRunning = false; text(go, 'Noch einmal messen'); text(status, 'Fertig. Für einen Vergleich etwas ändern, zum Beispiel die USB-Buchse, und noch einmal messen.'); }
  };
  draw();
  dialog.replaceChildren(dhead('Verzögerung messen'), status, h('div', { class: 'row' }, go),
    h('small', {}, 'Während der Messung hört das Mikrofon mit. Die Aufnahme bleibt im Arbeitsspeicher und wird danach verworfen, nur die Zahlen werden notiert. Statt des Instruments hörst du kurze Klicks.'), list);
  if (!dialog.open) dialog.showModal();
}
dialog.addEventListener('close', () => { if (measureRunning) native.measureStop(); });

function openSettings() {
  const check = (key: 'slashBass' | 'autoFill' | 'leftAudible') => { const c = h('input', { type: 'checkbox', checked: settings[key], 'aria-label': key, onchange: () => set({ [key]: c.checked }) }); return c; };
  const pick = (val: string, opts: Array<[string, string]>, fn: (v: string) => void) => {
    const s = h('select', { onchange: () => fn(s.value) }, ...opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l)));
    return s;
  };
  const transpose = h('output', {}, String(settings.transpose));
  const tr = (d: number) => () => { const v = Math.max(-12, Math.min(12, Number(transpose.textContent) + d)); text(transpose, String(v)); set({ transpose: v }); };
  const fontMsg = h('small', {}, `Für andere Instrumente eine ${NATIVE ? '.sf2-Datei' : '.sf2- oder .sf3-Datei'} laden. Sie bleibt bis zum Schließen aktiv.`);
  const file = h('input', { type: 'file', accept: NATIVE ? '.sf2' : '.sf2,.sf3', onchange: () => loadOwnFont(file.files?.[0], fontMsg) });
  const row = (label: string, ...ctl: Node[]) => [h('div', {}, label), h('div', {}, ...ctl)];
  drawAudio(native.report);
  dialog.replaceChildren(dhead('Einstellungen'), h('div', { class: 'opts' },
    ...row('MIDI-Eingang', pick(inputId, [['', 'Alle angeschlossenen Geräte'], ...(NATIVE ? native.inputs.all.map((n): [string, string] => [n, n]) : [...(access?.inputs.values() ?? [])].map((i): [string, string] => [i.id, i.name ?? i.id]))], (v) => { inputId = v; write('input', v); if (NATIVE) native.input(v); else bindInputs(); }), h('small', {}, midiError)),
    ...row('Was sendet mein Keyboard?', h('button', { onclick: () => openMonitor() }, 'MIDI-Monitor öffnen')),
    ...row('Transponieren', h('div', { class: 'row' }, h('button', { class: 'step', 'aria-label': 'Tiefer', onclick: tr(-1) }, '−'), transpose, h('button', { class: 'step', 'aria-label': 'Höher', onclick: tr(1) }, '+'), 'Halbtöne')),
    ...row('Akkorde greifen', pick(settings.chordMode, [['multi', 'Ein-Finger und gegriffen'], ['fingered', 'Nur gegriffen (ab 3 Tönen)']], (v) => set({ chordMode: v })),
      h('small', {}, 'Ein-Finger: Grundton allein = Dur, dazu schwarze Taste direkt links = Moll, weiße Taste direkt links = Septakkord, beide = Mollseptakkord.')),
    ...row('Bass folgt tiefstem Griffton', check('slashBass')),
    ...row('Fill-in beim Wechsel A, B, C', check('autoFill')),
    ...row('Linke Hand zur Begleitung hören', check('leftAudible')),
    ...row('Eigener Klangsatz', file, fontMsg),
    ...(NATIVE ? [...row('Tonausgabe', audioBox), ...row('Verzögerung', h('button', { onclick: () => openMeasure() }, 'Mit Keyboard und Mikrofon messen'))] : row('Audio-Puffer', pick(String(latency), [['0', 'Kleinster (schnellste Reaktion)'], ['interactive', 'Normal'], ['balanced', 'Größer (falls es knackt)']], (v) => { latency = v === '0' ? 0 : (v as 'interactive'); write('latency', latency); }),
      h('small', {}, `Ausgabeverzögerung jetzt etwa ${web.latencyMs} ms laut Browser. Eine Änderung gilt nach dem Neuladen der Seite.`))),
    ...row('Hängende Töne', h('button', { onclick: () => audio.action('panic') }, 'Alles stummschalten'))));
  dialog.showModal();
}

async function loadOwnFont(f: File | undefined, msg: HTMLElement) {
  if (!f) return;
  text(msg, `${f.name} wird geladen …`);
  try {
    const data = new Uint8Array(await f.arrayBuffer());
    const list = readPresets(data, 1);
    await audio.loadFont(1, data.buffer);
    presets = [...presets.filter((p) => p.font === 0), ...list];
    text(msg, `${f.name}: ${list.length} Klänge geladen. Du findest sie in der Instrumentenauswahl unter „Eigener Klangsatz“.`);
  } catch (e) { text(msg, `${f.name} konnte nicht geladen werden: ${(e as Error).message}`); }
}

/* ---------- Darstellung ---------- */

const SECTION: Record<string, string> = { intro: 'Intro', A: 'Variation A', B: 'Variation B', C: 'Variation C', fill1: 'Fill 1', fill2: 'Fill 2', break: 'Break', outro: 'Outro' };

function render() {
  const s = settings;
  const a = engine!.arranger;
  modeBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(s.mode === i + 1)));
  accDisplay.hidden = arrEl.hidden = s.mode !== 3;
  soloDisplay.hidden = s.mode === 3;
  vLeft.el.hidden = s.mode === 1;
  text(vRight.title, s.mode === 1 ? 'Ganze Klaviatur' : s.mode === 2 ? 'Rechte Hand' : 'Rechte Hand: Melodie');
  text(vLeft.title, s.mode === 3 ? 'Linke Hand: Akkorde' : 'Linke Hand');
  text(vRight.name, presetName(s.right));
  text(vLeft.name, presetName(s.left));
  const sign = (n: number) => (n > 0 ? '+' + n : String(n));
  text(vRight.oct, sign(s.octaveRight));
  text(vLeft.oct, sign(s.octaveLeft));
  vRight.extra.hidden = s.mode !== 3;
  vRight.extra.querySelectorAll<HTMLElement>('[data-harm]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.harm) === s.harmony)));
  text(vLeft.extra.querySelector('.splitbtn')!, splitArmed ? 'Jetzt Taste drücken …' : `ab ${noteName(s.split)}${Math.floor(s.split / 12) - 1}, ändern`);
  text(soloName, s.mode === 1 ? presetName(s.right) : `${presetName(s.left)} + ${presetName(s.right)}`);

  const style = styles.find((x) => x.id === s.styleId) ?? styles[0];
  text(styleSel, style.name);
  text(tempoOut, String(Math.round(s.tempo)));
  text(chordEl, engine!.chord ?? '–');
  text(sectionEl, a.playing ? `${SECTION[a.section!]}, Takt ${a.bar + 1} von ${a.bars}` : a.syncStart ? 'Wartet auf Akkord links' : 'Gestoppt');
  if (beatsEl.childElementCount !== style.beats) beatsEl.replaceChildren(...Array.from({ length: style.beats }, () => h('i')));
  [...beatsEl.children].forEach((el, i) => el.classList.toggle('on', a.playing && i === a.beat));

  const lit = (id: Action, on: boolean, queued = false) => { const b = arrBtns.get(id)!; b.dataset.on = String(on); b.dataset.queued = String(queued && !on); };
  lit('intro', a.section === 'intro', a.queued === 'intro');
  lit('outro', a.section === 'outro', a.queued === 'outro');
  for (const f of ['fill1', 'fill2', 'break'] as const) lit(f, a.section === f, a.queued === f);
  for (const v of ['A', 'B', 'C'] as const) lit(`var${v}`, a.section === v || (!a.playing && a.variation === v), a.playing && a.variation === v);
  lit('sync', a.syncStart);
  lit('startstop', a.playing);
  text(arrBtns.get('startstop')!.firstElementChild!, a.playing ? 'Stopp' : 'Start');

  for (const [t, f] of faders) {
    const id = t.slice(4);
    f.el.hidden = t !== 'master' && ((s.mode === 1 && id !== 'right') || (s.mode === 2 && id !== 'right' && id !== 'left'));
    if (t !== 'master') { const v = String(s.mix[id as MixId]); if (f.input.value !== v && document.activeElement !== f.input) f.input.value = v; text(f.out, v); }
  }
  mixEl.classList.toggle('few', s.mode !== 3);

  zoneL.hidden = s.mode === 1;
  const splitPos = s.split <= LOW ? 0 : s.split > HIGH ? 100 : keyLeft(s.split);
  zoneL.style.width = `${splitPos}%`;
  text(zoneL, s.mode === 3 ? 'Akkorde' : presetName(s.left));
  text(zoneR, presetName(s.right));
}

audio.onState = (s) => {
  const first = !engine;
  engine = s;
  settings = s.settings;
  write('settings', settings);
  if (first) app.replaceChildren(header, learnBar, notice, h('div', { class: 'top' }, vLeft.el, accDisplay, soloDisplay, vRight.el), arrEl, mixEl, h('div', { class: 'kbwrap' }, h('div', { class: 'zones' }, zoneL, zoneR), kb));
  render();
  if (first) renderLearn();
};

// Vor dem ersten Lebenszeichen der Engine gibt es noch keine Hinweiszeile
audio.onError = (m) => { if (engine) showNotice(m); else text(startMsg, m); };

/* ---------- Start ---------- */

const startMsg = h('p', { role: 'status' }, 'Keyboard per USB anschließen und loslegen. Der Browser fragt danach einmal, ob er MIDI-Geräte nutzen darf.');
const startBtn = h('button', { onclick: () => boot() }, 'Starten');
if (NATIVE) text(startMsg, 'Klänge werden geladen.');
app.append(h('main', { class: 'start' }, h('h1', {}, 'KeyboardPerfect'), startMsg, startBtn));
document.body.append(dialog);

async function boot() {
  startBtn.disabled = true;
  text(startBtn, 'Klänge laden …');
  try {
    // Der AudioContext muss direkt im Klick entstehen; die Styles kommen aus einer lokalen Datei und sind sofort da
    const mma = asset('styles.json').then((d) => (JSON.parse(new TextDecoder().decode(d)) as MmaStyle[]).map(fromMma));
    const own = loadOwnStyles().then((l) => l.flatMap((x) => { try { return [parseYamaha(x.data, x.file)]; } catch { return []; } }));
    if (NATIVE) {
      const extra = [...await mma, ...await own];
      styles = [...styles.filter((s) => s.group === 'Standard'), ...extra];
      presets = JSON.parse(new TextDecoder().decode(await asset('presets.json')));
      await native.start({ settings, master: masterGain(), audio: audioConfig, input: inputId, claims: claims(), styles: await own });
      return;
    }
    await web.start(settings, masterGain(), latency, async () => {
      const extra = [...await mma, ...await own];
      styles = [...styles.filter((s) => s.group === 'Standard'), ...extra];
      return extra;
    });
    const font = await asset('GeneralUser-GS.sf2');
    presets = readPresets(font, 0);
    await web.loadFont(0, font.buffer);
    void startMidi();
    navigator.wakeLock?.request('screen').catch(() => {});
    document.addEventListener('visibilitychange', () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); });
  } catch (e) {
    text(startMsg, `Start fehlgeschlagen: ${(e as Error).message}`);
    text(startBtn, 'Nochmal versuchen');
    startBtn.disabled = false;
  }
}

if (NATIVE) void boot();
