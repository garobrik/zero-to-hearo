# zero to hearo

a phone-first ear-training player, in landscape or portrait. import a piece, slow it down
without changing pitch, and scrub back to the phrase. static, no backend, no account.

## gestures

- drag across the waveform → scrub, relative to the current position
- drag up while scrubbing → finer (down to ×0.035); the total timecode stays fixed
- tap the waveform → jump to that fraction of the track
- hold −5s / +5s → one step, then repeat every 110 ms

## keyboard

- `space` play / pause
- `←` / `→` ±5 s anywhere; with the waveform focused it is ±1 s, `shift` ±5 s, plus `home` / `end`
- `[` / `]` cycle the six speeds ×0.33 → ×0.5 → ×0.6 → ×0.75 → ×0.9 → ×1.0
- `l` open the library, `esc` close it
- speed group: arrow keys, `home`, `end`

## run

```sh
npm i
npm run dev
npm run check   # typecheck, unit, build, e2e
```

## deploy

pushing to `main` runs `.github/workflows/deploy.yml`: lint, format check, unit tests, build
and publish `dist/` to GitHub Pages. the site is served at
`https://zero-to-hearo.garobrik.ca`; the repo/DNS/custom-domain runlist is in
[`docs/DEPLOY.md`](docs/DEPLOY.md).

`npm run build` still writes `dist/` for any other static host. `base: './'` keeps asset paths
relative, so a subdirectory works too.

## formats

mp3, m4a, wav, ogg, opus, flac and aac. ios screen recordings (`.mov`, `.mp4`, `.m4v`,
`.webm`, `.mkv`) are also accepted: the audio track is demuxed and remuxed into a small
`m4a` before it is decoded, so the video itself is never held in memory or stored. decoding
follows the browser: a file it cannot decode is reported in the library and skipped, not
crashed on. screen recordings are imported one at a time so the trim step stays simple.

## storage

the stored file (the original upload, or the extracted audio for a screen recording), its
peak envelope and its metadata live in IndexedDB. the library offers
`navigator.storage.persist()` so the browser is less likely to evict them.

## limits

- 12 minutes per track — a memory guard: the decoded stereo copy is ~92 MB per 4 minutes
  at 48 kHz, and iOS kills a web process that asks for much more than a gigabyte
- screen recordings over 1 GB are refused with a request to trim them in Photos first;
  the trimmed audio is checked against the normal 12-minute limit before it is stored
- loading a track decodes the stored file to PCM in memory; that copy is not stored
- mobile safari may evict IndexedDB under pressure; persisted storage reduces the odds
- format support is the browser's, not ours; the test suite exercises generated wav files
  plus a real AAC `mp4a`-in-`.mov` screen recording

## license

the original code and assets are released under the [Unlicense](LICENSE) (public domain).
third-party components keep their own licences: signalsmith-stretch (MIT), mediabunny
(MPL-2.0), Fraunces and Literata (OFL 1.1). the full texts are in `LICENSE-*` and
[`THIRD_PARTY.md`](THIRD_PARTY.md); the build copies them into `dist/` so the deployed site
serves them at `/LICENSE.txt`, `/THIRD_PARTY.md` and the matching `LICENSE-*` paths.

research and decisions: `docs/` (design, audio, capture, plan, decisions).
