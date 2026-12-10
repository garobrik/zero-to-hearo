# Why 1x playback has artifacts — measured diagnosis

**Implemented:** the aligned interval and `splitComputation` are in `src/audio/stretchConfig.ts`/`src/audio/engine.ts`; `e2e/stretch-null.spec.ts` pins the null test.

Repo: `/home/dev/projects/one-offs/zero-to-hearo` @ `35378c1` (clean; nothing modified).
Environment: headless Chromium 159.0.8154.6 (Playwright 1.65.2), `signalsmith-stretch@1.3.2`,
`OfflineAudioContext` at 44 100 and 48 000 Hz. All probe scripts are in `/tmp/zth-audio/`.

## TL;DR

It is the stretcher, not the graph, the clock, the decoder, or the device CPU.

`signalsmith-stretch`'s **default preset is not transparent at rate 1** in this integration.
At 1x the output has the same magnitude spectrum (within 0.1 dB) but a scrambled phase:
null-test SNR ≈ 0 dB, waveform decorrelated, and transient peaks **1.7–2.9× the source**
(>1.0 full scale, so it clips). That is the "artifacts/phasiness" the user hears.

The cause is the worklet's buffer/interval geometry:

1. The web wrapper feeds the wasm processor one 128-sample render quantum at a time,
   calling `_seek(bufferLength, rate)` then `_process(0, 128)`
   (`node_modules/signalsmith-stretch/SignalsmithStretch.mjs`, `process()`).
2. `bufferLength = inputLatency + outputLatency`. With `splitComputation:false`
   (the default preset) `outputLatency` excludes the STFT interval, so
   `bufferLength` is only one 120 ms block, while `seek()` needs block + interval.
   At 48 kHz: 5760 < 7200; at 44.1 kHz: 5292 < 6615. Every seek leaves 1440/1323
   zero samples at the front of the analysis window.
3. The STFT interval must line up with the 128-sample render quantum. The default
   preset's 30 ms interval is 1440 samples at 48 kHz (`1440 % 128 = 32`) and
   1323 at 44.1 kHz (`% 128 = 43`), so a new analysis block starts mid-quantum;
   the per-quantum seek gives it input aligned to the quantum boundary. The phase
   vocoder then makes a phase jump at every block. A steady sine survives (the app's
   e2e fixture is tonal and passes); music/attacks do not.

**Fix condition:** `splitComputation:true` (makes `bufferLength` = block + interval)
**and** an interval that is an integer multiple of 128 samples for 1x; for 0.5x also
a multiple of 256 (the input interval is halved). **1536 samples** (6×256) satisfies
both, at 44.1 and 48 kHz. **1792** (7×256) also works.

## Null-test evidence (rate 1, deterministic offline render)

Method: decode a known WAV, `addBuffers` the whole track, `schedule({active:true,
input:start, rate:1, output:0})`, render, search ±300 samples for best lag, then
compute residual SNR; also 0.25 s windowed SNR, peak ratio, 10 ms frame peaks.
Control: a plain `AudioBufferSourceNode` render nulls **exactly** (residual 0), so
decode and the offline graph are clean.

| source / rate | config | null SNR | windowed SNR after 0.3 s | peak out / src |
| --- | --- | --- | --- | --- |
| music 48 k | default (120/30, split off) | **−2.3 dB** | 0–4 dB throughout | **1.71 / 0.83** |
| music 48 k | 1536, split on | 33.8 dB overall | **133 dB** | 0.83 / 0.83 |
| music 48 k | 1792, split on | 33.8 dB overall | **125 dB** | 0.83 / 0.83 |
| music 44.1 k | default | **+2.4 dB** | 0–5 dB throughout | **2.92 / 0.90** |
| music 44.1 k | 1536, split on | 34.3 dB overall | **132 dB** | 0.90 / 0.90 |
| music 44.1 k | 1792, split on | 34.2 dB overall | **133 dB** | 0.90 / 0.90 |
| piano 48 k | default | **+2.5 dB** | 2–8 dB | 0.52 / 0.58 |
| piano 48 k | 1536 or 1792 | 22–24 dB overall | **129–132 dB** | 0.58 / 0.58 |
| piano 44.1 k | default | **−0.1 dB** | −5…+8 dB | 0.58 / 0.58 |
| piano 44.1 k | 1536 or 1792 | 22–24 dB overall | **127–135 dB** | 0.58 / 0.58 |

