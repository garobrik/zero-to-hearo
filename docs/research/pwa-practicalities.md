# PWAs in practice — December 2026

Verified 2026-12-09 against Chromium `main`, WebKit docs, MDN, web.dev. iOS 27 / Safari 27.0 (2026-09-14) is current; iOS 26 changed install behaviour.

## 1. Installability criteria, exactly

**Chromium** (`installable_evaluator.cc`, `app_banner_manager_desktop.cc`, `main`, read 2026-12-09). Promotion requires: secure context; not incognito; not already installed; a parseable linked manifest with `name` or `short_name`; a valid same-origin `start_url`; `display` ∈ `standalone|fullscreen|minimal-ui|window-controls-overlay|unframed|tabbed` (or first in `display_override`); one square `purpose:"any"` icon with `sizes`, **≥ 144 px** (≤ 1024 desktop, unlimited Android); `prefer_related_applications` absent/`false`.

`id` is **not** required (defaults to `start_url`) but set it, or changing `start_url` forks app identity. Docs still say 192 + 512 ([web.dev](https://web.dev/articles/install-criteria), 2024-09-19); ship both, 512 feeds Android splash.

**Service worker: not required, anywhere.** Menu installs dropped the `fetch`-handler requirement in **Chrome 108 (mobile) / 112 (desktop)** ([Revisiting Chrome's installability criteria](https://developer.chrome.com/blog/update-install-criteria), 2023-12-05); that post said the *promotion* path still needed one "for now", but current source has no SW field in `InstallableParams` and no check before `SendBannerPromptRequest()`. The documented "click + 30 s dwell" heuristic is gone too.

`beforeinstallprompt` fires only on Chromium, in a secure context, not incognito, not already installed, criteria met — never on iOS, Firefox, or inside an installed app. `preventDefault()` to retain; `prompt()` works once.

**Safari / iOS.** Since iOS 26 every added site opens as a web app by default and WebKit claims "zero requirements for installability" ([Safari 26.0](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/), 2025-09-15). Still Share → Add to Home Screen; no prompt API, no `beforeinstallprompt`, no `appinstalled`.

Honoured ([firt.dev](https://firt.dev/notes/pwa-ios), upd. 2026-10-13): `name`/`short_name`, `start_url`, `scope` (11.3); `display` — **`standalone` only**, `minimal-ui`→browser, `fullscreen`→standalone; `icons` (15.4; `apple-touch-icon` overrides; SVG since 26.0); `id` (16.4); `theme_color` (15.0). Ignored: `background_color`, `orientation`, `shortcuts`, `display_override`, `dir`, `lang`, `related_applications`, maskable.

`apple-mobile-web-app-capable` is optional since 11.3, pointless on 26+. Keep `apple-mobile-web-app-status-bar-style: black-translucent` (only route to edge-to-edge). **`orientation` is ignored on iOS** — a landscape player must handle portrait in CSS.

**Firefox.** Android only: HTTPS, `name`/`short_name`, `display` ≠ `browser`, icon ≥ 192 px → a browser-badged shortcut, never a WebAPK, never `beforeinstallprompt` (`SessionState.installableManifest()`); 143+ adds Windows taskbar apps.

## 2. Storage and lifecycle

**iOS gives a Home Screen web app its own container**, isolated from Safari and every other install: cookies, localStorage, IndexedDB, CacheStorage, SW registrations, OPFS, permissions. "The website data of home screen web applications is kept isolated from Safari" ([Tracking Prevention](https://webkit.org/tracking-prevention/)); by design per [bug 181849](https://bugs.webkit.org/show_bug.cgi?id=181849). Since 17.2 cookies are copied **once** at install — "No other kind of local storage is copied over" ([Safari 17.2](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/), 2023-12-11). Unchanged in 18, 26, 27.

So audio imported in a Safari tab is invisible to the installed app (two IndexedDBs, two waveform stores), each Add to Home Screen is a separate library, removing the icon deletes that container ⚠ (observed, undocumented), and Clear History should leave the installed app alone ⚠ (test it).

**The 7-day cap is still live.** ITP deletes "all cookies created in JavaScript and all other script-writeable storage after 7 days of no user interaction with the website" — IndexedDB, localStorage, sessionStorage, media keys, SW registrations and cache. Home Screen web apps are exempt: "ITP always skips that domain" ([same page](https://webkit.org/tracking-prevention/)).

⚠ **The exemption depends on `display`.** [Bug 232302](https://bugs.webkit.org/show_bug.cgi?id=232302): a PWA with `display:"minimal-ui"` lost IndexedDB and its SW after a week; Wilander's WONTFIX says use `standalone`/`fullscreen` and "you will get the behavior you want."

`persist()` does **not** appear in WebKit's exemption text — it guards quota/LRU eviction, a different mechanism ⚠ (WebKit never states either way).

| `persist()` | Behaviour |
|---|---|
| Chromium | No prompt; silently granted if "important" — installed, bookmarked, notifications allowed, or medium+ engagement — else silently denied and re-askable. Installed PWA ⇒ granted, by registrable domain ([web.dev](https://web.dev/articles/persistent-storage), 2020-05-12, still accurate). |
| Firefox | Doorhanger; user decides. |
| WebKit 15.2+ | No prompt; heuristic, incl. "whether the website is opened as a Home Screen Web App" ([Storage Policy](https://webkit.org/blog/14403/updates-to-storage-policy/), 2023-08-10). |

**Uninstall:** Chromium desktop has an opt-in "Also delete data" checkbox, default off; Android uninstalling a WebAPK removes only the launcher package (data stays in Chrome's profile); iOS deletes the container.

**Quota, tab vs installed: no difference.** Chromium 60% of disk per origin (cap 80%). WebKit 60% for browser apps, and a standalone web app "has the same origin quota… as when it is opened in a browser app" — 60%, not WKWebView's 15%. Firefox 10%/10 GiB best-effort, 50% persistent ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)).

## 3. Service worker mechanics for a static host

**One cache per build, not two lifetimes.** Name it `shell-<buildhash>`; at `install` fetch `index.html`, parse out its hashed `assets/*` URLs, `addAll` with it; at `activate`, delete every other cache. That structurally kills "old index.html references deleted hashed assets" — HTML and the chunks it names always die together.

**Update flow.** No `skipWaiting` by default. The worker parks in `waiting`; user taps "Reload"; you `postMessage('SKIP_WAITING')`; on `controllerchange` reload once (boolean-guarded). Offer the banner only when `reg.installing.state === 'installed' && navigator.serviceWorker.controller`.

Mid-session `skipWaiting` breaks an SPA because the new worker claims clients while the page still holds old modules: lazy `import()`s 404, a lazily-loaded AudioWorklet/`.wasm` mismatches the JS driving it, and an open IndexedDB connection blocks `onupgradeneeded` with `versionchange`. An audio app open for hours with a live AudioContext is the bad case.

**Updates.** The check byte-compares `sw.js` including imports, so a byte-different file reliably triggers an update; the script fetch uses cache mode `no-cache` whenever `updateViaCache !== "all"` ([spec](https://w3c.github.io/ServiceWorker/)), so `Cache-Control` can't block it (a CDN can). Registrations go stale at **86 400 s (24 h)**; checks run on in-scope navigation and functional events, so an SPA that never navigates needs `registration.update()` on `visibilitychange`. Default `updateViaCache` is `"imports"`; use `"none"` if you split the worker.

**Headers.** `sw.js` → `no-cache`; manifest → `application/manifest+json`, `max-age=0`. GitHub Pages sets neither, but the worker is revalidated anyway and manifest staleness is ~10 min (Fastly); for determinism register `/sw.js?v=<build>`. Chromium doesn't appear to enforce the manifest `Content-Type` (it just parses the JSON) — the real failure is a 404 answered with `index.html`, which silently disables install.

**Scope and `base`.** A worker's default scope is its own directory; `/app/sw.js` controlling `/` needs `Service-Worker-Allowed: /`. Manifest `scope` defaults to `start_url`'s directory, and **manifest URLs resolve against the manifest's URL, not the page's**. With `base:'./'`, keeping the manifest beside `index.html` and `"start_url":"./"` gives `/app/` — right. The off-by-one: hoisting the manifest to the root with `start_url:"."` while the app lives at `/app/` — it opens at `/`, or falls outside `scope` and install fails.

**Navigation fallback.** On `request.mode === 'navigate'`: in scope, serve cached `index.html` (`ignoreSearch: true`); else network, else that shell. `/assets/*` cache-first; everything else network-with-fallback.

**`file://` doesn't work.** Chromium permits SW only for `http`/`https` (`SchemeRegistry`): "The URL protocol of the current origin ('file://') is not supported." Working secure contexts: `https`, `localhost`, `127.0.0.1`, `[::1]`, `*.localhost` ([MDN](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts)). **`http://192.168.x.x` is not one** — no SW, no install.

## 4. Testing on hardware

| | Android + Chrome | iPhone + Safari |
|---|---|---|
| `adb reverse tcp:5173 tcp:5173` → `http://localhost:5173` | ✅ best: real secure context + HMR | ✗ no equivalent |
| LAN IP, plain HTTP | ✗ | ✗ |
| LAN IP + self-signed HTTPS | works with cert | works, painful |
| Tunnel (Tailscale, cloudflared, ngrok) | ✅ | ✅ best |
| `chrome://flags/#unsafely-treat-insecure-origin-as-secure` | ✅ still in `about_flags.cc` | ✗ none exists |

Vite: `--host 0.0.0.0`; since Vite 6 `server.allowedHosts` rejects tunnel hostnames, so add yours. HMR's WS follows `location.host`; if the proxy won't upgrade, set `server.ws = { protocol:'wss', clientPort:443 }`.

iOS self-signed certs need SAN (CN alone is dead), `EKU serverAuth`, SHA-2, RSA ≥ 2048, ≤ 825 days ([Apple 103769](https://support.apple.com/en-us/103769)), **plus** installing the profile *and* enabling full trust under Settings → General → About → Certificate Trust Settings.

Debugging: `chrome://inspect` (tabs + "Service workers"), `chrome://serviceworker-internals` on desktop. iOS needs macOS + Safari's Develop menu; Home Screen web apps get their own entry since 16.4 — Mac only.

Playwright: `goto` → `page.evaluate(() => navigator.serviceWorker.ready)` → **`page.reload()`** → `waitForFunction(() => !!navigator.serviceWorker.controller)` → `context.setOffline(true)` → `reload()`. The reload is mandatory: `ready` means *active*, not *controlling*, unless you `clients.claim()`. `page.route()` never sees SW-handled requests (set `serviceWorkers:'block'` in that project only); `waitForEvent('serviceworker')` hangs if a previous test registered.

Lighthouse: the **PWA category was removed in 12.0.0 (2024-04-22)**, shipped in Chrome 126 ([notes](https://github.com/GoogleChrome/lighthouse/releases/tag/v12.0.0)). What's left is DevTools → Application: manifest/installability errors, SW state, caches, "Offline", "Update on reload". None of it tests whether the app *works* offline, whether updates land, or anything iOS.

## 5. Deployment

Serve: HTTPS; real files at the manifest and `sw.js` paths; `sw.js` at scope root or with `Service-Worker-Allowed`; `no-cache` on `sw.js` and HTML. Updates land on navigation and functional events, capped at 24 h; on iOS only on launch/resume.

Android Play Store needs a TWA (Bubblewrap), `/.well-known/assetlinks.json` at the **domain root** with your signing key's SHA-256, and a Play Console listing; failed verification degrades to a Custom Tab ([TWA quick start](https://developer.chrome.com/docs/android/trusted-web-activity/quick-start)). Not worth it here.

iOS: icon from manifest or `apple-touch-icon`. Notifications need 16.4+ **and** the installed app **and** a server — a static app can't. No Background Sync or Background Fetch at all; Web Audio suspends when backgrounded; wake lock since 16.4.

## 6. Don't bother

**AppCache** (dead). **`beforeinstallprompt` polyfills** — detect `'onbeforeinstallprompt' in window`, else show Share-sheet text. **Workbox / `vite-plugin-pwa`** — its `skipWaiting` defaults are the wrong ones for you; ~60 lines is smaller and auditable. **`display_override`** — Chrome 89+ only. **Periodic Background Sync** — Chromium-only, installed-only, engagement-gated, ≥12 h. **Background Sync / Background Fetch** — no iOS. **Manifest `orientation`** — do it in CSS. **`navigator.standalone`** — use `matchMedia('(display-mode: standalone)')`. **Maskable icons for iOS** — ignored. **`related_applications`** — TWA only. **Push** — needs a server. **`screenshots`/`description`** — Chrome-Android sheet only.

## If I were doing this today

**Manifest** at `public/manifest.webmanifest`, linked as `./manifest.webmanifest` — keep it beside `index.html`:

```json
{"id":"/","name":"Zero to Hearo","short_name":"Hearo","start_url":"./","scope":"./",
 "display":"standalone","background_color":"#000","theme_color":"#000",
 "icons":[{"src":"./icon-192.png","sizes":"192x192","type":"image/png","purpose":"any"},
          {"src":"./icon-512.png","sizes":"512x512","type":"image/png","purpose":"any"},
          {"src":"./icon-512.png","sizes":"512x512","type":"image/png","purpose":"maskable"}]}
```

Plus `<link rel="apple-touch-icon">`, `<meta name="theme-color">`, `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`.

**Worker**: `dist/sw.js` at scope root, registered only when `import.meta.env.PROD`. A post-build script rewrites a `PRECACHE` array with `index.html` + the hashed URLs it references. Versioned cache per build; `activate` deletes others and `clients.claim()`s; no `skipWaiting`; banner → `postMessage` → `controllerchange` → one reload. `update()` on `visibilitychange`.

**Headers**: `sw.js` and HTML `no-cache`; `/assets/*` `public, max-age=31536000, immutable`; manifest `application/manifest+json, max-age=0`.

**Storage**: `persist()` on first standalone launch, `estimate()` in settings, `try/catch` every write, plus an "export library" (blobs + peaks) — iOS has no backup path if the icon is deleted.

**Test plan**: (1) Playwright offline reload + cold offline launch, fresh context; (2) bump the build, assert the banner and that reload lands on the new chunk; (3) Android over `adb reverse`: install prompt, WebAPK, offline cold start after force-stop; (4) iPhone over Tailscale: Add to Home Screen, **confirm IndexedDB is empty** (proves isolation), import there, airplane mode, relaunch; (5) leave installed 8+ days, confirm data survives; (6) `navigator.storage.persisted()` in standalone on both.
