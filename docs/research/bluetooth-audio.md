# Why the AudioWorklet time-stretcher stutters over Bluetooth on iOS Safari

Read-only inspection of `/home/dev/projects/one-offs/zero-to-hearo` @ `main` (2026-12-11), plus
WebKit Bugzilla. Line references are to the repo as found.

## TL;DR

The most likely cause is a **WebKit iOS bug, not the stretcher**: after the output route changes,
WebKit's iOS audio session never re-applies its 128-frame buffer-size request, and the whole
`AudioContext` renders garbled for its lifetime. Every diagnostic the app exposes still reads
normal. This is live and open as of Sept 2026 (bug 325501, iOS 26.7), it is the iOS twin of a bug
fixed for macOS in 2022 (241223), and it is decided by *the route active when the context first
starts rendering* — which for this app is page load, on the built-in speaker, before Bluetooth
exists.

The second most likely cause, and cheap to eliminate: the app passes an explicit `sampleRate` to
the constructor, which puts WebKit's (poor, historically glitchy) resampler in the path, and an
explicit rate that differs from the route's hardware rate is a known WebKit distortion trigger.

What is *not* the cause: output latency. See "Ruled out".

---

## 1. Ranked hypotheses

### H1 — Stale preferred-buffer-size after a route change (WebKit/iOS bug) — high confidence

**Mechanism.** WebKit asks CoreAudio for a 128-frame render quantum whenever Web Audio is live.
On iOS, `AudioSessionIOS::setPreferredBufferSize()` early-returns if the value is unchanged, and
`AudioSessionIOS` does not observe `AVAudioSessionRouteChangeNotification` — so the cache is only
reset on a media-services reset. When a Bluetooth route imposes a different IO buffer duration
(typically ~10 ms ⇒ 480 frames at 48 k, 441 at 44.1 k — neither is a multiple of 128), WebKit keeps
slicing 128-frame quanta into a callback geometry it did not ask for. The macOS twin of this
(241223) was fixed in 2022 by removing exactly that early return; the iOS path was not.

**Evidence.**
- WebKit 325501, *"[iOS] Web Audio output is permanently distorted after switching the route to
  AirPlay, if the AudioContext started rendering on the built-in speaker"*, filed 2026-09-28
  against iOS 26.7, still **NEW**. Reporter's diagnosis matches the macOS fix and points at
  `AudioSessionIOS::setPreferredBufferSize()` and the missing route-change observer.
- Key repro details from that bug, all of which fit this app:
  - distortion lasts for the lifetime of the context; survives new source nodes, `suspend()` /
    `resume()`, and routing away and back; **only a new `AudioContext` is clean**;
  - **clean if the route is already the remote one before the context starts rendering** — the
    route at first render decides the outcome, not the route at construction;
  - reproduces with a plain `OscillatorNode → destination`, no AudioWorklet, with
    `latencyHint: 'interactive'` *and* `'playback'`, at hardware rate and at an explicit 44100;
  - "In the distorted state the context reports state `running`, the expected `sampleRate`, and a
    `baseLatency` of 128 frames." → **your HUD will look perfectly normal.**
  - "Pages receive no route-change event, so they cannot detect the switch and rebuild the context
    themselves."
- WebKit 241223 (macOS, fixed 2022): `RemoteAudioDestination::render()` called with
  `numberOfFrames=480` instead of 128; "if I comment out the early return when
  `m_bufferSize == bufferSize`, the audio stays good."
- WebKit 154538 (iOS, 2016): on route change "the output unit will request fewer samples … and the
  Web Audio engine chokes"; also notes the **output channel count changes** with route.
- WebKit 251091 (iOS, fixed 2023) is the same failure shape from a different trigger: "the
  rendering quantum becomes 960 frames instead of 128 frames, which our code doesn't deal with
  well."

**Why it matches the symptom exactly.** Periodic sample slipping between the 128-frame graph and a
non-multiple-of-128 device callback produces *continuous, rate-independent* stutter plus broadband
artefacts. It is not the time-stretch ratio, so "every speed" is expected.

