// The shot plan as data: docs/shotlist.md (the table the user signs off) -> docs/keyframes.json,
// the per-shot targets refcheck.mjs measures a render against.
//
// keyframes.json: { source, shots: [{ id, name, beats: [a, b], key?, cut?, image?, bg?, focus? }] }
//   beats  shot span in beats on beats.json's grid
//   key    beat of the frame to compare (default: 70% through the shot, after the entrance settles)
//   cut    "hard" (default) | "soft": how the shot is entered. Soft entries (push, match cut, whip
//          with both shots on screen) have no single cut frame, so their timing isn't measured.
//   image  the signed-off key frame (refcheck --lock writes it from an approved render, or a board)
//   bg     the background colour the shot promises (hex); focus [x, y] where its weight sits (0..1)

export const SOFT = /\b(push|match|morph|dissolve|cross|wipe|whip|iris|zoom through|carries|continuous|seamless|soft)\b/i;

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

// Parse the first markdown table that has a "beats" column. Returns rows as {id, name, beats, ...}.
export function parseShotlist(md) {
  const lines = md.split('\n');
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].trim().startsWith('|')) continue;
    const head = cells(lines[i]).map((h) => h.toLowerCase());
    const bi = head.findIndex((h) => h.startsWith('beats') || h === 'beat');
    if (bi < 0 || !/^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) continue;
    const col = (re) => head.findIndex((h) => re.test(h));
    const ni = col(/^(shot|beat name|role|name)/), ii = col(/^#$|^id$|^no/), oi = col(/^out|transition/), ci = col(/^col(ou)?r|^bg/);
    const shots = [];
    for (let k = i + 2; k < lines.length && lines[k].trim().startsWith('|'); k++) {
      const c = cells(lines[k]);
      const m = /(-?\d+(?:\.\d+)?)\s*[-–—]\s*(-?\d+(?:\.\d+)?)/.exec(c[bi] || '');
      if (!m) continue;
      const row = { id: ii >= 0 && /^\d+$/.test(c[ii]) ? Number(c[ii]) : shots.length + 1, name: ni >= 0 ? c[ni].replace(/[*`]/g, '') : '', beats: [Number(m[1]), Number(m[2])] };
      if (oi >= 0) row._out = c[oi];
      const hex = ci >= 0 && /#[0-9a-f]{6}/i.exec(c[ci]);
      if (hex) row.bg = hex[0].toUpperCase();
      shots.push(row);
    }
    // a shot is entered the way the previous one goes out
    shots.forEach((s, j) => { s.cut = j > 0 && SOFT.test(shots[j - 1]._out || '') ? 'soft' : 'hard'; });
    shots.forEach((s) => delete s._out);
    return shots;
  }
  return [];
}

// Merge a freshly parsed plan into an existing keyframes.json: timing and names come from the
// shot list; anything added by hand or by --lock (image, bg, focus, key, cut) survives by id.
export function mergeKeyframes(parsed, existing) {
  const old = new Map((existing?.shots || []).map((s) => [s.id, s]));
  return parsed.map((s) => {
    const o = old.get(s.id) || {};
    return { ...s, ...(o.key != null ? { key: o.key } : {}), ...(o.image ? { image: o.image } : {}),
      ...(o.focus ? { focus: o.focus } : {}), ...(o.bg && !s.bg ? { bg: o.bg } : {}), ...(o.cut && o.cutLocked ? { cut: o.cut, cutLocked: true } : {}) };
  });
}

export const beatToT = (beats, b) => beats.offset + b * beats.period;
// The key beat of a shot: its own key, else 70% of the way through.
export const keyBeat = (s) => (s.key != null ? s.key : s.beats[0] + 0.7 * (s.beats[1] - s.beats[0]));
