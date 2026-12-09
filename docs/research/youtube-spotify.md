# Fetching songs from YouTube / Spotify in a static app

Investigated 2026-12-09. Endpoint results measured from this VM with `curl` **and** from a
real browser origin (to observe CORS honestly). Conclusion first, evidence after.

## Verdict

| Approach | Works today? | Needs our server? | Note |
| --- | --- | --- | --- |
| cobalt public API | **No** — YouTube is not in `DISABLED_SERVICES`' complement; auth via Turnstile JWT → `error.api.auth.jwt.missing` | yes | hosted instance explicitly refuses third-party use |
| ~4 community cobalt instances | No — all JWT-gated | yes | churn weekly |
| Piped instances | metadata only — `/streams/{id}` returns `audioStreams: 0`, `dash: null` | yes | search works, audio does not |
| Invidious | 1 of 4 had an open API; stream URLs 302 → companion host → 403 | yes | official list is down to ~4 instances |
| `googlevideo.com` | **hard wall** — 206 has no `Access-Control-Allow-Origin`, `OPTIONS` → 400 | — | a page can never read the bytes, even with a valid URL |
| youtubei.js in browser | No — its docs say "you must proxy through your own server" | yes | plus datacenter IPs get captcha'd |
| YouTube IFrame Player | **Yes** | no | the only zero-infra path — playback only |
| YouTube Data API v3 search | Yes, **100 searches/day** (separate bucket since 2026-06-01) | key only | toy scale |
| Spotify audio | **No** | — | EME/Widevine + ToS forbids altering content |
| Spotify oEmbed | **Yes**, `ACAO: *` | no | title + album art from a pasted link |
| Spotify Web API + PKCE | Yes | no secret, but login + 5-user allowlist | metadata only |
| iTunes Search / MusicBrainz | **Yes**, `ACAO: *`, no key | no | best text search |

**Structural facts.** YouTube moved to SABR/UMP streaming with PO tokens minted by BotGuard;
yt-dlp itself now needs an external JS runtime and a PO-token provider plugin. Any browser-side
reimplementation is not a realistic target. On top of that, YouTube's Developer Policies
(§III.E.1.a, §III.I.7, §III.I.9, §III.I.14) forbid downloading, caching, separating the audio,
and using anything other than the official API. Downloading audio is a four-way violation, not
a grey area.

Spotify: the Web Playback SDK renders into an Encrypted Media Extensions iframe; a Spotify
engineer confirmed the SDK "doesn't hook in to Web Audio". The docs require that apps not
"alter Spotify Content" — time-stretching is altering. Dev mode caps at 5 users.

## Recommendation

**Ship Tier 0 now, design Tier 1 in.**

**Tier 0 — zero backend, always works.** Paste a Spotify/YouTube link or type a query:

1. `https://open.spotify.com/oembed?url=…` → title, artist, artwork (CORS `*`, no auth).
2. `https://itunes.apple.com/search?term=…&media=music` → text search without a key.
3. Show a metadata card + embed the **YouTube IFrame player** for practice. Rate is limited to
   the player's whitelist (`0.25 … 2`), pitch is preserved by `preservesPitch`, seeking works,
   A/B loop via `seekTo`. No waveform, no analysis, no independent pitch shift.

Label it honestly: *"playback only — slow-down and looping work, waveform and pitch shift need
a local file"*. The player exposes `getAvailablePlaybackRates()`; snap the UI to it.

**Tier 1 — bring your own gateway.** Settings field for a URL + token pointing at a single-user
yt-dlp service the user runs themselves (`docker run`, it's 30 lines). Then `fetchAudio()` →
real bytes → IndexedDB → full Web Audio path. The user makes the legal decision; our static
code never ships an extractor and never touches credentials.

Explicitly rejected: shipping a Cloudflare Worker that scrapes YouTube. Workers Free gets
10 ms CPU and Cloudflare's IP ranges are exactly what YouTube blocks hardest. The one cobalt
self-host that worked in testing was on a residential connection.

## The module boundary this implies

```ts
export interface TrackMeta {
  id: string; title: string; artist?: string; album?: string; artwork?: string;
  durationSec?: number; source: 'file' | 'spotify' | 'youtube' | 'archive';
  sourceUrl: string;
}
export interface AudioHandle {
  kind: 'file' | 'stream' | 'embed';        // embed = no bytes, no Web Audio
  play(): Promise<void>;
  setRate(r: number): Promise<number>;      // returns the rate actually applied
  setLoop(a: number, b: number): void;
  getCapabilities(): { rates: number[]; pitchShift: boolean; analysable: boolean; offline: boolean };
}
export interface AudioSourceProvider {
  readonly id: string;
  isAvailable(): Promise<boolean>;
  search(q: string, o?: { limit?: number }): Promise<TrackMeta[]>;
  resolve(url: string): Promise<TrackMeta>;
  fetchAudio?(meta: TrackMeta, signal?: AbortSignal): Promise<Blob>;  // Tier 1
  createHandle?(meta: TrackMeta): Promise<AudioHandle>;               // Tier 0
}
```

The UI reads `getCapabilities()` and disables what isn't available rather than failing at
click time. `analysable: false` is the single flag that turns off the waveform and the
scrubber's peak preview. Providers: `LocalFileProvider` (exists today),
`SpotifyLinkProvider` (oEmbed), `ITunesSearchProvider`, `YouTubeEmbedProvider`,
`UserGatewayProvider`.

Our `TrackRecord` already carries `id` + `mime` + `bytes`; add `source: 'file' | 'url'` and a
`handle` variant, and the rest of the app is unchanged.

## Storage reality

4 min @ 128 kbps ≈ 3.8 MB; 200 tracks ≈ 800 MB. Quotas are not the constraint (Chrome ~60 % of
disk per origin, Firefox min(10 % of disk, 10 GiB), Safari ~60 %). The real risks are
`QuotaExceededError` on small disks, **Safari's 7-day ITP eviction** of script-written storage,
and silent LRU eviction. Mitigations: `navigator.storage.persist()`, show
`estimate()` usage in the library sheet, store Opus (~1 MB per 4 min) when we transcode, and
treat the cache as evictable — re-fetch rather than error.

## Unverified

YouTube's own endpoints are unreachable from this VM (null-routed DNS), so InnerTube CORS
claims rest on youtubei.js's docs + a third-party audit. `getAvailablePlaybackRates()` contents
vary per video. Spotify's `localhost` redirect rejection and 5-user cap come from Spotify's
2026 posts but were not exercised end-to-end.
