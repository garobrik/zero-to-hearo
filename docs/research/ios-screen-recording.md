# iOS screen recording → web app: does it work end to end?

**Verdict: yes, but not with `decodeAudioData()` on the file as it leaves Photos.** iOS writes a QuickTime `.mov`; iOS Safari's `decodeAudioData()` rejects QuickTime-flavoured audio sample entries (version‑1 `mp4a`) with `EncodingError`. So the path works only if you **demux the audio track and remux it into a clean MP4** first — which is also the fix for the memory problem.

## Verdict table

| Source | Captured? | Failure mode | Ship? |
|---|---|---|---|
| **Apple Music** | No | Playback mutes/stops when recording starts; file is video-only. Apple's own app opts out via `UIScreen.isCaptured`. | No |
| **Spotify (iOS app)** | Usually yes | None. Third-party apps don't opt out, and iOS explicitly *includes* FairPlay **audio** (only video is blacked out). | Yes (weakest evidence) |
| **YouTube in Safari** | Yes | None — plain web audio, no DRM. Ads/UI included. | Yes |
| **YouTube app** | Mostly yes | Occasionally silent on DRM-wrapped streams. | Try |
| **DRM video (Netflix, Apple TV+)** | Video black, audio usually present | FairPlay blanks the picture; sound survives unless the app reacts to `isCaptured` (Netflix pauses). Not music anyway. | No |
| **Podcasts / DAW / Safari `<audio>`** | Yes | None. | Yes |

## Recommendation

