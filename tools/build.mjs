/**
 * Baut `dist/` (für Webserver) und mit `--single` zusätzlich `dist/KeyboardPerfect.html` als eine Datei.
 * `--native` erzeugt stattdessen die Oberfläche für das Windows-Programm in `native/App/ui`.
 */
import { build, context } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const native = args.includes('--native');
const dist = path.join(root, native ? 'native/App/ui' : 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist);

const opts = {
  absWorkingDir: root, bundle: true, minify: !args.includes('--serve'), target: 'chrome111', charset: 'utf8', outdir: dist,
  entryPoints: { app: 'src/ui/main.ts', style: 'src/ui/style.css', ...(native ? {} : { worklet: 'src/worklet.ts' }) },
  define: { NATIVE: String(native) }, logLevel: 'info',
};
const STATIC = native ? { 'GeneralUser-GS.sf2': 'public/GeneralUser-GS.sf2', 'styles.json': 'public/styles.json' } : { 'libfluidsynth.js': 'vendor/libfluidsynth.cjs', 'js-synthesizer.worklet.js': 'vendor/js-synthesizer.worklet.js', 'GeneralUser-GS.sf2': 'public/GeneralUser-GS.sf2', 'styles.json': 'public/styles.json' };
const html = fs.readFileSync(path.join(root, 'src/index.html'), 'utf8');
for (const [name, from] of Object.entries(STATIC)) fs.copyFileSync(path.join(root, from), path.join(dist, name));
fs.writeFileSync(path.join(dist, 'index.html'), html
  .replace('<!--STYLE-->', '<link rel="stylesheet" href="style.css">').replace('<!--ASSETS-->\n', '')
  .replace('<!--SCRIPT-->', '<script src="app.js"></script>'));

if (native) {
  const { readPresets } = await import('../src/ui/soundfont.ts');
  fs.writeFileSync(path.join(dist, 'presets.json'), JSON.stringify(readPresets(new Uint8Array(fs.readFileSync(path.join(dist, 'GeneralUser-GS.sf2'))), 0)));
  execFileSync(process.execPath, [path.join(root, 'tools/native/export-styles.ts'), path.join(dist, 'styles-native.json')]);
}

if (args.includes('--serve')) {
  const ctx = await context(opts);
  await ctx.watch();
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
  const port = Number(process.env.PORT ?? 5173);
  http.createServer((req, res) => {
    const name = path.basename(new URL(req.url, 'http://x').pathname) || 'index.html';
    const file = path.join(dist, name);
    if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(name)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  }).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
} else {
  await build(opts);
  if (args.includes('--single')) {
    const b64 = (f) => fs.readFileSync(path.join(dist, f)).toString('base64');
    const assets = ['libfluidsynth.js', 'js-synthesizer.worklet.js', 'worklet.js', 'styles.json', 'GeneralUser-GS.sf2']
      .map((f) => `<script type="text/plain" id="asset:${f}">${b64(f)}</script>`).join('\n');
    const js = fs.readFileSync(path.join(dist, 'app.js'), 'utf8').replaceAll('</script', '<\\/script');
    fs.writeFileSync(path.join(dist, 'KeyboardPerfect.html'), html
      .replace('<!--STYLE-->', () => `<style>${fs.readFileSync(path.join(dist, 'style.css'), 'utf8')}</style>`)
      .replace('<!--ASSETS-->', () => assets).replace('<!--SCRIPT-->', () => `<script>${js}</script>`));
  }
}
