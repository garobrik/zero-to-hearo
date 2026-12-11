# Decisions

Why the app is built this way. Each entry is a fork in the road that was taken deliberately;
`docs/PLAN.md` describes the result, this file explains the choice.

## 1. Playback engine: Signalsmith Stretch, in an AudioWorklet

The requirement is "slow down without changing pitch, with good fidelity". That rules out
`playbackRate` (drops an octave) and rules out a naive resampler.

| candidate | verdict |
| --- | --- |
| `HTMLMediaElement.preservesPitch` | good enough as a **fallback**, but the stutter/phasiness of the browser's built-in stretcher is audible at 0.5× |
| SoundTouchJS | classic WSOLA, cheap, but warbly at 0.5× and pitch-shifting is poor |
| Rubber Band WASM | excellent quality; GPL/LGPL, >1 MB, awkward worklet plumbing |
| **Signalsmith Stretch 1.3.2** | **MIT, 113 KB single ESM file with WASM embedded, official AudioWorklet node, phase-vocoder with formant compensation** |

It also exposes `semitones` and `formantCompensation` for free, so a pitch-shift/TAB-audio
feature later is ~half a day rather than a new engine.

Costs: the WASM heap holds a copy of the decoded track (~92 MB per 4 minutes stereo at
48 kHz), and the node has ~152–155 ms of latency with the aligned interval, which is
irrelevant for this use.

### 1a. The STFT interval is aligned to the render quantum

The default 30 ms interval (1440 samples at 48 kHz, 1323 at 44.1 kHz) is not a multiple of
the worklet's 128-sample quantum, and `splitComputation` is off, so at 1× the analysis block
starts mid-quantum and the phase vocoder jumps every block. Measured: null SNR ≈ 0 dB,
transients 1.7–2.9× the source (clipping). Configuring `blockMs: 120`,
`intervalMs: 1536 / sampleRate`, `splitComputation: true` gives 125–135 dB windowed null
SNR after the start-up and peak parity at both rates, while preserving 0.5× level. The
sample count is fixed in `src/audio/stretchConfig.ts`; `e2e/stretch-null.spec.ts` is the
regression test.

