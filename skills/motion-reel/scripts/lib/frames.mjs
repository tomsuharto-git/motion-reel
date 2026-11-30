// Image measurements for refcheck.mjs: small RGB frames in, numbers out. Pure functions plus two
// ffmpeg decoders. Frames are {w, h, data: Uint8Array rgb24}. Everything is measured on a small
// area-scaled copy (160 px wide), which averages away grain and anti-aliasing so the numbers track
// what a viewer sees: where the weight sits, what colour the frame reads as, when the picture changes.

import { spawnSync } from 'node:child_process';

export const AW = 160; // analysis width

// ---------------------------------------------------------------- decode (ffmpeg)

export function probe(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
    'stream=width,height,r_frame_rate:format=duration', '-of', 'json', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffprobe failed on ${file}: ${r.stderr}`);
  const j = JSON.parse(r.stdout), s = j.streams[0];
  const [a, b] = s.r_frame_rate.split('/').map(Number);
  return { w: s.width, h: s.height, fps: a / (b || 1), duration: Number(j.format.duration) };
}

export function analysisSize(w, h) {
  const ah = Math.max(2, Math.round((AW * h) / w / 2) * 2);
  return [AW, ah];
}

// Every frame of a video at analysis size, at its native frame rate.
export function decodeVideo(file) {
  const meta = probe(file);
  const [w, h] = analysisSize(meta.w, meta.h);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `scale=${w}:${h}:flags=area`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 2 ** 31 });
  if (r.status !== 0) throw new Error(`ffmpeg decode failed on ${file}: ${r.stderr}`);
  const size = w * h * 3, n = Math.floor(r.stdout.length / size), frames = [];
  for (let i = 0; i < n; i++) frames.push({ w, h, data: new Uint8Array(r.stdout.buffer, r.stdout.byteOffset + i * size, size) });
  return { ...meta, aw: w, ah: h, frames };
}

// One image (or one frame of a video at time t) at a given analysis size.
export function decodeImage(file, w, h, t = null) {
  const pre = t == null ? [] : ['-ss', String(t)];
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...pre, '-i', file, '-frames:v', '1',
    '-vf', `scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 26 });
  if (r.status !== 0 || r.stdout.length < w * h * 3) throw new Error(`could not read a frame from ${file}: ${r.stderr}`);
  return { w, h, data: new Uint8Array(r.stdout.subarray(0, w * h * 3)) };
}

// ---------------------------------------------------------------- pixels

export function gray(f) {
  const n = f.w * f.h, g = new Float32Array(n);
  for (let i = 0; i < n; i++) g[i] = (0.2126 * f.data[i * 3] + 0.7152 * f.data[i * 3 + 1] + 0.0722 * f.data[i * 3 + 2]) / 255;
  return g;
}

// Sobel gradient magnitude: where the edges (type, shapes, UI) are.
export function edges(f) {
  const { w, h } = f, g = gray(f), e = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const p = (dx, dy) => g[(y + dy) * w + x + dx];
    const gx = -p(-1, -1) - 2 * p(-1, 0) - p(-1, 1) + p(1, -1) + 2 * p(1, 0) + p(1, 1);
    const gy = -p(-1, -1) - 2 * p(0, -1) - p(1, -1) + p(-1, 1) + 2 * p(0, 1) + p(1, 1);
    e[y * w + x] = Math.hypot(gx, gy);
  }
  return e;
}

// Normalised cross-correlation of two equal-length arrays: 1 = same structure, 0 = unrelated.
// Two flat arrays (no variance) count as identical if their means match.
export function ncc(a, b) {
  const n = a.length;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
  if (da < 1e-9 && db < 1e-9) return Math.abs(ma - mb) < 1e-3 ? 1 : 0;
  if (da < 1e-9 || db < 1e-9) return 0;
  return num / Math.sqrt(da * db);
}

// Centre of visual weight: the edge-magnitude centroid, as fractions of width and height.
// A flat frame has no weight anywhere and returns the centre.
export function centroid(f, e = edges(f)) {
  let sx = 0, sy = 0, s = 0;
  for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) { const v = e[y * f.w + x]; sx += v * x; sy += v * y; s += v; }
  if (s < 1e-6) return [0.5, 0.5];
  return [sx / s / (f.w - 1), sy / s / (f.h - 1)];
}

