// ElevenLabs path for SFX and voice-over. The key is read at run time and held in memory only:
// it is never written to disk, logged, or put on a command line.
//
//   node <skill>/scripts/eleven.mjs quota                       characters used / left on the plan
//   node <skill>/scripts/eleven.mjs voices [--search word]      voice ids
//   node <skill>/scripts/eleven.mjs sfx <film> [--force slug]   <film>/audio/clips.json -> audio/clips/<slug>.mp3
//   node <skill>/scripts/eleven.mjs vo <film> --voice ID [--model eleven_multilingual_v2] [--at BEAT]
//                                                               <film>/audio/script.txt -> audio/vo/take_<hash>.mp3
//
// Key: $ELEVENLABS_API_KEY if set, else 1Password via the op CLI: $MOTION_REEL_ELEVENLABS_OP
// (default "op://Automation/ElevenLabs API Key/credential"), with a 10 s limit on op.
//
// clips.json: { "<slug>": { "prompt": "heavy metal door slam, short", "seconds": 1.2, "influence": 0.5 } }
//   Every clip is cached: a sidecar <slug>.json holds the request; an unchanged request is never
//   re-sent (--force <slug> re-generates one). Place clips with HITS sfx "clip:<slug>" (sfx.mjs).
// vo: one take of the whole script per (text, voice, model, settings), cached the same way, with the
//   character alignment ElevenLabs returns turned into words (take_<hash>.words.json). --at BEAT
//   places the take so its first word starts on that beat and writes audio/vo.wav (the VO stem) and
//   audio/vo_words.json (word times in film seconds, for kinetic type). For a phrase-by-phrase edit
//   on the grid, see references/voiceover.md.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const API = 'https://api.elevenlabs.io/v1';
const args = process.argv.slice(2);
const cmd = args[0];
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const ROOT = process.cwd();
const rel = (p) => path.relative(ROOT, p);
const hash = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 12);

export function readKey(env = process.env, run = spawnSync) {
  if (env.ELEVENLABS_API_KEY) return env.ELEVENLABS_API_KEY.trim();
  const ref = env.MOTION_REEL_ELEVENLABS_OP || 'op://Automation/ElevenLabs API Key/credential';
  const r = run('op', ['read', ref], { encoding: 'utf8', timeout: 10000 });
  if (r.error?.code === 'ETIMEDOUT' || r.signal) throw new Error('op read timed out after 10 s (see the 1Password notes: restart the op daemon, retry once)');
  if (r.status !== 0 || !r.stdout?.trim()) throw new Error(`no ElevenLabs key: set ELEVENLABS_API_KEY or check the 1Password ref ${ref} (${(r.stderr || '').trim().split('\n')[0]})`);
  return r.stdout.trim();
}

let KEY = null;
async function api(p, { method = 'GET', body = null, accept = 'application/json' } = {}) {
  KEY ??= readKey();
  const res = await fetch(`${API}${p}`, { method, headers: { 'xi-api-key': KEY, accept, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : null });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`ElevenLabs ${method} ${p.split('?')[0]} -> ${res.status}: ${t.slice(0, 300)}`);
  }
  return accept === 'application/json' ? res.json() : Buffer.from(await res.arrayBuffer());
}

// Character alignment -> words with start/end seconds.
export function wordsFromAlignment(al) {
  const words = [];
  let cur = null;
  al.characters.forEach((ch, i) => {
    if (/\s/.test(ch)) { if (cur) { words.push(cur); cur = null; } return; }
    if (!cur) cur = { w: '', start: al.character_start_times_seconds[i], end: 0 };
    cur.w += ch; cur.end = al.character_end_times_seconds[i];
  });
  if (cur) words.push(cur);
  return words.map((w) => ({ ...w, start: +w.start.toFixed(3), end: +w.end.toFixed(3) }));
}

