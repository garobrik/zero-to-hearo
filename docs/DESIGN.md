# Design language

Adapted from [garobrik.ca](https://garobrik.ca) — measured from its compiled CSS
(`pages_style-*.css`, Tailwind v4). The goal is not to copy the *content* of that site but
to make this app feel like it was printed by the same person: warm paper, ink, two serifs,
no chrome.

## 1. The three laws

1. **No chrome.** No background fills, no cards, no gradients, no decorative rules.
   `border-radius: 0` globally, with one requested exception: every `button` and `input`
   has a **5px** radius, including the boxed `add audio files` button. Naming and rename
   inputs also carry a soft `inset 0 0 3px 0 grey` shadow. Everything else stays square,
   and structure still comes from type and space.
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
  --stroke: 2px;          /* waveform stroke */
  --radius: 5px;          /* buttons and inputs only */
  --inset-shadow: inset 0 0 3px 0 grey;  /* naming / rename inputs */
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
| list padding, empty hints | `.35` |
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
| track title, section heads | Fraunces | 500–600 | clamp(22px, 5vw, 30px) |
| transport numerals (`−5s`) | Fraunces | 500 | clamp(28px, 5vw, 44px) |
| speed options | Fraunces | 500 | clamp(16px, 2.8vw, 22px) |
| play icon | stroke | — | clamp(64px, 10vw, 96px) |
| timecodes | Fraunces italic | 400 | 15px, `font-variant-numeric: tabular-nums` |

Sentence case everywhere, lowercase for labels and buttons (`library`, `add audio`,
`speed`). Letter-spacing normal. No small caps.

## 4. The line

The site's ornament is a hand-drawn line in `currentColor`
(`fill:none; stroke:currentColor; stroke-linecap:round; stroke-linejoin:round`). Here it
survives in exactly one place: **the waveform**, drawn as a stroked, slightly jittered
amplitude envelope rather than a filled bar-graph (§6.1). It is also the app's icon.

Decorative squiggles were tried and removed — row dividers, library row separators, an
empty-state placeholder, and wavy text underlines all competed with the type at phone
size. What is left: the header, transport and bottom controls separated by **whitespace
only**, and plain 1px solid underlines where a control needs to announce itself. Do not
reintroduce a wavy line.

## 5. Layout

Root is `position:fixed; inset:0; height:100dvh; overflow:hidden` — a phone app, never a
scrolling document. Safe-area insets are applied horizontally, and the header also respects
`env(safe-area-inset-top)`.

```
┌────────────────────────────────────────────────────────────┐
│ Nocturne in E-flat, Op. 9 No. 2             library →      │  row 1  auto
│                                                            │
│             −5s            ▶            +5s                │  row 2  1fr
│                                                            │
│                    ×0.33 ×0.5 ×0.6 ×0.75 ×0.9 ×1.0        │  row 3  auto
│ 0:42.3  ─────────── waveform ───────────  4:37             │  row 4  auto
└────────────────────────────────────────────────────────────┘
```

`grid-template-rows: auto minmax(0, 1fr) auto auto` (with
`grid-template-columns: minmax(0, 1fr)`): the header and the two bottom strips take their
intrinsic height, and the transport grows into what remains. `row-gap:
clamp(12px, 3.6vh, 26px)` keeps the bands apart; on short screens the gaps tighten before
the type does. This replaced the earlier 5/12, 5/12, 2/12 fractions.

Portrait is a supported layout, not a gate: the same grid renders at 390×844 and 375×667,
with the title ellipsising and the transport thirds narrowing.

Horizontal padding: `clamp(16px, 3.5vw, 44px)` plus `env(safe-area-inset-left/right)`.
Bottom: `env(safe-area-inset-bottom)` on `#app`, so the scrubber clears a home indicator.

## 6. Components

### 6.1 Scrubber (row 4, bottom strip)

Single baseline row, `display:flex; align-items:center; gap:14px`:

```
0:42.3   [═══════ canvas: hand-drawn envelope ═══════]   4:37
```

- **Timecodes**: Fraunces italic, tabular nums, `opacity:.55`, `min-width:5.4ch`.
  While dragging, elapsed goes to `opacity:1` and shows centiseconds (`0:42.37`).
  The total always stays `formatTime(duration)`, so the canvas cannot grow or shrink
  during a drag.
- **Canvas**: `flex:1; height:100%; touch-action:none; cursor:pointer` when loaded,
  `default` when empty.
  Draw at devicePixelRatio. Buckets = `floor(cssWidth / 2)` (≈2px per bucket), each
  min/max taken from a precomputed 2048-bucket peak array (resampled, not re-analysed).
- **Gesture scale**: `secPerPx = duration / canvasWidth`. At rest the playhead moves 1:1
  with the finger; the vertical exponential fine-tune slows that ratio, and wheel deltas
  use the same px→seconds mapping.
- **Waveform rendering**: one closed path — upper envelope left→right, lower envelope
  right→left — `stroke:currentColor; fill:none; stroke-width:1.5; stroke-linecap:round`.
  Add a deterministic ±0.75px vertical wobble per bucket (seeded by bucket index) so the
  line reads as drawn by hand rather than machined.
  - whole track: `alpha .22`
  - played portion: redraw the same path clipped to `x < playhead`, `alpha 1`
- **Playhead**: 2px vertical line, `currentColor`, full canvas height minus 8px,
  round caps. Drawn last.
- Empty state: only centred italic `add audio to begin` (Literata italic, 15px, `.55`) on
  an otherwise blank canvas — and the whole row is inert.
- `role="slider"`, `aria-label="playhead"`, `aria-valuemin=0`, `aria-valuemax=duration`,
  `aria-valuenow`, `aria-valuetext="0 minutes 42 seconds"`, `tabindex=0`.
  Keyboard: `←/→` ±1s, `shift+←/→` ±5s, `home/end` = start/end.

### 6.2 Transport (row 2)

`display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); container-type:size`. Each
of `−5s`, play/pause and `+5s` is a button filling exactly one third of the content width
and the full row height, with `display:grid; place-items:center` so its label sits in the
middle of the whole tap target. There are no gaps between the three targets.

- **−5s / +5s**: `<button>` with text `−5s` / `+5s`, Fraunces 500,
  `clamp(28px, 5vw, 44px)`, `background:none; border:0`. On `:active` → `translateY(1px)`
  only; no underline. Press-and-hold after 380ms repeats every 110ms.
- **Play/pause**: inline SVG, 3px round-cap strokes, `clamp(64px, 10vw, 96px)`.
  Width-driven sizes mean the transport is larger in landscape than in portrait.
  Play = open triangle; pause = two rounded bars. Same `:active` treatment.
  `aria-label` toggles `play`/`pause`.
- Disabled (no track): `opacity:.22`, no underline.

### 6.3 Header (row 1)

`display:flex; flex-direction:column; gap:2px`, aligned to the top of the screen with
`padding-top: calc(clamp(8px, 2.4vh, 16px) + env(safe-area-inset-top))`.

- **Title line**: `flex; align-items:center; justify-content:space-between; gap:24px`.
  - left: `<button>` wrapping the track title, Fraunces 500,
    `clamp(22px, 5vw, 30px)`, single line, ellipsis. Clicking it opens the library.
  - right: `<button>` `library →` — Literata italic 400, 15px, `.55`, **solid 1px
    underline at offset 3px**, with an invisible hit area around it.
- **Meta**: Literata italic 14px, `.45`, one line. It carries transient state notices only
  (`reading {name}…`, errors), never the track duration/format/size. Hidden when there is no
  notice.

### 6.4 Speed bar (row 3)

`display:flex; justify-content:flex-end; align-items:center`, sitting immediately above the
scrubber. No label.

- Six `<button role="radio">`s: `×0.33` `×0.5` `×0.6` `×0.75` `×0.9` `×1.0`, Fraunces 500,
  `clamp(16px, 2.8vw, 22px)`, each at least 44px tall.
- `gap: clamp(8px, 2vw, 24px)` — tight enough that all six fit on one line at 375px wide
  without dropping below 16px.
- selected: `opacity:1`, solid 1px underline; unselected: `opacity:.45`, hover `.7`.
- `role="radiogroup"` with `aria-label="playback speed"`.

### 6.5 Library overlay

Full-screen sheet, `position:fixed; inset:0; background:var(--bg)`, `z-index:20`.
**No transition** — it appears instantly, like a navigation.

- Header: `library` (Fraunces 600, 26px) left; `close ×` right (Fraunces 300, 30px,
  `.55`, 44px target). The small italic `3 pieces` count sits on the same baseline line
  as the heading; while a row is decoding that slot reads `reading {title}…` instead.
  The error line stays below.
- Rows (max-width 46rem, left-aligned), separated by padding alone, no rules:
  - first line: title (Fraunces 500, 17px) — `opacity 1` if it's the loaded track, else `.75`
  - second line: meta italic 14px `.45` — `4:07 · 6.1 MB`; `reading…` while that row is
    decoding (the row keeps its height, title goes to `1`). No spinner: the word is the
    state. The mime type and added timestamp remain in IndexedDB but are not displayed.
  - the title is a load `<button>`; the meta line below is display-only. Loading closes
    the sheet.
  - actions: `rename`, `download` and `delete` (Literata italic 14px `.55`, solid 1px
    underline, 44px targets). They sit on the title/meta line when they fit, and when
    they do not, all three wrap together onto one right-aligned line. `.lib-main` has a
    `16rem` flex basis, so 375px portrait wraps and 667×375 / 844×390 stay inline. No
    action is ever split from the other two.
  - `delete` always reads the whole word and opens a `role="dialog"` `aria-modal`
    confirmation labelled with the track title. `cancel` (`Esc` too) keeps the row and
    returns focus to the delete button; `delete` removes it. No arming timer, no `×`
    state.
  - rename swaps only the title line for an `<input>` prefilled with the current title
    and selected; the meta stays visible, the 44px title line keeps its height, and the
    action block does not move. Enter or blur commits, escape restores. The input is a
    sibling of the load button, never inside it. Rename and download are disabled only
    on the row being decoded (`loadingId`), so the loading row cannot change or export
    itself mid-read.
- Empty state: centred `no audio yet` (Fraunces italic 20px `.5`) +
  `drop files anywhere — screen recordings too`; the add button stays in the footer.
- Footer, normal: one row, storage on the left and `add audio files` on the right.
- Footer, naming: when exactly one file is picked or dropped, the footer becomes
  `name this piece` + a text input (Fraunces 500 17px, 1px underline, prefilled with the
  title derived from the filename and selected) + `add` and `cancel` (underlined text,
  44px targets, `add` at full opacity and `cancel` at `.55`). Enter submits, escape
  cancels, closing the library discards the pending file. Multiple files never queue:
  they import immediately with derived titles and are renamed per row afterwards.
  - `add audio files` button — **content-width, not full-bleed**, aligned bottom-right
    (a full-width 3px frame is the loudest thing in the app and fights the typography).
    `border: var(--rule) solid currentColor; background:none; border-radius:var(--radius);
     padding: 12px 22px; font-family: var(--font-display); font-weight:500; font-size:16px`.
    This is the *only* boxed element in the app; it echoes the site's 3px blockquote rule.
  - Naming and rename inputs: no border, no outline (including `:focus-visible`), no
    `min-height`, `padding: 4px`, `border-radius: var(--radius)` and
    `box-shadow: var(--inset-shadow)`.
  - Storage line, italic 13px `.35`: `persistent storage granted` /
    `grant persistent storage` (a solid-1px-underlined, 44px-tall button). Each section is
    `white-space:nowrap`; measured `is-stacked` toggling puts whole sections on their own
    lines and hides the `·`, so the phrase never breaks mid-word. Wide screens show one
    line with the dot.
  - No file-type list: the `accept` attribute and error copy carry the formats.
- Drag-and-drop: entire window accepts `dragenter/dragover/drop`, shows a 3px solid
  inset outline frame + centred italic `drop to add` while hovering.

### 6.6 Trim sheet

A full-screen sheet above the library (`z-index:30`), same paper/ink, `role="dialog"`,
`aria-modal`. It appears instantly and has no animation. It is used for screen recordings,
where the extracted audio is decoded once, the silent head/tail is detected, and the user
confirms what to keep.

- Header: `trim recording` (Fraunces 600, 26px) with an italic `source 0:12` subtitle;
  `cancel` on the right (Literata italic 15px, `.55`, 1px underline, 44px target).
- Stage: one DPR-correct canvas waveform drawn from the extracted audio's peaks with
  `envelopePath`, using the same 1.5px round-capped line as the scrubber. The excluded part
  is `.22` alpha, the selection is `1`. Two 2px vertical handle lines mark the ends, each
  with a ≥44px invisible hit area; dragging either clamps to a 0.5s minimum gap. The band
  caps at 17rem and centres, so portrait does not turn the handles into page rules.
- Times: Fraunces italic 15px tabular nums, `.55`, `0:02.00` / `0:08.00`, updated live with
  `formatTime(x, { centis: true })`.
- Footer: `use whole recording` at `.55` and `use selection` at `1`, both Literata italic
  15px with 1px underlines and 44px targets. The `add audio files` box remains the only
  3px box in the app.
- Phases: `reading recording…` while extraction/decode runs (static, centred; times and
  footer keep their height but are hidden), then the waveform, then `preparing…` while the
  trimmed remux/decode runs (waveform dimmed, every button disabled). Escape cancels before
  confirm. Cancelling adds nothing and leaves the library open.

## 7. Copy deck

Lowercase, no exclamation marks, no emoji, no "Oops!".

| key | text |
| --- | --- |
| empty title | `nothing loaded` |
| empty hint | `add audio to begin` |
| library title | `library` |
| library empty | `no audio yet` |
| library empty hint | `drop files anywhere — screen recordings too` |
| add | `add audio files` |
| name label | `name this piece` |
| name add | `add` |
| name cancel | `cancel` |
| row rename | `rename` |
| row delete | `delete` |
| delete confirm title | `delete “{title}”?` |
| delete confirm | `delete` |
| row download | `download` |
| drop | `drop to add` |
| decoding | `reading {name}…` |
| trim title | `trim recording` |
| trim source | `source {duration}` |
| trim reading | `reading recording…` |
| trim preparing | `preparing…` |
| trim use selection | `use selection` |
| trim use whole | `use whole recording` |
| trim cancel | `cancel` |
| error no audio track | `that recording has no audio track` |
| error unreadable video | `could not read that recording` |
| error silent | `that recording has no sound — apple music mutes screen recordings` |
| error huge recording | `that recording is huge — trim it in photos first` |
| error mixed batch | `add screen recordings one at a time` |
| row loading | `reading…` |
| error decode | `couldn't read that file — try mp3, m4a or wav` |
| error quota | `out of space — delete a piece first` |
| error rename | `could not rename that piece` |
| error download | `could not download that piece` |
| storage ok | `persistent storage granted` |
| storage ask | `grant persistent storage` |
| seconds | `s` |

## 8. Interaction feel

- Every control is a real `<button>`; keyboard focus uses the UA outline with
  `outline-offset: 3px`. The naming and rename text inputs are the exception: their
  outline is removed and the inset grey shadow carries the focus state.
- `:active` states are the only "animation": a 1px downward shift. No fades, no easing.
- Underlines are **solid, 1px, `currentColor`, offset 3px** — never wavy.
- `prefers-reduced-motion` changes nothing because nothing moves.
- Haptics (`navigator.vibrate(8)`) on speed change, seek detents and library load — only
  where supported and never on scrub start (it would fire constantly).
