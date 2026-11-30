// Audio helpers for mix.mjs and soundview.mjs: decode to float, write float WAV, level envelopes,
// and the ducking gain curve. Pure functions except decode/write.

import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

export const SR = 48000;
export const db = (x) => 20 * Math.log10(Math.max(x, 1e-9));
export const undb = (d) => 10 ** (d / 20);

// Any audio file -> [L, R] Float32Arrays at SR, padded or trimmed to dur seconds.
export function decodeAudio(file, dur) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-ac', '2', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 2 ** 31 });
  if (r.status !== 0) throw new Error(`could not decode ${file}: ${r.stderr}`);
  const src = new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + r.stdout.length));
  const n = dur == null ? src.length / 2 : Math.round(dur * SR);
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n && i * 2 + 1 < src.length; i++) { L[i] = src[i * 2]; R[i] = src[i * 2 + 1]; }
  return [L, R];
}

export function writeWav(file, L, R = L) {
  const n = L.length, data = Buffer.alloc(n * 8);
  for (let i = 0; i < n; i++) { data.writeFloatLE(L[i], i * 8); data.writeFloatLE(R[i], i * 8 + 4); }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 8, 28); h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}

// RMS and peak per window (rate windows per second), in dBFS, over both channels.
export function levels(L, R = L, rate = 50) {
  const win = Math.round(SR / rate), n = Math.ceil(L.length / win), rms = new Array(n), peak = new Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0, p = 0, c = 0;
    for (let i = k * win; i < Math.min(L.length, (k + 1) * win); i++) {
      const a = L[i], b = R[i]; s += a * a + b * b; c += 2;
      p = Math.max(p, Math.abs(a), Math.abs(b));
    }
    rms[k] = +db(Math.sqrt(s / Math.max(c, 1))).toFixed(1);
    peak[k] = +db(p).toFixed(1);
  }
  return { rate, rms, peak };
}

// Ducking: how much to turn a stem down while its key (e.g. the voice) is sounding.
// key: mono Float32Array. Returns a per-sample linear gain. The key's level is followed with a fast
// attack and slow release; above threshold the stem goes down by up to depth dB over a knee, and the
// gain itself is smoothed (attack/release ms) so it never clicks.
export const DUCK = { depth: 8, threshold: -40, knee: 10, attack: 15, release: 300 };
export function duckGain(key, o = {}) {
  const { depth, threshold, knee, attack, release } = { ...DUCK, ...o };
  const n = key.length, g = new Float32Array(n);
  const ca = Math.exp(-1 / (SR * 0.005)), cr = Math.exp(-1 / (SR * 0.08)); // level follower
  const ga = Math.exp(-1 / (SR * attack / 1000)), gr = Math.exp(-1 / (SR * release / 1000));
  let env = 0, cur = 0; // cur = current reduction in dB (>= 0)
  for (let i = 0; i < n; i++) {
    const x = Math.abs(key[i]);
    env = x > env ? ca * env + (1 - ca) * x : cr * env + (1 - cr) * x;
    const over = Math.min(1, Math.max(0, (db(env) - threshold) / knee));
    const want = depth * over;
    cur = want > cur ? ga * cur + (1 - ga) * want : gr * cur + (1 - gr) * want;
    g[i] = undb(-cur);
  }
  return g;
}

// A per-sample gain curve -> dB per window (for the breakdown view).
export function gainCurve(g, rate = 50) {
  const win = Math.round(SR / rate), out = [];
  for (let k = 0; k * win < g.length; k++) {
    let m = 1;
    for (let i = k * win; i < Math.min(g.length, (k + 1) * win); i++) m = Math.min(m, g[i]);
    out.push(+db(m).toFixed(1));
  }
  return out;
}

// Integrated loudness + true peak of a file (ffmpeg ebur128).
export function loudness(file) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const s = r.stderr.slice(r.stderr.lastIndexOf('Summary:'));
  const I = /I:\s+(-?[\d.]+|-inf) LUFS/.exec(s), TP = /Peak:\s+(-?[\d.]+|-inf) dBFS/.exec(s);
  const num = (m) => (!m || m[1] === '-inf' ? -Infinity : Number(m[1]));
  return { I: num(I), TP: num(TP) };
}
