# zero to hearo

a phone-first (landscape) ear-training player. import a piece, slow it down without
changing pitch, and scrub back to the phrase. static, no backend, no account.

## gestures

- drag across the waveform → scrub, relative to the current position
- drag up while scrubbing → finer (down to ×0.035); the right timecode shows the factor
- tap the waveform → jump to that fraction of the track
- hold −5s / +5s → one step, then repeat every 110 ms

## keyboard

- `space` play / pause
- `←` / `→` ±5 s anywhere; with the waveform focused it is ±1 s, `shift` ±5 s, plus `home` / `end`
- `[` / `]` cycle speed 0.5 → 0.75 → 1.0
- `l` open the library, `esc` close it
- speed group: arrow keys, `home`, `end`

## run

```sh
npm i
npm run dev
npm run check   # typecheck, unit, build, e2e
```

## deploy

`npm run build` writes `dist/`. upload that folder to any static host. `base: './'` keeps
asset paths relative, so a subdirectory works too.

## formats

mp3, m4a, wav, ogg, flac, opus, aac. decoding follows the browser: a file it cannot decode
is reported in the library and skipped, not crashed on.

## storage

the original file, its peak envelope and its metadata live in IndexedDB. the library offers
`navigator.storage.persist()` so the browser is less likely to evict them.

## limits

- 12 minutes per track — a memory guard: the decoded stereo copy is ~92 MB per 4 minutes
  at 48 kHz, and iOS kills a web process that asks for much more than a gigabyte
- loading a track decodes the stored file to PCM in memory; that copy is not stored
- mobile safari may evict IndexedDB under pressure; persisted storage reduces the odds
- format support is the browser's, not ours; the test suite only exercises wav

research and decisions: `docs/` (design, audio, capture, plan, decisions).
