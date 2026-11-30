// Reference check: measure a render against what was signed off, shot by shot, before handover.
//
//   node <skill>/scripts/refcheck.mjs <film> --init                 docs/shotlist.md -> docs/keyframes.json
//   node <skill>/scripts/refcheck.mjs <film> --lock [--format f]    render each shot's key frame from the
//                                                                    current (approved) build into docs/keyframes/
//   node <skill>/scripts/refcheck.mjs <film> [--format f] [--video file.mp4]
//                                                                    check a render against keyframes.json
//   node <skill>/scripts/refcheck.mjs <film> --ref film.mp4 [--no-scale] [--strict-colour]
//                                                                    check against a reference film instead
//
// Default video: out/<film>/video_<format>.mp4 (else final.mp4 / final_<format>.mp4).
// Writes out/<film>/refcheck[_fmt]/report.json, report.md, sheet.png (expected | render | difference
// per shot) and exits 2 when any shot drifts past tolerance, 0 when every shot passes.
//
// Per shot it measures:
//   timing       the hard cut into the shot vs the planned frame (beats.json), in frames
//   composition  edge-structure similarity (0..1) and how far the centre of visual weight moved
//   colour       mean-colour and dominant-colour difference (CIE76 dE), or dE to the planned bg hex
// Tolerances: --tol-frames 2  --min-sim 0.5  --max-shift 0.08  --max-de 8  --max-bg-de 10
//
// Reference-film mode maps the reference's shots onto the film by time (scaled to the film's length
// unless --no-scale). Colour is reported but not gated there (the brand keeps its own colours,
// references/style_guide.md) unless --strict-colour.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as F from './lib/frames.mjs';
import { parseShotlist, mergeKeyframes, beatToT, keyBeat } from './lib/shots.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.cwd();
const args = process.argv.slice(2);
const film = args[0];
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
if (!film || film.startsWith('--') || !fs.existsSync(path.join(ROOT, film, 'film.json'))) {
  console.error('usage: refcheck.mjs <film> [--init | --lock | --ref film.mp4] [--format f] [--video file]  (from the project folder)');
  process.exit(1);
}
const FILM_DIR = path.join(ROOT, film), OUT = path.join(ROOT, 'out', film);
const FORMAT = opt('format', 'primary');
const CFG = JSON.parse(fs.readFileSync(path.join(FILM_DIR, 'film.json'), 'utf8'));
const FMT = FORMAT === 'primary' ? (CFG.formats || ['16x9'])[0] : FORMAT;
const SUF = FMT === '16x9' ? '' : `_${FMT}`;
const KF = path.join(FILM_DIR, 'docs', 'keyframes.json');
const rel = (p) => path.relative(ROOT, p);
const readJSON = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const TOL = { frames: Number(opt('tol-frames', 2)), sim: Number(opt('min-sim', 0.5)), shift: Number(opt('max-shift', 0.08)),
  de: Number(opt('max-de', 8)), bg: Number(opt('max-bg-de', 10)) };

// ---------------------------------------------------------------- --init
if (flag('init')) {
  const sl = path.join(FILM_DIR, 'docs', 'shotlist.md');
  if (!fs.existsSync(sl)) { console.error(`${rel(sl)} missing: write the shot list first (or launch.mjs)`); process.exit(1); }
  const parsed = parseShotlist(fs.readFileSync(sl, 'utf8'));
  if (!parsed.length) { console.error(`no table with a "beats" column in ${rel(sl)}`); process.exit(1); }
  const old = fs.existsSync(KF) ? readJSON(KF) : null;
  const shots = mergeKeyframes(parsed, old);
  fs.writeFileSync(KF, JSON.stringify({ source: 'docs/shotlist.md', shots }, null, 1) + '\n');
  console.log(`${shots.length} shots -> ${rel(KF)}  (${shots.filter((s) => s.cut === 'soft').length} soft entries; ${shots.filter((s) => s.image).length} with key frames)`);
  process.exit(0);
}

const beats = readJSON(path.join(FILM_DIR, 'beats.json'));