Since the worklet feeds the stretcher directly (`docs/research/stretch-perf.md` #1), quantum
alignment is no longer what makes 1× transparent: the default interval also measures >120 dB
with the vendored wrapper. The explicit interval is kept because the measurements above were
made with it and it still divides the render quantum exactly.

## 2. The engine owns the clock, not the worklet

The library reports `inputTime`, but measurements show it leads the audible position by
~0.1 s and disagrees with the value reported by `schedule()` itself — a playhead driven by it
visibly jumps on pause. So the engine keeps `{position, playing, rate, t0, p0}` and derives
the playhead from `AudioContext.currentTime`. Benefits: perfectly smooth at 60 fps (the audio
clock is the thing making the sound), immune to rAF jitter, no smoothing hacks. `inputTime`
is used only as a drift guard at >0.35 s, and its 250 ms callback is also the background
end-of-track trigger (§9).

## 3. Scrub gesture: relative and incremental

An absolute mapping (`startT + (x - startX) * scale(dy)`) has a fatal flaw: raising the finger
mid-drag changes `scale` retroactively and the playhead **teleports**. So each `pointermove`
applies only its own delta:

```
t += (x - lastX) * secPerPx * floorRatio ** (dyUp / maxUpPx)
```

The vertical axis is exponential rather than linear because a linear ramp from 1.0 to 0.035
spends most of its travel in the useless coarse range. At the top (≈0.6 × viewport height up)
the finger moves 35× less per pixel than at rest — a 30× range over ~230 px of travel, which
is what makes sample-accurate hunting for a chord practical on a phone.

`secPerPx = duration / canvasWidth`, the same mapping the waveform is drawn with: at rest one
finger pixel is exactly one playhead pixel, so a 120 px drag moves the playhead 120 px on
screen whatever the track length. The old fixed 0.04–0.3 s/px window was a guess that made a
3-minute track move at half the speed of the drawing and a 12-second track twice as fast.
1:1 is the only mapping a user can predict without measuring it. Wheel scrolling uses the
same scale, so a `deltaX` of N px moves N px worth of audio.

Tap (movement < 8 px) = absolute jump, because a timeline you cannot tap is surprising.
Both behaviours coexist because the discriminator is total movement, not duration.

## 4. No framework

The only continuously-updating element is a canvas playhead. React would add ~45 KB, a
re-render per frame, and a state-sync problem between the store and the audio clock, for zero
benefit. The UI is ~1200 lines of DOM built by six small modules against one store.

The store is shallow (`set(patch)` merges) and notifies synchronously. The canvas bypasses it
entirely and reads the engine — putting 60 fps position updates through a pub/sub would be
absurd.

## 5. Storage: source bytes and peaks, never blobs

IndexedDB, three object stores. `tracks` holds one metadata row per track (`keyPath: 'id'`)
including a `Float32Array` of 2048 min/max buckets; `audio` holds the file's bytes as an
`ArrayBuffer` under the same id; `meta` holds migration bookkeeping.

- **No `Blob` ever crosses IndexedDB.** On iOS Safari a blob read out of the database can be
  read **once per session**: import a file, reload, tap the piece (works), tap it again →
  `couldn't read that file`; the same row is fine after another reload, and downloading a
  piece you have already played fails the same way. Chromium re-reads the same blob happily,
  which is why this went unnoticed; the `fake-indexeddb` unit tests carry the invariant
  because the browser e2e cannot reproduce it. `audio()` reads an `ArrayBuffer` and returns a
  fresh copy on every call — `decodeAudioData` detaches its input, so a cached buffer would
  be destroyed by the first decode.
- **Source bytes, not decoded PCM.** 4× smaller, and re-decoding is ~2 s once per session.
  For an audio upload the bytes are exactly what the user gave us, so re-adding quality later
  is possible; for a screen recording they are the demuxed audio-only MP4 (the video is never
  stored).
- **Cost: `add()` materialises the file in memory once.** It awaits `blob.arrayBuffer()` and
  writes the metadata and the bytes in one readwrite transaction spanning both stores (so
  there is never a metadata row without audio), which means the file briefly exists as a
  Blob, as an ArrayBuffer, and as the copy IndexedDB serialises. That is a transient import
  spike alongside the decode that already runs for peaks, not a steady-state cost.
- **Lazy migration from v1.** `DB_VERSION` 2 creates `audio` and `meta` and leaves `tracks`
  alone. `openLibrary()` starts a background pass (fire and forget, errors swallowed) that
  walks `tracks` and promotes every row still carrying a `blob` field: read the bytes once,
  `put` them in `audio`, delete the field, `put` the row back. Boot never awaits it, so a
  library of a few hundred megabytes does not delay first paint or the first tap. A row whose
  `arrayBuffer()` rejects is skipped and left intact, the pass keeps going, and the
  `blobs-migrated` marker is not written, so a later session retries; one bad row can never
  abort the open or the rest of the migration. `audio()` is the safety net: if the `audio`
  store has nothing it reads the row, promotes a legacy blob on access, and returns those
  bytes, so a track is readable whether or not the pass has reached it.
- **Peaks persisted** so the waveform draws instantly on boot — before, and independently of,
  the decode. The first paint of the app does not wait for audio.
- Peak extraction is O(n) over the decoded buffer at import; ~30 ms for 4 minutes.
- The decoded `AudioBuffer` is dropped immediately after the engine copies it into the WASM
  heap, otherwise peak memory is 2× for no reason.
- `navigator.storage.persist()` is requested from a real click in the library sheet, not on
  load (browsers ignore it without a gesture). Usage is shown, because a cache that silently
  disappears is worse than one the user understands.
- 12-minute import cap: at 48 kHz stereo the decoded copy is ~92 MB per 4 minutes; longer
  imports approach the 2048 MiB WebContent ceiling on iOS.

## 6. Design: the three laws, and one deliberate extension

garobrik.ca is cream paper, ink, two serifs, no radii, no shadows, no transitions, no greys,
and a hand-drawn noodle as its only ornament. Carried over literally: the palette
(`#fbf8f5`/`#111400`, dark `#32271d`/`#f1eae4`), Literata for text, Fraunces with the SOFT
axis pinned to 100 for display, solid 1px `currentColor` underlines as the button vocabulary,
and a single centred column.

Two adaptations, both forced by the medium:

1. **Opacity as the hierarchy axis.** A print page has no played/unplayed distinction. Instead
   of introducing a grey token, de-emphasis is alpha on `currentColor` (.55 / .35 / .28 / .22).
2. **The waveform is the ornament.** Drawing the amplitude envelope as a stroked,
   round-capped, slightly jittered path instead of a filled bar-graph makes the app's largest
   graphic carry the site's hand-drawn character, so the design reads as inherited rather than
   applied. Decorative squiggles (zone dividers, list separators, wavy underlines) were tried
   and removed: at phone scale they competed with the type, and three zones separated by
   whitespace read better than three zones separated by ink.

The one boxed element in the app is the `add audio files` button (3px solid `currentColor`,
echoing the site's blockquote rule). Two control affordances were requested later and are
now explicit exceptions: all buttons and inputs use a 5px radius (the reset keeps everything
else at 0), and the naming/rename text inputs carry a soft `inset 0 0 3px 0 grey` shadow
instead of a border or focus outline.

Colour is read from `getComputedStyle(canvas).color` rather than hardcoded, so the canvas
follows the theme — a hardcoded ink hex makes the waveform invisible in dark mode.

## 7. Intrinsic rows, not fractions

The first layout used `grid-template-rows: 5fr 5fr 2fr`, which made the header's height a
function of the viewport even when it held two short lines, and gave the transport a fixed
share regardless of what the scrubber needed. The grid is now
`auto minmax(0, 1fr) auto auto` — header, growing transport, speed bar, scrubber — with
`grid-template-columns: minmax(0, 1fr)` and a `row-gap: clamp(12px, 3.6vh, 26px)`. The
header hugs the top (plus `env(safe-area-inset-top)`), and the transport's three buttons
each own a full-height third of the content width.

Height comes from percentages — `html, body { height: 100% }`, `#app { height: 100% }` — with
no fixed root and no `dvh`. The app was built the other way for a while: `fixed; inset: 0`,
then a JS height from `visualViewport`, then a scroll listener, each patching the last. The
actual cause was `viewport-fit=cover`. In an installed iOS app it creates two coordinate
systems — the frame the page may lay out in and the visible rectangle — and after landscape →
portrait WebKit laid out against the frame (667) while still insetting the visible window by
the 20 px status bar, so the document was 20 px taller than the screen and could be scrolled by
that much. Removing `cover` deleted the second coordinate system and all three workarounds
with it. The trade: `env(safe-area-inset-*)` are now 0 everywhere, so a notched phone in
landscape would put content under the notch. Accepted for a layout checked against the iPhone 8.

The viewport meta also carries `maximum-scale=1`. A home-screen web app honours the scale
limits and MobileSafari ignores them, so the clamp applies only to the installed app — the one
that zoomed the page in on every orientation change and left it zoomed. It costs pinch-zoom
there; the Safari tab is unaffected, and the readout's `vs`/`cw` fields exist to check that the
clamp is holding. Six speed options were
chosen because they fit one line above the scrubber at 375 px without dropping the type below
15 px; the alternatives were a slider (imprecise) or two rows (a second band). On short screens
the row gaps tighten before any type shrinks — the iPhone 8 (667×375 landscape, 375×667
portrait) is the floor the layout is checked against.

Portrait renders the same grid. There is no rotate gate: holding the phone upright shows a
narrower transport band and an ellipsised title, not an overlay asking the user to turn it.

The app never scrolls. That is asserted in the e2e suite at 844×390, 932×430, 390×844,
375×667, 667×375 and 1280×800, along with "no element is outside the viewport", because a
phone app that scrolls by 4 px looks broken.

## 8. Testing that can fail

- Pure logic (clock arithmetic, scrub accumulation, peaks, formatting, the title parser) is
  unit-tested in Node — no browser, no fake timers, injectable `now`.
- IndexedDB is tested against `fake-indexeddb`, including a `Float32Array` round-trip, a
  2 MB `ArrayBuffer`, repeated `audio()` reads, and the v1 migration (including a row whose
  blob cannot be read).
- E2E asserts **audio is actually flowing** (`AnalyserNode` peak > 0.02), not merely that a
  clock is ticking. A clock that ticks with no sound is exactly the bug class this app is
  prone to (see `docs/AUDIO.md` trap #1).
- The headline gesture is asserted twice: as a **ratio** (the same 200 px horizontal drag must
  move the position ≥5× less when started 200 px higher — absolute values would pass even if
  fine-tuning did nothing) and as **pixels** (`secondsMoved / duration × canvasWidth` must
  equal the finger's 120 px within 2 px, which is what "1:1" means).
- Screenshots are committed and reviewed by a human (me, twice — the row layout and the
  library sheet were prototyped and corrected before implementation based on what they showed).

## 9. Playback continues when the app is backgrounded

The first version paused on `visibilitychange`, which is the safe thing to do when you own an
element that might tear through a track while the screen is off — and the wrong thing here: you
start a phrase, pocket the phone, and the music stops. Both pause paths (the `main.ts` listener
and the engine's own) are gone. The audio clock keeps running; only the 60 fps redraw is
suspended, and it is kicked once on return (`playhead.kick()`), because rAF does not run while
hidden.

- **Media session** (`src/ui/mediaSession.ts`). Publishes the track title and the app icon as
  artwork, mirrors `playbackState`, exposes play/pause/seek ±5 s/seek-to handlers through the
  same `Transport` the buttons call (no duplicated engine logic), and refreshes
  `setPositionState` on play, pause, seek, rate change, and once per second while playing —
  that second is what keeps the OS lock-screen scrubber honest.
- **Silent keep-alive** (`src/ui/keepAlive.ts`). A one-second silent WAV in a looping, hidden
  `<audio>` starts inside the same click that starts the engine and pauses with it. On iOS it
  is the only thing that keeps the page's media session alive once WebKit suspends Web Audio.
  It is inaudible, and none of its events are wired to the engine.
- **End of track** still fires while hidden. `setInterval` is throttled to about once a minute
  in a background tab, so the worklet's `setUpdateInterval(0.25)` callback — already the drift
  guard — also compares our clock against the duration and ends the track there. Worklet port
  messages are not timer-throttled. If a platform freezes the whole page, the same check runs
  on the next resume-triggered `visibilitychange`.

Honest limits: desktop and Android keep playing with the tab hidden or the screen off. iOS is
best-effort — WebKit suspends the `AudioContext` when Safari is backgrounded or the device is
locked, and no web API prevents that. The silent element holds the media session (lock-screen
controls and the now-playing card survive) and can keep the page alive, but the stretcher may
stop producing sound until the user returns. Nothing here claims more than that.

## 10. Loading is a state, not a spinner

A decode is ~2 s for a 4-minute file, and clicking a library row used to give nothing back but
a header notice. `loadingId` in the store now names exactly one row: it gets `aria-busy`, its
meta line becomes italic `reading…`, and its title goes to full opacity while everything else
stays put (the row is measured to keep its height, so nothing jumps). Every other row's load
button and the add button are disabled so two decodes cannot race; the loading row's delete is
disabled too, because deleting the file being decoded is not a thing the user means. `close`
stays available throughout — it is the escape hatch, and closing the sheet keeps the load
going. The library subtitle and the header `.meta` notice say `reading <title>…`.

No spinner, no shimmer, no animation: the word is the indicator, which is the only thing the
three design laws allow.

## 11. File management: title, fileName, rename, download

Every record keeps two names. `title` is the display name and is editable; `fileName` is the
original upload name and is never edited. The stored bytes are always the user's original
file, so a download is byte-identical and only the suggested filename changes.

**Naming at upload.** One file picked or dropped stops at an inline naming step in the
library footer instead of importing immediately. A filename is a poor title, and asking for
the title at upload is cheaper than making the user repair it later; doing it in the footer
(rather than `window.prompt`) keeps it styled, keyboard-bound and testable. Multiple files
import immediately with derived titles — a naming queue would make bulk import a
file-by-file chore — and every row can be renamed afterwards, which is the bulk affordance.
A single drop opens the library so the step is visible; closing the sheet discards the
pending file. The cleaned title is passed through the same `import(files, { title })` path
that a future screen-recording extractor will use, rather than a second import pipeline.

**Rename without a schema bump.** Rename is a read-modify-write of the existing record in
the same object store. `title` already existed and is not indexed, so no version bump is
needed: IndexedDB versions describe structure (stores and indexes), not values. An unknown
id throws, the same way `audio(id)` does. `cleanTitle` trims, collapses whitespace, strips
control characters and caps at 120 characters; an empty result is rejected and the old
title stays. The inline input is a sibling of the row's load button, because an `<input>`
inside a `<button>` is invalid and would fire the load action on every keystroke. Rename
swaps only the title line: the meta line remains visible and the 44px title line height
is fixed, so the row and its action block do not jump.

**Download.** `download` reads the stored bytes, rebuilds a `Blob` with the record's `mime`,
creates an object URL, clicks a temporary `<a download="…">`, and revokes the URL afterwards.
The filename is `downloadName(title, fileName)`: unsafe filesystem characters become `-`,
dash/space runs collapse, the stem caps at 80 characters, and the extension comes from
`fileName` (or none if the original had none). There is no File System Access API and no
silent save on iOS — Safari opens the blob in Quick Look or the share sheet, where the user
chooses "save to files". That is a platform limit, not a bug in the button.

**Delete is confirmed once, in a modal.** The old two-tap `×` that armed for three seconds
made the most destructive action the least legible one. The row button now always says
`delete`; clicking it opens a `role="dialog"` sheet labelled with the track title, with
`cancel` focused and Escape wired to cancel. Confirming removes the row and persists the
removal; cancelling returns focus to the delete button and changes nothing. Focus is trapped
between the two modal actions while it is open.

## 12. Screen recordings: demux, trim, store audio only

iOS screen recordings arrive as QuickTime `.mov` (often HEVC video + AAC audio). The AAC
payload is fine, but WebKit's `decodeAudioData()` rejects the version-1 `mp4a` sample entry
that `.mov` uses; the same samples remuxed into a plain `isom` MP4 decode everywhere.
`src/audio/extract.ts` therefore does **demux → discard video → remux to audio-only MP4**
with mediabunny 1.66.5 before the engine ever sees the file. `BlobSource` reads by byte
range, and the video track is discarded in the conversion, so a 200 MB recording never
becomes a 200 MB `ArrayBuffer`; the output is the 3–4 MB audio track. The module is imported
with `await import('mediabunny')`, so it is a separate lazy chunk (764 KB raw, 195 KB
gzipped) and the main bundle is unchanged for normal audio imports. The package is used
unmodified. It is MPL-2.0, which is file-level copyleft: the licence covers mediabunny's
files, not our code that imports it (see `THIRD_PARTY.md` and `LICENSE-mediabunny.txt`).

**Trim before storage, not after.** A screen recording has a countdown, taps and dead air
around the music, and users should not pay for that in storage or in the 12-minute cap. The
extracted audio is decoded once, `detectTrimRange` finds the first and last 50 ms RMS window
above −50 dBFS (0.25 s pad, 1 s minimum), and the trim sheet shows that as the default
selection over the waveform. Cancelling adds nothing. Confirming with the whole range reuses
the first extraction; any smaller range runs a second mediabunny trim, which copies the AAC
samples rather than re-encoding them. Only the resulting `audio/mp4` bytes are stored, under
the original basename with an `.m4a` extension, with `mime: 'audio/mp4'`; the video file is
discarded.

**Silence is an error, not an empty track.** Apple Music opts out of screen capture
altogether (`UIScreen.isCaptured`) and leaves a video-only or silent recording; if the
microphone was off in Control Centre, system audio may also be missing. `detectTrimRange`
returning `silent` stops the import with one line explaining that Apple Music mutes screen
recordings, rather than adding a silent row. If the track is present but the decoded range
is longer than 12 minutes, the existing too-long message applies. Recordings over 1 GB are
refused up front ("trim it in photos first") because decoding hours of audio would defeat
the memory budget.

**iOS caveats.** `accept` includes `video/*` plus the relevant extensions because that is
what un-greys videos in the iOS Photo Library sheet; WebKit maps `audio/*` to a movie picker
anyway. The picker may transcode the picked video before we receive it, which is harmless
here because we only care about the audio track. None of this has been verified on a real
iPhone in this repo: container handling and AAC decode are tested in Chromium and Node, and
the iOS behaviour remains the manual checklist in `docs/research/ios-screen-recording.md`.
A multi-file drop imports its audio files and skips videos with one line ("add screen
recordings one at a time"), because the trim step is deliberately one recording at a time.

## 13. Deferred, with the seams already in place

- **YouTube / Spotify import.** Client-side audio extraction is impossible: `googlevideo.com`
  sends no `ACAO` and rejects preflight, YouTube is on SABR/UMP + PO tokens, and Spotify's SDK
  is EME/Widevine and its ToS forbids altering content. The only zero-infrastructure path is
  the YouTube IFrame player, which allows whitelist speeds and looping but no waveform and no
  independent pitch. Architecture: a provider interface (`resolve`/`search`/`fetchAudio`) +
  `getCapabilities()` so the UI disables what a source can't do, plus an optional
  bring-your-own yt-dlp gateway. See `docs/research/youtube-spotify.md`.
- **Capture instead of extract — the better answer.** Asking "can we *capture* what is already
  playing?" rather than "can we *download* it?" changes the feasibility entirely. A *static
  page* can do it today on desktop Chromium: `getDisplayMedia({audio:true})` + "share tab
  audio" on macOS/Linux, or the whole system mix on Windows (Linux needs a Chromium feature
  flag; Firefox and Safari give nothing). Record into an AudioWorklet, concatenate PCM, and
  the existing pipeline takes it from there — the file never comes from a third party. Costs:
  real-time only (a 4-minute song takes 4 minutes), EME/DRM tabs may yield silence (detect it
  with a live meter instead of promising success), and the tab picker is a few taps of
  friction. Mobile web is a dead end: Safari's `getDisplayMedia` is video-only and Chrome
  Android has no usable audio capture. Natively it is possible — iOS 27's ScreenCaptureKit
  delivers other apps' audio to a real app (never to Safari), and Android's
  `AudioPlaybackCapture` works for apps that don't opt out (Spotify 9.1.88+ opts out). The
  other zero-install path is "record it yourself and drop the file" — `pw-record
  --target=<sink>.monitor` on Linux, BlackHole on macOS, OBS on Windows — because browsers
  deliberately refuse to enumerate PulseAudio/PipeWire monitor sources (verified: a monitor
  sink is invisible to `enumerateDevices()`). See `docs/research/audio-capture.md`.
- **Live slow-down of a captured stream.** Not possible in one step: Signalsmith ignores
  `input`/`rate` when processing live input. The workable shape is capture → `addBuffers()`
  every ~250 ms → play from a fixed offset behind the write head, which is 2–4 s behind live
  and is also the right feel for "hear it, then loop it slower".
- **Stem splitting.** "How small can it get" has a concrete answer: SCNet-S at **12.9 MB int8**
  for four stems, ~9 dB SDR — smaller *and* better than htdemucs (91 MB, 7.5 dB), which cannot
  fit an iPhone's 2048 MiB WebContent budget at all. Path: STFT phase-cancel (0 bytes) →
  SCNet int8 on WASM → WebGPU. See `docs/research/stem-splitting.md`. The engine boundary
  (`load(AudioBuffer)`) is where a stem selector lands.
- A/B loop points: the stretcher supports `loopStart`/`loopEnd` natively; only the UI is
  missing.
- **Notes on demand.** "Show me the notes in this moment" is buildable as a sketch, not as
  truth. Tier 0 is 0 KB: chroma/YIN over the existing `AnalyserNode`, which gives 12 pitch
  classes and onsets and is the only thing fast enough to be live. Tier 1 is Basic Pitch
  (Apache-2.0 package, NC-trained weights — fine for free use, needs advice before
  monetising): ~0.3–0.5 MB lazy, sub-second for a 5 s window on a desktop, 4–6 s on a phone,
  and honest only on solo material — piano F-measure without offsets .71, *with* offsets .11,
  dense mix F1 .06. So the UI draws an activation heatmap with note names rather than a
  confident piano roll, and the window is an explicit action with progress and cancel, never a
  live mirror. Deferred deliberately: MIDI export is ~120 lines, but exporting notes with wrong
  offsets overpromises. See `docs/research/audio-to-midi.md`.
- Independent pitch shift: `schedule({semitones})` already works; no UI.

## 14. A debug readout in the settings sheet

`?debug` cannot be used on the installed home-screen app, so the readout is unlocked by five
taps within 6 s on the library heading or on the transport's total time, and lives in the
sheet itself — three mono lines of build/audio/viewport numbers, `user-select: text` so they
can be copied by hand, on a 500 ms timer that only runs while the sheet is open. The switches
(`mono`, `cheaper preset`, `silent loop`, `bigger hop`, `smaller block`, and a sample rate of
`native`/`32 k`/`24 k`) live in `localStorage['zth.debug']` and fall back to the defaults when
the JSON, a value or the storage itself is missing. `mono` halves the DSP work but keeps the
gain → analyser → destination graph unchanged, `cheaper` swaps the aligned interval for the
vendor preset, `silent loop` skips the iOS keep-alive element, `bigger hop` moves the aligned
interval from 1536 to 3072 samples, `smaller block` halves the block to 60 ms, and the rate
choice asks the AudioContext for that rate. Precedence: `cheaper` ignores both timing
switches, and `smaller block` ignores `bigger hop` because a 3072-sample hop will not fit a
2880-sample block. They apply on reload, and the readout prints the effective `blk`/`int`
alongside the context's real rate.
The viewport line also reports `scrollY` (`sc`) and `visualViewport.offsetTop` (`vvt`), so
a device report can tell a page that was scrolled or offset from the visual viewport. It carries
no `100dvh` probe: WebKit counted the fixed probe's full `dvh` height as scrollable overflow
(20 px appeared after landscape → portrait even though fixed boxes should not scroll), so any
fixed element taller than the visible viewport is a bug here, not a measurement.
