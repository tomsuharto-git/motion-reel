// Layered mix: separate stems (music, SFX, VO, plus any extra layers), per-stem gain and ducking,
// mastered to -14 LUFS integrated / -1 dBTP, muxed into every format.
//
//   node <skill>/scripts/mix.mjs <film> [--music-db 0] [--sfx-db 0] [--vo-db 2] [--<stem>-db N] [--no-mux]
//
// Stems: <film>/audio/music.wav (beats.py or the film's own score), sfx.wav (sfx.mjs), vo.wav
// (optional), and any layer declared in film.json "mix". Per-stem settings live in film.json:
//
//   "mix": {
//     "music": { "gain": 0, "duck": { "under": ["vo"], "depth": 8 } },
//     "sfx":   { "gain": 0, "duck": { "under": ["vo"], "depth": 3 } },
//     "vo":    { "gain": 2 },
//     "room":  { "file": "audio/room_tone.wav", "gain": -18 }
//   }
//
// gain is dB. duck.under names the stems that push this one down while they sound (depth dB,
// threshold dBFS, knee dB, attack/release ms; defaults in lib/audio.mjs DUCK). Default: music ducks
// 8 dB under the voice. --<stem>-db overrides a stem's gain from the command line.
//
// Writes <film>/audio/mix.wav, then out/<film>/final.mp4 (primary format = film.json formats[0]) and
// final_<format>.mp4 for the others, from out/<film>/video_<format>.mp4. Also out/<film>/stems/: each
// stem as heard in the mix (after its gain, ducking and the master gain; they sum to the mix before
// the limiter) and levels.json (per-stem level lanes, ducking curves and loudness) for soundview.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { SR, undb, decodeAudio, writeWav, levels, duckGain, gainCurve, loudness } from './lib/audio.mjs';

const args = process.argv.slice(2);
const film = args[0];
if (!film || film.startsWith('--')) { console.error('usage: mix.mjs <film> [--music-db] [--sfx-db] [--vo-db] [--<stem>-db] [--no-mux]'); process.exit(1); }
const num = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? Number(args[i + 1]) : d; };
const ROOT = process.cwd();
const FILM_DIR = path.join(ROOT, film);
const A = path.join(FILM_DIR, 'audio');
const OUT = path.join(ROOT, 'out', film);
const cfgPath = path.join(FILM_DIR, 'film.json');
const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : {};
const DUR = Number(cfg.duration || 15);
const TARGET = -14, CEIL_DB = -1.3;
const rel = (p) => path.relative(ROOT, p);

function ff(argv) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...argv], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`ffmpeg failed:\n${r.stderr}`);
}

// ---------------- stem config: defaults <- film.json "mix" <- command line
const DEFAULTS = { music: { gain: 0, duck: { under: ['vo'] } }, sfx: { gain: 0 }, vo: { gain: 2 } };
const conf = {};
for (const [k, v] of Object.entries({ ...DEFAULTS, ...(cfg.mix || {}) })) conf[k] = { ...(DEFAULTS[k] || {}), ...v };
const stems = Object.entries(conf).map(([k, c]) => ({
  k, db: num(`${k}-db`, c.gain ?? 0), duck: c.duck || null,
  file: path.resolve(FILM_DIR, c.file || path.join('audio', `${k}.wav`)),
})).filter((s) => fs.existsSync(s.file));
if (!stems.length) { console.error(`no stems in ${rel(A)}/ (music.wav, sfx.wav, vo.wav, or layers in film.json "mix")`); process.exit(1); }

// ---------------- load + gain
const n = Math.round(DUR * SR);
for (const s of stems) {
  [s.L, s.R] = decodeAudio(s.file, DUR);
  const g = undb(s.db);
  for (let i = 0; i < n; i++) { s.L[i] *= g; s.R[i] *= g; }
}
const byName = Object.fromEntries(stems.map((s) => [s.k, s]));

// ---------------- ducking (keys are read before anything is ducked, so order doesn't matter)
const ducks = [];
for (const s of stems) {
  const under = (s.duck?.under || []).filter((k) => byName[k] && k !== s.k);
  if (!under.length) continue;
  const key = new Float32Array(n);
  for (const k of under) { const t = byName[k]; for (let i = 0; i < n; i++) key[i] += 0.5 * (t.L[i] + t.R[i]); }
  s.gainCurve = duckGain(key, s.duck);
  ducks.push(`${s.k} under ${under.join('+')} (${s.duck.depth ?? 8} dB)`);
}
for (const s of stems) if (s.gainCurve) for (let i = 0; i < n; i++) { s.L[i] *= s.gainCurve[i]; s.R[i] *= s.gainCurve[i]; }