// ---------------------------------------------------------------- --lock
if (flag('lock')) {
  if (!fs.existsSync(KF)) { console.error(`${rel(KF)} missing: run --init first`); process.exit(1); }
  const kf = readJSON(KF);
  const times = kf.shots.map((s) => +beatToT(beats, keyBeat(s)).toFixed(4));
  const r = spawnSync('node', [path.join(HERE, 'render.mjs'), '--film', film, '--format', FMT, '--at', times.join(',')], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) { console.error(r.stderr || r.stdout); process.exit(1); }
  const dir = path.join(FILM_DIR, 'docs', 'keyframes');
  fs.mkdirSync(dir, { recursive: true });
  kf.shots.forEach((s, i) => {
    const src = path.join(OUT, 'stills', `t${times[i].toFixed(3)}${SUF}.png`);
    const dst = path.join(dir, `shot_${String(s.id).padStart(2, '0')}${SUF}.png`);
    fs.copyFileSync(src, dst);
    if (FMT === (CFG.formats || ['16x9'])[0]) s.image = path.relative(FILM_DIR, dst);
    else s[`image_${FMT}`] = path.relative(FILM_DIR, dst);
  });
  kf.locked = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(KF, JSON.stringify(kf, null, 1) + '\n');
  console.log(`locked ${kf.shots.length} key frames (${FMT}) -> ${rel(dir)}/`);
  process.exit(0);
}

// ---------------------------------------------------------------- check
const pick = (...c) => c.find((p) => p && fs.existsSync(p));
const video = opt('video', null) ? path.resolve(opt('video')) : pick(path.join(OUT, `video_${FMT}.mp4`), path.join(OUT, FMT === (CFG.formats || ['16x9'])[0] ? 'final.mp4' : `final_${FMT}.mp4`));
if (!video) { console.error(`no render for ${FMT}: run render.mjs --film ${film} --format ${FMT} --video-only first, or pass --video`); process.exit(1); }
const REF = opt('ref', null);
const V = F.decodeVideo(video);
const d = F.diffSeries(V.frames);
const fps = V.fps;
const frameAt = (t) => Math.min(V.frames.length - 1, Math.max(0, Math.round(t * fps)));
const dir = path.join(OUT, `refcheck${SUF}`);
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });

// Build the list of targets: {id, name, start, end, keyT, cut, expectT (time in the expected source), image|ref, bg, focus}
let targets, mode, refMeta = null;
if (REF) {
  mode = 'reference film';
  const R = F.decodeVideo(path.resolve(REF));
  const rd = F.diffSeries(R.frames);
  const rc = F.detectCuts(rd, R.fps).map((i) => i / R.fps);
  const scale = flag('no-scale') ? 1 : V.duration / R.duration;
  const bounds = [0, ...rc, R.duration];
  targets = bounds.slice(1).map((b, i) => {
    const a = bounds[i], k = a + 0.7 * (b - a);
    return { id: i + 1, name: `ref shot ${i + 1}`, start: a * scale, end: b * scale, keyT: k * scale, expectT: k, cut: i === 0 ? 'hard' : 'hard', ref: path.resolve(REF) };
  }).filter((s) => s.end - s.start > 0.15 && s.start < V.duration);
  refMeta = { file: path.resolve(REF), duration: +R.duration.toFixed(3), cuts: rc.length, scale: +scale.toFixed(4),
    film_cuts: F.detectCuts(d, fps).length };
} else {
  mode = 'shot list';
  if (!fs.existsSync(KF)) { console.error(`${rel(KF)} missing: run refcheck.mjs ${film} --init (and --lock once the stills are approved)`); process.exit(1); }
  const kf = readJSON(KF);
  targets = kf.shots.map((s) => {
    const img = s[`image_${FMT}`] || (FMT === (CFG.formats || ['16x9'])[0] ? s.image : null);
    return { id: s.id, name: s.name, start: beatToT(beats, s.beats[0]), end: beatToT(beats, s.beats[1]), keyT: beatToT(beats, keyBeat(s)),
      cut: s.cut || 'hard', image: img ? path.join(FILM_DIR, img) : null, bg: s.bg, focus: s.focus };
  });
}

