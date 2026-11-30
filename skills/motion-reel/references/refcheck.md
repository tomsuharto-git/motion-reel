# Reference check: what it measures

`scripts/refcheck.mjs` compares an encoded render with what was signed off, shot by shot. It reads the
video file itself (not the page), so it catches encode problems too.

## Targets
- **Shot list (default).** `docs/keyframes.json`: per shot the beat span, the key beat (default 70%
  through, after the entrance settles), how it's entered (hard / soft), and optionally a locked key
  frame image, a planned `bg` hex and a `focus` [x, y]. `--init` builds it from `docs/shotlist.md`;
  `--lock` renders the key frames from the approved build. Without a locked image, a shot is checked
  on timing plus whatever bg/focus it plans.
- **Reference film (`--ref file.mp4`).** Its hard cuts define the shots, scaled to the film's length
  (`--no-scale` to keep absolute times). Each reference shot's 70% frame is compared with the film's
  frame at the matching time.

## Measures (all on a 160 px wide area-scaled copy, which averages away grain)
- **Timing**: the hard cut nearest the planned boundary within 0.25 s, in frames. A cut is a frame
  whose change from the previous one is large (mean luminance difference >= 0.035) and at least 4x the
  local median, so pans don't count. The planned frame follows lib/motion.js's shutter: the first frame
  whose shutter (i + 0.5 to i + 1 frames) is mostly past the beat. Tolerance 2 frames (`--tol-frames`).
  No cut found = "missing" (fails); soft entries are skipped.
- **Composition**: correlation of the two frames' edge maps (1 = same structure; `--min-sim` 0.5) and
  the distance the centre of visual weight moved, as a share of frame width (`--max-shift` 0.08).
- **Colour**: CIE76 dE between mean colours (`--max-de` 8) and between dominant colours (`--max-bg-de` 10,
  also used against a planned bg). dE 2 is barely visible; 10 is a different colour.

## Reading the sheet
Each row: signed-off frame | render | difference (bright = changed), with the numbers and a PASS/DRIFT.
A drift is a prompt to look, not a verdict on taste: if the change was approved after the lock,
re-lock that shot. Tolerances are flags, so tighten them for a pixel-matched handover.
