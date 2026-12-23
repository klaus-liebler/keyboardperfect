/**
 * Import von Yamaha-Style-Dateien (.sty, .prs, .sst, .bcs, .pcs, .pst, .fps), Formate SFF1 und SFF2.
 * Aufbau: Standard-MIDI-Datei mit Sektionsmarken, danach der CASM-Block mit den Regeln je Kanal.
 * Quelle: P. Wierzba / M. P. Bedesem, "Style Files - Introduction and Details".
 */
import { complete } from './recorded.ts';
import type { Part, RecTrack, Section, SectionId, Style } from './style.ts';
import type { Rule, Table } from './transpose.ts';

/** Akkordtypen in der Reihenfolge der Yamaha-Nummern, übersetzt in unsere Akkordkürzel */
const TYPES: string[][] = [
  [''], ['6'], ['maj7'], [], ['add9'], ['maj9'], [], ['aug'],
  ['m'], ['m6'], ['m7'], ['m7b5'], ['madd9'], ['m9'], [], ['mMaj7'],
  [], ['dim'], ['dim7'], ['7'], ['7sus4'], ['7b5'], ['9'], [],
  [], ['7b9'], [], [], [], ['7#5'], [], ['5'], ['sus4'], ['sus2'],
];
/** Nächster Ersatz für Quellakkorde, die wir nicht eigens kennen */
const sourceQuality = (t: number) => TYPES[t]?.[0] ?? (t === 3 || t === 28 ? 'maj7' : t === 14 ? 'm7' : t === 16 ? 'mMaj7' : t >= 23 && t <= 27 ? '7' : t < 8 ? '' : 'maj7');

const DEST: Array<[Part, number]> = [['perc', 10], ['drums', 9], ['bass', 11], ['ch1', 12], ['ch2', 13], ['pad', 14], ['phr', 15], ['phr', 2]];

interface Zone { rule: Rule }
interface Chan { src: number; dest: number; roots: Set<number>; chords: Set<string>; zones: Zone[]; low: number; high: number }
interface Ev { t: number; ch: number; key: number; vel: number; len: number }
interface Raw { name: string; start: number; end: number; notes: Ev[]; setup: Map<number, ChanSetup> }
interface ChanSetup { msb: number; program: number; vol: number; pan: number; rev: number; cho: number }

class Reader {
  p: number;
  d: Uint8Array;
  constructor(d: Uint8Array, p = 0) { this.d = d; this.p = p; }
  u8() { if (this.p >= this.d.length) throw new Error('Die Datei endet unerwartet.'); return this.d[this.p++]; }
  u16() { return (this.u8() << 8) | this.u8(); }
  u32() { return this.u16() * 65536 + this.u16(); }
  text(n: number) { let s = ''; while (n-- > 0) s += String.fromCharCode(this.u8()); return s; }
  varlen() { let v = 0, b; do { b = this.u8(); v = (v << 7) | (b & 127); } while (b & 128); return v; }
}

