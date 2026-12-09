> Companion to `docs/research/youtube-spotify.md`. That note asked "can we *extract* a stream?"; this one asks "can we *capture* what is already playing?" — a different question with a very different answer.

# Capturing audio that is already playing — feasibility for zero-to-hearo

Dec 2026. Browser versions are load-bearing here; most of this changed in 2025–26.

## 1. Verdict

| Platform | Static web page | Chromium extension | Native app |
|---|---|---|---|
| **macOS** | *Other browser tabs only* (Chrome/Edge "Chrome Tab" pane + "Share tab audio"). System audio since **Chrome 141** on **macOS 14.2+**, when sharing a window or whole screen. Safari: video only. Firefox: nothing. | *One tab*, no picker | *Everything* (ScreenCaptureKit / Core Audio taps) |
| **Windows** | *Tab audio* in any Chromium (checkbox pre-ticked). *Entire system mix* if you share **Entire Screen** and tick "Share system audio" (WASAPI loopback). No per-app audio. Firefox/Safari: nothing. | One tab | *Everything* (WASAPI loopback) |
| **Linux** | *Tab audio* in Chrome/Chromium. System audio **off by default** — needs `--enable-features=PulseaudioLoopbackForScreenShare`, still `FEATURE_DISABLED_BY_DEFAULT` in Chromium 135. Firefox: nothing. | One tab (Chrome only) | *Everything* (`pw-record --target=<sink>.monitor`) |
| **Android** | *Nothing*. Chrome Android ships `getDisplayMedia` behind an experimental flag; no audio support. | n/a | *Other apps, sometimes* — MediaProjection + `AudioPlaybackCapture`. Spotify 9.1.88+, Netflix: silent. |
| **iOS** | *Nothing*. Safari 27 (Sep 2026) has `getDisplayMedia`, **video only**. | n/a | *Everything, mixed* — iOS 27+ ScreenCaptureKit (`capturesAudio`, `SCStreamOutputType.audio`). No per-app isolation; VoIP audio arrives zeroed. |

**Desktop Chromium is the only place a static page can capture a song it did not download.** The hard limit: it taps *browser tabs* on macOS/Linux, or the *whole system mix* on Windows.

## 2. Recommendation

Two input paths, one of them honest about its limits.

**Path A — "Record what's playing" (desktop Chromium, zero install).**
1. Explainer: *"Pick the tab playing the music and tick **Share tab audio**. This records in real time — a 4-minute song takes 4 minutes."*
2. `getDisplayMedia({video:true, audio:true, systemAudio:'include', audioSelection:'preferred'})`. Both hints are Chrome-only (105 / 152) and are hints, not guarantees.
3. If `getAudioTracks().length === 0` → stop: *"No audio was shared — re-run and tick 'Share tab audio'."* Never pretend.
4. Tap the track with an **AudioWorklet** (not `MediaRecorder`) into Float32 chunks → concatenate to one `AudioBuffer` → existing waveform + Signalsmith pipeline. PCM avoids a lossy round-trip and gives sample-accurate scrub points.
5. Live input meter (catches the DRM/silence case in ~2 s, not after 4 minutes), plus "stop" that trims edge silence.

**Path B — "Drop a file" (everywhere, incl. mobile).** Drag-drop any audio file, plus one copy-paste line per OS: `pw-record --target=$(pactl get-default-sink).monitor song.wav` on Linux; BlackHole + QuickTime or `ffmpeg -f avfoundation` on macOS; OBS "Desktop Audio" on Windows. This beats Path A on Linux (flag-gated loopback) and is the only route on mobile. No local server — the file never leaves the machine.

Don't build the extension first (§3.5), and don't trust user-agent sniffing for Path A; attempt it and branch on the returned track count.

## 3. Evidence — desktop

