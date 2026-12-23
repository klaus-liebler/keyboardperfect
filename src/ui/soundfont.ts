export interface Preset { font: number; bank: number; program: number; name: string }

/** Liest die Klangliste (Block "phdr") aus einer SF2/SF3-Datei. */
export function readPresets(data: Uint8Array, font: number): Preset[] {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const id = (o: number) => String.fromCharCode(data[o], data[o + 1], data[o + 2], data[o + 3]);
  if (id(0) !== 'RIFF' || id(8) !== 'sfbk') throw new Error('Das ist keine SoundFont-Datei (.sf2 oder .sf3).');
  for (let o = 12; o + 8 <= data.length;) {
    const size = v.getUint32(o + 4, true);
    if (id(o) === 'LIST' && id(o + 8) === 'pdta') {
      for (let p = o + 12; p < o + 8 + size;) {
        const n = v.getUint32(p + 4, true);
        if (id(p) === 'phdr') {
          const out: Preset[] = [];
          for (let q = p + 8; q + 38 < p + 8 + n; q += 38) {
            const raw = new TextDecoder('latin1').decode(data.subarray(q, q + 20));
            out.push({ font, name: raw.split('\0')[0].trim(), program: v.getUint16(q + 20, true), bank: v.getUint16(q + 22, true) });
          }
          return out.sort((a, b) => a.program - b.program || a.bank - b.bank);
        }
        p += 8 + n + (n & 1);
      }
    }
    o += 8 + size + (size & 1);
  }
  throw new Error('In der Datei wurden keine Klänge gefunden.');
}

export const CATEGORIES = [
  'Klavier', 'Glocken & Mallets', 'Orgel & Akkordeon', 'Gitarre', 'Bass', 'Streicher solo', 'Streicher & Chor', 'Blech',
  'Saxofon & Rohrblatt', 'Flöten', 'Synth-Lead', 'Synth-Fläche', 'Synth-Effekt', 'Weltinstrumente', 'Perkussiv', 'Geräusche',
];
