---
name: motion-reel
description: Make a product or showreel motion video rendered from code (canvas film that is a pure function of time, 2-D and three.js 3-D, synthesized score + SFX, frame-exact render). Use whenever the user asks for a launch video, showreel, product reel, promo, animated explainer, motion ad, social cut (9:16, 1:1), music video or lyric video for a song they supply, or "a video about" some product or URL, even if they never say "motion graphics". Covers gathering real assets from the product URL, a style guide from a reference, the beat grid, lyric transcription and word alignment, a shot list the user signs off, the build, a critique loop on contact sheets, GPU render, SFX, voice-over or a singer lip-synced to the vocal, -14 LUFS mix and multi-format delivery.
compatibility: Claude Code or any agent with a shell. Needs node 18+, ffmpeg + ffprobe, uv (Python deps install themselves on first run), and Playwright + Chromium in the project folder. No accounts or API keys for the core pipeline. Optional voice-over from the user's own recording, or ElevenLabs (VO and SFX) via scripts/eleven.mjs (key from $ELEVENLABS_API_KEY or the 1Password CLI) or the motion-reel-voice add-on.
---

# Motion reel

A reel here is a directory in the project folder (`<film>/`) holding a canvas film whose every frame
is `window.seek(t)`, rendered frame-exact by `<skill>/scripts/render.mjs`. `<skill>` is the folder
this SKILL.md lives in (e.g. `~/.claude/skills/motion-reel`). Run every command from the project
folder: the scripts read and write `<film>/` and `out/<film>/` relative to it. The studio rules at
the end apply throughout; if the project's own CLAUDE.md sets different rules, the project wins.

```
<film>/film.json        title, duration, formats (first = primary), poster time
<film>/index.html       fonts + canvas;  film.js  the film;  lib/motion.js  harness + springs
<film>/lib/gl.js, sets/ three.js sets composited into the film (scaffold --3d; references/3d.md)
<film>/assets/          real screenshots, logo, fonts, brand.json, copy.md (gather.mjs)
<film>/docs/            style_guide.md, shotlist.md, critique.md, reference/, lyrics.txt (music videos)
<film>/docs/keyframes.json + keyframes/   the signed-off targets refcheck.mjs measures renders against
<film>/audio/           music.wav, sfx.wav, vo.wav (optional), mix.wav, stems/ (vocal separation)
<film>/audio/clips.json + clips/, script.txt + vo/   ElevenLabs SFX clips and VO takes (eleven.mjs)
<film>/beats.json       the measured grid everything is timed against
<film>/lyrics.json      word-aligned lyrics + lipsync.json (music videos; align.py)
out/<film>/             contact sheets + phone sheets, strips, hits.json, video_<fmt>.mp4, final*.mp4, poster.png
out/<film>/stems/       each stem as heard in the mix + levels.json;  sound.html  the sound breakdown view
out/<film>/refcheck/    report.md, report.json, sheet.png: per-shot drift against the signed-off frames
```

Never overwrite another film's directory; start new work with `scaffold.mjs`.

## Setup (once per project)

`scaffold.mjs` checks the toolchain and prints anything missing. The project needs Playwright:
`npm i -D playwright && npx playwright install chromium` (add a package.json first if there is none).
ffmpeg/ffprobe and uv come from the system (`brew install ffmpeg uv`). The Python scripts declare their
own dependencies inline, so `uv run <skill>/scripts/<script>.py` works in any folder.

## Inputs to collect first

Product + URL, duration, formats (9:16 / 1:1 / 16:9), brand colors + fonts, a reference (frame,
video or image folder), music (file or "synthesize"), and whether there is a voice-over.

**A song the user supplies can be the whole film** (a music or lyric video): the track is the
soundtrack and the clock, the film runs its full length, every lyric lands on its sung word, and a
singer can lip-sync to the vocal. Read `references/lyrics.md` before the grid step. There is no
product URL then: the "brand" is the song's world (palette, two faces, a character) agreed with the user.

Ask for everything missing in one AskUserQuestion round and offer defaults (15 s, 16:9, synthesize,
no VO). Brand colors and fonts come from the site in step 1, so ask only whether to override them.

