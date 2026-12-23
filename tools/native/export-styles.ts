/** Schreibt alle Styles im Format der .NET-Fassung: `node tools/native/export-styles.ts <Datei>` */
import fs from 'node:fs';
import { STYLES } from '../../src/engine/styles.ts';
import { fromMma } from '../../src/engine/recorded.ts';
import { toNative } from '../../src/engine/native.ts';

const mma = JSON.parse(fs.readFileSync(new URL('../../public/styles.json', import.meta.url), 'utf8')).map(fromMma);
fs.writeFileSync(process.argv[2], JSON.stringify([...STYLES, ...mma].map(toNative)));