**Why it matches this app specifically.** `boot()` at `src/main.ts:626` calls `createEngine()` at
`src/main.ts:595`, which constructs the context at page load (`src/audio/engine.ts:322` →
`src/audio/context.ts:5-8`). Launch the app (or just leave it open) on the built-in speaker and the
context is born on the speaker route. Connect the BT speaker afterwards and it is permanently in
the bad state. Note the one thing this predicts that you can check in a minute: **cold-launching
the app with Bluetooth already connected should be clean.** If it is, H1 is almost certainly it.

**Caveats (marking as partial uncertainty).** The filed bug is against AirPlay, not A2DP; the
reporter's mechanism is inferred from source, not confirmed by Apple; and it does not, on its own,
explain why A2DP *specifically* is worst (it should apply to any route with a non-128 multiple
buffer). A2DP is the common route where CoreAudio's default IO buffer duration actually differs
from 128 frames, which is consistent.

### H2 — Explicit `sampleRate` + route rate mismatch — medium-high confidence, cheap to test

`src/audio/context.ts:5-7` passes `sampleRate` when the debug setting is not `native`. On a
Bluetooth route the hardware rate is often **44.1 kHz** while the app asks for **48 kHz** (or 32 k),
so:
- WebKit inserts its own resampler between the graph and the device. WebKit 219201: *"Poor
  resampling quality when using AudioContext sampleRate parameter … clear audible glitches."*
- WebKit 274507 (iPadOS 17.5 / iOS 18 beta, fixed 2024-05 → iOS 17.6/18.0): an `AudioContext` with
  an explicit 44100 plus an `AudioWorklet` in the graph is distorted — *even with no node created
  from the worklet*. Your 32 k debug setting is the analogous case with a bigger ratio.
- WebKit 258864 / 259899 explained the Bluetooth class of failure as *"the sample rate of the output
  device changing when a different route was selected"*; the reporter's workaround was to reopen the
  page with BT already connected, which yields `sampleRate` 44100 and clean audio. Same shape as H1:
  the context must be born on the route it will render to.

Also relevant: `decodeAudioData` already resamples to the context rate, so choosing the device rate
costs nothing in code — `stretchSettings()` recomputes block/interval per rate, and 1536 samples is
a multiple of 256 at both 44.1 k and 48 k (your `docs/research/audio-artifacts.md`).

Ruled out as *the* explanation only because it cannot produce stutter at 32 kHz-on-speaker being
clean and 48 kHz-on-speaker "occasionally clicking" while BT "goes to shit at all speeds" — unless
the BT route is 44.1 k, where the ratio is worse. This needs one measurement: `ctx.sampleRate` and
`ctx.baseLatency` at creation, with and without BT.

### H3 — `currentTime` dilation / discontinuity (render clock not 1:1 with wall time) — medium

The worklet's whole input-position mapping is `outputTime = currentTime + this.outputLatencySeconds`
(`src/audio/signalsmith-stretch.mjs:322`), then a per-quantum `_seek(bufferLength, rate)` of the
input window ending at `outputTime`. That is an **open-loop assumption that `currentTime` is a
truthful wall clock**. When it isn't, the stretcher is fed a jumped/discontinuous source window
every 128 frames, at a rate that is not the playback rate.

- WebKit 232728 (Safari 15, fixed 2021-11, regressed from 15.0): with certain BT speakers
  `currentTime` advanced **1.84 s per second**, audio cut out after a couple of seconds, and only a
  new context fixed it. Comment: "our WebAudio stack not dealing properly with the hardware sample
  rate changing."
- The app has a guard for exactly this: `StretchEngine.guard()` (`src/audio/engine.ts:139-153`)
  re-anchors the clock when |reported − clock| > `DRIFT_LIMIT` (0.35 s). If you see `drift` pinned
  at ~0.35 in the HUD over BT, H3 is live — but note the guard *masks* it by periodically jumping
  the playhead, which itself sounds like a skip.