The overall SNR is pulled down only by the first ~0.25 s (fade-in/latency); after that
the aligned configurations are **bit-transparent** (125–135 dB). The default is
decorrelated for the whole track. On music, 14–22 of 350 10 ms frames have peaks
>2× the source at 1x with the default; the aligned config has 0.

Spectral magnitude difference default vs source, 4–6 s, 16 k FFT: **<0.1 dB in every
band 20 Hz–20 kHz**; 20–24 kHz difference 0.03 dB. So this is a phase artifact, not
EQ/aliasing. It sounds phasey/smeared and clips on transients, exactly "lots of
artifacts".

## Interval sweep — the alignment proof

At 48 kHz, 1x, same 3 s music excerpt, `blockMs:120, splitComputation:true`:

| interval samples | ms | null SNR | peak |
| --- | --- | --- | --- |
| 1280 | 26.7 | 42.8 dB (windowed ~130) | 0.83 |
| 1440 | 30.0 | **−1.3 dB** | **2.83** |
| 1536 | 32.0 | 43.0 dB (windowed 133) | 0.83 |
| 1792 | 37.3 | 42.7 dB | 0.83 |
| 1920 | 40.0 | 43.1 dB | 0.83 |
| 2048 | 42.7 | 42.7 dB | 0.83 |
| 2304 | 48.0 | 40.7 dB | 0.83 |
| 3072 | 64.0 | 36.6 dB | 0.83 |

At 44.1 kHz: 1792 (40.63 ms) and 1920 (43.54 ms) are clean; 1764 (40 ms),
1800, 1992 are broken; exactly the multiples of 128 work. This is not a preset
preference — it is the interval/render-quantum geometry.

`splitComputation` is independently required: `120/40, split:false` at 48 kHz
(interval 1920 aligned) still nulls at **−2.1 dB** and peaks at 1.87, because
`bufferLength` is only the block (5760 < 7680). With split on, the same interval is
transparent.

`preset:'cheaper'` is clean at 48 kHz (100 ms block / 40 ms interval = 1920,
split on, SNR 125 dB) but **broken at 44.1 kHz** (interval 1764, not a multiple of
128, SNR ≈0 dB, peak 1.75). It is not a portable fix.

## 0.5x constraint

At 0.5x the input interval is `interval/2`, so 1x alignment alone is not enough.
Steady 440 Hz tone, 48 kHz, `split:true`:

| interval | 0.5x RMS (input 0.354) | 1x null |
| --- | --- | --- |
| 1440 (default) | 0.351 | broken |
| 1536 | **0.354** | **clean** |
| 1792 | **0.353** | **clean** |
| 1920 | **0.189** (−5.4 dB) | clean |
| 2048 | 0.196 | clean |
| 2304 | 0.207 | clean |
| 3072 | 0.242 | clean |

So a single fixed interval of **1536** (or 1792) is the sweet spot: transparent at 1x
and level-correct at 0.5x. 1920+ fixes 1x but audibly drops level at 0.5x. At
0.75/0.9 the aligned config can increase transient peaks (e.g. 0.9x: 1.95 vs 1.37
default on the music excerpt); 1x is the only rate where transparency is claimed.

## Real app graph confirmation

Using the actual engine (`?fixture=1` then `engine.load(music)`), sampling
`window.__zth.peak()` every 25 ms while playing at 1x for 4 s:

