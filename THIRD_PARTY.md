# third-party notices

## bundled into the build

**signalsmith-stretch 1.3.2** — <https://signalsmith-audio.co.uk/code/stretch/>
Copyright © Signalsmith Audio Ltd. MIT licence.

This is the pitch-preserving time-stretcher: a C++ DSP library compiled to WebAssembly and
wrapped in an AudioWorklet. It ships inside `dist/assets/index-*.js` (the WASM is embedded as
base64), which is why this notice exists. Source: <https://github.com/signalsmith-audio/signalsmith-stretch>
(MIT).

## fonts (`src/fonts/`)

**Fraunces** — Undercase Type. SIL Open Font License 1.1.
**Literata** — TypeTogether for Google. SIL Open Font License 1.1.

Latin subsets fetched from Google Fonts. The Fraunces instances are pinned to the `SOFT=100`
axis to match the rounded terminals of garobrik.ca's display face. Licence text:
<https://openfontlicense.org>

## design reference

The visual language — cream/ink palette, Literata + Fraunces, wavy `currentColor` underlines,
the hand-drawn noodle, no radii or shadows — is adapted from
[garobrik.ca](https://garobrik.ca). The squiggle generator is a reimplementation of its
seeded-PRNG approach (cyrb53 + mulberry32), written from scratch here.
