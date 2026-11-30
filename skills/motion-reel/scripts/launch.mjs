// Launch-beat templates: a draft shot list for a 15, 30 or 60 s launch film, laid onto the film's
// measured beat grid, with type sizes, background colour roles and the end-card build per beat.
//
//   node <skill>/scripts/launch.mjs --list
//   node <skill>/scripts/launch.mjs <film> [--template 15|30|60|auto] [--paper #hex --ink #hex --accent #hex] [--force]
//
// Needs <film>/beats.json (beats.py). Writes <film>/docs/shotlist.md (refuses to overwrite one
// without --force) and docs/keyframes.json (refcheck.mjs targets: timing and planned backgrounds).
// Colours default to assets/brand.json when there is one (lightest = paper, darkest = ink, the most
// saturated = accent); pass them to override. The draft has TODOs: it is a starting structure,
// not a finished plan, and still goes to the user for sign-off.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allocate, nearestTemplate, shotlistMarkdown } from './lib/launch.mjs';
import { parseShotlist } from './lib/shots.mjs';
import { hexToRgb, rgbToLab } from './lib/frames.mjs';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = process.cwd();
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const load = (k) => JSON.parse(fs.readFileSync(path.join(SKILL, 'assets', 'launch', `${k}.json`), 'utf8'));
if (args.includes('--list')) {
  for (const k of [15, 30, 60]) { const t = load(k); console.log(`${String(k).padStart(2)} s  ${t.beats.map((b) => b.role).join(' > ')}\n      ${t.idea}`); }
  process.exit(0);
}
const film = args[0];
if (!film || film.startsWith('--') || !fs.existsSync(path.join(ROOT, film, 'film.json'))) { console.error('usage: launch.mjs <film> [--template 15|30|60|auto] [--force] | --list'); process.exit(1); }
const FD = path.join(ROOT, film);
const cfg = JSON.parse(fs.readFileSync(path.join(FD, 'film.json'), 'utf8'));
const bp = path.join(FD, 'beats.json');
if (!fs.existsSync(bp)) { console.error(`${path.relative(ROOT, bp)} missing: run beats.py first (the template is laid on the measured grid)`); process.exit(1); }
const grid = JSON.parse(fs.readFileSync(bp, 'utf8'));
const duration = Number(cfg.duration || 15);
const want = opt('template', 'auto');
const k = want === 'auto' ? nearestTemplate(duration) : Number(want);
if (![15, 30, 60].includes(k)) { console.error('--template must be 15, 30, 60 or auto'); process.exit(1); }
const tpl = load(k);
if (Math.abs(duration - k) / k > 0.2) console.log(`note: a ${k} s template on a ${duration} s film; rows stretch or squeeze to fit`);

// palette: flags, else brand.json
let pal = { paper: opt('paper', null), ink: opt('ink', null), accent: opt('accent', null) };
const bj = path.join(FD, 'assets', 'brand.json');
if ((!pal.paper || !pal.ink || !pal.accent) && fs.existsSync(bj)) {
  const b = JSON.parse(fs.readFileSync(bj, 'utf8'));
  const hexes = [...new Set([...(b.background_colors || []), ...(b.text_colors || []), ...(b.colors || [])].map((c) => (typeof c === 'string' ? c : c.hex)).filter((c) => /^#[0-9a-f]{6}$/i.test(c || '')))];
  if (hexes.length) {
    const lab = hexes.map((h) => ({ h: h.toUpperCase(), L: rgbToLab(hexToRgb(h)) }));
    const by = (f) => [...lab].sort((a, b) => f(b) - f(a))[0].h;
    pal = { paper: pal.paper || by((x) => x.L[0]), ink: pal.ink || by((x) => -x.L[0]), accent: pal.accent || by((x) => Math.hypot(x.L[1], x.L[2])) };
  }
}
if (!pal.paper && !pal.ink && !pal.accent) pal = null;

let rows;
try { rows = allocate(tpl, grid, duration); } catch (e) { console.error(e.message); process.exit(1); }
const sl = path.join(FD, 'docs', 'shotlist.md');
if (fs.existsSync(sl) && !args.includes('--force')) { console.error(`${path.relative(ROOT, sl)} exists: pass --force to replace it with the template draft`); process.exit(1); }
fs.mkdirSync(path.dirname(sl), { recursive: true });
const md = shotlistMarkdown({ title: cfg.title || film, tpl, rows, grid, duration, formats: cfg.formats || ['16x9'], pal });
fs.writeFileSync(sl, md);
const shots = parseShotlist(md);
fs.writeFileSync(path.join(FD, 'docs', 'keyframes.json'), JSON.stringify({ source: `launch:${k}`, shots }, null, 1) + '\n');
console.log(`${tpl.name}: ${rows.map((r) => `${r.role} ${r.seconds}s`).join(' | ')}`);
console.log(`-> ${path.relative(ROOT, sl)} (draft with TODOs), docs/keyframes.json${pal ? `; palette paper ${pal.paper} ink ${pal.ink} accent ${pal.accent}` : ''}`);
