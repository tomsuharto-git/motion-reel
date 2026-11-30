import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allocate, nearestTemplate, shotlistMarkdown } from '../scripts/lib/launch.mjs';
import { parseShotlist } from '../scripts/lib/shots.mjs';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'launch');
const load = (k) => JSON.parse(fs.readFileSync(path.join(DIR, `${k}.json`), 'utf8'));
const grid = (bpm, offset = 0) => ({ offset, period: 60 / bpm });

for (const k of [15, 30, 60]) for (const bpm of [96, 120, 128, 140]) {
  test(`${k} s template at ${bpm} bpm: whole bars, covers the film, minimums and the end card hold`, () => {
    const tpl = load(k), g = grid(bpm, 0.02), rows = allocate(tpl, g, k);
    assert.equal(rows.length, tpl.beats.length);
    assert.equal(rows[0].beats[0], 0);
    rows.forEach((r, i) => {
      if (i < rows.length - 1) {
        assert.equal(r.beats[1], rows[i + 1].beats[0], 'rows are contiguous');
        assert.equal(r.beats[0] % 4, 0, `row ${r.role} starts on a downbeat`);
        assert.equal(r.beats[1] % 4, 0, `row ${r.role} ends on a downbeat`);
      }
      // minimums round to the nearest bar, so a row can come in up to half a bar short
      assert.ok(r.seconds >= r.min_s - (2 * 60) / bpm - 1e-6, `${r.role} ${r.seconds}s well under min ${r.min_s}s`);
    });
    assert.equal(rows.at(-1).t[1], k, 'end card runs to the end of the film');
    assert.ok(rows.at(-1).seconds >= tpl.end_card.still_last_s[String(k)] + 0.5, 'end card longer than its still hold');
  });
}

test('a grid that falls a few ms short of the last bar still gets that bar', () => {
  const rows = allocate(load(15), { offset: -0.00011, period: 0.468824 }, 15);
  assert.equal(rows.at(-1).beats[1], 32);
  assert.equal(rows.reduce((a, r) => a + (r.beats[1] - r.beats[0]), 0), 32);
});

test('too short a film for a template says so', () => {
  assert.throws(() => allocate(load(60), grid(128), 15), /needs at least \d+ bars/);
});

test('nearest template', () => {
  assert.equal(nearestTemplate(12), 15); assert.equal(nearestTemplate(24), 30); assert.equal(nearestTemplate(50), 60);
});

test('templates are complete: every beat has a type role that exists for every format, and colour roles are known', () => {
  for (const k of [15, 30, 60]) {
    const t = load(k);
    assert.equal(t.beats.at(-1).end, true);
    for (const b of t.beats) {
      assert.ok(t.type[b.type], `${k}: ${b.role} type ${b.type}`);
      for (const f of ['16x9', '9x16', '1x1']) assert.equal(typeof t.type[b.type][f], 'number');
      assert.ok(['paper', 'ink', 'accent'].includes(b.colour));
      assert.ok(['hard', 'soft'].includes(b.cut));
    }
    assert.ok(t.beats.filter((b) => b.colour === 'accent').length <= t.colour.max_accent_backgrounds, `${k} s uses too many accent backgrounds`);
    // hard cuts should alternate light/dark so they read: no two adjacent hard-cut rows on the same background
    t.beats.forEach((b, i) => { if (i && b.cut === 'hard') assert.notEqual(b.colour, t.beats[i - 1].colour, `${k} s: ${t.beats[i - 1].role} -> ${b.role} hard cut on the same background`); });
  }
});

test('the drafted shot list parses back into the same spans, with soft entries and planned colours', () => {
  const tpl = load(30), g = grid(128), rows = allocate(tpl, g, 30);
  const md = shotlistMarkdown({ title: 'T', tpl, rows, grid: g, duration: 30, formats: ['16x9', '9x16'], pal: { paper: '#F5F5F5', ink: '#181818', accent: '#D43F00' } });
  const shots = parseShotlist(md);
  assert.deepEqual(shots.map((s) => s.beats), rows.map((r) => r.beats));
  assert.deepEqual(shots.map((s) => s.cut), rows.map((r, i) => (i && r.cut === 'soft' ? 'soft' : 'hard')));
  assert.equal(shots[2].bg, '#D43F00');
  assert.match(md, /9x16 13%/);
});
