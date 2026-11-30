// Launch-beat templates (assets/launch/15|30|60.json) laid onto a film's measured grid.
// allocate() is pure so it can be tested: template + grid -> rows with whole-bar spans.

export const BEATS_PER_BAR = 4;

// Nearest template length for a film duration.
export const nearestTemplate = (sec) => [15, 30, 60].reduce((a, b) => (Math.abs(b - sec) < Math.abs(a - sec) ? b : a));

// Lay the template's beats onto bars. Every row but the last starts and ends on a downbeat; the end
// card runs from its downbeat to the end of the film. Each row gets at least its min_s (rounded up
// to the nearest whole bar; min_s is "about this long", a bar is the unit; the end card rounds up) and the remaining bars go
// by share. The end card's minimum counts the partial bar at the end of the film.
export function allocate(tpl, grid, duration) {
  const { offset, period } = grid;
  const barS = period * BEATS_PER_BAR;
  const totalBeats = (duration - offset) / period;
  // a bar that ends within ~2% of a bar of the film's end counts as whole (beat grids are measured, so a
  // 15 s film at 128 bpm is 31.995 beats, not 32)
  const fullBars = Math.floor(totalBeats / BEATS_PER_BAR + 0.02);
  const rows = tpl.beats;
  const tail = totalBeats - fullBars * BEATS_PER_BAR; // beats past the last full bar (end card only)
  const endIdx = rows.length - 1;
  // the end card's minimum is a hard floor (it must be readable twice), so it rounds up
  const minBars = rows.map((r, i) => (i === endIdx ? Math.max(1, Math.ceil((r.min_s - tail * period) / barS - 1e-6)) : Math.max(1, Math.round(r.min_s / barS))));
  const need = minBars.reduce((a, b) => a + b, 0);
  const avail = fullBars;
  if (need > avail) {
    const err = new Error(`a ${tpl.seconds} s template needs at least ${need} bars of ${barS.toFixed(2)} s; this film has ${fullBars}. Use a shorter template or a longer film.`);
    err.code = 'TOO_SHORT';
    throw err;
  }
  const bars = [...minBars];
  let spare = avail - need;
  const shareSum = rows.reduce((a, r) => a + r.share, 0);
  const ideal = rows.map((r) => (r.share / shareSum) * avail);
  while (spare > 0) {
    // give the next bar to the row furthest below its ideal share
    let best = 0, gap = -Infinity;
    rows.forEach((_, i) => { const g = ideal[i] - bars[i]; if (g > gap) { gap = g; best = i; } });
    bars[best]++; spare--;
  }
  let b = 0;
  return rows.map((r, i) => {
    const b0 = b, b1 = i === endIdx ? b + bars[i] * BEATS_PER_BAR + tail : b + bars[i] * BEATS_PER_BAR;
    b = b1;
    const t0 = offset + b0 * period, t1 = i === endIdx ? duration : offset + b1 * period;
    return { ...r, id: i + 1, beats: [+b0.toFixed(2), +b1.toFixed(2)], t: [+t0.toFixed(3), +t1.toFixed(3)], seconds: +(t1 - t0).toFixed(2) };
  });
}

// Pick background colours for the rows from a palette {paper, ink, accent}.
export function colourFor(row, pal) { return pal?.[row.colour] || null; }

// The markdown shot list a template produces: the same columns as references/shotlist.md plus colour.
export function shotlistMarkdown({ title, tpl, rows, grid, duration, formats, pal }) {
  const bpm = (60 / grid.period).toFixed(1);
  const f = (x) => x.toFixed(2);
  const L = [
    `# ${title}: shot list`,
    `${duration} s · ${bpm} bpm · ${Math.round((duration - grid.offset) / grid.period)} beats · formats: ${formats.map((x, i) => (i ? x : `${x} (primary)`)).join(', ')}`,
    `Template: ${tpl.name} (assets/launch/${tpl.seconds}.json). ${tpl.idea}`,
    '', 'DRAFT from the launch template: fill in the assets, motion and transitions, then show it for sign-off.', '',
    '| # | beats | time | shot | on screen (asset) | motion | out (transition) | sound (hits) | colour |',
    '|---|-------|------|------|-------------------|--------|------------------|--------------|--------|',
  ];
  rows.forEach((r, i) => {
    const next = rows[i + 1];
    const out = !next ? 'end' : next.cut === 'soft' ? 'push through (carry: TODO)' : 'hard cut on the downbeat';
    const bg = colourFor(r, pal);
    L.push(`| ${r.id} | ${r.beats[0]}-${r.beats[1]} | ${f(r.t[0])}-${f(r.t[1])} | ${r.role} | TODO (${r.do}) | ${r.energy} energy | ${out} | ${r.sfx} | ${r.colour}${bg ? ` ${bg}` : ''} |`);
  });
  L.push('', '## Type', '');
  const sizes = tpl.type;
  for (const r of rows) {
    const s = sizes[r.type];
    if (!s || !s.lines) { L.push(`- ${r.id} ${r.role}: no type (the product carries it)`); continue; }
    L.push(`- ${r.id} ${r.role}: ${r.type}, at most ${r.words} words on ${s.lines} line${s.lines > 1 ? 's' : ''}; cap height ${formats.map((x) => `${x} ${Math.round((s[x] ?? 0) * 100)}%`).join(', ')} of the short side; ${s.weight}, tracking ${s.tracking}`);
  }
  const accent = rows.filter((r) => r.colour === 'accent').length;
  L.push('', '## Colour', '', `- ${tpl.colour._note}`, `- This plan uses ${accent} accent background${accent === 1 ? '' : 's'} (max ${tpl.colour.max_accent_backgrounds}).`);
  const end = rows.at(-1), still = tpl.end_card.still_last_s[String(tpl.seconds)];
  L.push('', '## End card', '', `- Beats ${end.beats[0]}-${end.beats[1]} (${end.seconds} s). ${tpl.end_card.order.join('; ')}.`,
    `- Still for the last ${still} s. ${tpl.end_card.rules}`, '', 'Formats:', ...formats.slice(1).map((x) => `- ${x}: TODO`), '',
    `Longest gap without a new event: TODO (target under 4 s; the longest row here is ${Math.max(...rows.map((r) => r.seconds))} s, so it needs an event inside it).`);
  return L.join('\n') + '\n';
}