const strictColour = !REF || flag('strict-colour');
const results = [];
for (const s of targets) {
  const r = { id: s.id, name: s.name, start: +s.start.toFixed(3), key_t: +(frameAt(s.keyT) / fps).toFixed(3), checks: {}, fails: [] };
  // timing: the cut into this shot
  if (s.start > 0.5 / fps) {
    if (s.cut === 'soft') r.checks.timing = { status: 'soft', note: 'soft entry: no single cut frame to time' };
    else {
      const c = F.findCutNear(d, fps, s.start, 0.25);
      if (!c) { r.checks.timing = { status: 'missing', note: `no hard cut within 0.25 s of ${s.start.toFixed(3)} s` }; r.fails.push('timing'); }
      else {
        r.checks.timing = { status: Math.abs(c.offsetFrames) <= TOL.frames ? 'ok' : 'drift', offset_frames: c.offsetFrames,
          offset_ms: Math.round((c.offsetFrames / fps) * 1000), found_t: +c.t.toFixed(3) };
        if (r.checks.timing.status !== 'ok') r.fails.push('timing');
      }
    }
  }
  const act = V.frames[frameAt(s.keyT)];
  const actE = F.edges(act), actC = F.centroid(act, actE);
  let exp = null;
  if (s.image && fs.existsSync(s.image)) exp = F.decodeImage(s.image, V.aw, V.ah);
  else if (s.ref) exp = F.decodeImage(s.ref, V.aw, V.ah, s.expectT);
  if (exp) {
    const expE = F.edges(exp), expC = F.centroid(exp, expE);
    const sim = F.ncc(expE, actE), shift = Math.hypot(expC[0] - actC[0], (expC[1] - actC[1]) * (V.ah / V.aw));
    r.checks.composition = { similarity: +sim.toFixed(3), focus_shift: +shift.toFixed(3),
      focus_expected: expC.map((v) => +v.toFixed(3)), focus_actual: actC.map((v) => +v.toFixed(3)) };
    r.checks.composition.status = sim >= TOL.sim && shift <= TOL.shift ? 'ok' : 'drift';
    if (r.checks.composition.status !== 'ok') r.fails.push('composition');
    const em = F.meanRgb(exp), am = F.meanRgb(act), ed = F.dominant(exp), ad = F.dominant(act);
    const dm = F.deltaE(F.rgbToLab(em), F.rgbToLab(am)), dd = F.deltaE(F.rgbToLab(ed.rgb), F.rgbToLab(ad.rgb));
    r.checks.colour = { mean_de: +dm.toFixed(1), dominant_de: +dd.toFixed(1), expected: F.rgbToHex(ed.rgb), actual: F.rgbToHex(ad.rgb) };
    r.checks.colour.status = dm <= TOL.de && dd <= TOL.bg ? 'ok' : strictColour ? 'drift' : 'info';
    if (r.checks.colour.status === 'drift') r.fails.push('colour');
  } else if (s.focus) {
    const shift = Math.hypot(s.focus[0] - actC[0], (s.focus[1] - actC[1]) * (V.ah / V.aw));
    r.checks.composition = { focus_shift: +shift.toFixed(3), focus_expected: s.focus, focus_actual: actC.map((v) => +v.toFixed(3)), status: shift <= TOL.shift ? 'ok' : 'drift' };
    if (r.checks.composition.status !== 'ok') r.fails.push('composition');
  }
  if (s.bg) {
    const ad = F.dominant(act), de = F.deltaE(F.rgbToLab(F.hexToRgb(s.bg)), F.rgbToLab(ad.rgb));
    r.checks.bg = { planned: s.bg, actual: F.rgbToHex(ad.rgb), de: +de.toFixed(1), share: +ad.share.toFixed(2), status: de <= TOL.bg ? 'ok' : 'drift' };
    if (r.checks.bg.status !== 'ok') r.fails.push('bg');
  }
  if (!exp && !s.bg && !s.focus) r.note = 'timing only: no key frame locked (refcheck --lock) and no bg/focus planned';
  r.pass = r.fails.length === 0;
  // full-size frames for the sheet
  const tag = String(s.id).padStart(2, '0');
  const ff = (argv) => { const x = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...argv], { encoding: 'utf8' }); if (x.status !== 0) console.error(`sheet image failed for shot ${s.id}: ${x.stderr.trim().split('\n')[0]}`); };
  ff(['-ss', String(frameAt(s.keyT) / fps), '-i', video, '-frames:v', '1', '-vf', 'scale=640:-2', path.join(dir, `act_${tag}.png`)]);
  if (s.image && fs.existsSync(s.image)) ff(['-i', s.image, '-vf', 'scale=640:-2', path.join(dir, `exp_${tag}.png`)]);
  else if (s.ref) ff(['-ss', String(s.expectT), '-i', s.ref, '-frames:v', '1', '-vf', `scale=640:${Math.round((640 * V.h) / V.w / 2) * 2}`, path.join(dir, `exp_${tag}.png`)]);
  if (fs.existsSync(path.join(dir, `exp_${tag}.png`))) {
    ff(['-i', path.join(dir, `exp_${tag}.png`), '-i', path.join(dir, `act_${tag}.png`), '-filter_complex',
      `[0]scale=640:${Math.round((640 * V.h) / V.w / 2) * 2},format=gbrp[a];[1]format=gbrp[b];[a][b]blend=all_mode=difference,format=rgb24,lutrgb=r=val*3:g=val*3:b=val*3`,
      '-frames:v', '1', path.join(dir, `diff_${tag}.png`)]);
  }
  results.push(r);
}

