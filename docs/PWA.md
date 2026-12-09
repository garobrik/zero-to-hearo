# PWAs in practice

A PWA is three unrelated things that people insist on describing as one:

1. **a manifest** — a JSON file that tells the OS the app's name, icon, start URL and how to
   display it. Enables "install".
2. **a service worker** — a JavaScript file that sits between the page and the network and can
   serve responses from a cache. Enables "offline".
3. **HTTPS** — the thing that makes either of them allowed to exist.

There is no app store, no binary, no signing, and no API called `pwa`. Everything else is
browser behaviour. Sources for the claims below are in
`docs/research/pwa-practicalities.md`; the `⚠` marks are things that are widely observed but
not documented by Apple.

## The domain is the app

A PWA's identity is its **origin** plus its manifest's `scope`. Consequences that surprise
people:

- **Secure context is mandatory.** `https://`, `http://localhost`, `http://127.0.0.1`,
  `[::1]`, `*.localhost` — and *nothing else*. **`http://192.168.1.50:5173` is not a secure
  context**, so no service worker and no install, which is why "just open the LAN IP on your
  phone" fails with no useful error. `file://` never works either.
- **`scope` decides what the worker may control.** A worker's default scope is its own
  directory. `sw.js` at `/app/sw.js` cannot control `/` without a `Service-Worker-Allowed: /`
  header.
- **Manifest URLs resolve against the manifest's URL, not the page's.** With
  `base: './'`, `"start_url": "./"` and the manifest sitting next to `index.html` gives
  `/app/`. Hoist the manifest to the domain root while the app lives in `/app/` and you get an
  app that opens at the wrong path — or fails to install because `start_url` falls outside
  `scope`.
- **Storage is per origin, and on iOS an installed app is a *different* origin in practice.**
  See below.

## Install behaviour is not portable

| | Chromium (Chrome, Edge, Brave) | Safari / iOS | Firefox |
| --- | --- | --- | --- |
| Install UI | in-app prompt + menu item | Share → Add to Home Screen, only | Android: browser shortcut |
| `beforeinstallprompt` | yes (Chromium only) | never | never |
| `appinstalled` | yes | never | never |
| Manifest honoured | all | name, short_name, start_url, scope, `display:standalone` only, icons, `id`, theme_color | name, display, icon |
| `orientation` | yes | **ignored** — handle it in CSS | no |

Chromium's criteria are roughly: HTTPS, a parseable manifest, `name`, a same-origin
`start_url`, a `display` that isn't `browser`, and a square `purpose:"any"` icon of at least
144 px (ship 192 and 512). **A service worker is no longer required to install** — that
changed in Chrome 108/112. The `beforeinstallprompt` event is the only programmatic install
there is, and it is Chromium-only, so the honest cross-platform pattern is: if
`'onbeforeinstallprompt' in window`, offer a button; otherwise show the Share-sheet
instructions.

## Storage is the part that actually bites

This is the difference between a demo and something a person can rely on.

**iOS gives a Home Screen web app its own storage container**, isolated from Safari and from
every other install: cookies, localStorage, IndexedDB, CacheStorage, service worker
registrations, permissions. So:

- audio the user imported in a Safari tab is **invisible** to the installed app (two
  libraries, two IndexedDBs);
- every "Add to Home Screen" is a separate library;
- removing the icon deletes that container ⚠ (widely observed, undocumented), and there is no
  backup path for a user's imported music.

Only cookies are copied across, once, at install time. No IDB, no CacheStorage.

**The 7-day eviction rule is real and still live.** WebKit's tracking prevention deletes all
script-writable storage — IndexedDB, localStorage, CacheStorage, service workers — after seven
days without user interaction with the *site*. Installed web apps are exempt: "ITP always skips
that domain". ⚠ The exemption depends on `display`: a web app whose manifest says
`minimal-ui` has been reported losing its IndexedDB and service worker after a week; WebKit's
answer was "use `standalone` or `fullscreen`". So `display: "standalone"` is not cosmetic here.

**`navigator.storage.persist()` is a different mechanism.** It guards against quota-pressure
eviction, not ITP, and no browser prompts: Chromium silently grants it for installed apps,
bookmarked sites, or sites with notifications and enough engagement, and silently denies
otherwise; WebKit uses a heuristic that includes "is this opened as a Home Screen web app".
Neither platform documents whether `persist()` lifts the 7-day cap ⚠.

Quota is the same in a tab and installed (Chromium 60 % of disk per origin, WebKit 60 %,
Firefox 10 %/10 GiB best-effort). Uninstalling: iOS deletes the container, Android leaves it,
Chromium desktop offers an opt-in "delete data" checkbox that defaults off.

For this app that adds up to one rule: **if a user installs it, their library lives in a
separate place, so don't pretend the tab and the app share state** — and offer an export.

## How a service worker actually behaves

Three phases, and the middle one is where people get hurt:

- `install` — precache the app shell. `skipWaiting()` here means "don't wait for old tabs to
  close".
