# Audio notes — measured, not assumed

All numbers below were measured in headless Chromium 159 (`AudioContext({sampleRate:44100})`,
`--autoplay-policy=no-user-gesture-required`) against `signalsmith-stretch@1.3.2`, on
2026-12-09. Do not re-derive from docs; these are probe results.

## 1. Time-stretch engine

**Choice: [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) v1.3.2** — MIT,
113 KB single ESM file with the WASM embedded as base64, installed as an AudioWorklet. No
separate `.wasm` fetch, no COOP/COEP, no SharedArrayBuffer. Licence-compatible and
genuinely state-of-the-art (phase-vocoder with a multi-stage approach; the author's
"Four Ways To Write A Pitch-Shifter" talk).

Rejected: `soundtouchjs` (audible warble at 0.5×), `rubberband-wasm` (GPL/LGPL, ~1 MB+),
`preservesPitch` + `playbackRate` on `<audio>` (fine as a fallback only), phase vocoder by
hand (months of tuning to reach worse quality).

Why it matters: at 0.5× a naive resampler drops an octave, which destroys the thing the
user is trying to learn. Signalsmith holds pitch, and its `formantCompensation` keeps
voices from sounding chipmunked.

### Setup (copy exactly)

```ts
import SignalsmithStretch from 'signalsmith-stretch';

const node = await SignalsmithStretch(ctx, {
  numberOfInputs: 1,          // MUST be 1 — see trap #1
  numberOfOutputs: 1,
  outputChannelCount: [2],
});
node.connect(ctx.destination);
```

### Trap #1 — `numberOfInputs: 0` silently kills the processor

With `numberOfInputs: 0`, `inputList` is `[]` and `inputList[0]` is `undefined`. Before
playback starts the segment is inactive and the worklet does
`inputs[c % inputs.length]` → `TypeError` inside `process()`. Chromium then stops calling
that processor **forever**: the node is silent and no error surfaces to the page. Verified:
peak output `0.0000`, and `inputTime` frozen at `0`.

Use `numberOfInputs: 1` and simply don't connect anything. `inputList[0]` is then `[]`,
`inputs?.length` is falsy, and the worklet takes the buffer-mode path. Never connect a live
source to this node.

### Trap #2 — `schedule()` reads `outputTime`, not `output`

The internal scheduler does `let outputTime = ('outputTime' in objIn) ? objIn.outputTime : currentTime`
while the README documents `output`. The provided `output` value *is* applied (it is
assigned onto the segment afterwards), but any work you do that depends on the library's
own notion of "now" will be off. Practical consequence: keep your own clock (see §3) and
treat `inputTime` as advisory.

### Trap #3 — the reported time leads the audible time

Periodic `'time'` messages are computed from `currentTime + outputLatency` and have
`inputLatency` added to the input position. Measured: after `schedule({input: 2.0})`,
120 ms later the message reported `2.219` while the true position was `2.12`
→ a constant **+~0.1 s** lead. But the message posted *by* `schedule()` itself reports the
exact requested time (it reported `2.000`). So the two disagree by ~0.1 s and the playhead
would visibly jump on pause. **Do not drive the UI from `inputTime`.**

### Trap #4 — it never stops at the end of the track

Past the end of the buffers it zero-pads and keeps advancing `inputTime` (measured
`240.495` on a 240 s track, output silent). End-of-track detection is our job.

### API surface that matters

| call | behaviour (verified) |
| --- | --- |
| `addBuffers([Float32Array])` / `addBuffers(chans, buffers)` | copies PCM into the wasm heap; returns new end time in seconds. 240 s stereo = **4 ms**, ~86 MB heap |
| `schedule({input, rate, active, output})` | seeks/plays; `output` defaults to now; 40 seeks in 1.2 s is stable with audio still flowing |
| `schedule({active:false, input})` | pauses; **no** further `'time'` messages are emitted |
| `setUpdateInterval(s, cb)` | cb gets the (leading) input time; default 0.1 s |
| `dropBuffers()` | frees everything; returns `{start,end}`; safe to re-`addBuffers` a different track |
| `latency()` | `0.12` s at the default preset; **0.152–0.155 s** with the aligned interval |

Both engines create the context with `latencyHint: 'playback'`: a larger hardware buffer costs
a little output latency but keeps the audio thread from missing deadlines during steady phone
playback.

Interval: use the aligned 1536-sample interval with `splitComputation: true` (configured
in `src/audio/stretchConfig.ts`). The default preset's 30 ms interval is not aligned to the
128-sample worklet quantum and scrambles phase at 1×; `preset: 'cheaper'` is clean at 48 kHz
but broken at 44.1 kHz. See §5.

## 2. Decode

`ctx.decodeAudioData(arrayBuffer)` resamples to the context rate — that's what we want,
because the worklet is configured from `sampleRate`. Measured: **1.87 s for a 4-minute
stereo WAV** (off the main thread, so the UI stays responsive; show a `reading …` state).

Mono and stereo both work; the worklet modulo-indexes channels.

After `addBuffers`, **drop the `AudioBuffer`** — keeping it doubles memory (the wasm heap
already holds a copy). Keep only the original file bytes (for re-decode after eviction) and
the peaks array.

Memory budget: stereo Float32 at 48 kHz ⇒ 384 KB/s ⇒ **92 MB per 4 minutes**. Refuse (with
a message) above **12 minutes** (`src/lib/limits.ts`); longer imports would approach the
point where iOS WebContent dies at 2048 MiB.

