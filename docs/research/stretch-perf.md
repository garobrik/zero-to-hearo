# Signalsmith Stretch 1.3.2 — where the time goes, what is worth changing

All timings are **mine**: 2-vCPU shared VM (noisy, ±20 %, I quote min-of-N). Native = g++ 15
`-O3 -ffast-math` x86-64; **wasm** = emsdk 4.0.13, Node 22, upstream `web/emscripten` build. The
VM is roughly iPhone-class per core (~0.7 GFLOP/s on a memory-bound loop), so ratios transfer
better than absolute "% of a core".

## 1. Where the time goes

Via the library's own `SIGNALSMITH_STRETCH_PROFILE_PROCESS_STEP` / `_ENDSTEP` macros (no source
change), 2 ch / 5760 / 1536, rate 1.0, 625 hops:

| phase | share |
|---|---|
| analysis FFT (2 × 6144-point real, incl. window) | **15 %** |
| spectrum→band, band→spectrum copies | 3 % |
| `rot` phase advance over all bands | 5 % |
| `inputEnergy` + identity `outputMap` | 2 % |
| preliminary phase-vocoder prediction (per channel) | **17 %** |
| main prediction, 8 chunks × 3072 bands (vertical phase propagation) | **40 %** |
| `prevInput = input` | 1 % |
| synthesis IFFT + overlap-add (2 × 6144) | **17 %** |
| per-sample `readOutput`/`moveOutput`/state swaps | inside the last step; ~4 % of wall time outside all hooks |

**~65 % band/phase processing, ~32 % FFTs.** So a perfect FFT buys ≤ 1.4×. The main-prediction
loop costs ~180 ns/band (~500 cycles), 5–8× more than its arithmetic implies: `getFractional<>`
interpolation and bounds checks dominate, not the maths.

## 2. Ranked wins

| # | win | speedup | conf. | effort | cost | fork? |
|---|---|---|---|---|---|---|
| 1 | Direct feeding instead of buffer-mode "seek every quantum" | **1.5–2.0×** | high (meas.) | S–M | none, null unchanged | **no** (JS only) |
| 2 | Specialise band loops for identity map / integer time-factor (drop `getFractional` lerps) | **1.13×** | high (meas., 1-line version) | M | none, bit-identical | yes |
| 3 | `-msimd128 -mbulk-memory -msign-ext -mnontrapping-fptoint -flto` | **1.10×** DSP only; 1.35× if the seek path stays | high (meas.) | S | none, null unchanged | yes |
| 4 | Bigger hop: interval 1536→2048 @ block 6144 | **1.31×** | high (meas.) | S | audible at 0.5× | no |
| 5 | Mono | 1.69× | high (meas.) | S | loses stereo | no (flag exists) |
| 6 | Two real channels in one complex FFT (Hermitian packing) | ~1.15× est. | med | M–H | rounding only | yes |
| 7 | Smaller block, same ratio: 4096/1024 | 1.09× | high | S | slightly coarser LF | no |
| 8 | Drop `stashedInput`/`stashedOutput` copies (2 allocations/hop) | ~3–5 % est. | med | S | none | yes |
| 9 | Hand-written SIMD in FFT butterflies/twiddles | 1.1–1.3× est. (ceil. ~1.4×) | low | H | none | yes |

Combined: **~2× from 1+2+3 with no quality loss**, ~2.6× with #4. That is near the 3–4× you
want, but only just.

**#1.** Buffer mode calls `_seek(bufferLength, rate)` then `_process(0, n)` every 128 frames:
57× more history copied per quantum than audio produced (`bufferLength` = 7296 samples/ch), and
`seek()` sets `didSeek`, so **every** hop runs a second analysis pass — measured **23 steps/hop
vs 20**, plus an O(7296·ch) copy per quantum. Node/wasm 7.79 % → 4.92 % of a core (1.58×),
native 3.40 % → 1.72 % (2.0×). `process(n, 128)` with n = round(rate·128) works because the rate
is inferred from `inputSamples/outputSamples`; `timeFactor = interval/inputInterval` stays
exactly 1.0 (rate 1) and 2.0 (rate 0.5) since 1536·rate is an integer. Null at rate 1.0 measured
**123 dB in both modes, identical residual**. Caveat: `rate × interval` must stay integral — at
1.0 feed exactly 128/quantum and never let rounding drift.

**#2.** At `semitones: 0` the map is the identity and prediction offsets are integers at both
1.0 and 0.5, so ~8 `getFractional` calls per band per channel compute `low+(high−low)*0` after a
`floor()` and two bounds checks. Adding `if (fractional == 0) return low;` to both overloads:
**11.5 %** (694.6→614.9 ms/20 s). Proper templating/direct indexing should give more.

**#3 SIMD, soberly.** `compile.sh` passes no `-msimd*` flags; the shipped 64 KB wasm has 27
`0xFD` bytes. Rebuilt with those flags it has 1588 and is **only 1.10× faster** on the DSP path
(4.92→4.47 %): LLVM can't do much with `std::complex`, per-band `sqrt`/division and gather-like
band indexing. It looks better (1.35×) only if the seek path is kept, whose memcpy/energy loops
vectorise. Hand SIMD on the scalar FFT ≈ 2–2.5× *on the FFT* = ~1.2–1.3× overall. No
correctness pitfall found: wasm SIMD gave **118.5 dB, the same null as wasm scalar**, and
`-ffast-math` (already shipped) gave 123 dB natively with or without vectorisation. No denormal
issue observed.

