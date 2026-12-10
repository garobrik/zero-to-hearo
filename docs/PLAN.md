# zero to hearo — plan

A phone-first (landscape) ear-training player. Static site, no backend. Upload audio, keep it
in a local library, play it back slowly **without changing pitch**, and scrub precisely.

Read `docs/DESIGN.md` before writing any UI and `docs/AUDIO.md` before touching audio.

## Architecture

```
Browser
├─ UI (vanilla TS, no framework)
│   rows built by src/ui/*, re-rendered from a single store
├─ store (src/state.ts)          tiny pub/sub, one AppState object
├─ audio engine (src/audio/)     SignalsmithStretch AudioWorklet; owns the clock
├─ library (src/lib/library.ts)  IndexedDB: metadata + peaks, audio bytes in their own store
└─ static assets                 fonts, 113 KB worklet bundle, no network at runtime
```

Build: **Vite + TypeScript**, output `dist/` — plain static files, host anywhere
(`base: './'` so it works from a subdirectory). No router, no CSS framework. Runtime deps:
`signalsmith-stretch` (the worklet) and `mediabunny` (lazy, screen-recording demux only).

Why not a framework: the only continuously-updating thing is a canvas playhead driven by
`requestAnimationFrame`. React would add 45 KB and a re-render per frame for no benefit; the
whole UI is ~1200 lines of DOM.

### Key decisions

| decision | choice | why |
| --- | --- | --- |
| time stretch | `signalsmith-stretch` 1.3.2 (WASM/AudioWorklet, MIT) | real pitch-preserving stretch, 113 KB, no COOP/COEP; see AUDIO.md |
| clock | `AudioContext.currentTime`, owned by the engine | smooth 60 fps playhead with no smoothing and no drift |
| waveform | precomputed 2048-bucket min/max in IndexedDB | instant render, no re-analysis on load |
| audio storage | original file bytes (`ArrayBuffer`, not decoded PCM) | 4–6× smaller; re-decode is ~2 s and only on load; no blobs cross IndexedDB (iOS) |
| screen recordings | mediabunny demux → audio-only MP4 → trim → store `m4a` | the video is never decoded, held whole, or stored; avoids WebKit's `.mov`/`mp4a` v1 rejection |
| peaks storage | `Float32Array` in IndexedDB | render is independent of decode |
| scrubbing | relative drag, incremental, exponential fine factor on vertical | see below |
| handedness | vertical drag up = finer, never absolute | absolute+predictive makes fine tuning impossible |
| state | single mutable store + subscribe | one source of truth; canvas reads engine directly |

### The scrub model (`src/lib/scrub.ts`)

Incremental, not absolute — this is subtle and important. If the position were computed as
`startT + (x - startX) * secPerPx * factor(dy)`, then changing `dy` midway would retroactively
re-scale all previous movement and the playhead would **jump** the instant the user starts
raising their finger. So we accumulate per-event deltas:

```
fine   = floorRatio ^ (dyUp / maxUpPx)        // 1.0 → 0.035, exponential = perceptually even
t     += (x - lastX) * secPerPx * fine
lastX  = x
```

`secPerPx = duration / canvasWidth` — the waveform's own mapping, so at `fine = 1` one finger
pixel is one playhead pixel (a 600 px drag covers whatever 600 px of the drawing is, at any
track length). At `fine = 0.035` the same drag covers 35× less. `maxUpPx = 0.6 * viewportHeight`.
Wheel deltas use the same scale.

Tap (`total movement < 8 px`) = absolute jump to the tapped fraction. Drag = relative.

## Interfaces (freeze these; phases compose through them)

```ts
// src/state.ts
export type Speed = 0.33 | 0.5 | 0.6 | 0.75 | 0.9 | 1;
export interface TrackRecord {
  id: string; title: string; fileName: string; mime: string; bytes: number;
  durationSec: number; sampleRate: number; channels: number;
  peaks: Float32Array;            // [min,max] interleaved, 2048 buckets
  addedAt: number; lastPlayedAt: number;
}
export interface AppState {
  tracks: TrackRecord[]; currentId: string | null;
  position: number; playing: boolean; rate: Speed;
  loading: string | null; loadingId: string | null; error: string | null;
  libraryOpen: boolean; scrubbing: boolean;
}
export interface Store {
  get(): AppState;
  set(patch: Partial<AppState>): void;
  subscribe(fn: (s: AppState) => void): () => void;
}
export function createStore(initial: AppState): Store;

// src/audio/engine.ts
export interface AudioEngine {
  readonly kind: 'stretch' | 'element';
  decode(data: ArrayBuffer): Promise<AudioBuffer>;
  load(buffer: AudioBuffer): Promise<void>;   // engine copies; caller may drop the buffer
  play(): void; pause(): void; seek(sec: number): void;
  setRate(rate: number): void; setPitch(semitones: number): void;
  position(): number; duration(): number; isPlaying(): boolean;
  onEnd(cb: () => void): () => void;
  dispose(): void;
}
export function createEngine(): Promise<AudioEngine>;

// src/lib/library.ts
export interface Library {
  list(): Promise<TrackRecord[]>;
  add(rec: Omit<TrackRecord,'id'|'addedAt'|'lastPlayedAt'>, blob: Blob): Promise<TrackRecord>;
  audio(id: string): Promise<ArrayBuffer>;
  rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<void>;
  touch(id: string): Promise<void>;
  usage(): Promise<{ usedBytes: number; quotaBytes: number; persisted: boolean }>;
  persist(): Promise<boolean>;
}
export function openLibrary(): Promise<Library>;

// src/lib/peaks.ts
export function extractPeaks(buffer: AudioBuffer, buckets?: number): Float32Array;
export function resamplePeaks(peaks: Float32Array, buckets: number): Float32Array;

// src/lib/format.ts
export function formatTime(sec: number, o?: { centis?: boolean }): string;  // "4:07" / "0:42.37"
export function formatBytes(n: number): string;

// src/lib/noodle.ts
export function noodlePath(seed: string, o: { width: number; height: number; humps?: number; amp?: number }): string;
```

