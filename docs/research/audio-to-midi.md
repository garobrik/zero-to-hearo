# Audio → MIDI: "show me the notes in this moment"

Investigated 2026-12-09. Bytes are brotli q11 / gzip -9 via esbuild 0.25; timings measured
in Chromium 159 on 2 vCPU (no GPU), with "phone" as a 4× CPU-throttle proxy rather than a
real device.

## Verdict

A static app can produce a **useful sketch** of the notes in a 2–10 s window of solo piano,
guitar, or voice. It cannot reliably transcribe a dense pop mix, and it must not pretend to.

**Basic Pitch** (Spotify) is the only generalist polyphonic, instrument-agnostic library
shipping in the browser today. Its JS bindings are frozen at 1.0.1 (2022) while the Python
package reached 0.4.0 (2024) with a 230 KB ONNX model. Its piano F-measure **with offsets is
0.11** — pitches are usually right, note *lengths* are not.

Recommended path: **Tier 0 (live chroma, 0 KB) now, Tier 1 (Basic Pitch, windowed, on demand)
next.** Use the ONNX model + ORT WASM for deterministic CPU speed; use tfjs if total bytes
matter more than 2–4× speed. Eager growth is ~1–2 KB gzip; everything else loads only when the
user asks for notes.

## What it costs, honestly

Baseline shell: 49.2 KB brotli / 56.8 KB gzip.

| Option | Eager br | Lazy JS br | Model br | Runtime br | Lazy total br |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tier 0 DSP | +1–2 KB | 0 | 0 | 0 | **0** |
| BP + tfjs 3.21 WebGL | +1 KB | 215 KB | 106 KB | 0 | 321 KB |
| BP + tfjs 4.22 WASM | +1 KB | 277 KB | 106 KB | 107 KB | 490 KB |
| BP ONNX + ORT WASM | +1 KB | 33 KB | 107 KB | 2,449 KB | 2.59 MB |
| Kong fp16 + ORT | +1 KB | 33 KB | 45,027 KB | 2,449 KB | 47.5 MB |

Model bytes are not the problem (917 KB tfjs → 106 KB brotli; 230 KB ONNX → 107 KB). The
runtime is. All of it is lazy — the 57 KB shell does not double.

## Basic Pitch in detail

- npm `@spotify/basic-pitch@1.0.1`, **Apache-2.0**; weights ship in the package (917 KB), serve
  them yourself.
- Runtime is `@tensorflow/tfjs ^3.2.0`. tfjs 4.22 + WASM and + WebGPU worked in testing;
  **tfjs 3.21 + WASM fails** with "Unknown dtype undefined". Pin or dedupe tfjs or you get two
  copies.
- Input: mono **22,050 Hz**, 43,844 samples (1.988 s) per window, hop 36,164 (1.64 s), 30-frame
  overlap. Output: 172 frames × 88 pitches (MIDI 21–108) at 86.13 fps, plus 264-bin contours.
- `outputToNotesPoly` → `{startFrame, durationFrames, pitchMidi, amplitude, pitchBends?}`;
  `noteFramesToTime` converts to seconds. **It accepts a raw `Float32Array`**, so no `<audio>`
  element is needed — resample and downmix, then hand it the samples.

| Source | Acc / Fno / F | Note |
| --- | --- | --- |
| Solo piano (MAESTRO) | .38 / **.71** / **.11** | in-browser 2026: onset F1 .565–.882; onset+offset .035–.28 |
| Acoustic guitar (GuitarSet) | .70 / .79 / .56 | best case; chords are dense |
| Vocals | .63 / .52 / .35 | CREPE is better for f0 |
| Dense mix / stems | — | AMT Challenge F1 **.063** (MT3 .393, YourMT3 .594) |

The .71 vs .11 gap is the whole story: on a mix this is a hint, not "the notes". Sources:
Bittner et al. ICASSP 2022 (arXiv:2203.09893); independent piano test
pianotosheetmusic.com 2026-09-16; AMT Challenge arXiv:2603.27528.

### Alternatives

| Model | Browser | Size | Licence | When it wins |
| --- | --- | --- | --- | --- |
| CREPE | tfjs ports, unmaintained | ~0.4 MB–20 MB | code MIT, weights unclear | monophonic voice; cents, not chords |
| Onsets and Frames | `@magenta/music` 1.23.1 (2022) | 30–60 MB | Apache-2.0 code, NC weights | piano-only, Fno .952; stale API |
| Kong high-res | ONNX + ORT | 49.4 MB fp16 | weights CC BY 4.0, MAESTRO NC | piano-only, onset F1 .85–.99 |
| MT3 / YourMT3 | no JS port | large | Apache-2.0 / GPL-3.0 code | not static |
| SOME | ONNX | 472 MB | CC BY-NC-SA | singing-only, not shippable |
| DSP (YIN/chroma) | native | 0 | — | live pitch class, onsets; no polyphonic notes |