- Note that this makes it a race between the main-thread clock and the audio-thread clock: any
  dilation shows up as `drift` growing monotonically.

Speculation: iOS 17/18 is unlikely to still have the 2021 1.84× bug, but "render clock pauses during
an interruption and then catches up" would be indistinguishable in this code.

### H4 — A2DP codec / encoder artefacts on time-stretched material — low-medium

Phase-vocoder output is spectrally dense with smeared transients and a raised noise floor between
attacks. SBC/AAC pre-echo and tonal masking turn that into warble/"birdies"/buzz that is much more
obvious than on a local speaker, and it is rate-independent. This predicts "warbly and gritty", not
"stutters". It is the cheapest hypothesis to falsify: force the element engine
(`src/audio/fallback.ts`) over the same BT speaker. If an unprocessed `AudioBufferSourceNode` /
`<audio>` of the same track sounds clean and the worklet's output does not, H4 is in play; if both
are bad, it is H1/H2 at the graph level. WebKit 258864 states outright: *"Audio played using the
HTML element is not affected by this."*

### H5 — The keep-alive `<audio>` element — low, but not zero, and one-line to test

`src/ui/keepAlive.ts` loops a **1-second, 8 kHz, mono** silent WAV (lines 3-4, 25-26) while playing.
It is a second AVFoundation renderer on the same `AVAudioSession`. It cannot itself garble the
graph, but it can:
- keep the session active across a route change at a moment the graph is not ready for;
- force an 8 kHz→48 kHz conversion inside the shared session;
- on iOS, a media element and a Web Audio context in one page share the process-wide
  `RemoteAudioSessionProxyManager`, so element playback can trigger session (re)activation and thus
  the route reconfiguration H1 describes.

HFP/A2DP switching is **ruled out**: there is no `getUserMedia` anywhere in `src/`, and `<audio>`
playback uses the playback category, which does not enable the hands-free profile. (Speculation:
unless some other page/extension holds a capture session, which WebKit 251091/2487 shows breaks
Web Audio globally.)

Test: change `SILENCE_RATE` to 48000 and see whether anything changes. If not, at least you removed
an unnecessary resampler from the session.

### H6 — CPU / "graph cannot keep up" — probably not, and your metric can't tell

`lateQuanta` is computed with `Date.now()` in the audio thread
(`src/audio/signalsmith-stretch.mjs:308-310`) against a threshold of 1.8 quanta = **4.8 ms at 48 k**
(line 43). Any route whose hardware callback is longer than 4.8 ms delivers quanta in *bursts*: 4
quanta rendered in <1 ms, then a ~10 ms gap. That gap exceeds the threshold, so `lateQuanta`
increments **once per hardware callback — roughly 100/s on a 10 ms buffer — with perfectly clean
audio**. The metric is calibrated to a 128-frame callback and cannot distinguish "graph too slow"
from "route uses big buffers". See §2.6.

---

## 2. Diagnostics, cheapest first

**2.0 — Three A/B tests that discriminate between the hypotheses in ~5 minutes.** No code.
1. Cold-launch the app (kill it from the app switcher) with Bluetooth **already connected**, play.
   Clean ⇒ H1/H2 (the route at first render decides), and the fix is "create the context late".
   Still bad ⇒ H1 is weaker; go to 2.2/2.3/2.4.
2. Launch on speaker, play, *then* connect BT (do not stop). Bad but (1) was clean ⇒ H1 confirmed;
   mitigation is "recreate the context on route change", not "tune the stretcher".
3. Same track through the element engine (`kind: 'element'`) over BT. Clean ⇒ the graph, not the
   codec (H4 out). Bad ⇒ H4 or a device-level problem.

**2.1 — Log the environment at creation and at every `play()`.** `ctx.sampleRate`,
`ctx.baseLatency`, `ctx.destination.channelCount`, `ctx.destination.maxChannelCount`, `ctx.state`.
Cheap, and immediately separates H2 (sample rate/baseLatency differs on BT) from H1 (all identical
while broken — which is what 325501 reports).