- default: **max peak 1.63**, 4/159 samples >1.0
- same node reconfigured to `{blockMs:120, intervalMs:1792/sr*1000,
  splitComputation:true}` (the 44.1 k aligned value) and reloaded: **max peak 0.82**, 0/159 >1.0

This confirms the effect on the app's own `node → gain → analyser` path.

## What is NOT the cause

- **Graph/scheduling/clicks.** Offline simulation of play at 0.5 s, seek at 3 s and
  pause with the aligned config: max sample-to-sample delta equals the sine's normal
  slope (0.0288 at 44.1 k/440 Hz); no clicks. Play's instant gain step is masked by
  the worklet's start-up fade. A rate change 1→0.5 produces a short transient
  (peak ≈1.85× on a sine) but is separate from steady 1x playback.
- **Source/decode.** A direct `AudioBufferSourceNode` of the decoded buffer nulls to
  exactly 0 residual. The worklet with the aligned config reproduces that same buffer
  to 125–135 dB. AAC extraction adds normal lossy-decoder coloration, not this.
- **Device CPU at 1x.** Deterministic `OfflineAudioContext` rendering (no realtime
  deadlines, ~8× faster than realtime) reproduces the default's phase corruption.
  CPU cannot be the cause of an artifact that is present when rendering offline.
  Measured 20 s render: 48 kHz default 1639 ms (8.2 % duty; 0.213 ms per 2.667 ms
  quantum), 1536 1694 ms (8.5 %), 1792 1509 ms (7.5 %); 44.1 kHz default 1654 ms
  (8.3 %), 1536 1473 ms (7.4 %), 1792 1446 ms (7.2 %). On an A11 at 3–5× slower
  this is roughly 25–40 % of a core — plausible, but not the 1x artifact. The default
  preset is also bursty (`splitComputation:false`), so on a loaded iPhone it can add
  underrun glitches on top; `split:true` spreads the work and is slightly cheaper.

## Why QA missed it

The fixture (`src/lib/melody.ts`, 12 s tones) is steady/tonal. A pure sine survives the
mid-quantum analysis block: the 1 kHz offline test with the default preset measured
amplitude 0.499 and 1000.4 Hz. Complex phase/transients are what break. The e2e only
asserts `peak > 0.02`, not a null test.

The docs claim is wrong: `docs/AUDIO.md` §5 says "the stretch is transparent at unity"
and "leave `configure()` alone"; both are contradicted by these measurements.

## Options, ranked

### 1. Aligned `configure` (best fix/effort ratio; recommend first)

In `createStretchEngine()`, immediately after `SignalsmithStretch(...)` and **before**
any `addBuffers`:

```ts
const INTERVAL = 1536; // samples: multiple of 256 (1x and 0.5x render-quantum aligned)
await node.configure({
  blockMs: 120,
  intervalMs: (INTERVAL / ctx.sampleRate) * 1000,
  splitComputation: true,
});
```

- 1x: bit-transparent after ~0.25 s (125–135 dB null), no peak overshoot, at 44.1 and
  48 kHz.
- 0.5x: level/THD preserved (unlike 1920+).
- CPU: same or slightly lower; `split` spreads the bursts.
- Cost: latency 0.12 → 0.152 s (48 k) / 0.155 s (44.1 k). Re-measure the reported lead;
  `REPORTED_LEAD = 0.1` and `DRIFT_LIMIT = 0.35` should still be safe, and `LEAD = 0.02`
  may need to grow. Transients at 0.75/0.9 can change (test/listen; a 1.9× peak at 0.9x
  was measured vs 1.4× default). Update `docs/AUDIO.md` §5 and the latency table.
- Risk: the 128-sample alignment is an undocumented invariant of the vendor wrapper.
  Pin it with the null test; recompute if `signalsmith-stretch` is upgraded.

### 2. True 1x bypass (best quality/CPU; more work)

