# third-party notices

The original code and assets in this repository are released under the
[Unlicense](LICENSE). The components below keep their own licences; their full texts live in
the `LICENSE-*` files and are copied into `dist/` at build time, so the deployed site serves
them alongside the app.

## bundled into the build

**signalsmith-stretch 1.3.2** — <https://signalsmith-audio.co.uk/code/stretch/>
Copyright © Signalsmith Audio Ltd. MIT licence.

This is the pitch-preserving time-stretcher: a C++ DSP library compiled to WebAssembly and
wrapped in an AudioWorklet. It ships inside `dist/assets/index-*.js` (the WASM is embedded as
base64), which is why this notice exists. Source: <https://github.com/signalsmith-audio/signalsmith-stretch>
(MIT). Full text: `LICENSE-signalsmith.txt`.

The worklet wrapper (`web/release/SignalsmithStretch.mjs` upstream) is vendored at
`src/audio/signalsmith-stretch.mjs`, taken from release 1.3.2, upstream commit `222093b`. We
changed one thing: buffer mode now feeds the library directly instead of copying a full history
window and re-seeking every render quantum.

**mediabunny 1.66.5** — <https://github.com/Vanilagy/mediabunny>
Copyright © 2026-present Vanilagy. Mozilla Public License 2.0 (MPL-2.0).

A TypeScript media toolkit used only to demux and remux iOS screen recordings into
audio-only MP4 files before decoding. It is imported lazily, so it ships as its own
`dist/assets/src-*.js` chunk (about 764 KB, 195 KB gzipped) that is never fetched on a
normal audio import. The package is used unmodified; its full MPL-2.0 text is in
`LICENSE-mediabunny.txt`. MPL-2.0 is file-level copyleft: the licence applies to
mediabunny's own files, not to this application's code that merely imports it.

## fonts (`src/fonts/`)

**Fraunces** — Undercase Type. SIL Open Font License 1.1.
**Literata** — TypeTogether for Google. SIL Open Font License 1.1.

Latin subsets fetched from Google Fonts. The Fraunces instances are pinned to the `SOFT=100`
axis to match the rounded terminals of garobrik.ca's display face. Licence text:
<https://openfontlicense.org>

## test fixtures

`e2e/fixtures/screen-recording.mov` is a 12 s synthetic SMPTE colour-bar/countdown test
pattern with a constant 440 Hz tone. It contains no third-party performance or recording; it
exists to exercise the version-1 `mp4a` container path.

## design reference

The visual language — cream/ink palette, Literata + Fraunces, solid 1px `currentColor`
underlines, the hand-drawn noodle, 5px button/input radii and the input inset shadow — is
adapted from [garobrik.ca](https://garobrik.ca). The seeded-PRNG jitter in the waveform
envelope is a reimplementation of its approach (cyrb53 + mulberry32), written from scratch
here.
