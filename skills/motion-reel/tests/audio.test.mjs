import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SR, db, levels, duckGain, gainCurve, writeWav, decodeAudio, loudness } from '../scripts/lib/audio.mjs';

const sine = (sec, amp = 1, f = 1000) => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / SR));

test('levels: a full-scale sine reads -3 dB RMS, 0 dB peak; silence reads very low', () => {
  const L = levels(sine(1), sine(1), 50);
  assert.equal(L.rms.length, 50);
  assert.ok(L.rms.every((v) => Math.abs(v + 3.0) < 0.1), `rms ${L.rms[3]}`);
  assert.ok(L.peak.every((v) => v > -0.1));
  const S = levels(new Float32Array(SR), new Float32Array(SR));
  assert.ok(S.rms.every((v) => v <= -170));
});

test('duck: silent key leaves the stem alone; a loud key pulls it down by depth, then it recovers', () => {
  const quiet = duckGain(new Float32Array(SR), { depth: 8 });
  assert.ok(quiet.every((g) => g === 1));
  // 1 s silence, 1 s voice at -12 dBFS, 1 s silence
  const key = new Float32Array(3 * SR);
  key.set(sine(1, 0.25, 220), SR);
  const g = duckGain(key, { depth: 8, attack: 15, release: 300 });
  assert.ok(Math.abs(db(g[Math.round(0.5 * SR)])) < 0.01, 'no ducking before the voice');
  assert.ok(Math.abs(db(g[Math.round(1.6 * SR)]) + 8) < 0.2, `full depth while it talks: ${db(g[Math.round(1.6 * SR)])}`);
  assert.ok(db(g[Math.round(1.1 * SR)]) < -6, 'attack is fast: mostly down within 100 ms');
  const after = db(g[Math.round(2.3 * SR)]);
  assert.ok(after > -8 && after < -1, `release is gradual: ${after} dB 300 ms after`);
  assert.ok(db(g[3 * SR - 1]) > -1, 'mostly recovered 1 s after the voice stops (release is a 300 ms time constant)');
  const curve = gainCurve(g, 50);
  assert.equal(curve.length, 150);
  assert.ok(Math.min(...curve) <= -7.8);
});

test('wav round trip through ffmpeg, and loudness of a known sine', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mr-audio-'));
  const f = path.join(dir, 's.wav');
  const x = sine(3, 0.1);
  writeWav(f, x, x);
  const [L, R] = decodeAudio(f, 3);
  assert.equal(L.length, 3 * SR);
  assert.ok(Math.abs(L[1234] - x[1234]) < 1e-6 && Math.abs(R[999] - x[999]) < 1e-6);
  // a 1 kHz stereo sine at -20 dBFS peak: about -20 dBFS RMS-3 + stereo sum ~ -20 LUFS
  const m = loudness(f);
  assert.ok(Math.abs(m.I - -20) < 0.5, `I = ${m.I}`);
  assert.ok(Math.abs(m.TP - -20) < 0.3, `TP = ${m.TP}`);
  fs.rmSync(dir, { recursive: true, force: true });
});