export function parseYamaha(data: Uint8Array, fileName: string): Style {
  const r = new Reader(data);
  if (r.text(4) !== 'MThd') throw new Error('Das ist keine Yamaha-Style-Datei.');
  const headLen = r.u32();
  r.u16(); r.u16();
  const ppq = r.u16();
  r.p = 8 + headLen;
  if (r.text(4) !== 'MTrk') throw new Error('Die Style-Datei enthält keine Spur.');
  const len = r.u32();
  const trackEnd = r.p + len;
  const { sections, tempo, beats, name } = readTrack(data.subarray(r.p, trackEnd), 480 / ppq);
  const casm = readCasm(data, trackEnd);
  const byName = new Map(sections.map((s) => [s.name.toLowerCase(), s]));
  const find = (...n: string[]) => n.map((x) => byName.get(x.toLowerCase())).find((x) => x && x.notes.length);
  const wanted: Array<[SectionId, Raw | undefined]> = [
    ['A', find('Main A', 'Main B', 'Main C', 'Main D')], ['B', find('Main B', 'Main C')], ['C', find('Main D', 'Main C', 'Main B')],
    ['intro', find('Intro B', 'Intro A', 'Intro C', 'Intro D')], ['outro', find('Ending B', 'Ending A', 'Ending C', 'Ending D')],
    ['fill1', find('Fill In AA', 'Fill In BB', 'Fill In AB')], ['fill2', find('Fill In DD', 'Fill In CC', 'Fill In BB', 'Fill In AB')],
    ['break', find('Fill In BA')],
  ];
  if (!wanted[0][1]) throw new Error('In der Datei fehlt eine Hauptvariation (Main A bis D).');
  const sec: Partial<Record<SectionId, Section>> = {};
  for (const [id, raw] of wanted) if (raw) sec[id] = section(raw, casm.get(raw.name.toLowerCase()) ?? [], beats * 480, id === 'intro' || id === 'outro');
  const title = name || fileName.replace(/\.[^.]+$/, '');
  return complete({ id: `own-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name: title, group: 'Eigene Styles', tempo, beats }, sec, 'straight');
}

function readTrack(d: Uint8Array, scale: number) {
  const r = new Reader(d);
  const sections: Raw[] = [];
  const setup = new Map<number, ChanSetup>();
  const get = (ch: number) => setup.get(ch) ?? { msb: 0, program: 0, vol: 100, pan: 64, rev: 40, cho: 0 };
  const open = new Map<number, Ev[]>();
  let t = 0, status = 0, tempo = 100, beats = 4, name = '', cur: Raw | null = null;
  while (r.p < d.length) {
    t += r.varlen();
    const now = Math.round(t * scale);
    let b = r.u8();
    if (b === 0xff) {
      const type = r.u8(), n = r.varlen(), at = r.p;
      if (type === 0x51 && !sections.length) tempo = Math.round(60e6 / ((d[at] << 16) | (d[at + 1] << 8) | d[at + 2]));
      else if (type === 0x58 && !sections.length) beats = d[at + 1] === 3 && d[at] % 3 === 0 && d[at] > 3 ? d[at] / 2 : d[at] * (4 / 2 ** d[at + 1]);
      else if (type === 0x03 && !name) name = r.text(n).replace(/\0/g, '').trim();
      else if (type === 0x06) {
        const label = r.text(n).trim();
        if (cur) cur.end = now;
        cur = null;
        if (/^(Main|Intro|Ending|Fill In)\b/i.test(label)) { cur = { name: label, start: now, end: now, notes: [], setup: new Map(setup) }; sections.push(cur); }
      }
      r.p = at + n;
      continue;
    }
    if (b === 0xf0 || b === 0xf7) { r.p += r.varlen(); continue; }
    if (b & 0x80) { status = b; b = r.u8(); }
    const ch = status & 15, kind = status & 0xf0;
    const v = kind === 0xc0 || kind === 0xd0 ? 0 : r.u8();
    if (kind === 0x90 && v) {
      const ev = { t: now, ch, key: b, vel: v, len: 60 };
      const k = ch * 128 + b;
      open.set(k, [...(open.get(k) ?? []), ev]);
      cur?.notes.push(ev);
    } else if (kind === 0x80 || kind === 0x90) {
      const ev = open.get(ch * 128 + b)?.shift();
      if (ev) ev.len = Math.max(20, now - ev.t);
    } else if (kind === 0xb0 || kind === 0xc0) {
      const s = { ...get(ch) };
      if (kind === 0xc0) s.program = b;
      else if (b === 0) s.msb = v; else if (b === 7) s.vol = v; else if (b === 10) s.pan = v; else if (b === 91) s.rev = v; else if (b === 93) s.cho = v;
      setup.set(ch, s);
      // Einstellungen am Anfang der Sektion gelten für die ganze Sektion
      if (cur && (now - cur.start < 480 || !cur.setup.has(ch))) cur.setup.set(ch, s);
    }
  }
  if (cur) cur.end = Math.max(cur.end, Math.round(t * scale));
  if (!Number.isInteger(beats) || beats < 1) throw new Error('Diese Taktart wird nicht unterstützt.');
  return { sections, tempo, beats, name };
}

function readCasm(d: Uint8Array, from: number): Map<string, Chan[]> {
  const out = new Map<string, Chan[]>();
  const r = new Reader(d, from);
  while (r.p + 8 <= d.length) {
    const id = r.text(4), n = r.u32(), end = r.p + n;
    if (id !== 'CASM') { r.p = end; continue; }
    while (r.p + 8 <= end) {
      const seg = r.text(4), sn = r.u32(), segEnd = r.p + sn;
      if (seg === 'CSEG') {
        let names: string[] = [];
        while (r.p + 8 <= segEnd) {
          const id2 = r.text(4), m = r.u32(), at = r.p;
          if (id2 === 'Sdec') names = r.text(m).split(',').map((x) => x.replace(/\0/g, '').trim().toLowerCase());
          else if (id2 === 'Ctab' || id2 === 'Ctb2') {
            const c = channel(d.subarray(at, at + m), id2 === 'Ctb2');
            for (const s of names) out.set(s, [...(out.get(s) ?? []), c]);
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

function channel(b: Uint8Array, sff2: boolean): Chan {
  if (b.length < (sff2 ? 40 : 26)) throw new Error('Der Regelblock (CASM) der Datei ist beschädigt.');
  const roots = new Set<number>();
  for (let n = 0; n < 12; n++) if ((n < 8 ? b[12] >> n : b[11] >> (n - 8)) & 1) roots.add(n);
  const chords = new Set<string>();
  TYPES.forEach((qs, n) => { if ((b[17 - (n >> 3)] >> (n & 7)) & 1) qs.forEach((q) => chords.add(q)); });
  const zone = (o: number): Zone => {
    const ntt = b[o + 1] & 0x7f;
    let table: Table;
    if (sff2) table = b[o + 1] & 0x80 ? 'bass' : (['bypass', 'melody', 'chord', 'melodicMinor', 'melodicMinor', 'harmonicMinor', 'harmonicMinor', 'melodicMinor', 'melodicMinor', 'melodicMinor', 'melodicMinor'] as Table[])[ntt] ?? 'melody';
    else table = (['bypass', 'melody', 'chord', 'bass', 'melodicMinor', 'harmonicMinor'] as Table[])[ntt] ?? 'melody';
    if (b[o] === 2) table = 'chord'; // Gitarrenmodus: als Akkordspur annähern
    return { rule: { root: b[18] % 12, quality: sourceQuality(b[19]), move: b[o] === 0 ? 'root' : 'near', table, high: b[o + 2] % 12, lo: b[o + 3], hi: Math.max(b[o + 4], b[o + 3] + 11), rtr: b[o + 5] } };
  };
  return {
    src: b[0] & 15, dest: b[9] & 15, roots, chords,
    zones: sff2 ? [zone(22), zone(28), zone(34)] : [zone(20)],
    low: sff2 ? b[20] : 0, high: sff2 ? b[21] : 127,
  };
}

function defaults(ch: number): Chan {
  const bass = ch === 10;
  const rule: Rule = { root: 0, quality: 'maj7', move: ch === 14 || ch === 15 || bass ? 'root' : 'near', table: bass ? 'bass' : ch >= 14 ? 'melody' : 'chord', high: 6, lo: 0, hi: 127 };
  return { src: ch, dest: ch, roots: new Set(), chords: new Set(), zones: [{ rule }], low: 0, high: 127 };
}

function section(raw: Raw, casm: Chan[], barTicks: number, hold: boolean): Section {
  const bars = Math.max(1, Math.round((raw.end - raw.start) / barTicks));
  const tracks: RecTrack[] = [];
  const index = new Map<string, number>();
  const out: number[][] = Array.from({ length: bars }, () => []);
  for (const ev of raw.notes) {
    const rules = casm.filter((c) => c.src === ev.ch);
    if (!rules.length) { if (ev.ch < 8) continue; rules.push(defaults(ev.ch)); }
    for (const c of rules) {
      if (c.dest < 8) continue;
      const [group, channelNo] = DEST[c.dest - 8];
      const drums = group === 'drums' || group === 'perc';
      const z = c.zones.length === 1 ? 0 : ev.key < c.low ? 0 : ev.key <= c.high ? 1 : 2;
      const id = `${casm.indexOf(c)}/${ev.ch}/${z}`;
      if (!index.has(id)) {
        const s = raw.setup.get(ev.ch) ?? { msb: 0, program: 0, vol: 100, pan: 64, rev: 40, cho: 0 };
        index.set(id, tracks.length);
        tracks.push({
          group, channel: channelNo, bank: 0, program: s.program, pan: s.pan, vol: s.vol, reverb: s.rev, chorus: s.cho,
          rule: drums ? undefined : c.zones[z].rule,
          roots: drums || !c.roots.size || c.roots.size === 12 ? undefined : c.roots,
          chords: drums || !c.chords.size ? undefined : c.chords,
        });
      }
      const t = ev.t - raw.start;
      const bar = Math.floor(t / barTicks);
      if (bar < bars) out[bar].push(t % barTicks, index.get(id)!, ev.key, ev.vel, ev.len);
    }
  }
  return { bars, rec: { tracks, bars: out }, hold };
}