1. Ship **demux → remux → decode**, not `decodeAudioData(file)`. Use [`mediabunny`](https://mediabunny.dev) — maintained, reads a `Blob` by byte range (the 200 MB video is never held), and can decode via WebCodecs on Safari 26+.
2. `accept="audio/*,video/*,.mov,.mp4,.m4v,.m4a,.mp3,.wav,.ogg,.oga,.opus,.flac,.aac"` — `video/*` is what un-greys videos in the Photo Library sheet.
3. Add a trim step. You already produce the waveform.
4. No hard MB cap with the demux path; soft guard ~1 GB.

## A. Does iOS screen recording capture the audio you want?

**1. Internal audio, not just mic.** Yes, system audio is captured by default. The authoritative statement is Apple's `UIScreen.isCaptured` docs: *"The system doesn't include video content encrypted using FairPlay Streaming … However, although it blacks out FPS-encrypted video content, **it includes FPS-encrypted audio content**."* [QA1970](https://developer.apple.com/library/archive/qa/qa1970/_index.html) repeats that FairPlay "will only provide protection for the video portion." Blocking is therefore **per-app opt-out**, which explains the table: Apple Music is the app that opts out (iClarified, tested on iPhone 18 Pro Max / iOS 27, Oct 2026: *"Apple Music played silent in the recording"*); Digital Trends states the inverse for Spotify and YouTube Music.

**2. Mic is off unless long-pressed** (Apple Support 102653). The toggle **persists** across recordings — a user who enabled it once gets room noise mixed under the music. Worth a warning in your copy.

**3. File.** `.mov`, `ftyp` brand `qt  `, MIME `video/quicktime`. Video HEVC since ~iOS 18 (HDR10 HEVC with the iOS 26 "Screen Capture → HDR" toggle), H.264 under Camera → "Most Compatible". Audio AAC‑LC, 44.1 or 48 kHz, stereo, ~100–128 kbps. Size: **~46 MB/min** at 1080p30 HEVC → **~185 MB for 4 min**; iOS 26 records full panel resolution (1320×2868, ~61–68 MB/min) → **~245 MB**; H.264 ≈1.8× → **~330 MB**. The audio track is **3–4 MB**.

**4. Smaller / audio-only.** (a) Photos → Share → your Shortcut: **[Encode Media → Audio Only] → [Save File]** (M4A, no trim, re-encodes), then pick in Files; (b) nothing — let the app demux (my pick: no extra steps, no extra loss). iOS has **no** audio-only recording mode.

## B. Can a web app ingest and decode it?

**5. Container, not codec.** Ignoring the video track is normal and works — that isn't the problem. Verified here in Chromium 159: `decodeAudioData` on `.mov`, `.mp4`, `.m4a` and `.webm` (VP9+Opus) decodes audio only, identical duration/peak, and the input `ArrayBuffer` is **detached** afterwards. The problem is the container *dialect*: on iOS Safari an iPhone `.mov` fails 100% while the identical AAC bytes in `isom` MP4 succeed; root cause is `stsd → mp4a` **version 1** (plus `compressionID=-2`, `esds` inside a `wave` box), which WebKit's audio path refuses ([transcriptsnap](https://transcriptsnap.com/guides/mov-decode-ios-safari), measured on iOS 18.7/Safari 26.5). Corroborated by a 2024 StackOverflow `EncodingError` on any `.mov` (iOS *and* macOS Safari) and a 2019 Safari 12 report for MP4; WebKit also has live container regressions (bugs 320198/321927, FIXED Aug 2026). **Unverified:** nobody published a byte dump of a real screen recording's `stsd`, and WebKit's picker may transcode picked videos (`_uploadMediaItemsTranscodingVideo` in `WKFileUploadPanel.mm`), which could hand you a clean MP4. Assume the bad case; it's a 5-minute device test.

**6. Memory.** Whole-file path, 4 min: ~185–330 MB `ArrayBuffer` (+ a transient second copy in WebKit) **+ ~85–92 MB float32 PCM** = 300–450 MB peak. Ceiling: WebKit's own **1.5 GB soft / 2 GB hard** WebContent cap on iPhone (smfr in [WebKit 277848](https://bugs.webkit.org/show_bug.cgi?id=277848); `ActiveHard 2048 MB (fatal)` in iOS 26.x logs; 5 GB on iPad). It fits on a modern phone, is genuinely risky on old ones, and is all wasted work for 3 MB of audio. Demux drops peak to ~4–14 MB AAC + the same PCM. I ran it: **mediabunny 1.66.5**, `rec.mov` (`ftyp qt`, mp4a **v1**) → discard video, trim 2–8 s → 98 KB audio-only MP4, `isom`, mp4a **v0** → decoded by Chromium (6.00 s, peak 0.091). Raw AAC samples can't go to `decodeAudioData` (whole files only, not fragments) — remux, don't feed ADTS.

**7. Getting it into the page.** WebKit maps `audio/*` to **`UTTypeMovie`** (bug [242110](https://bugs.webkit.org/show_bug.cgi?id=242110); source: *"UIImagePickerController doesn't allow audio-only recording, so show the video recorder for audio/\*"*). So today's `accept` **already** offers Photo Library and doesn't grey out videos — accidentally, and it video-filters the sheet in some versions. MIME reported for a picked video: `video/quicktime`. Least-friction flow: *record with mic off → Add → Photo Library (default sheet) → tap recording → trim → play*. No Files, no Shortcuts.

**8. Fallbacks.** `<video>.captureStream()` is **not implemented in Safari/iOS Safari at all** (caniuse, through 27.3) — dead. `MediaElementAudioSourceNode` → `MediaStreamAudioDestinationNode` → `MediaRecorder` works (iOS 14.5+) but is **1× real time** (4-min song = 4 minutes of waiting), needs a gesture, and re-encodes: last resort only. Better: WebCodecs `AudioDecoder` + mediabunny (Safari **26+**).

**9. Testing.** Don't test the Apple path in Playwright. Split it: (i) **container handling** with a `pcm_s16le`-in-`.mov` fixture plus a video track — verified here: Chromium decodes it, ignores the video, detaches the buffer, so this fixture works even in codec-stripped Chromium and exercises the box-tree paths; (ii) **demux/remux as a Node unit test** against a real mp4a‑v1 `.mov` (assert `isom` + `stsd` version 0) — done here, no browser; (iii) **AAC decode** behind a runtime probe (`try{decodeAudioData}catch{skip}`) — note this box's Chromium 159 *does* decode AAC, so the premise that CI Chromium can't is wrong here; don't write a test that asserts failure. iOS behaviour stays a manual checklist on a real iPhone.

## C. Product changes

**10–11.** Table and `accept` above. Copy: *"Recorded the song with iOS Screen Recording? Add that video — we'll pull the audio out."* Plus 3 lines: Control Center → long-press Record → **Microphone off** → record → come back and pick from Photo Library. Show the trim UI — you already have PCM plus the envelope, and a screen recording usually
has a 3-second countdown, taps and dead air around the music (not always: a capture that
starts mid-track with system audio can be loud throughout, so the default selection must
still be whatever the RMS detector finds). Guard: warn above ~1 GB ("trim it in Photos first"); with demux, size stops being the failure mode anyway.

**12. Not solved.** Real-time capture is still impossible. The flow is **1× real time and manual** (record, stop, switch apps, pick, trim). Audio is **AAC ~128 kbps through the system mixer** — highs cut, generation loss on top of the source. **Notifications, taps, UI sounds and the countdown are baked in**, and a mid-song call or volume change is captured. Apple Music — the most likely source for this app — is exactly the one that refuses. And it's a copyright grey zone: fine for personal ear training, not something to advertise as ripping.

## Unverified / method

Everything iOS is **documented, not tested** — I have no iPhone or Safari here. Unverified: whether a real screen recording's `stsd` is v1; whether the Photo picker transcodes; Spotify capture on iOS 26/27; audio channel count and whether capture is pre- or post-volume. Locally verified today (Chromium 159 via Playwright): `.mov`/`.mp4`/`.m4a`/`.webm` decode with video ignored, `ArrayBuffer` detach, PCM-in-MOV fixture, and the full mediabunny demux→trim→remux→decode chain. Firefox untestable (Playwright/browser build mismatch).
