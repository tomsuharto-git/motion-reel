// Sound breakdown view: one HTML page that plays the film with every stem's level lane under it,
// in sync, so you can see (and solo) what the music, SFX and voice are doing at each moment.
//
//   node <skill>/scripts/soundview.mjs <film> [--format 9x16]
//
// Needs mix.mjs to have run (out/<film>/stems/ + levels.json) and a muxed final. Writes
// out/<film>/sound[_fmt].html plus out/<film>/stems/<stem>.m4a (small copies for the browser).
// Open the page in Chrome, Safari or Dia (it works from disk); it carries its own data.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = process.cwd();
const args = process.argv.slice(2);
const film = args[0];
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
if (!film || film.startsWith('--')) { console.error('usage: soundview.mjs <film> [--format f]'); process.exit(1); }
const OUT = path.join(ROOT, 'out', film), SD = path.join(OUT, 'stems');
const lvPath = path.join(SD, 'levels.json');
if (!fs.existsSync(lvPath)) { console.error(`${path.relative(ROOT, lvPath)} missing: run mix.mjs ${film} first`); process.exit(1); }
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, film, 'film.json'), 'utf8'));
const primary = (cfg.formats || ['16x9'])[0], fmt = opt('format', primary);
const video = fmt === primary ? 'final.mp4' : `final_${fmt}.mp4`;
if (!fs.existsSync(path.join(OUT, video))) { console.error(`out/${film}/${video} missing: render --video-only, then mix.mjs (it muxes)`); process.exit(1); }

const D = JSON.parse(fs.readFileSync(lvPath, 'utf8'));
for (const [k, L] of Object.entries(D.stems)) {
  const m4a = path.join(SD, `${k}.m4a`);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', path.join(SD, L.file), '-c:a', 'aac', '-b:a', '192k', m4a]);
  if (r.status !== 0) throw new Error(`could not encode ${k}: ${r.stderr}`);
  L.src = `stems/${k}.m4a`;
}
const wordsPath = path.join(ROOT, film, 'audio', 'vo_words.json');
if (fs.existsSync(wordsPath)) D.words = JSON.parse(fs.readFileSync(wordsPath, 'utf8')).words;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const html = fs.readFileSync(path.join(SKILL, 'assets', 'soundview', 'player.html'), 'utf8')
  .replaceAll('__TITLE__', esc(cfg.title || film)).replace('__VIDEO__', video)
  .replace('__DATA__', () => JSON.stringify(D).replace(/</g, '\\u003c'));
const out = path.join(OUT, `sound${fmt === primary ? '' : `_${fmt}`}.html`);
fs.writeFileSync(out, html);
console.log(`sound breakdown: ${Object.keys(D.stems).join(', ')} + mix -> ${path.relative(ROOT, out)}`);
