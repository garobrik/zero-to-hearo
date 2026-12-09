# Design language

Adapted from [garobrik.ca](https://garobrik.ca) — measured from its compiled CSS
(`pages_style-*.css`, Tailwind v4). The goal is not to copy the *content* of that site but
to make this app feel like it was printed by the same person: warm paper, ink, two serifs,
no chrome.

## 1. The three laws

1. **No chrome.** No border-radius, no box-shadow, no background fills, no cards, no
   gradients. `border-radius: 0` globally. Structure comes from type, space, 1px rules and
   hand-drawn squiggles.
2. **No greys.** There is no muted-text token. De-emphasis is done with *italic* type and
   with **opacity on currentColor** (this app's one deliberate extension — a scrubber needs
   a played/unplayed distinction that a real print page never needed).
3. **No motion.** Zero CSS transitions and zero keyframe animations. State changes are
   instant, like a page navigation. (The playhead moves because it is redrawn every frame
   from the audio clock — that is not a transition.)

## 2. Tokens

```css
:root {
  --bg: #fbf8f5;          /* cream */
  --fg: #111400;          /* near-black olive */
  --rule: 3px;            /* the only border weight in the design */
  --stroke: 2.5px;        /* noodle stroke */
  --font-body: 'Literata', ui-serif, Georgia, serif;
  --font-display: 'Fraunces', ui-serif, Georgia, serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #32271d; --fg: #f1eae4; }   /* warm dark brown, not grey */
}
html { background: var(--bg); color: var(--fg); border-radius: 0; }
```

Alpha ramp (used instead of greys):

| use | alpha |
| --- | --- |
| primary text / active control | `1` |
| secondary meta, inactive control | `.55` |
| structural rules, noodle dividers | `.35` |
| unplayed waveform, ghost affordances | `.22` |

## 3. Type

Both families are self-hosted variable woff2 in `/public/fonts/`. **Fraunces is requested
with the `SOFT` axis pinned to 100** — so never use `font-variation-settings` (it would
reset `wght`). Rounded terminals are baked into the file.

```css
@font-face { font-family:'Fraunces'; src:url('/fonts/fraunces-normal.woff2') format('woff2');
             font-weight:300 700; font-style:normal; font-display:block; }
@font-face { font-family:'Fraunces'; src:url('/fonts/fraunces-italic.woff2') format('woff2');
             font-weight:300 700; font-style:italic; font-display:block; }
@font-face { font-family:'Literata'; src:url('/fonts/literata-normal.woff2') format('woff2');
             font-weight:400 700; font-style:normal; font-display:block; }
@font-face { font-family:'Literata'; src:url('/fonts/literata-italic.woff2') format('woff2');
             font-weight:400 700; font-style:italic; font-display:block; }
```

| role | family | weight | size |
| --- | --- | --- | --- |
| body / meta / labels | Literata | 400 | 15–16px |
| meta, hints (the italic voice) | Literata italic | 400 | 14–15px |
| track title, section heads | Fraunces | 500–600 | clamp(18px, 5vh, 26px) |
| transport numerals (`−5s`) | Fraunces | 500 | clamp(20px, 5.5vh, 32px) |
| speed options | Fraunces | 500 | clamp(16px, 4.4vh, 22px) |
| timecodes | Fraunces italic | 400 | 15px, `font-variant-numeric: tabular-nums` |

Sentence case everywhere, lowercase for labels and buttons (`library`, `add audio`,
`speed`). Letter-spacing normal. No small caps.

## 4. The noodle

The site's only ornament is a hand-drawn noodle squiggle in `currentColor`
(`fill:none; stroke:currentColor; stroke-linecap:round; stroke-linejoin:round`).

It appears here in three places:

- **Row dividers** — one squiggle at each of the two zone boundaries, `preserveAspectRatio="none"`,
  `vector-effect="non-scaling-stroke"`, `stroke-width:2.5`, `opacity:.35`,
  `width:calc(100% - 40px)`, height 10px.
- **The waveform itself** — the track's amplitude envelope drawn as a stroked outline, not
  a filled bar-graph. See §6.
- **Small dividers in the library list** between rows.

Squiggle generator: seeded PRNG so each divider/waveform is stable across renders.
Port of the site's `cyrb53(str)` hash + `mulberry32(seed)`; 5–9 cubic humps, amplitude
jittered ±30%, endpoints allowed to drift. Deterministic for a given seed string.

## 5. Layout

Root is `position:fixed; inset:0; height:100dvh; overflow:hidden` — a phone app, never a
scrolling document. Safe-area insets applied horizontally.

```
┌──────────────────────────────────────────────────────────┐
│ 5/12   zero to hearo                                      │  row 1
│        Nocturne in E-flat, Op. 9 No. 2    4:37 · m4a  library → │
│        speed   ×0.5   ×0.75   ×1.0                        │
│ ~~~~~~~~~~~~~~~~~~~~~~~~ noodle ~~~~~~~~~~~~~~~~~~~~~~~~~ │
│ 5/12            −5s        ▶        +5s                   │  row 2
│ ~~~~~~~~~~~~~~~~~~~~~~~~ noodle ~~~~~~~~~~~~~~~~~~~~~~~~~ │
│ 2/12   0:42.3  ~~~~~~~~waveform~~~~~~~~  4:37             │  row 3
└──────────────────────────────────────────────────────────┘
```

`grid-template-rows: 5fr 5fr 2fr` = exactly 5/12, 5/12, 2/12 (= 1/6) of the viewport height.

Horizontal padding: `clamp(16px, 3.5vw, 44px)` plus `env(safe-area-inset-left/right)`.

## 6. Components

### 6.1 Scrubber (row 3, bottom 1/6)

Single baseline row, `display:flex; align-items:center; gap:14px`:

```
0:42.3   [═══════ canvas: hand-drawn envelope ═══════]   4:37
```

- **Timecodes**: Fraunces italic, tabular nums, `opacity:.55`, `min-width:5.4ch`.
  While dragging, elapsed goes to `opacity:1` and shows centiseconds (`0:42.37`).
- **Canvas**: `flex:1; height:100%; touch-action:none; cursor:ew-resize`.
  Draw at devicePixelRatio. Buckets = `floor(cssWidth / 2)` (≈2px per bucket), each
  min/max taken from a precomputed 2048-bucket peak array (resampled, not re-analysed).
- **Waveform rendering**: one closed path — upper envelope left→right, lower envelope
  right→left — `stroke:currentColor; fill:none; stroke-width:1.5; stroke-linecap:round`.
  Add a deterministic ±0.75px vertical wobble per bucket (seeded by bucket index) so the
  line reads as drawn by hand rather than machined.
  - whole track: `alpha .22`
  - played portion: redraw the same path clipped to `x < playhead`, `alpha 1`
- **Playhead**: 2px vertical line, `currentColor`, full canvas height minus 8px,
  round caps. Drawn last.
- **HUD (fine-tune)**: during a drag, the right-hand timecode is replaced by
  `fine ×0.04` (italic, `opacity:.55`) with no layout shift. Below `×0.35` it shows
  "fine"; at/above `×0.35` it shows the normal duration.
- Empty state: a flat squiggle across the canvas at `alpha .22`, plus centred italic
  `add audio to begin` (Literata italic, 15px, `.55`) — and the whole row is inert.
- `role="slider"`, `aria-label="playhead"`, `aria-valuemin=0`, `aria-valuemax=duration`,
  `aria-valuenow`, `aria-valuetext="0 minutes 42 seconds"`, `tabindex=0`.
  Keyboard: `←/→` ±1s, `shift+←/→` ±5s, `home/end` = start/end.

### 6.2 Transport (row 2)

`display:flex; align-items:center; justify-content:center; gap:clamp(30px, 9vw, 110px)`.

- **−5s / +5s**: `<button>` with text `−5s` / `+5s`, Fraunces 500,
  `clamp(20px, 5.5vh, 32px)`, `min-width:88px; min-height:88px` (invisible hit area),
  `background:none; border:0`. On `:active` → `text-decoration: underline wavy 1.5px`
  + `translateY(1px)`. Press-and-hold after 380ms repeats every 110ms.
- **Play/pause**: inline SVG, 3px round-cap strokes, `clamp(46px, 12vh, 76px)`.
  Play = open triangle; pause = two rounded bars. Same `:active` treatment.
  `aria-label` toggles `play`/`pause`.
- Disabled (no track): `opacity:.22`, no underline.

### 6.3 Header (row 1)

`display:grid; align-content:center; gap:clamp(8px, 2.2vh, 22px)`.

- **Wordmark**: `zero to hearo`, Fraunces italic 400, 13px, `opacity:.45`,
  lowercase, absolutely positioned at the row's top-left. Decorative only.
- **Title line**: `flex; align-items:baseline; justify-content:space-between; gap:24px`.
  - left: track title, Fraunces 600, single line, ellipsis.
  - right: `<button>` `library →` — Literata italic 400, 15px, `.55`, wavy underline,
    `.5rem` left margin from the meta text it follows.
  - middle-right: meta `4:37 · m4a · 6.1 MB` Literata italic, 14px, `.45`.
- **Speed row**: `flex; align-items:baseline; gap:clamp(16px, 4vw, 36px)`.
  - `speed` label: Literata italic, 15px, `.45`.
  - three `<button role="radio">`s: `×0.5` `×0.75` `×1.0`, Fraunces 500,
    `clamp(16px, 4.4vh, 22px)`.
    - selected: `opacity:1` + wavy underline 1.5px, offset 4px, `aria-checked=true`
    - unselected: `opacity:.45`, no decoration, hover `.7`
  - `role="radiogroup"` with `aria-label="playback speed"`.

### 6.4 Library overlay

Full-screen sheet, `position:fixed; inset:0; background:var(--bg)`, `z-index:20`.
**No transition** — it appears instantly, like a navigation.

- Header: `library` (Fraunces 600, 26px) left; `close ×` right (Fraunces 300, 30px,
  `.55`, 44px target). Small italic subtitle: `3 pieces · 12.4 MB cached`.
- Rows (max-width 46rem, left-aligned, `padding-block: 14px`), separated by 8px-tall
  noodle squiggles at `.22`:
  - left: title (Fraunces 500, 17px) — `opacity 1` if it's the loaded track, else `.75`
  - second line: meta italic 14px `.45` — `4:07 · m4a · 6.1 MB · added 2 days ago`
  - right: `×` delete (Fraunces 300, 22px, `.25` → `1` on hover), 44px target.
  - whole row is a button that loads the track and closes the sheet.
- Empty state: centred `no audio yet` (Fraunces italic 20px `.5`) +
  `drop files anywhere, or` + the add button.
- Footer: `add audio files` button — **content-width, not full-bleed** (a full-width 3px frame
  is the loudest thing in the app and fights the typography).
  `border: var(--rule) solid currentColor; background:none; border-radius:0;
   padding: 12px 22px; font-family: var(--font-display); font-weight:500; font-size:16px`.
  This is the *only* boxed element in the app; it echoes the site's 3px blockquote rule.
  Beneath it, italic 13px `.45`: `mp3 · m4a · wav · ogg · flac · opus`
- Storage line, italic 13px `.35`: `persistent storage granted` /
  `grant persistent storage` (a wavy-underlined button).
- Drag-and-drop: entire window accepts `dragenter/dragover/drop`, shows a 3px solid
  inset outline frame + centred italic `drop to add` while hovering.

### 6.5 Portrait gate

```css
@media (orientation: portrait) { #rotate { display: grid } }
```
Fixed overlay, `var(--bg)`, centred column: `rotate ↻` (Fraunces 400, 44px),
`this app is meant to be held sideways` (Literata italic 15px, `.55`).
Audio keeps playing behind it. Never blocks desktop (landscape always matches).

## 7. Copy deck

Lowercase, no exclamation marks, no emoji, no "Oops!".

| key | text |
| --- | --- |
| empty title | `nothing loaded` |
| empty hint | `add audio to begin` |
| library title | `library` |
| library empty | `no audio yet` |
| add | `add audio files` |
| drop | `drop to add` |
| decoding | `reading {name}…` |
| error decode | `couldn't read that file — try mp3, m4a or wav` |
| error quota | `out of space — delete a piece first` |
| portrait | `this app is meant to be held sideways` |
| storage ok | `persistent storage granted` |
| storage ask | `grant persistent storage` |
| fine | `fine ×{factor}` |
| speed label | `speed` |
| seconds | `s` |

## 8. Interaction feel

- Every control is a real `<button>`; keyboard focus uses the UA outline with
  `outline-offset: 3px` (the site sets no custom focus ring and neither do we).
- `:active` states are the only "animation": a 1px downward shift and a wavy underline
  appearing. No fades, no easing.
- `prefers-reduced-motion` changes nothing because nothing moves.
- Haptics (`navigator.vibrate(8)`) on speed change, seek detents and library load — only
  where supported and never on scrub start (it would fire constantly).