const failed = results.filter((r) => !r.pass);
const report = { film, format: FMT, mode, video: rel(video), fps: +fps.toFixed(3), tolerances: TOL, ...(refMeta ? { reference: refMeta } : {}),
  verdict: failed.length ? 'DRIFT' : 'PASS', shots: results };
fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 1) + '\n');

// ---------------------------------------------------------------- report.md
const fmtTiming = (c) => !c ? '(first shot)' : c.status === 'soft' ? 'soft entry' : c.status === 'missing' ? 'NO CUT' : `${c.offset_frames >= 0 ? '+' : ''}${c.offset_frames} fr (${c.offset_ms} ms)${c.status === 'drift' ? ' DRIFT' : ''}`;
const fmtComp = (c) => !c ? '-' : `${c.similarity != null ? `sim ${c.similarity}, ` : ''}shift ${c.focus_shift}${c.status === 'drift' ? ' DRIFT' : ''}`;
const fmtCol = (r) => [r.checks.colour && `dE ${r.checks.colour.mean_de}/${r.checks.colour.dominant_de}${r.checks.colour.status === 'drift' ? ' DRIFT' : ''}`,
  r.checks.bg && `bg ${r.checks.bg.actual} vs ${r.checks.bg.planned} (dE ${r.checks.bg.de})${r.checks.bg.status === 'drift' ? ' DRIFT' : ''}`].filter(Boolean).join('; ') || '-';
const md = [`# Reference check: ${film} (${FMT})`, '',
  `Mode: ${mode}. Render: \`${rel(video)}\`. Verdict: **${report.verdict}** (${results.length - failed.length} of ${results.length} shots pass).`,
  refMeta ? `Reference: ${refMeta.cuts} hard cuts in ${refMeta.duration} s; the film has ${refMeta.film_cuts}. Time scale ${refMeta.scale}.` : '',
  '', '| shot | starts | timing | composition | colour |', '|---|---|---|---|---|',
  ...results.map((r) => `| ${r.id} ${r.name} | ${r.start.toFixed(2)} s | ${fmtTiming(r.checks.timing)} | ${fmtComp(r.checks.composition)} | ${fmtCol(r)} |`),
  '', failed.length ? '## Fix before handover' : '', ...failed.map((r) => `- Shot ${r.id} (${r.name}): ${r.fails.join(', ')}`),
  '', `Tolerances: cut within ${TOL.frames} frames; similarity >= ${TOL.sim}; weight shift <= ${TOL.shift} of the frame width; dE <= ${TOL.de} mean, <= ${TOL.bg} dominant/bg.`].join('\n');
fs.writeFileSync(path.join(dir, 'report.md'), md + '\n');