**2.2 — `currentTime` vs wall clock (highest information per line).** In the page, sample
`ctx.currentTime` and `performance.now()` every 100 ms for 5 s while playing over BT; compute the
slope. 1.000 ± 0.01 ⇒ H3 out. 1.05–1.85 ⇒ H3, and the stretcher is being fed at the wrong rate.
This is a 10-line debug panel addition and does not touch the audio path.

**2.3 — `getOutputTimestamp()`.** Supported in Safari since 14.1. Use it *only* to cross-check the
`currentTime` slope (`contextTime` / `performanceTime` ratio). Do **not** expect it to report the
A2DP link latency: the 150–300 ms lives below `destination` and, as far as I can tell, is not
represented there. **Speculation** about iOS specifics; verify on the phone by comparing to a
stopwatch or by A/V sync against a known event.

**2.4 — `outputLatency` is `undefined` on iOS before 18.4.** Implemented in WebKit only in Jan 2025
(285826), shipped in Safari 18.4. `src/audio/engine.ts:252` copies `this.ctx.outputLatency`
unconditionally and `src/ui/debug.ts:26-28` formats non-finite values as `'0.000'`, so **the HUD
silently prints `out 0.000` on every iOS 17/18.0–18.3 device** — including the user's phone. Fix
the formatter to print `—` and add `'outputLatency' in ctx` so you know whether the number means
anything. As it stands, `out` can never tell you about Bluetooth.

**2.5 — Count route evidence, not route events.** There is no route-change event on iOS Safari: no
`devicechange` for outputs, no `AudioContext.setSinkId`, and `enumerateDevices()` does not enumerate
outputs (your `docs/research/audio-capture.md` found the same on Chromium/Linux). `navigator.audioSession`
(Safari 16.4+) gives a *type*, not a route. So any "react to route change" plan has to be built out
of proxies: `statechange` to/from `suspended`, `interrupted` (if it fires — worth logging, it is
free), `visibilitychange`, and the timestamps of the user's own play taps.

**2.6 — Make `lateQuanta` mean something.** Replace the `Date.now()` gap test with something the
audio thread can actually know:
- count quanta where `currentFrame` (or `currentTime`) advanced by anything other than exactly 128
  samples — that is a *slipped render clock*, the signature of H3 and of H1's buffer misalignment;
- report `maxGapMs` since the last report rather than a count, so a 10 ms burst gap is visibly
  benign and a 200 ms gap is visibly not;
- optionally normalise the gap by the *observed* inter-burst period (an EMA of gaps) instead of a
  fixed 4.8 ms.
Until then, do not read a rising `late` over Bluetooth as evidence of CPU starvation.

**2.7 — A/B the stretcher itself.** Add a debug switch that bypasses the worklet: `OscillatorNode`
(or an `AudioBufferSourceNode` over the decoded buffer) → `gain` → `analyser` → destination on the
same context. If *that* is garbled over BT, the stretcher is innocent and only the context/route
matters (H1/H2). This is the single most decisive audio-domain probe and costs ~15 lines.

---

## 3. Mitigations, ranked by confidence × effort

**M1 — Stop creating the `AudioContext` at page load. Create it lazily inside the first play
gesture.** Confidence: high given 325501's "the route active when the context first starts rendering
decides". Effort: small. `boot()` currently awaits `createEngine()` (`src/main.ts:595`); move it to
the first `play()` and keep the engine in a nullable slot. Cost: the first play pays worklet
compilation + `addBuffers` (240 s stereo = ~4 ms per `docs/AUDIO.md`, so it is a non-issue); decode
must also move after the context exists (it already uses `this.ctx.decodeAudioData`) — or decode in
an `OfflineAudioContext` as the fallback engine does. This fixes "cold start with BT already
connected", which is the common case (people connect the speaker, then open the app).

