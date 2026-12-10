# zero to hearo

free web tools to help with ear training and transcription!

![Screenshot of the app](/docs/screenshot.png?raw=true)

current features:
- play through a song you're studying. any file you have access to can be uploaded and used!
- change playback speed
- easily jump back and forth in the track
- easily scrub through the track
- mobile friendly. landscape on a small phone is my primary intended use case
- uploaded files are stored in a library for easy access

desired features:
- loop region
- PWA for offline use
- in-browser stem splitting into a multitrack player
- in-browser automated chord detection if you want a hint
- separate mode that generates interesting chords and melodies for you to transcribe then grades you

## gestures

- drag across the waveform → scrub, relative to the current position
- drag up while scrubbing → finer (down to ×0.035)
- tap the waveform → jump to that fraction of the track
- hold −5s / +5s → one step, then repeat every 110 ms

## keyboard

- `space` play / pause
- `←` / `→` ±5 s anywhere; with the waveform focused it is ±1 s, `shift` ±5 s, plus `home` / `end`
- `[` / `]` cycle the six speeds ×0.33 → ×0.5 → ×0.6 → ×0.75 → ×0.9 → ×1.0
- `l` open the library, `esc` close it

## run

```sh
npm i
npm run dev
npm run check   # typecheck, unit, build, e2e
npm run build   # outputs static assets to ./dist that can uploaded to any static web host
```

## formats

mp3, m4a, wav, ogg, opus, flac and aac. videos (`.mov`, `.mp4`, `.m4v`,
`.webm`, `.mkv`) are also accepted, the audio will get split out. consider screen recording interesting
audio and uploading the video to the app!

## license

the original code and assets are released under the [Unlicense](LICENSE) (public domain).
third-party components keep their own licences: signalsmith-stretch (MIT), mediabunny
(MPL-2.0), Fraunces and Literata (OFL 1.1). the full texts are in `LICENSE-*` and
[`THIRD_PARTY.md`](THIRD_PARTY.md); the build copies them into `dist/` so the deployed site
serves them at `/LICENSE.txt`, `/THIRD_PARTY.md` and the matching `LICENSE-*` paths.