// ---------------- sum -> pre-master (with a 0.3 s tail fade so the end never clicks)
const fadeN = Math.round(0.3 * SR);
const fade = (i) => (i >= n - fadeN ? (n - i) / fadeN : 1);
for (const s of stems) for (let i = n - fadeN; i < n; i++) { s.L[i] *= fade(i); s.R[i] *= fade(i); }
const mL = new Float32Array(n), mR = new Float32Array(n);
for (const s of stems) for (let i = 0; i < n; i++) { mL[i] += s.L[i]; mR[i] += s.R[i]; }
const pre = path.join(A, '_premaster.wav');
writeWav(pre, mL, mR);

// ---------------- master: gain -> 4x oversampled limiter -> measure -> correct
const master = path.join(A, 'mix.wav');
let gain = TARGET - loudness(pre).I, m;
for (let i = 0; i < 6; i++) {
  ff(['-i', pre, '-af', `volume=${gain.toFixed(3)}dB,aresample=192000,alimiter=limit=${10 ** (CEIL_DB / 20)}:attack=1:release=60:level=0:asc=1:latency=1,aresample=48000`,
    '-c:a', 'pcm_s24le', '-ar', '48000', master]);
  m = loudness(master);
  if (Math.abs(m.I - TARGET) <= 0.1) break;
  gain += TARGET - m.I;
}
fs.rmSync(pre);

// ---------------- stems as heard + level lanes
const SD = path.join(OUT, 'stems');
fs.rmSync(SD, { recursive: true, force: true });
fs.mkdirSync(SD, { recursive: true });
const mg = undb(gain), lanes = {};
for (const s of stems) {
  for (let i = 0; i < n; i++) { s.L[i] *= mg; s.R[i] *= mg; }
  const f = path.join(SD, `${s.k}.wav`);
  writeWav(f, s.L, s.R);
  const lv = loudness(f);
  lanes[s.k] = { file: `${s.k}.wav`, gain_db: s.db, lufs: +lv.I.toFixed(1), true_peak: +lv.TP.toFixed(1), ...levels(s.L, s.R, 50),
    ...(s.gainCurve ? { duck: { under: s.duck.under, curve: gainCurve(s.gainCurve, 50) } } : {}) };
}
const [xL, xR] = decodeAudio(master, DUR);
const hitsPath = path.join(OUT, 'hits.json');
fs.writeFileSync(path.join(SD, 'levels.json'), JSON.stringify({
  film, duration: DUR, rate: 50, master_gain_db: +gain.toFixed(2), target_lufs: TARGET,
  mix: { file: path.relative(SD, master), lufs: +m.I.toFixed(1), true_peak: +m.TP.toFixed(1), ...levels(xL, xR, 50) },
  stems: lanes, hits: fs.existsSync(hitsPath) ? JSON.parse(fs.readFileSync(hitsPath, 'utf8')) : [],
}) + '\n');

for (const s of stems) console.log(`  ${s.k.padEnd(8)} ${s.db >= 0 ? '+' : ''}${s.db} dB  -> ${lanes[s.k].lufs} LUFS in the mix${s.gainCurve ? `, ducked to ${Math.min(...lanes[s.k].duck.curve)} dB` : ''}`);
console.log(`mix: ${stems.length} stems${ducks.length ? `; ducking: ${ducks.join(', ')}` : ''}`);
console.log(`master: ${m.I.toFixed(1)} LUFS integrated, true peak ${m.TP.toFixed(1)} dBTP -> ${rel(master)}`);
console.log(`stems + levels -> ${rel(SD)}/`);
if (Math.abs(m.I - TARGET) > 0.3 || m.TP > -1.0) console.log('WARNING: loudness/peak outside spec; check the stems for a runaway level');

// ---------------- mux
if (!args.includes('--no-mux')) {
  const formats = cfg.formats || ['16x9'];
  const vids = fs.existsSync(OUT) ? fs.readdirSync(OUT).filter((f) => /^video_(.+)\.mp4$/.test(f)) : [];
  if (!vids.length) console.log(`no out/${film}/video_<format>.mp4 yet: node <skill>/scripts/render.mjs --film ${film} --format <f> --video-only`);
  for (const v of vids) {
    const fmt = /^video_(.+)\.mp4$/.exec(v)[1];
    const dst = path.join(OUT, fmt === formats[0] ? 'final.mp4' : `final_${fmt}.mp4`);
    ff(['-i', path.join(OUT, v), '-i', master, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '320k',
      '-t', String(DUR), '-movflags', '+faststart', dst]);
    console.log(`-> ${rel(dst)}`);
  }
}