**M2 — Rebuild the context when playback restarts after any interruption.** Confidence: high (the
only clean state is a new context). Effort: medium. On `play()`, if the context was ever
suspended/interrupted since the last render, or `document.visibilityState` changed, tear down and
recreate: `engine.dispose()` already closes the context and the whole `load()` path is re-entrant.
Cost: a gap of a few hundred ms and a re-upload of the track on every resume-after-interruption.
That is the honest price of the WebKit bug. Keep the old context alive until the new one is
`running` to avoid a silent failure. Note this cannot be driven by an event, because there isn't
one — so trigger it on user intent (play / seek / rate change after a `statechange`), not on a
timer.

**M3 — Never pass an explicit `sampleRate`.** Confidence: high that it removes a failure mode,
medium that it fixes *this* one. Effort: trivial (`src/audio/context.ts:5-7`; drop the debug
option, or keep it as a fault-injection switch). Rationale: (a) matches the hardware/route rate, so
no WebKit resampler (219201, 274507); (b) 258864's working configuration was exactly "BT connected
at load, `sampleRate` = 44100, clean"; (c) `stretchSettings()`/`intervalSamplesFor()` are already
rate-derived, and 1536 is a multiple of 256 at both 44.1 k and 48 k. Cost: quality/behaviour
depends on the route's rate (44.1 k over A2DP, 48 k on speaker), so the *analysis* and *block
timing* vary slightly per route — already handled. If the 32 k setting exists to reduce WASM cost,
keep it only as a deliberate experiment, not a default.

