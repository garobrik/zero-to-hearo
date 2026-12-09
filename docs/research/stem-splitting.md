# In-browser stem splitting: how small can it get?

Investigated 2026-12-09. Sizes are measured file sizes; SDR figures are cSDR (museval v4).
The answer to "how small" is **12.9 MB of int8 weights for a full 4-stem model**, or **~3.4 MB**
if we accept a badly-downgraded research student.

## Verdict

| Tier | Model | Transfer (brotli) | 4-min track, laptop | Phone |
| --- | --- | --- | --- | --- |
| **4-stem, best size/quality** | **SCNet-S int8, 12.9 MB** | ~15.5 MB | 10–40 s (WebGPU), 2–3 min (WASM) | 1.5–6 min, fits RAM |
| 4-stem, best quality that fits | htdemucs fp16, 91 MB | ~92 MB | 78 s (4-thread WASM) | **OOM** (needs ~2.5 GB) |
| Vocal-only / karaoke | MDX-Net Kim_Vocal_2 fp16, 33.4 MB | ~34 MB | 60–90 s (WebGPU) | 3–10 min |
| Toy-smallest 4-stem | distilled 0.86 M student, 3.4 MB | 3.4 MB | realtime-ish | fine (3.8 dB SDR) |

**The headline: SCNet-S beats htdemucs on both size and quality.** 10.1 M params, 12.9 MB
int8, ~9.0 dB average SDR vs htdemucs' 7.5 dB, at 1/13th the bytes. htdemucs is the wrong
model for a browser regardless of its fame.

## Candidate detail

| Model | Arch | Params | fp32 / fp16 / int8 | Window | SDR |
| --- | --- | --- | --- | --- | --- |
| **SCNet-S** | band-split conv + 12 BiLSTM, complex spec | 10.1 M | 42.8 / 23.2 / **12.9 MB** | 11 s | 9.9/9.4/8.4/6.2 |
| htdemucs | hybrid waveform+spec U-Net + transformer | 42 M | 169 / 91 / 84 | 7.8 s | 8.5/10.0/9.8/6.4 |
| htdemucs_ft | 4 specialists | 4×42 M | 4×91 | same | 9.2/10.1/10.4/6.3 |
| MDX-Net (Kim_Vocal_2) | TFC-TDF U-Net on spec | 16.7 M | 66.8 / 33.4 / — | 5.9 s | vocals only ~9–10 |
| Open-Unmix umxhq | BiLSTM on magnitude spec | 8.9 M | 35.6 / 17.8 **per stem** | flexible | 6.8/6.1/5.0/3.4 |
| Spleeter 4stems | TF1 U-Net | 9.8 M×4 | 39.4 / 19.7 per stem | 512 frames | 5.9 avg |
| Band-SCNet (2025) | causal SCNet | 2.59 M | ~10 MB fp32 | causal | 7.79 (no weights released) |

Notes that change decisions:

- **htdemucs ONNX export is a minefield**: complex STFT has no ONNX equivalent, no ISTFT op
  exists, dynamic segment length triples the attention graph, and the exported scatter/STFT
  nodes can't be placed on the WebGPU EP. A working recipe exists (host-side STFT/iSTFT, fixed
  `[1,2,343980]` input, opset 17, pinned CPU prologue to avoid fp16 NaNs) but it's a project.
- **Open-Unmix's "fails to export because LSTM" is obsolete** — exports work now (4e-6 max
  diff). The problem is runtime: a BiLSTM on WebGPU is a serial chain of tiny dispatches that
  starved the compositor (13 s/slice). CPU only. Dead end for UX.
- **MDX-Net is the pragmatic vocal-only choice** — ONNX-native, and the `UVR_MDXNET_KARA_2`
  "karaoke" variant exists for a smaller download.

## Runtime

Use **`onnxruntime-web` 1.29+ directly**. Not transformers.js (no separation pipeline), not
tfjs (no viable Spleeter path), not hand-written WASM.

- WebGPU EP when available, WASM SIMD+threads fallback.
- LSTM got a WebGPU kernel only in May 2026 and fp16 LSTM in Nov 2026 → SCNet needs a very
  recent ORT, and **silently falls back to CPU per-op** if placement fails. Always assert the
  "all nodes placed on WebGpuExecutionProvider" log; a silent fallback turns 20 s into 5 min.