**Licensing caveat.** Basic Pitch's package is Apache-2.0, but it was trained on MAESTRO and
MedleyDB (CC BY-NC-SA). Whether those terms reach the weights is unsettled, and at least one
shipping 2026 project treats Basic Pitch and Kong as "not cleared to ship" commercially. Free
use is low-risk; monetising needs advice.

## Cost and UX

| Runtime, 5 s window | Desktop (this VM) | 4× throttle (phone proxy) |
| --- | ---: | ---: |
| ORT WASM, 1 thread | 0.5–0.9 s | 4.0–5.2 s |
| tfjs 4.22 WASM | 3.5–4.0 s | ~14–16 s (est.) |
| tfjs 3.21 WebGL | 73 s | not representative (software GPU) |

So: sub-second to ~2 s on a real desktop GPU/WASM; **a spinner on a phone** — ~4–6 s for a 5 s
window, ~8–9 s for 10 s, plus ~9 s of first-load. This is an explicit "analyse this bit"
action, never a live mirror. Memory: 441 KB of PCM plus ~50–150 MB inside the worker.

Quality by source: solo piano → right pitches, wrong durations, octave ghosts. Guitar → chord
tones plus ghosts. Vocals → usable. Full mix → mostly wrong. The UI must communicate that.

**Rendering**: canvas 2D, no library. Draw the 88×T activation heatmap first, then thresholded
note bars and names on top — that is more honest than hard rectangles, and it reuses the
approach in `waveform.ts`. ~100–150 lines.

**Real-time at 0.5×**: not with Basic Pitch. A 2 s window with a 1.64 s hop means ≥2 s of audio
(4 s wall at 0.5×) plus inference before a note can appear. Precompute the next 10–20 s and
drop notes within ~0.2 s of padded edges (the model trims 15 frames each side). For a live
readout, Tier 0 chroma off the existing `AnalyserNode` is the right tool: 2048 samples,
50–100 ms, pitch classes only.

**MIDI export**: a format-0 SMF writer is ~100–150 lines (header, track chunk, VLQ deltas,
tempo meta, note on/off, end). `midi-file` (MIT, 47 KB, last release 2023) is smallest;
`midi-writer-js` 3.2.1 (2026-03) is maintained. Defer it: **the piano roll is the product**;
exporting notes with wrong offsets overpromises. If it ships, label it "sketch", include
confidence, and do not quantise.

## Architecture

Behind `transcribe(blob, startSec, endSec) → Note[]`:

- The decoded `AudioBuffer` is dropped after `engine.load()`, so **re-decode the stored Blob**
  into an `OfflineAudioContext(1, ceil(windowDur * 22050), 22050)`, rendering only the window.
  That is ~1.9 s for a 4-minute file and belongs inside the spinner.
- Persist **notes, not 22.05 kHz PCM** (5.3 MB/min otherwise).
- Worker: transfer the mono `Float32Array` in, return notes in source seconds out.
- Serve model + wasm from `public/models/` and `public/ort/` with relative URLs (`base: './'`),
  cached in CacheStorage and versioned.
- Notes in IndexedDB, keyed `trackId|modelVersion|tileIndex` over fixed 8–10 s tiles. Fixed
  tiles mean overlap-merge and threshold re-filtering never need re-inference.
- Terminate the worker after 30–60 s idle.
- Degrade: a button ("analyse 4 s here"), progress, cancel; if it is slow, fall back to
  Tier 0 in one line. Default to single-thread WASM (no COOP/COEP), cap the window at 4 s on a
  slow device, never block playback.

## Tiers

| Tier | What | Lazy bytes (br) | Accuracy | Effort |
| --- | --- | ---: | --- | --- |
| 0 | live chroma/YIN from `engine.analyse()` — 12 pitch classes, onsets | 0 | monophonic f0 good, chord set rough, no note timing | 1–2 d |
| 1 | Basic Pitch windowed + piano roll | 0.32 / 0.49 / 2.59 MB | solo sketch; piano Fno .71, F .11; mix unusable | 3–5 d |
| 2 | Kong fp16 ONNX, piano-only | 47.5 MB | onset F1 .85–.99, onset+offset .54–.78 | 1–2 wk |

Full-track multi-instrument transcription (MT3/YourMT3) remains non-viable in a static app: no
JS port and large weights.

## Could not verify

Real-GPU and real-phone timings (no GPU here, 4× throttle is a proxy), Kong/Transkun speed,
CREPE's weight licence, and the legal reach of the NC training data. The 2026 independent piano
numbers come from the Python/ONNX backend of the same model, not the browser one.