**Channels.** Mono is 1.69× faster, so channels ≈ 41 % of the cost. Sharing *analysis* (mid/side)
destroys the image — the library already phase-locks channels to the max-energy one ("all other
bins are locked in phase"). The exact version packs L+iR into one complex FFT, splitting via
Hermitian symmetry: halves the 32 % FFT slice for stereo, no image cost. No library option exists.

**Dead code, silence, newer versions.** `semitones: 0` already skips `mappedFrequencies` (peaks,
smoothing, map interpolation) and `processFormants`; proof little is left: +3 semitones costs only
**+4 %**. Only `rot` (5 %) and the identity-map pass (2 %) remain, which #2 absorbs. Silence
skipping *is* implemented (`silenceCounter`, early-out after 2·blockSamples = 240 ms) and works for
pause, but is unreachable in buffer mode (`inputSamples == 0` → `totalEnergy == 0` → counter never
advances). **Upgrading buys nothing**: `git log 222093b..HEAD` (1.3.2 → 1.4.0+) has no perf commits,
only `outputSeek()`, formant metrics and linear bumps; newer linear adds pffft/CMSIS-DSP/xsimd/
Accelerate backends that don't exist for wasm.

**FFT shape.** `configure()` asks `RealFFT::fastSizeAbove((block+1)/2)*2`; `SplitFFT` rounds up
to `multiple × 2^k` (k ≥ 4, multiple 1–8, 7→8). 5760 → **6144-point real FFT** = 3072-point
complex = 1024-point inner × radix-3 (`finalPass3`), with 384 samples (6.3 %) of zero-padding.
Measured ms/20 s at rate 1.0: 4096/1024 = 654, 5760/1536 = 710, 6144/1536 = 702, 8192/2048 = 747,
8640/2304 = 878 (→ 10240 = 2048×5, radix-5 tail), 6144/2048 = 540. Radix choice is a minor
effect; cost ≈ hops/s × FFT size. Powers of two buy nothing.

## 3. Build + shipping
```
git clone https://github.com/Signalsmith-Audio/signalsmith-stretch && git checkout 222093b
git clone https://github.com/Signalsmith-Audio/linear && git checkout 0.1.2
emcc web/emscripten/main.cpp -o web/emscripten/main.js -I. -I../linear \
  -std=c++11 -O3 -ffast-math -fno-exceptions -fno-rtti --pre-js web/emscripten/pre.js \
  --closure 0 -sSINGLE_FILE=1 -sMODULARIZE -sENVIRONMENT=web,worker -sNO_EXIT_RUNTIME=1 \
  -sFILESYSTEM=0 -sEXPORTED_RUNTIME_METHODS=HEAP8,UTF8ToString -sINITIAL_MEMORY=512kb \
  -sALLOW_MEMORY_GROWTH=1 -sMEMORY_GROWTH_GEOMETRIC_STEP=0.5 -sABORTING_MALLOC=1 \
  -sSTRICT=1 -sDYNAMIC_EXECUTION=0 -sEXPORT_NAME=SignalsmithStretch \
  [-msimd128 -mbulk-memory -msign-ext -mnontrapping-fptoint -flto]
make -C web release/SignalsmithStretch.mjs     # main.js + web-wrapper.js concatenation
```
Reproduced end-to-end with emsdk 4.0.13 (their script clones "latest"): 114.7 KB scalar
(78 KB wasm), 151.8 KB SIMD (106 KB wasm) vs shipped 113.9 KB / 64.5 KB (delta = newer emscripten).
`SINGLE_FILE` base64-inlines the wasm, so a fork drops straight into `src/audio/engine.ts`'s import
(vendor the `.mjs`, keep `signalsmith-stretch.d.ts`, no bundler config). MIT, keep the notice, note
the fork in `THIRD_PARTY.md`. SIMD fallback: `WebAssembly.compile` throws on unsupported SIMD, so
`try { import(simd) } catch { import(scalar) }` suffices; only matters for iOS < 16.4.

## 4. Not worth it
- **Rebuilding only for `-msimd128`** (1.10×) — take it as a free rider, not as the plan.
- **Power-of-two blocks / radix hunting** — measured, no win (8192/2048 was worse).
- **`splitComputation: false`** — same CPU (3.74 vs 3.81 %); it only spreads work within a quantum,
  which is what protects against clicks. Keep it on.
- **Upgrading the library** — no perf commits since 1.3.2.
- **Compiling out pitch-shift/formant/tonality** — already runtime-skipped; the whole path is +4 %.
- **Silence detection, denormal flushing, precision work** — no measurable cost or evidence of a
  problem; null test unaffected.

## 5. Biggest risk
The clicks may not be pure CPU budget. `seek()` per quantum plus two `std::vector` `assign`s
(`stashedInput`/`stashedOutput`, ~19 k floats reallocated per hop) put **latency spikes** in the
worklet, and a 512 KB heap under `ALLOW_MEMORY_GROWTH` can be reallocated mid-quantum. Fix #1
first and measure worst-quantum time, not average CPU. Also, "30–40 % of one core" cannot come from
the DSP alone (native 3.4 %, wasm 4.9 % here), so most of it is presumably the wrapper.
