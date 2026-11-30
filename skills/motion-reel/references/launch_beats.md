# Launch-beat templates

`scripts/launch.mjs` drafts a launch film's shot list from `assets/launch/15.json`, `30.json` or
`60.json`, laid onto the film's measured grid. Use them for product launches and announcements; a
music video, explainer or brand film has its own shape. A template is a starting structure, not a
style: the reference and the brand still decide how each beat looks.

```
node <skill>/scripts/launch.mjs --list
node <skill>/scripts/launch.mjs <film> --template 30 --paper #F5F5F5 --ink #181818 --accent #D43F00
```

## The three structures

| length | beats | the idea |
|---|---|---|
| 15 s | Hook > Product > Proof > Payoff > End card | One claim, one proof, one name. No problem/solution arc. |
| 30 s | Hook > Tension > Reveal > Proof x3 > Payoff > End card | The reveal lands about a third in, on the drop. |
| 60 s | Cold open > World > Tension > Reveal > Breath > Proof x4 > Payoff > End card | Two acts with a quiet beat between them, or the energy flattens. |

## How a template becomes a shot list

- **Bars, not seconds.** Every row starts and ends on a downbeat. Rows get their share of the film's
  bars, but never less than their minimum (rounded to the nearest bar). The end card runs from its
  downbeat to the last frame and is never shorter than its still hold plus half a second.
- **Type** (per beat): a size role with cap height as a share of the frame's short side per format,
  a word budget and a line count. display-xl is the claim; display-l carries facts; ui+label is a short
  label on real UI; ui means the product carries the shot with no type.
- **Colour** (per beat): a background role, paper / ink / accent, filled from `--paper --ink --accent`
  or `assets/brand.json` (lightest, darkest, most saturated). Hard cuts alternate light and dark so
  every cut reads; accent backgrounds are capped at two (the hook or reveal, and the end card).
  These colours go into `docs/keyframes.json` as each shot's `bg`, so refcheck.mjs holds the render to them.
- **Cuts**: each beat says whether it's entered with a hard cut on the downbeat or a soft push
  (proof to proof). Soft entries are marked so refcheck doesn't time them.
- **End card**: logo on its first downbeat, URL a beat later, line two beats later, a call to action
  three beats later on 30/60 s. Still for the last 1.5 / 2 / 2.5 s, apart from a push under 2%.

## Choosing

Ask during the inputs round (AskUserQuestion), defaulting to the template nearest the film's length.
A film 20% off a template's length still works (rows stretch or squeeze), and launch.mjs says so.
If a template's minimums don't fit (a 60 s template on a 15 s film), it stops and says which to use.