### 2.1 Screen recordings

Do **not** pass the `.mov` straight to `decodeAudioData()`. iOS writes a QuickTime-flavoured
`mp4a` version-1 sample entry that WebKit refuses, even though the AAC payload is fine; the
same samples in a plain `isom` MP4 decode. `src/audio/extract.ts` uses mediabunny 1.66.5 to
demux the audio track, discard video, and remux to an audio-only MP4 first. `BlobSource`
reads by range, so the video is never held whole.

Measured here against `e2e/fixtures/screen-recording.mov` (281,550 B, 12 s, 640×360 AVC +
AAC 48 kHz stereo, `ftyp qt`): full extraction → **195,542 B**, trim 2–8 s → **98,570 B**
and **6.00 s** of audio, no video track, output type `audio/mp4`. Chromium 159 decodes both;
Node 22 runs the same conversion in the vitest suite (no `AudioContext` needed). The
extracted audio is decoded and its peak envelope computed once for the trim sheet; only the
AAC bytes are stored, never the recording.

## 3. Clock ownership (the important architectural decision)

The engine owns `{ position, playing, rate }` in JS. The UI never asks the worklet for time.

```
play():   t0 = ctx.currentTime; p0 = position; playing = true
          schedule({active:true, input:position, rate, output: ctx.currentTime + LEAD})
          LEAD = 0.02  (omit for the first play to avoid a soft catch-up)
pos():    playing ? p0 + (ctx.currentTime - t0) * rate : position
pause():  position = pos(); playing = false; schedule({active:false, input:position})
seek(t):  position = clamp(t,0,dur); if (playing) restart clock at t; schedule({input:t, ...})
setRate(r): position = pos(); restart clock; schedule({rate:r, input:position})
```

`ctx.currentTime` advances at exactly real time and is immune to rAF jitter, so the playhead
is smooth at 60 fps with zero smoothing hacks — and it does not drift, because the audio
clock *is* the thing producing sound.

Drift guard: listen to `setUpdateInterval(0.25, cb)` and if
`|cb - 0.1 - pos()| > 0.35` snap `p0/t0` to the reported value. This catches the worklet
falling behind on a loaded phone without fighting the sub-50 ms jitter.

`ctx.currentTime` keeps advancing while the tab is hidden on desktop and Android, so playback
continues when the app is backgrounded; the playhead simply stops being redrawn (rAF is
suspended) and is kicked once on return. iOS is the exception: WebKit suspends the context
when Safari is backgrounded or the device is locked, and `currentTime` freezes with it. The
silent looping `<audio>` keep-alive and the Media Session metadata (`src/ui/mediaSession.ts`)
are the best available hold — see `docs/DECISIONS.md` §9.

End of track is detected twice for the same reason: the 100 ms ticker is throttled in a hidden
tab, so the `setUpdateInterval(0.25)` callback ends the track as well once our own clock
reaches the duration.

## 4. Scrubbing

Seeking is cheap (40 seeks in 1.2 s, no glitches): `schedule({input:t, rate, active})`.
Horizontal sensitivity is `secPerPx = duration / canvasWidth` — the waveform's own mapping, so
one finger pixel is one playhead pixel at rest (`docs/DECISIONS.md` §3).

Scrub feedback depends on state:

- **paused** → just move the playhead; no audio. On release, `seek(t)`.
- **playing** → call `seek(t)` at most every 55 ms (≈18 Hz). The natural pitch-warp of
  rapid seeking *is* the scrub sound and it tells the ear where it is. Add a 3 ms
  `gain` fade around nothing — don't; the stretcher's own crossfade handles it (verified
  no clicks at 18 Hz seek rate).

While scrubbing, do **not** run the end-of-track check (you are allowed to sit past the
end), and do not update `lastPlayedAt` more than once per gesture.

## 5. Rate model

Rates are exactly `0.33 | 0.5 | 0.6 | 0.75 | 0.9 | 1.0`. Pass them straight to
`schedule({rate})` — the worklet crossfades internally, verified: 400 ms of wall time moved the position `0.209 s`
at 0.5× and `0.418 s` at 1.0× (the shortfall is the 20 ms lead + message quantisation).

Keep a single code path through the stretcher at 1.0×. With the aligned interval and
`splitComputation: true`, 1× is bit-transparent after the ~0.3 s start-up (null-test windowed
SNR >100 dB at 44.1 and 48 kHz; peak parity with the source); the default preset is not.
`e2e/stretch-null.spec.ts` pins this. A true `AudioBufferSourceNode` bypass would be more
direct but adds a second PCM copy and a topology switch; it remains an option if a device is
CPU-bound.

## 6. Fallback engine

If `AudioWorklet`/WASM init throws (locked-down Safari, ancient WebView), fall back to a
`HTMLAudioElement` with `preservesPitch = true` and `playbackRate = rate`. Same interface,
same clock contract via `currentTime`. It cannot pitch-shift independently but it does
slow down, which is 90% of the app. Surface it as a one-line italic note in the library
sheet, not an error dialog.

## 7. Things we deliberately did not build (v1)

- Independent pitch shift / transposition — the stretcher supports `semitones` for free, so
  the *engine* exposes `setPitch()` but no UI. Half a day of work if wanted later.
- A/B loop points — `schedule({loopStart, loopEnd})` works natively; UI deferred.
- Waveform analysis on the main thread — peaks are computed once at import
  (`OfflineAudioContext` is unnecessary; use the decoded buffer directly) and stored.
