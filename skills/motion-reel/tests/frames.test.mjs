import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as F from '../scripts/lib/frames.mjs';

const W = 64, H = 36;
function frame(fill) { // fill(x, y) -> [r, g, b]
  const data = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set(fill(x, y), (y * W + x) * 3);
  return { w: W, h: H, data };
}
const solid = (rgb) => frame(() => rgb);
const box = (x0, y0, bw, bh, fg = [255, 255, 255], bg = [0, 0, 0]) => frame((x, y) => (x >= x0 && x < x0 + bw && y >= y0 && y < y0 + bh ? fg : bg));

test('Lab and dE: identical colours are 0 apart, black and white are ~100', () => {
  assert.equal(F.deltaE(F.rgbToLab([10, 20, 30]), F.rgbToLab([10, 20, 30])), 0);
  const d = F.deltaE(F.rgbToLab([0, 0, 0]), F.rgbToLab([255, 255, 255]));
  assert.ok(Math.abs(d - 100) < 0.5, `got ${d}`);
  const white = F.rgbToLab([255, 255, 255]);
  assert.ok(Math.abs(white[0] - 100) < 0.1 && Math.abs(white[1]) < 0.5 && Math.abs(white[2]) < 0.5);
});

test('hex round trip', () => {
  assert.deepEqual(F.hexToRgb('#D43F00'), [212, 63, 0]);
  assert.equal(F.rgbToHex([212, 63, 0]), '#D43F00');
  assert.throws(() => F.hexToRgb('red'));
});

test('dominant colour finds the background and its share', () => {
  const f = box(0, 0, 16, 9, [212, 63, 0], [24, 24, 24]); // a quarter-width, quarter-height accent block
  const d = F.dominant(f);
  assert.equal(F.rgbToHex(d.rgb), '#181818');
  assert.ok(Math.abs(d.share - (1 - (16 * 9) / (W * H))) < 1e-9);
});

test('ncc: same structure 1, inverted -1, flat frames handled', () => {
  const a = F.edges(box(10, 10, 20, 10)), b = F.edges(box(10, 10, 20, 10));
  assert.ok(F.ncc(a, b) > 0.999);
  const g = F.gray(box(10, 10, 20, 10)), inv = g.map((v) => 1 - v);
  assert.ok(F.ncc(g, inv) < -0.999);
  assert.equal(F.ncc(F.gray(solid([9, 9, 9])), F.gray(solid([9, 9, 9]))), 1);
  assert.equal(F.ncc(F.gray(solid([9, 9, 9])), F.gray(box(5, 5, 5, 5))), 0);
});

test('composition: a moved block lowers similarity and the centroid follows it', () => {
  const left = box(4, 12, 12, 12), right = box(46, 12, 12, 12);
  const sim = F.ncc(F.edges(left), F.edges(right));
  assert.ok(sim < 0.1, `moved block should not correlate, got ${sim}`);
  const [lx] = F.centroid(left), [rx] = F.centroid(right);
  assert.ok(Math.abs(lx - 9.5 / 63) < 0.02, `left centroid ${lx}`);
  assert.ok(Math.abs(rx - 51.5 / 63) < 0.02, `right centroid ${rx}`);
  assert.deepEqual(F.centroid(solid([50, 50, 50])), [0.5, 0.5]);
});

// a 60 fps sequence: shot A (dark) for 30 frames, a slow drift, then a hard cut to B (light) at frame 30
function sequence() {
  const frames = [];
  for (let i = 0; i < 60; i++) frames.push(i < 30 ? box(10 + (i % 3), 10, 10, 10, [200, 200, 200], [20, 20, 20]) : solid([230, 230, 230]));
  return frames;
}

test('cut detection: one hard cut, timed to the frame; drift is not a cut', () => {
  const d = F.diffSeries(sequence());
  assert.equal(d[0], 0);
  assert.deepEqual(F.detectCuts(d, 60), [30]);
  const c = F.findCutNear(d, 60, 30 / 60, 0.25);
  assert.equal(c.frame, 30);
  assert.equal(c.offsetFrames, 0);
  const late = F.findCutNear(d, 60, 27 / 60, 0.25); // planned 3 frames early -> the cut is 3 frames late
  // the harness's shutter runs from i+0.5 to i+1 frames: a cut lands on the frame whose shutter is mostly after it
  assert.equal(F.plannedFrame(1.875, 60), 112);       // 112.5 frames: inside frame 112's shutter
  assert.equal(F.plannedFrame(1.87518, 60), 112);     // a grid offset of 0.2 ms doesn't move it
  assert.equal(F.plannedFrame(112.8 / 60, 60), 113);  // past the middle of 112's shutter -> 113
  assert.equal(late.offsetFrames, 3);
  assert.equal(F.findCutNear(d, 60, 10 / 60, 0.1), null); // nothing near frame 10
});

test('a steady pan changes every frame but is not a cut', () => {
  const frames = Array.from({ length: 40 }, (_, i) => box(i, 10, 10, 10));
  assert.deepEqual(F.detectCuts(F.diffSeries(frames), 60), []);
});

test('ffmpeg decode: video frames and a still come back at analysis size with the right colours', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mr-frames-'));
  const mp4 = path.join(dir, 'v.mp4');
  // 1 s red, then 1 s blue, 30 fps
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=1',
    '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=1', '-filter_complex', '[0][1]concat=n=2:v=1', '-pix_fmt', 'yuv420p', mp4]);
  assert.equal(r.status, 0, String(r.stderr));
  const V = F.decodeVideo(mp4);
  assert.equal(V.aw, 160); assert.equal(V.ah, 90);
  assert.equal(V.frames.length, 60);
  assert.deepEqual(F.detectCuts(F.diffSeries(V.frames), V.fps), [30]);
  const red = F.dominant(V.frames[5]).rgb, blue = F.dominant(V.frames[45]).rgb;
  assert.ok(F.deltaE(F.rgbToLab(red), F.rgbToLab([255, 0, 0])) < 6, `red came back ${F.rgbToHex(red)}`);
  assert.ok(F.deltaE(F.rgbToLab(blue), F.rgbToLab([0, 0, 255])) < 6, `blue came back ${F.rgbToHex(blue)}`);
  const still = F.decodeImage(mp4, 160, 90, 1.5);
  assert.ok(F.deltaE(F.rgbToLab(F.meanRgb(still)), F.rgbToLab(blue)) < 2);
  fs.rmSync(dir, { recursive: true, force: true });
});