**M4 — On a Bluetooth route, use the element engine (or `AudioBufferSourceNode`) and give up the
stretcher.** Confidence: high that it works (258864: "audio played using HTML element is not
affected"; the reporter in that thread moved to `AudioBufferSourceNode` for the same reason).
Effort: low-to-medium, because *detection* is the hard part — you cannot query the route. Honest
options: (i) a user-visible "Bluetooth mode" toggle persisted in `debugSettings`/storage, defaulted
on after the user reports stutter; (ii) auto-switch only when you have positive evidence (a measure
mode: play a 1 kHz reference through the graph for 1 s and ask the user, or a `currentTime` slope
check + a `late`-with-`maxGap` sanity check); (iii) `navigator.audioSession` heuristics — not
reliable. Cost: `preservesPitch` playbackRate instead of a real stretcher (AVFoundation's WSOLA,
quality differs from Signalsmith and pitch/formant controls are gone), `position()` becomes
`currentTime`, and the A/V sync loses `outputLatency` compensation. Also: the element path has its
own first-play/route-switch bugs, just fewer.

**M5 — Keep the stretcher but render it offline.** Confidence: medium-high, effort high. Render the
time-stretched PCM in a Worker or `OfflineAudioContext` at the current rate, then play it with a
plain `AudioBufferSourceNode` at rate 1.0 — the graph becomes source→gain→destination, which is the
shape that survives BT (H1's failure is in the graph's device slicing, but a plain source is what
everyone's BT apps do). Cost: a gap on every rate change, CPU cost proportional to track length,
and you cannot do continuous pitch/rate automation. Worth naming because your own null test already
proves the stretcher can be run offline with 130 dB SNR (`docs/research/audio-artifacts.md`).

**M6 — Reduce graph cost anyway.** Cheap preset (`blockMs: 100`, `preset: 'cheaper'`), mono, and
`splitComputation` off/on. Confidence: low as a fix (H1 predicts CPU is irrelevant). Cost: audible
quality. Try only if 2.7 shows the plain-oscillator path is clean and the worklet path is not.

**What a browser cannot do — do not plan around these.** Cannot choose the output route (no
`setSinkId` on iOS), cannot enumerate routes, cannot detect a route change, cannot request an IO
buffer duration, cannot set A2DP latency, cannot force the link rate to 48 k, and (before 18.4)
cannot even read `outputLatency`. Bluetooth's 150–300 ms is entirely below `AudioContext.destination`
and is not negotiable from JavaScript. Therefore every real mitigation is either "make the context
be born on the right route" (M1/M2), "remove the resampler" (M3), or "leave Web Audio" (M4/M5).

---

## 4. Ruled out from the code, or by the platform

- **`latencyHint: 'playback'` is a no-op in Safari.** WebKit 214258 ("Add in latencyHint support for
  AudioContext") is still **NEW**; WebKit always asks CoreAudio for a 128-frame quantum when Web
  Audio is live (251091), and 325501 reports `baseLatency` = 128 frames regardless. So "we
  deliberately created a slow, high-latency context" is false on the phone, and the app's mental
  model of a large internal buffer is wrong on iOS. (`baseLatency` = 2.67 ms at 48 k.)
- **Bluetooth's large output latency cannot cause stutter by itself.** Deeper OS buffering is
  strictly more forgiving to a producer; the graph renders into a queue and never sees the route
  latency. The only way latency enters the graph is via `currentTime` correctness (H3) or via the
  buffer geometry changing (H1). Big-latency-destroys-the-stretcher is not a mechanism.
- **The worklet's `outputLatencySeconds` compensation is not route-related.**
  `signalsmith-stretch.mjs:235` sets it from the wasm `_outputLatency()` — a fixed algorithmic
  delay (0.12 s block / 0.152 s aligned, per `docs/AUDIO.md`) — and `:322` adds it to `currentTime`
  to find the sample the stretcher is *currently* producing. Bluetooth does not change it. It
  matters for the playhead lead (Trap #3), not for the glitch.
- **`schedule({output: currentTime})` is not the bug.** `play()` uses `now + LEAD`
  (`src/audio/engine.ts:191`) and `seek()` uses `now`; both are render-clock anchored, which is
  correct. They only misbehave if `currentTime` itself is wrong (H3).
- **HFP / narrowband fallback is ruled out.** No `getUserMedia` in `src/`; `<audio>` playback uses
  the playback category. (WebKit 285164 shows a capture session stealing the BT route on iOS 17/18,
  but nothing here captures.)
- **The keep-alive element is not making sound and its events are not wired to the engine**
  (`src/ui/keepAlive.ts:31-46`), so it cannot inject artefacts directly. Its indirect role (H5) is
  session/route activation, not signal.

---

## 5. iOS-specific facts worth pinning (all verified from WebKit Bugzilla unless noted)

| Fact | Status |
| --- | --- |
| Web Audio permanently garbled after a route change if the context first rendered on the speaker | **open**, 325501, iOS 26.7, Sept 2026 |
| Same class on macOS, from a stale cached buffer size | fixed 2022, 241223 |
| iOS twin of that fix was never made (`AudioSessionIOS` early return + no route observer) | per 325501's source reading — unconfirmed by Apple |
| `AudioContext()` at an explicit 44100 + a worklet = distortion | fixed 2024-05 (17.6 / 18.0), 274507 |
| Poor resampling quality with `sampleRate:` parameter | 219201, old but never contradicted |
| `currentTime` running 1.84× on BT speakers, audio cutting out | fixed 2021-11, 232728 |
| Explicit `sampleRate` + route change = wrong speed after the fact | 258864 / 259899, "fixed" 2023 but 258864 is still NEW |
| `AudioContext.outputLatency` | **Safari 18.4+** (Jan 2025, 285826) — `undefined` before |
| `getOutputTimestamp()` | Safari 14.1+ |
| `latencyHint` honoured | **no**, 214258 still NEW |
| Route-change event for pages | **none**; no `setSinkId`, no output enumeration on iOS |
| Media element playback survives the same route change | stated in 258864 ("not affected") |

---

## 6. If you only do three things

1. Cold-launch with BT connected vs. connect mid-session. That one test decides whether you are
   chasing a WebKit route bug (H1/M1/M2) or a stretcher/graph problem.
2. Add the `currentTime`/`performance.now()` slope readout and fix `seconds()` to print `—` for
   `undefined`; today the HUD's `out` is a lie on every iOS before 18.4.
3. Move context creation out of `boot()` into the first play, and drop the explicit `sampleRate`.
   Both are small, both are defensible on their own, and together they cover the most likely cause.