// ---------------------------------------------------------------- colour

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`bad hex colour ${hex}`);
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
export const rgbToHex = ([r, g, b]) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();

// sRGB (0-255) -> CIE Lab (D65)
export function rgbToLab([r, g, b]) {
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}
// CIE76 colour difference. ~2 is barely visible, ~10 is an obviously different colour.
export const deltaE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function meanRgb(f) {
  const n = f.w * f.h, s = [0, 0, 0];
  for (let i = 0; i < n; i++) { s[0] += f.data[i * 3]; s[1] += f.data[i * 3 + 1]; s[2] += f.data[i * 3 + 2]; }
  return s.map((v) => v / n);
}

// The colour the frame mostly is (usually the background): the most-used bin of a 16-level-per-channel
// histogram, returned as the mean of the pixels in that bin, plus the share of the frame it covers.
export function dominant(f) {
  const n = f.w * f.h, bins = new Map();
  for (let i = 0; i < n; i++) {
    const r = f.data[i * 3], g = f.data[i * 3 + 1], b = f.data[i * 3 + 2];
    const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const e = bins.get(k) || [0, 0, 0, 0];
    e[0]++; e[1] += r; e[2] += g; e[3] += b;
    bins.set(k, e);
  }
  let best = null;
  for (const e of bins.values()) if (!best || e[0] > best[0]) best = e;
  return { rgb: [best[1] / best[0], best[2] / best[0], best[3] / best[0]], share: best[0] / n };
}

// ---------------------------------------------------------------- time

// Per-frame change: mean absolute luminance difference from the previous frame (0..1). d[0] = 0.
export function diffSeries(frames) {
  const d = new Float32Array(frames.length);
  let prev = frames.length ? gray(frames[0]) : null;
  for (let i = 1; i < frames.length; i++) {
    const g = gray(frames[i]);
    let s = 0;
    for (let k = 0; k < g.length; k++) s += Math.abs(g[k] - prev[k]);
    d[i] = s / g.length;
    prev = g;
  }
  return d;
}

function localMedian(d, i, half) {
  const a = [];
  for (let k = Math.max(1, i - half); k <= Math.min(d.length - 1, i + half); k++) if (k !== i) a.push(d[k]);
  a.sort((x, y) => x - y);
  return a.length ? a[Math.floor(a.length / 2)] : 0;
}

// A frame is a cut when its change is large in absolute terms and stands well clear of the frames
// around it (so a fast pan, which changes every frame, doesn't read as a string of cuts).
export const CUT = { minAbs: 0.035, ratio: 4 };
export function isCut(d, i, fps, o = CUT) {
  const m = localMedian(d, i, Math.max(3, Math.round(fps * 0.25)));
  return d[i] >= o.minAbs && d[i] >= o.ratio * Math.max(m, 0.002);
}

// All hard cuts, as frame indices. Cuts closer than 0.1 s merge (motion blur can split one over two frames).
export function detectCuts(d, fps, o = CUT) {
  const out = [];
  for (let i = 1; i < d.length; i++) {
    if (!isCut(d, i, fps, o)) continue;
    const last = out[out.length - 1];
    if (last != null && i - last < fps * 0.1) { if (d[i] > d[last]) out[out.length - 1] = i; continue; }
    out.push(i);
  }
  return out;
}

// The frame a planned cut at time t should land on. lib/motion.js paints frame i over a shutter from
// (i + 0.5)/fps to (i + 1)/fps, so frame i mostly shows the new shot when the cut falls before the
// middle of that shutter, (i + 0.75)/fps.
export const plannedFrame = (t, fps) => Math.ceil(t * fps - 0.75 - 1e-6);

// The cut nearest a planned time, searched within +/- win seconds. null = no hard cut there (a soft
// transition such as a push, match cut or dissolve, which has no single frame to time).
export function findCutNear(d, fps, t, win = 0.25, o = CUT) {
  const c = plannedFrame(t, fps), r = Math.round(win * fps);
  let best = null;
  for (let i = Math.max(1, c - r); i <= Math.min(d.length - 1, c + r); i++) {
    if (!isCut(d, i, fps, o)) continue;
    if (best == null || d[i] > d[best] || (d[i] === d[best] && Math.abs(i - c) < Math.abs(best - c))) best = i;
  }
  return best == null ? null : { frame: best, t: best / fps, offsetFrames: best - c, strength: d[best] };
}
