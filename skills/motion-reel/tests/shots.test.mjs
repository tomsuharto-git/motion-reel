import test from 'node:test';
import assert from 'node:assert/strict';
import { parseShotlist, mergeKeyframes, keyBeat, beatToT } from '../scripts/lib/shots.mjs';

const MD = `# Film: shot list
15 s · 128 bpm

| # | beats | time | shot | on screen (asset) | motion | out (transition) | sound (hits) | colour |
|---|-------|------|------|-------------------|--------|------------------|--------------|--------|
| 1 | 0-4   | 0.00-1.88 | **Hook** | type | springs | hard cut | impact @0 | bg #181818 |
| 2 | 4–8   | 1.88-3.75 | Problem | \`assets/x.png\` | push | push through the CTA | whoosh | bg #f5f5f5 |
| 3 | 8-12.5 | ... | Reveal | ... | ... | cut | thud | accent |

Formats: none
`;

test('parses beats, names, colours, and soft entries from the previous row', () => {
  const s = parseShotlist(MD);
  assert.equal(s.length, 3);
  assert.deepEqual(s.map((x) => x.beats), [[0, 4], [4, 8], [8, 12.5]]);
  assert.deepEqual(s.map((x) => x.name), ['Hook', 'Problem', 'Reveal']);
  assert.equal(s[0].bg, '#181818');
  assert.equal(s[1].bg, '#F5F5F5');
  assert.equal(s[2].bg, undefined);
  assert.deepEqual(s.map((x) => x.cut), ['hard', 'hard', 'soft']); // shot 2 goes out with a push
});

test('no table -> empty', () => assert.deepEqual(parseShotlist('# nothing here\n'), []));

test('merge keeps locked images and hand edits by id; timing comes from the new list', () => {
  const parsed = parseShotlist(MD);
  const old = { shots: [{ id: 2, beats: [4, 9], image: 'docs/keyframes/shot_02.png', focus: [0.3, 0.5], key: 7 }] };
  const m = mergeKeyframes(parsed, old);
  assert.deepEqual(m[1].beats, [4, 8]);
  assert.equal(m[1].image, 'docs/keyframes/shot_02.png');
  assert.deepEqual(m[1].focus, [0.3, 0.5]);
  assert.equal(m[1].key, 7);
  assert.equal(m[0].image, undefined);
});

test('key beat defaults to 70% through; beats map to seconds on the grid', () => {
  assert.equal(keyBeat({ beats: [0, 10] }), 7);
  assert.equal(keyBeat({ beats: [0, 10], key: 2 }), 2);
  assert.equal(beatToT({ offset: 0.1, period: 0.5 }, 4), 2.1);
});