async function main() {
  if (cmd === 'quota') {
    const s = await api('/user/subscription');
    const left = s.character_limit - s.character_count;
    console.log(`${s.tier}: ${s.character_count} of ${s.character_limit} characters used (${left} left, ${Math.round((100 * left) / s.character_limit)}%)`);
    return;
  }
  if (cmd === 'voices') {
    const q = (opt('search', '') || '').toLowerCase();
    const v = await api('/voices');
    for (const x of v.voices.filter((x) => !q || `${x.name} ${JSON.stringify(x.labels)}`.toLowerCase().includes(q)))
      console.log(`${x.voice_id}  ${x.name.padEnd(28)} ${x.category.padEnd(10)} ${Object.values(x.labels || {}).join(', ')}`);
    return;
  }
  const film = args[1];
  if (!['sfx', 'vo'].includes(cmd) || !film || !fs.existsSync(path.join(ROOT, film, 'film.json'))) {
    console.error('usage: eleven.mjs quota | voices | sfx <film> | vo <film> --voice ID  (from the project folder)');
    process.exit(1);
  }
  const A = path.join(ROOT, film, 'audio');

  if (cmd === 'sfx') {
    const spec = path.join(A, 'clips.json');
    if (!fs.existsSync(spec)) { console.error(`${rel(spec)} missing: { "<slug>": { "prompt": "...", "seconds": 1.0 } }`); process.exit(1); }
    const clips = JSON.parse(fs.readFileSync(spec, 'utf8'));
    const dir = path.join(A, 'clips');
    fs.mkdirSync(dir, { recursive: true });
    const force = opt('force', null);
    for (const [slug, c] of Object.entries(clips)) {
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(slug)) throw new Error(`clip slug "${slug}": lowercase, digits, - and _ only`);
      const body = { text: c.prompt, ...(c.seconds ? { duration_seconds: c.seconds } : {}), prompt_influence: c.influence ?? 0.5 };
      const h = hash(body), side = path.join(dir, `${slug}.json`), mp3 = path.join(dir, `${slug}.mp3`);
      const old = fs.existsSync(side) ? JSON.parse(fs.readFileSync(side, 'utf8')) : null;
      if (old?.hash === h && fs.existsSync(mp3) && force !== slug) { console.log(`  ${slug}: cached`); continue; }
      const audio = await api('/sound-generation?output_format=mp3_44100_128', { method: 'POST', body, accept: 'audio/mpeg' });
      fs.writeFileSync(mp3, audio);
      fs.writeFileSync(side, JSON.stringify({ hash: h, model: 'sound-generation', request: body, bytes: audio.length, made: new Date().toISOString() }, null, 1) + '\n');
      console.log(`  ${slug}: generated ${(audio.length / 1024).toFixed(0)} KB -> ${rel(mp3)}`);
    }
    return;
  }

  // vo
  const voice = opt('voice', null);
  if (!voice) { console.error('--voice ID required (eleven.mjs voices lists them)'); process.exit(1); }
  const scriptFile = path.join(A, 'script.txt');
  if (!fs.existsSync(scriptFile)) { console.error(`${rel(scriptFile)} missing: put the locked VO line(s) there`); process.exit(1); }
  const text = fs.readFileSync(scriptFile, 'utf8').trim();
  const model = opt('model', 'eleven_multilingual_v2');
  const body = { text, model_id: model, voice_settings: { stability: Number(opt('stability', 0.5)), similarity_boost: 0.75, style: Number(opt('style', 0.2)) } };
  const h = hash({ voice, ...body });
  const dir = path.join(A, 'vo');
  fs.mkdirSync(dir, { recursive: true });
  const mp3 = path.join(dir, `take_${h}.mp3`), wj = path.join(dir, `take_${h}.words.json`);
  if (fs.existsSync(mp3) && fs.existsSync(wj)) console.log(`take ${h}: cached`);
  else {
    const r = await api(`/text-to-speech/${encodeURIComponent(voice)}/with-timestamps?output_format=mp3_44100_128`, { method: 'POST', body });
    fs.writeFileSync(mp3, Buffer.from(r.audio_base64, 'base64'));
    const words = wordsFromAlignment(r.alignment);
    fs.writeFileSync(wj, JSON.stringify({ voice, model, text, words }, null, 1) + '\n');
    console.log(`take ${h}: ${words.length} words, ${text.length} characters -> ${rel(mp3)}`);
  }
  const { words } = JSON.parse(fs.readFileSync(wj, 'utf8'));
  console.log(`  "${words.map((w) => w.w).join(' ')}"  ${words[0].start.toFixed(2)}-${words.at(-1).end.toFixed(2)} s`);
  const at = opt('at', null);
  if (at != null) {
    const beats = JSON.parse(fs.readFileSync(path.join(ROOT, film, 'beats.json'), 'utf8'));
    const dur = Number(JSON.parse(fs.readFileSync(path.join(ROOT, film, 'film.json'), 'utf8')).duration || 15);
    const t0 = beats.offset + Number(at) * beats.period, shift = t0 - words[0].start;
    if (shift < 0) throw new Error(`beat ${at} is ${t0.toFixed(2)} s: too early for a take whose first word starts at ${words[0].start.toFixed(2)} s`);
    const end = shift + words.at(-1).end;
    if (end > dur) console.log(`WARNING: the take ends at ${end.toFixed(2)} s, after the film (${dur} s): rewrite or place it earlier`);
    const vo = path.join(A, 'vo.wav');
    const ff = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', mp3, '-af', `adelay=${Math.round(shift * 1000)}:all=1,apad=whole_dur=${dur},atrim=0:${dur}`,
      '-ac', '2', '-ar', '48000', '-c:a', 'pcm_f32le', vo], { encoding: 'utf8' });
    if (ff.status !== 0) throw new Error(ff.stderr);
    const placed = words.map((w) => ({ w: w.w, start: +(w.start + shift).toFixed(3), end: +(w.end + shift).toFixed(3) }));
    fs.writeFileSync(path.join(A, 'vo_words.json'), JSON.stringify({ take: path.basename(mp3), at_beat: Number(at), words: placed }, null, 1) + '\n');
    console.log(`placed: first word on beat ${at} (${t0.toFixed(3)} s), ends ${end.toFixed(2)} s -> ${rel(vo)}, ${rel(path.join(A, 'vo_words.json'))}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch((e) => { console.error(String(e.message || e)); process.exit(1); });