## File map

```
index.html                     #app only
src/main.ts                    bootstrap + wiring
src/state.ts                   store
src/qa.ts                      window.__zth diagnostics (position, peak, rate, trackId)
src/styles/{tokens,base,components}.css
src/fonts/*.woff2              self-hosted variable fonts (Fraunces SOFT=100, Literata)
src/ui/{dom,shell,transport,scrubber,library,playhead,waveform}.ts
src/ui/{mediaSession,keepAlive}.ts   os media session + the silent background hold
src/audio/{engine,fallback,decode}.ts   decode.ts: buffer → {peaks, duration} helper
src/audio/extract.ts           lazy mediabunny: video → audio-only MP4, optional trim
src/lib/{format,scrub,trackTitle,peaks,library,noodle,trim}.ts   trim.ts: silence detection + range clamp
src/ui/trim.ts                 trim sheet (reading → waveform → preparing)
src/styles/trim.css            trim sheet styles
tests/*.test.ts                vitest (pure logic + fake-indexeddb)
e2e/{app,phase5,files,visual,screens}.spec.ts   playwright
e2e/fixtures/make-wav.ts       generates a deterministic 12 s stereo WAV
```

## Phases

Each phase ends with `npm run check` green and one commit.

**P1 — skeleton & design system.** Scaffold Vite/TS/vitest/playwright. Fonts. All three rows,
portrait layout, empty states, disabled transport — pixel-complete but
inert. `noodle.ts` + `format.ts` with tests. Screenshot the empty state at 844×390.

**P2 — data layer (TDD).** `scrub.ts`, `trackTitle.ts`, `peaks.ts`, `library.ts`, `state.ts`.
All unit-tested (`fake-indexeddb` for the library). No DOM.

**P3 — audio engine (TDD).** `engine.ts` (Signalsmith, clock ownership per AUDIO.md §3),
`fallback.ts`, `qa.ts`. Unit tests for the clock arithmetic by injecting a fake
`currentTime`. E2E smoke: decode a fixture, play, assert position advances 0.5× and audio
peak > 0.

**P4 — wire the UI.** header/transport/scrubber/library overlay against the store. All
interactions: play/pause, ±5 s (+hold-to-repeat), speed radio, waveform canvas + pointer
scrub, library list/load/delete/import/drag-drop, keyboard shortcuts.
E2E for each behaviour.

**P5 — QA hardening.** Full e2e suite, screenshots at 844×390 / 932×430 / 1280×800, dark
mode, portrait, empty/loaded/library/scrubbing states. Fix what the screenshots expose.
README + `docs/` polish. Commit screenshots.

**P6 — screen recording import.** Mediabunny demux/remux, silence-aware trim sheet, AAC
fixture and Node extraction test, trim screenshots. See `docs/DECISIONS.md` §12.

## Testing rules

- **Red/green.** Write the failing test first in P2/P3/P4. A phase is not done because the
  feature "works by hand"; it is done when the test that was red is green.
- Unit tests never touch the network, `AudioContext`, or a real filesystem.
- E2E drives the app like a user: real file input (`setInputFiles`), real pointer moves
  (`page.mouse`), real clicks. `window.__zth` is read-only diagnostics and must not be the
  only thing asserted — always assert something visible too.
- Screenshots are committed artifacts. Review them; do not just generate them.

## Out of scope for v1 (designed for, not built)

YouTube/Spotify import — extraction is impossible, capture is not: `docs/research/youtube-spotify.md`
and `docs/research/audio-capture.md`. The store already keys tracks by
`id` + `source`, so a remote provider can add records without touching the player.
Stem splitting → `docs/research/stem-splitting.md`; the engine boundary (`load(AudioBuffer)`)
is where a stem selector slots in. Audio→MIDI → `docs/research/audio-to-midi.md`; the seam is
`transcribe(blob, startSec, endSec) → Note[]`, re-decoding the stored bytes into a 22.05 kHz
offline context rather than keeping a second decoded copy in memory.