**3.1 What is offered.** The picker has three panes; audio is only reliably offered on **Chrome Tab**, where "Share tab audio" is pre-ticked ([addpipe](https://addpipe.com/tech-demos/getdisplaymedia-demo/)). Windows also offers "Share system audio" on Entire Screen; macOS gained it in **Chrome 141** (Feb 2026 report, macOS 14.2+ — [addpipe](https://blog.addpipe.com/getdisplaymedia-allows-capturing-the-screen-with-system-sounds-on-chrome-on-macos/)). Linux's equivalent is `PulseaudioLoopbackForScreenShare`, still `FEATURE_DISABLED_BY_DEFAULT` ([media_switches.cc 135](https://chromium.googlesource.com/chromium/src.git/+/refs/tags/135.0.7012.4/media/base/media_switches.cc)). Firefox has never implemented display-audio capture; [bug 1541425](https://bugzilla.mozilla.org/show_bug.cgi?id=1541425) is still open and was updated this week. Safari desktop returns no audio track ([caniuse](https://caniuse.com/mdn-api_mediadevices_getdisplaymedia_audio_capture_support)).

**3.2 Loopback devices are not an escape hatch.** Chromium's PulseAudio backend drops monitor sources from enumeration (`if (info->monitor_of_sink != PA_INVALID_INDEX) return;` — [audio_manager_pulse.cc](https://chromium.googlesource.com/chromium/src/+/refs/tags/129.0.6668.36/media/audio/pulse/audio_manager_pulse.cc)) and refuses to open them; a Chromium engineer confirmed in 2024 that "Chromium has no interest to implement" the alternative ([mediacapture-main#708](https://github.com/w3c/mediacapture-main/issues/708)).

**Tested** (Playwright, Chromium 159, Xvfb, PulseAudio with one `module-null-sink`): `enumerateDevices()` returned **two `audiooutput` entries, zero `audioinput`** — the monitor was invisible. Workaround: `module-remap-source`, which makes it look like a mic. `setSinkId` / `AudioContext.sinkId` exist (Chromium 159) but *choose* an output, they don't expose one. `selectAudioOutput` was absent headless, so untested.

**3.3 What capture produces.** MediaRecorder gives Opus/WebM, real time, ~3.8 MB for 4 min at 128 kbps — then you must decode it back to PCM to stretch and scrub. Raw PCM 48 kHz stereo Float32 is 384 KB/s ≈ **92 MB** for 4 minutes (Int16 ≈ 46 MB; 44.1 kHz Int16 ≈ 42 MB). Since the app already caches decoded buffers, PCM-direct with a compressed copy only for persistence is the coherent design.

MIME support, **measured**: Chromium 159 (Linux) → `audio/webm;codecs=opus` ✅, `audio/webm;codecs=pcm` ✅, `audio/mp4` ✅, `audio/mp4;codecs=opus` ✅, `audio/ogg;codecs=opus` ❌, `audio/wav` ❌, `audio/mp4;codecs=mp4a.40.2` ❌ (no AAC on Linux). Firefox 158 → webm/opus ✅, ogg/opus ✅, mp4 ❌, no `MediaStreamTrackProcessor`, no `AudioContext.sinkId`. So WebM/Opus is the only cross-engine container.

**3.4 DRM — unresolved, and it decides whether "record the Spotify tab" works.** Chrome taps the tab's *audio output mix*, downstream of the CDM, so decrypted audio should be there; one shipped extension says DRM sites work in capture mode ([tab-volume-booster](https://github.com/marcanxo/tab-volume-booster)), and a public study found `createMediaElementSource` does receive Clear-Key-decrypted samples ([tab-audio-capture-study](https://github.com/tntomg/tab-audio-capture-study)). Against that, two 2025–26 tools report EME audio arriving as silence ([kami-subs](https://github.com/MohammdKopa/kami-subs)), and Chromium blanks hardware-secure (L1) video during tab capture ([commit](https://chromium.googlesource.com/chromium/src/+/8fcd61f66fe1861daa9440f0a8a406262ec8c2a4)). **Unverified** — treat as probable but site/version-dependent, and detect silence rather than promise success.

**3.5 Backgrounding.** Capture doesn't depend on rendering, so it survives hiding the capturing tab; Chrome exempts pages *playing audible audio* from background timer throttling ([background_tabs](https://developer.chrome.com/blog/background_tabs)). A tab that only records is throttled to 1 Hz — hence AudioWorklet + Worker, not `setInterval`. Some report stalls when the whole window is minimised; not reproduced.

**3.6 Real time only.** `MediaRecorder` consumes a live track; the W3C request for faster-than-real-time encoding was closed with "a MediaStream … is assumed to run in real time" ([mediacapture-record#6](https://github.com/w3c/mediacapture-record/issues/6)). Make the wait legible; detect track boundaries with silence heuristics plus, in an extension, the tab's `navigator.mediaSession.metadata`.

**3.7 Extension: modest win, real friction.** `chrome.tabCapture.getMediaStreamId({targetTabId})` in a service worker → `getUserMedia({audio:{mandatory:{chromeMediaSource:'tab',…}}})` in an offscreen document: **still works in MV3**, no picker, survives navigation ([docs](https://developer.chrome.com/docs/extensions/reference/api/tabCapture)). It bypasses CORS entirely (you tap output, not the element). Catches: the tab is **muted** while captured (re-route to `AudioContext.destination`), one tab at a time, Chromium-only, Web Store review. It does **not** obviously beat `getDisplayMedia` — it removes one checkbox.

## 4. Live stretching (Q8)

**Confirmed.** Signalsmith's README: *"If the node is processing live input (not a buffer) then `input`/`rate`/`loopStart`/`loopEnd` are ignored"* ([README](https://github.com/signalsmith-audio/signalsmith-stretch/blob/main/web/release/README.md)). Live mode gives pitch/formant only.

The buffered workaround is sound, and it's arithmetic, not library choice: at `rate < 1` output is longer than input, so *any* live stretcher accumulates backlog. Capture into a growing buffer, `addBuffers()` every ~250 ms, play from a fixed offset behind the write head. Latency ≈ offset + 128-frame block (2.7 ms) + device output; **2–4 s behind live is comfortable**. Alternatives don't dodge it: Rubber Band's Web Audio node is source-owning, not a pass-through ([rubberband-wasm](https://github.com/ains/rubberband-wasm)); SoundTouch's worklet does live tempo but warns about gaps at high rates ([soundtouchjs](https://github.com/cutterbl/SoundTouchJS/blob/master/packages/audio-worklet/README.md)). 2–4 s is also the right feel for "hear it, then loop it slower".

## 5. Mobile

**iOS.** ReplayKit is superseded: iOS/iPadOS 27 got **ScreenCaptureKit** at WWDC26, with `capturesAudio`, `SCStreamOutputType.audio` and the system `SCContentSharingPicker`; Apple says "a broadcast extension is no longer necessary" ([docs](https://developer.apple.com/documentation/screencapturekit)). Independent testing: mixed system audio **YES**, per-app isolation **NO** ([ios-per-app-audio-research](https://github.com/YuHe1997/ios-per-app-audio-research)). One documented gap: `.audio` returns all-zero PCM for VoIP/communications-category background audio on iOS 27.0. Pre-27 ReplayKit broadcasts never delivered AVPlayer/Safari/Music audio ([Twilio](https://github.com/twilio/video-quickstart-ios/blob/master/ReplayKitExample/README.md)). **Safari on iOS still cannot** — `getDisplayMedia` there is video-only, so no web path at all.

**Android.** `MediaProjection` + `AudioPlaybackCapture` captures only `USAGE_MEDIA/GAME/UNKNOWN` players whose effective policy is `ALLOW_CAPTURE_BY_ALL` ([docs](https://developer.android.com/media/platform/av-capture)). The apps that matter opt out: **Spotify 9.1.88+** moved music to an AAudio renderer with `ALLOW_CAPTURE_BY_SYSTEM`, so it is silent on Android 15/16/17 (version bisect + `dumpsys` flags `0x8600`, [Spotify community, Oct 2026](https://community.spotify.com/forum/en/discussion/7559908/)); Netflix opts out. Podcasts and music videos in the same app still capture. Android 14 added app-only sharing and `MediaProjectionConfig`; Android 16 adds a toggle that can override your opt-out. Chrome Android has no usable `getDisplayMedia`.

**Cheapest native shape.** Android: ~200 lines — consent intent, `AudioRecord` → WAV/FLAC, then share-sheet or a folder the PWA imports. iOS: an in-app player or Shortcuts import; ScreenCaptureKit needs a real app, so it's a later bet.

## 6. Legal framing

Recording audio you can already hear, for your own practice, is ordinary personal use nearly everywhere; what changes the analysis is what happens next. Keeping the file in IndexedDB, never uploading, never redistributing keeps this in the cassette-recorder/OBS box. Publishing captures, or shipping a feature headlined "download from Spotify", moves it into copyright and contract territory and would fail store review. So: no sharing, no library, say "personal use" once in the UI.

## 7. Unverified

- End-to-end tab-audio capture: headless Chromium gives `NotSupportedError`; Xvfb + PulseAudio gave `NotReadableError: Could not start audio source` (no real output device). Track behaviour above is from docs and third-party reports, not my own capture.
- Whether Widevine audio is present in tab capture — sources conflict.
- macOS Chrome 141 system audio (one blog, not reproduced).
- `selectAudioOutput` in Chromium (absent headless).