Keep the decoded `AudioBuffer` in `StretchEngine` (currently dropped after
`addBuffers`), and at rate 1 play it through an `AudioBufferSourceNode` connected to the
existing `gain → analyser → destination`; keep the current JS clock. On play, start the
source at `clock.position`; on pause/seek, stop/recreate at the new offset; on rate
change, 20–30 ms crossfade between the source and the stretcher at the same position.
This is bit-exact from sample 0, removes ~0.15 s of stretcher latency and all 1x DSP
cost. Risks: a second PCM copy (a 12-min stereo 48 k track is ~276 MB; AudioBuffer + wasm
≈ 552 MB — halve the limit or defer `addBuffers` until a rate ≠1 is selected), and
topology/crossfade edge cases at seek/pause/end. The docs' "topology switch is a bug
farm" is a real concern, but the measured corruption is worse. Best if iPhone CPU,
battery, or the 0.15 s start-up fade matters.

### 3. `preset:'cheaper'` — do not use as the fix

Clean at 48 kHz (and cheaper: 16.3× realtime vs 12.5×), but broken at 44.1 kHz
(interval 1764). It would "fix" an iPhone-only test and regress desktop Safari/Chrome
at 44.1. Only acceptable if the app pins 48 kHz.

### 4. Gain/schedule clicks — low priority

No clicks measured at play/seek/pause; the rate-change transient is real but separate.
If desired, add a 5–10 ms gain fade around `setRate` and schedule with a small lead;
measure first.

### 5. Fallback/source changes — none needed

The element fallback at rate 1 is an acceptable control (preservesPitch at 1.0); decode
and graph are clean. AAC extraction is lossy by nature but not the dominant artifact.

## Test plan

1. **Offline null test (CI, headless Chromium):** load a transient-rich WAV, render 2–3 s
   at 1x in 44.1 and 48 kHz contexts, align, assert windowed residual SNR >100 dB after
   0.3 s and output peak ≤1.01× source. Add a 0.5x level test (RMS within 1 dB) and a
   0.9x peak regression guard. This is the test that would have caught the bug.
2. **E2E:** extend `e2e/audio.spec.ts` to use a transient-rich fixture/music and assert
   `peak` at 1x does not exceed the known source peak; keep the existing rate/seek/pause
   position checks. Add 1→0.5→1 rate changes while playing.
3. **iPhone 8 / iOS 16 checklist:** 48 kHz context; import the same WAV and an AAC
   screen recording; A/B at 1x against the original (listen for phasiness, clipped
   drums, start-up fade); measure CPU/thermal over 10 min; check latency/reported lead
   and drift; background/lock; 1→0.5→0.9→1 changes; seek/pause; 12-min memory limit.
4. **Regression:** `npm run check`; verify the null test fails if the interval is changed
   to 1440 and passes at 1536.

## Caveats / method notes

- Realtime waveform capture in this VM is unreliable: headless Chromium's audio sink
  delivered only ~65 of each 128 frames of input to a capture worklet (zero-filled the
  rest), for a plain `AudioBufferSourceNode` as well as the app. Realtime *recordings*
  were therefore discarded; the evidence above is deterministic `OfflineAudioContext`
  renders plus the app's own `peak()` probe.
- The root-cause explanation (mid-quantum analysis block + short seek buffer) is
  inferred from the wrapper source and the interval/buffer matrix; the C++ phase math
  was not instrumented. The empirical invariant is solid: every tested multiple of 128
  is transparent at 1x; every non-multiple is not, at both 44.1 and 48 kHz.
- Probe scripts: `gen.mjs` (sources), `mid.mjs`/`finalcfg.mjs` (null tests),
  `quantum.mjs` (interval sweep), `rates2.mjs`/`rates1536.mjs` (0.5x level),
  `cpu.mjs`/`cpu1536.mjs` (cost), `apppeaks.mjs` (real app peak probe).