// ---------------------------------------------------------------- sheet.png (an HTML page, screenshotted)
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const cell = (f, label, none = 'no key frame') => fs.existsSync(path.join(dir, f)) ? `<figure><img src="${f}"><figcaption>${label}</figcaption></figure>` : `<figure class="none"><div>${none}</div><figcaption>${label}</figcaption></figure>`;
const rows = results.map((r) => {
  const tag = String(r.id).padStart(2, '0');
  const line = (k, txt, st) => `<li class="${st || ''}"><b>${k}</b> ${esc(txt)}</li>`;
  const swatch = r.checks.bg ? `<span class="sw" style="background:${r.checks.bg.planned}"></span><span class="sw" style="background:${r.checks.bg.actual}"></span>` : '';
  return `<section class="${r.pass ? 'ok' : 'bad'}"><header><h2>${r.id}. ${esc(r.name)}</h2><span>${r.start.toFixed(2)} s, key ${r.key_t.toFixed(2)} s</span><strong>${r.pass ? 'PASS' : 'DRIFT'}</strong></header>
  <div class="row">${cell(`exp_${tag}.png`, REF ? 'reference' : 'signed off')}${cell(`act_${tag}.png`, 'render')}${cell(`diff_${tag}.png`, 'difference', 'nothing to compare')}
  <ul>${line('timing', fmtTiming(r.checks.timing), r.checks.timing?.status === 'drift' || r.checks.timing?.status === 'missing' ? 'bad' : '')}
  ${line('composition', fmtComp(r.checks.composition), r.checks.composition?.status === 'drift' ? 'bad' : '')}
  ${line('colour', fmtCol(r), r.fails.includes('colour') || r.fails.includes('bg') ? 'bad' : '')}${swatch ? `<li>${swatch}</li>` : ''}
  ${r.note ? `<li class="note">${esc(r.note)}</li>` : ''}</ul></div></section>`;
}).join('\n');
const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;padding:28px;background:#f4f3ee;font:14px/1.35 -apple-system,Helvetica,sans-serif;color:#141413;width:1840px}
h1{font-size:22px;margin:0 0 4px} p{margin:0 0 18px;color:#555}
section{background:#fff;border-left:6px solid #3a7d44;margin:0 0 14px;padding:12px 16px}section.bad{border-color:#c2410c}
header{display:flex;gap:14px;align-items:baseline}h2{font-size:16px;margin:0}header span{color:#777}header strong{margin-left:auto}section.bad header strong{color:#c2410c}
.row{display:flex;gap:12px;margin-top:8px;align-items:flex-start}figure{margin:0;width:400px}figure img{width:400px;display:block;background:#ddd}
figure.none div{width:400px;height:225px;background:repeating-linear-gradient(45deg,#eee,#eee 8px,#e4e4e4 8px,#e4e4e4 16px);display:grid;place-items:center;color:#888}
figcaption{font-size:12px;color:#777;margin-top:3px}ul{list-style:none;margin:0;padding:0;flex:1}li{margin:0 0 6px}li.bad{color:#c2410c}li.note{color:#888}
.sw{display:inline-block;width:28px;height:18px;border:1px solid #0003;margin-right:4px;vertical-align:middle}</style>
<h1>Reference check: ${esc(film)} (${FMT}) &middot; ${report.verdict}</h1><p>${esc(mode)} &middot; ${esc(rel(video))} &middot; ${results.length - failed.length} of ${results.length} shots pass</p>${rows}`;
fs.writeFileSync(path.join(dir, 'sheet.html'), html);
const { loadChromium } = await import(pathToFileURL(path.join(HERE, 'pw.mjs')).href);
const chromium = await loadChromium();
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1900, height: 800 } });
  await page.goto(pathToFileURL(path.join(dir, 'sheet.html')).href);
  await page.screenshot({ path: path.join(dir, 'sheet.png'), fullPage: true });
} finally { await browser.close(); }

console.log(md.split('\n').filter((l) => l.startsWith('|') || l.startsWith('- ') || l.startsWith('Mode')).join('\n'));
console.log(`-> ${rel(dir)}/sheet.png, report.md, report.json`);
process.exit(failed.length ? 2 : 0);