**Voice-over is optional, and no VO is the default.** Most reels don't need one: kinetic type,
music and SFX carry the message, and the whole pipeline runs with no accounts or keys. Offer a voice
only when the brief calls for one (a narrator, a talking character). Then there are three sources, and
`references/voiceover.md` covers them:
- **A recording the user supplies** (any language, any voice), placed and lip-synced from its audio.
- **ElevenLabs through `scripts/eleven.mjs`**, when a key is available without asking: `$ELEVENLABS_API_KEY`,
  or the 1Password CLI (`op`, default ref `op://Automation/ElevenLabs API Key/credential`, override with
  `$MOTION_REEL_ELEVENLABS_OP`). The key stays in memory: never write it to a file, print it or pass it
  as an argument. `node <skill>/scripts/eleven.mjs quota` checks it works.
- **ElevenLabs through the `motion-reel-voice` add-on's MCP tools** (`mcp__plugin_motion-reel-voice_elevenlabs__*`).
  If neither ElevenLabs route is available and the user wants a generated voice, tell them about the
  add-on; never ask for an API key in chat, and carry on without a voice if they'd rather.

## Pipeline

1. **Gather real assets.**
   `node <skill>/scripts/scaffold.mjs <film> --title "..." --duration 15 --formats 16x9,9x16`, then
   `node <skill>/scripts/gather.mjs <url> <film> [--pages /pricing,/features]`.
   It writes desktop + mobile screenshots, one PNG per page section, the logo, the brand's font files,
   `brand.json` (hex colours ranked by use, font families, the wordmark's own styling) and `copy.md`
   (the brand's own words). Print the list and look at the key shots. Confirm the palette and the
   two faces with the user. Copy the chosen font files to `<film>/fonts/display.*` and `ui.*`, or point
   the `@font-face` rules in `index.html` at them.
   - If a cookie wall or login blocks the page, say so and ask for screenshots rather than inventing UI.

2. **Style guide from the reference.** Skip this step if there is no reference.
   `node <skill>/scripts/reference.mjs <path> <film>` extracts one frame per shot, a 1 fps sheet and
   the cut rhythm (`cuts.json`). Look at them, then write `docs/style_guide.md` using
   `references/style_guide.md`. Take the reference's motion and composition; the brand keeps its
   colours and type.

3. **Music and the beat grid.** Use one of:
   - `uv run <skill>/scripts/beats.py <film> --track song.mp3`: measures the supplied track and cuts
     the loudest window that fits, starting on a downbeat.
   - `uv run <skill>/scripts/beats.py <film> --track song.mp3 --full`: the whole song (music/lyric
     videos); film.json's duration becomes the track's. Then `lyrics.py` and `align.py` for the words
     (`references/lyrics.md`). It prints how it picked the downbeat; `--downbeat SECONDS` overrides.
   - `uv run <skill>/scripts/beats.py <film> --synth --flavor house|tabla|lofi --mode ... --tonic ...`:
     synthesizes a bed.

   Either way you get `audio/music.wav` and `beats.json` (grid, sections, energy per bar).
   - For a hero piece, write a bespoke `<film>/audio/score.py` on top of `<skill>/scripts/dsp.py`
     (instruments, Bus, measure_beats; `references/examples/score_vo.py` is a full example with a
     beat-locked voice-over). It must still write `music.wav` + `beats.json`. Run it as
     `MOTION_REEL_SKILL=<skill> uv run <film>/audio/score.py` so it finds `dsp.py`.
   - Only if there is a voice-over: read `references/voiceover.md` now, since the VO edit is placed
     on this grid. Without one, skip it; `mix.mjs` masters music + SFX alone.

4. **Shot list, then stop.** Write `docs/shotlist.md` on the beat grid using `references/shotlist.md`
   (one row per shot: beats, asset used, motion, transition, sounds, per-format notes).
   - **Launch films (15, 30 or 60 s): offer a launch-beat template first.** Ask which one in the
     inputs round (default: the nearest length), then run
     `node <skill>/scripts/launch.mjs <film> --template 15|30|60 [--paper #hex --ink #hex --accent #hex]`.
     It lays the template's beats (hook, reveal, proofs, payoff, end card) onto whole bars of the
     measured grid and drafts the shot list with type sizes, background roles and the end-card build.
     Fill in its TODOs from the real assets; read `references/launch_beats.md` for what each beat is for.
     Skip it for music videos and anything that isn't a launch.
   - Show the shot list and wait for the user's OK. Changing a table is cheap and re-animating a scene is
     not. If the film has a character, show a model sheet (poses and expressions) with it: the
     character is the thing the user most wants to approve before it moves.
   - Once it's signed off: `node <skill>/scripts/refcheck.mjs <film> --init` turns it into
     `docs/keyframes.json` (launch.mjs already wrote one; --init refreshes it after edits). Add `bg`
     hex or `focus` [x, y] to any shot whose colour or composition is part of what was approved.

5. **Build `film.js`.** Start from the scaffolded template.
   - Import `lib/motion.js` and time everything in beats (`u`).
   - For motion, use `springU` / `springKeys` / `SPRING` presets: closed-form springs that stay pure
     functions of time. Use `kf` for eased keys, `wobble` for squash-and-settle, `shake` for impacts.
   - For layout, use `FORMAT.pick({...})` and `FORMAT.safe` so each format is composed for its own
     shape.
   - `layout` / `glyph` handle per-glyph type, and `cover` / `crop` place the real screenshots.
   - **3-D** (a camera through a space, lit objects, instanced crowds, shaders): scaffold with `--3d`,
     `npm i three opentype.js`, build sets with `lib/gl.js` and read `references/3d.md` first.
   - **A character drawn in code**: `references/examples/vector_rig.js` (2.5-D head, hair locks, eyes,
     visemes) and `performance.js` (lip sync, blinks, follow-through). A raster portrait: the cut-out
     rig in `references/voiceover.md`.
   - `post(ctx, u, t)` in `M.film()` runs after the motion-blur accumulation: grain and glitch go
     there, or the sub-frame average erases them. `samples` can be a function of t.
   - List every accent in `HITS` as `[beat, label, sfx, opts]`. `sfx.mjs` voices them, so sound
     can't drift from picture (`node <skill>/scripts/sfx.mjs --list` shows the palette).
     For a recorded or generated sound, use `clip:<slug>` (from `<film>/audio/clips/`). To generate
     clips with ElevenLabs, describe them in `<film>/audio/clips.json` and run
     `node <skill>/scripts/eleven.mjs sfx <film>` (cached; unchanged prompts are never re-sent).
   - Follow the studio rules below throughout.

6. **Critique loop: 3 rounds minimum.** Each round:
   - Run `node <skill>/scripts/render.mjs --film <film> --contact [--format f]` for every format
     (long films: `--every 2`, or `--from/--to` for a section). Look at the `contact_pN.png` pages and
     the half-size `phone_pN.png` pages (a phone at arm's length).
   - Run `--strip a:b:8 --name <cut>` across each transition, plus `--at` for detail, and
     `--range a:b` for a short video of a section when motion can't be judged from stills.
   - Run `node <skill>/scripts/sfx.mjs <film> && node <skill>/scripts/mix.mjs <film> --no-mux`,
     then `node <skill>/scripts/render.mjs --film <film> --hits && uv run <skill>/scripts/sync.py <film>`.
   - Run the review in `prompts/critique-pass.txt`: score, find the worst three, append the round
     to `docs/critique.md`.
   - Fix those three and go again. Stop only when every score is >= 8 and at least 3 rounds are done.
   - **Lock the key frames** once the user approves the stills (or the round that passes, if they've
     delegated sign-off): `node <skill>/scripts/refcheck.mjs <film> --lock --format <f>` for each
     format. It renders each shot's key frame into `docs/keyframes/`; from now on renders are
     measured against those.

7. **Render and deliver the audio.** Run each step in order:
   - `node <skill>/scripts/render.mjs --film <film> --format <f> --video-only` for each format in film.json.
     Frames stream straight into the encoder (no disk wall on long films). On macOS WebGL runs on the
     GPU; the renderer prints which ("SwiftShader" = software, ~80x slower for 3-D).
   - `node <skill>/scripts/sfx.mjs <film>`
   - Voice-over from ElevenLabs, if the brief has one: lock the line in `<film>/audio/script.txt`, then
     `node <skill>/scripts/eleven.mjs vo <film> --voice <id> --at <beat>` (writes `audio/vo.wav` with
     the first word on that beat, and `vo_words.json` for kinetic type). Phrase-by-phrase edits:
     `references/voiceover.md`.
   - `node <skill>/scripts/mix.mjs <film>`. The mix is built from separate stems (music, SFX, VO and any
     extra layer named in film.json `"mix"`), each with its own gain and ducking (default: music ducks
     8 dB under the voice). It masters to -14 LUFS / -1 dBTP, muxes `out/<film>/final.mp4` (primary
     format) plus `final_<fmt>.mp4`, and writes each stem as heard plus `levels.json` to `out/<film>/stems/`.
   - `node <skill>/scripts/soundview.mjs <film>` (and `--format <f>`): `out/<film>/sound.html`, the
     sound breakdown view. It plays the film with a level lane per stem, the ducking, the hits and the VO
     words in sync, with mute and solo. Look at it: a buried voice, wall-to-wall SFX or a duck that
     pumps is visible there before anyone hears it. Open it from disk; a plain static server that can't
     answer range requests breaks video seeking.
   - `node <skill>/scripts/render.mjs --film <film> --poster [t]` (and `--format <f>` for each other format)

   Check each final with ffprobe (duration, 60 fps, yuv420p, audio present), and pull a frame from
   the encoded file to confirm the encode itself.

7b. **Reference check, then fix, before handover.** For every format:
   `node <skill>/scripts/refcheck.mjs <film> --format <f>` (default: against the signed-off key frames),
   or `--ref <film.mp4>` when the user supplied a reference film to match. It measures each shot of the
   encoded render: timing (the cut into the shot vs its planned frame), composition (structure
   similarity and how far the visual weight moved) and colour (dE to the signed-off frame or the
   planned bg), and writes `out/<film>/refcheck[_fmt]/sheet.png` (signed off | render | difference per
   shot) and `report.md`. Look at the sheet. Exit code 2 = drift.
   - Fix each drifting shot (one change per shot, named by beat), re-render that format, re-mix if
     timing moved, and run it again. Loop until PASS. After three loops, stop and report what still
     drifts and why instead of looping further.
   - Soft entries (push, match cut, whip) have no cut frame to time; they're listed, not failed.
   - A deliberate change the user approved after the lock is not drift: re-lock that shot instead.
   - In `--ref` mode colour is reported but not gated (the brand keeps its own colours); `--strict-colour`
     gates it. See `references/refcheck.md` for the measures and tolerances.

8. **Deliver.** Give the paths to `final.mp4` (and the other formats), `contact.png`,
   `poster.png`, `sound.html`, the stems folder and each format's refcheck `sheet.png` + verdict, plus
   the last round's scores. Then say what you'd improve next: the critique's
   remaining issues, named concretely, not a generic wishlist.

## Studio rules

**Render contract.** Every film is a pure function of time: `window.seek(t)` paints frame t. No CSS
transitions, no setTimeout, no requestAnimationFrame in render mode, no state carried between frames,
and seeded noise only (`lib/motion.js`, mulberry32), never Math.random. The renderer seeks frames out
of order across parallel pages, so any hidden state or wall-clock dependency makes frames disagree.
`render.mjs` encodes H.264 yuv420p, CRF 16, 60 fps with sub-frame motion blur.

**Real product only. Never invent screens.** Viewers and the client know the product, and a fake
screen reads as a lie. Crop, frame, mask and move the gathered screenshots and the brand's own art.
If a shot needs a screen that doesn't exist, change the shot.

**Look.** Banned defaults: centered title on gradient, everything fading in, corner labels and frame
borders, glow on UI chrome, generic particle bursts. They are the signature of template video;
entrances need direction, weight and a reason. One display face, one UI face. One accent colour
unless the brief says otherwise. Something new happens on screen every 2 to 4 seconds.

**Cuts.** The frame on the downbeat is the hit: a cut's first frame shows the new image, never a blank
or a full-frame flash. Budget full flashes to one or two structural moments (the drop, the end card);
a flash on every cut reads as template video. A whip is a pan with both shots on screen (A slides out
as B slides in), never two half-moves with empty frames between. Zooms run in log space
(`s = a * (b / a) ** p`), which reads as a constant-rate dolly; a linear scale lerp lingers big.

**Type.** Every word the viewer must read survives the phone sheets. Before using any character
outside basic Latin (CJK, arrows, check marks, superscripts), check both faces contain it (opentype.js
`charToGlyphIndex`): a fallback glyph breaks the two-face rule and looks broken.

**Sound.** Score and SFX are synthesized in code unless a track is supplied or ElevenLabs clips are
asked for. Hits sit on the measured beat grid (`beats.json`). Keep music, SFX and VO as separate stems
to the end: levels and ducking are set per stem in film.json, never baked into one file. Master to
-14 LUFS integrated, -1 dBTP (`mix.mjs`).

**Look before you show.** Nothing goes to the user (beyond the shot list) until the critique loop
in step 6 has run: contact sheet per beat, looked at, scored 1-10 on hook, readability at phone
size, motion quality, variety, brand accuracy and sound sync, the three worst problems fixed, until
every score is 8+.
