import test from 'node:test';
import assert from 'node:assert/strict';
import { readKey, wordsFromAlignment } from '../scripts/eleven.mjs';

test('alignment characters become words with start/end times', () => {
  const text = 'Hi there  now';
  const al = { characters: [...text], character_start_times_seconds: [...text].map((_, i) => i * 0.1), character_end_times_seconds: [...text].map((_, i) => i * 0.1 + 0.08) };
  assert.deepEqual(wordsFromAlignment(al), [
    { w: 'Hi', start: 0, end: 0.18 }, { w: 'there', start: 0.3, end: 0.78 }, { w: 'now', start: 1, end: 1.28 }]);
});

test('key: env wins; else op read with a 10 s limit on the default Automation ref; failures name the ref, never a value', () => {
  assert.equal(readKey({ ELEVENLABS_API_KEY: ' k1 \n' }, () => { throw new Error('op must not run'); }), 'k1');
  let seen;
  const fake = (cmd, argv, o) => { seen = { cmd, argv, o }; return { status: 0, stdout: 'k2\n' }; };
  assert.equal(readKey({}, fake), 'k2');
  assert.equal(seen.cmd, 'op');
  assert.deepEqual(seen.argv, ['read', 'op://Automation/ElevenLabs API Key/credential']);
  assert.equal(seen.o.timeout, 10000);
  assert.equal(readKey({ MOTION_REEL_ELEVENLABS_OP: 'op://Automation/X/credential' }, (c, a) => ({ status: 0, stdout: a[1] })), 'op://Automation/X/credential');
  assert.throws(() => readKey({}, () => ({ status: 1, stdout: '', stderr: 'isn\'t a vault' })), /op:\/\/Automation\/ElevenLabs API Key\/credential/);
  assert.throws(() => readKey({}, () => ({ error: { code: 'ETIMEDOUT' }, signal: 'SIGTERM' })), /timed out/);
});