- **Memory is the binding constraint, not speed.** iOS kills WebContent at 2048 MiB.
  htdemucs peaks ~2.5 GB → every iPhone dies. MDX-Net peaks 1.2–1.9 GB GPU + up to 2.4 GB RAM —
  fits, barely. SCNet int8 leaves the activation arena as the cost.
- ORT's Emscripten heap never shrinks. Run inference in a Worker and `terminate()` it after
  ~20 s idle, which also makes repeat runs ~4× faster.
- `SharedArrayBuffer` needs COOP/COEP. **GitHub Pages cannot set headers**; use
  `coi-serviceworker` (one reload on first visit) or a host with `_headers` (Netlify/CF Pages).
  Worker scripts need their own COEP or Emscripten hangs with an empty error.

## Compression reality

- `ort-wasm-simd-threaded.wasm`: 12.36 MB → gzip 3.13 MB → **brotli 2.02 MB**.
- `.onnx` weights: 59.07 MB → gzip 54.88 MB (**7 %**). Near-incompressible. Hugging Face serves
  `.onnx` with **no** `content-encoding`. Plan for full model bytes on the wire; self-host with
  precompressed brotli.

Quantization tolerance: **SCNet int8 is free** (0.00 dB median change) because 77 of 82 tensors
are int8 with per-output-channel scales and 5 decoder layers stay fp16. htdemucs int8 drops
23–43 dB SNR — audible, do not ship. MDX int8 ≈ −0.16 dB. Default to fp16 weights + fp32
compute everywhere except SCNet.

## Recommended path (cheapest first)

1. **STFT phase-cancel fallback** — 0 bytes, ~1 day, ~+6 dB instrumental SI-SDR on pop. Gives
   "remove vocals" immediately with no model download.
2. **SCNet-S int8 4-stem, WASM only** — 15.5 MB, one graph, all four stems, no COOP/COEP.
3. Add WebGPU EP (verify node placement), then threaded WASM behind `coi-serviceworker`.
4. Optional "HD" downloads: MDX vocal-only / Mel-Band RoFormer.

## Integration in this app

```ts
const job = createSeparationJob({ model: 'scnet-int8', backend: 'auto' });
job.on('progress', ({ stage, done, total }) => …);   // download | decode | separate | encode
const { vocals, drums, bass, other } = await job.run(audioBuffer, { signal });
```

- Worker boundary; main thread never holds a Float32Array bigger than a chunk.
- Chunked: fixed 11 s windows, 25 % overlap, triangular crossfade (copy Music-Source-Separation-
  Training's `demix()` fade and input normalisation or the levels come out wrong).
- Cancellation = `worker.terminate()`, not a flag.
- **Do not store stems as float32** (339 MB for 4 minutes). Encode to Opus and cache in
  IndexedDB keyed by `(trackHash, modelId, backend)`; cache the model itself in CacheStorage.
- Device gate: skip on `navigator.deviceMemory < 4`, on iOS, or on a software WebGPU adapter
  (`SwiftShader|llvmpipe|softpipe|Basic Render`), and on iPadOS spoofing `MacIntel` with
  `maxTouchPoints > 1`.

Our `AudioEngine.load(AudioBuffer)` boundary is the insertion point: a stem selector means
loading a different set of channel arrays, nothing else changes.

## Repos

`starrytong/SCNet` (weights, MIT), `audiojs/scnet` (12.9 MB int8 + export scripts),
`audiojs/neural` (`@audio/neural-separate` — STFT/Wiener/OLA already ported, MIT),
`StemSplit/demucs-onnx`, `incidentist/web-audio-separation` (MDX-Net TS port),
`microsoft/onnxruntime` web docs, `gzuidhof/coi-serviceworker`.

## Uncertainty

SCNet-S's paper claims 9.00 avg cSDR; the exported int8 measures 8.4 on 50 MUSDB previews.
No published browser benchmark for SCNet-S exists — the speed estimates are anchored on its
paper's "CPU inference is 48 % of htdemucs". Band-SCNet and RT-STT are causal and far smaller
on paper but have **no redistributable weights**; watch them.