- `waiting` — a new worker sits idle while an old page is still controlled by the previous
  one.
- `activate` — delete stale caches, then `clients.claim()` if you want to control existing
  pages immediately.

**Don't `skipWaiting` by default.** A new worker claiming an old page mid-session means the
page keeps running old JavaScript while lazy `import()`s and assets now resolve to the *new*
hashed files — 404s, or a WASM/Worklet whose JS glue no longer matches. In an audio app with a
live `AudioContext` and an open IndexedDB connection, that is a corrupted session. The pattern
that behaves: park in `waiting`, show "reload to update", post `SKIP_WAITING`, reload once on
`controllerchange` behind a boolean guard.

**Version the cache per build, not per lifetime.** One cache named `shell-<buildhash>`
containing `index.html` plus the hashed assets that HTML references, and `activate` deletes
every other cache. That structurally prevents the classic "old `index.html` points at deleted
`assets/index-abc123.js`" failure, because the HTML and the files it names are evicted
together.

**Updates are checked on navigation** and functional events, with registrations considered
stale after 24 h; an SPA that never navigates can go a long time without seeing a new version,
so call `registration.update()` on `visibilitychange`. The browser byte-compares `sw.js` and
fetches it with cache mode `no-cache` (unless `updateViaCache: "all"`), so a CDN — not
`Cache-Control` on your origin — is what can pin you to an old worker.

Offline routing is small: `request.mode === 'navigate'` → cached `index.html`; `/assets/*` →
cache-first (they're immutable and hashed); everything else → network, falling back to the
shell.

## Testing it in development

The obstacle is always the same: a phone on your LAN is not a secure context. Options that
actually work:

| | Android + Chrome | iPhone + Safari |
| --- | --- | --- |
| `adb reverse tcp:5173 tcp:5173`, open `http://localhost:5173` | ✅ best — real secure context *and* HMR | ✗ no equivalent |
| tunnel (Tailscale, cloudflared, ngrok) | ✅ | ✅ best |
| LAN IP over plain HTTP | ✗ | ✗ |
| LAN IP + self-signed HTTPS | works | works, painful: SAN cert, installed profile *and* full trust |
| `chrome://flags/#unsafely-treat-insecure-origin-as-secure` | ✅ | ✗ |

For Vite: `--host 0.0.0.0`, and since Vite 6 add the tunnel hostname to `server.allowedHosts`.
HMR's websocket follows `location.host`; behind a TLS terminator set
`server.ws = { protocol: 'wss', clientPort: 443 }`.

Debugging: `chrome://inspect` for Android (tabs and service workers), and *macOS* + Safari's
Develop menu for iOS — Home Screen web apps get their own inspectable entry since 16.4, and
there is no remote-inspect path without a Mac. Note that emulation does not reproduce iOS
storage isolation, ITP, or standalone viewport behaviour; only a real device does.

Automated tests (Playwright) need one specific dance, because `navigator.serviceWorker.ready`
resolves when a worker is *active*, not when it *controls* the page:

```ts
await page.goto('/');
await page.evaluate(() => navigator.serviceWorker.ready);
await page.reload();                                        // now it controls
await page.waitForFunction(() => !!navigator.serviceWorker.controller);
await context.setOffline(true);
await page.reload();                                        // served from cache
```

Also: `page.route()` never sees requests a service worker handled (block the worker for those
tests), and `waitForEvent('serviceworker')` hangs if an earlier test in the same browser
already registered one. Lighthouse dropped its whole PWA category in 12.0.0 (2024), and even
before that it never tested whether the app *works* offline.

## Deploying

- HTTPS, obviously. Nothing else works.
- Real files at the manifest and `sw.js` paths — a 404 answered with `index.html` silently
  disables install.
- `sw.js` and HTML: `no-cache`. Hashed assets: `public, max-age=31536000, immutable`.
  Manifest: `application/manifest+json`. GitHub Pages can't set headers; the worker is
  revalidated anyway, so it mostly works — for determinism register `sw.js?v=<build>`.
- Subdirectory hosting works if the manifest stays beside `index.html` with relative
  `start_url`/`scope`/`base`. It fails if any one of those three is absolute.
- Android Play Store requires a Trusted Web Activity (Bubblewrap), `/.well-known/assetlinks.json`
  at the **domain root** with your signing key's SHA-256, and a Play Console listing. Not worth
  it for this app.
- iOS notifications need iOS 16.4+, an installed app, *and* a server to push from — a static
  app cannot. There is no Background Sync or Background Fetch on iOS at all.

## What this app does

`display: "standalone"` (required for the ITP exemption), `id`, 192 and 512 icons plus a
maskable one, `start_url: "./"` and `scope: "./"` next to `index.html`, a hand-written ~100-line
service worker generated at build time with the hashed asset list injected, a versioned cache
per build, no `skipWaiting`, a "reload to update" line in the library sheet, and an offline
path that serves the shell so the local library still opens with no network. No
`vite-plugin-pwa`: its default update behaviour is the wrong one here, and the whole worker is
smaller than the plugin's config.
