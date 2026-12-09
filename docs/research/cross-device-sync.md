# Cross-device sync: can the browser be a Syncthing client?

**Verdict: no. A browser cannot join a Syncthing cluster as a peer with any shipped API or library, and no maintained WASM/JS implementation exists that makes it one.** The blockers are layered: browsers have no TCP/UDP sockets, cannot present a Syncthing device certificate to a TLS server, cannot speak BEP's long-lived protobuf-over-TLS stream, and cannot use Syncthing's UDP discovery or TCP/TLS relay. A WebSocket-to-TCP proxy solves only the first layer; you would still have to implement TLS with a client certificate and the BEP index/block state machine in WASM. That is a protocol project, not a feature.

**Recommended instead: keep Syncthing on the always-on server, and put a ~300-line HTTPS bridge in front of one Syncthing folder.** The browser speaks JSON + content-addressed blobs; Syncthing replicates that folder to the user's laptop/NAS/backup box. This is the smallest thing that produces the outcome the user wants, and it preserves the useful half of their Syncthing preference. If every device that needs the library is a browser, drop Syncthing entirely and run the same bridge over a plain directory; Syncthing adds nothing in that case.

**WebRTC is possible but worse for this app.** It works only while both peers are open, dies when a phone backgrounds or locks, needs TURN on mobile networks, and still requires signaling, chunking, acknowledgements, resume, and integrity checks. The user accepts no background sync; when this analysis started they also had an always-on server, which removes WebRTC's only advantage. See the constraint update below.

**Constraint update (2026-12-09): there is no always-on server — only a second Android phone running Syncthing.** The bridge recommendation below assumes a small always-on host. Running it on a phone means Doze, battery, NAT and TLS-certificate babysitting; that is not the right shape. The Syncthing analysis still stands, and the sync model in §4 is transport-independent, but the recommendation changes. See **§0** for the no-server options and the revised ranking.

## Comparison

| Architecture | Effort | Background sync | Server requirement | Security | Offline | Verdict |
|---|---|---|---|---|---|---|
| **Browser as Syncthing peer** (WASM BEP + TLS) | months; partial and fragile | no | Syncthing peer | device key in JS/WASM, extractable | n/a | **No** |
| **Syncthing REST API direct from browser** | days, but cannot move file contents | no | Syncthing + HTTPS + CORS | API key is full admin; must not ship to browser | metadata only | **No** |
| **Syncthing folder + tiny HTTP bridge** | ~2 weeks MVP; 3–4 weeks hardened | while app is open / on launch | **always-on server** required | TLS + bearer; server sees plaintext unless app encrypts | cached blobs play; metadata always | **Recommended only if a server exists** |
| **Plain HTTP blob store (no Syncthing)** | same as above, fewer moving parts | while app is open | any HTTPS host | TLS + bearer; app-level E2EE possible | cached blobs play | **Recommended only if a server exists** |
| **File System Access + Syncthing folder** (Android only) | 4–7 days | on launch/foreground while open | **none**; the PWA phone also runs Syncthing | OS folder grant; plaintext in the folder | cached blobs play | **Best no-server path if the PWA phone is Android** |
| **Export/import bundle** (zip/JSON from Files) | 2–4 days | manual | **none** | file-picker permission only | full offline | **Start here; works on iOS** |
| **WebDAV / S3 / R2** | 1–2 weeks + CORS/auth/merge work | while app is open | WebDAV or bucket + signing endpoint | basic/OAuth/presigned; provider sees data | cached blobs play | Not better |
| **WebRTC P2P** | 2–4 weeks for reliable transfer | no; both peers open | signaling + STUN/TURN | DTLS in transit; TURN sees ciphertext; signaling metadata | no | No |
| **WebTorrent with server seeder** | 1–2 weeks | no; tab open | tracker + `webtorrent-hybrid` seeder | public infohash unless private tracker | only completed pieces | One-shot only |
| **IPFS/Helia + pinning node** | 2–4 weeks | no; tab open | Kubo/pinning + gateway | content public by default; private network possible | pinned content | Overkill |

## 0. No always-on server (revised 2026-12-09)

After this research, the constraint changed: there is no always-on server, only a second Android
phone running Syncthing. The important distinction is that **Syncthing can move files between
devices, but it cannot give a browser a transport.** In this setup Syncthing is a courier, not an
API. The four no-server paths, ranked for this app:

### 0.1 File System Access + a Syncthing folder (Android only) — best if the PWA phone is Android

This is the one way the existing Syncthing client becomes useful to the web app. Install
Syncthing on the phone that runs the PWA as well; share one folder between the two phones; keep
it in shared storage (a normal folder the Android system document picker can see, not the
Syncthing app's private `Android/data` directory). The PWA then calls
`showDirectoryPicker({ mode: 'readwrite' })` and reads/writes the shared folder directly.

- **Support:** the pickers reached Chrome for Android in **132** (January 2025) ([intent to
  ship](https://groups.google.com/a/chromium.org/g/blink-dev/c/x3IcFv2jY6c); [capability
  table](https://progressivewebapps.com/capabilities/file-system/), September 2026). The system
  document picker handles the grant; a directory handle can be stored in IndexedDB.
- **Permissions do not persist across sessions on Android.** Chromium confirmed in March 2026
  that the desktop persistent-permission flow is not implemented on Android ([issue
  485677966](https://issuetracker.google.com/issues/485677966)): expect a re-grant after a reload
  or app restart, and handle a missing/stale handle with a `reconnect folder` action.
- **Folder layout:** content-addressed immutable blobs (`blobs/<sha256>`), one JSON per record
  (`records/<id>.json`) with HLC rev/tombstones, or a single manifest. Per-record files avoid a
  mutable manifest and shrink conflicts; on Syncthing `*.sync-conflict-*` copies, read both and
  merge. Ignore `.stfolder`, `.stignore`, `.stversions` and dotfiles.
- **Sync loop:** on launch/foreground, request the handle, `queryPermission`/`requestPermission`,
  scan the folder, merge, write pending records/blobs. Every rule in §4 (content hashes,
  tombstones, `max(lastPlayedAt)`, `min(addedAt)`) still applies; only the transport changes.
- **Limits:** writes to `content://` documents are copied through Chromium's cache; many small
  files can be slow. Test with the real document provider. The API is Android-only for practical
  purposes; Safari has no directory picker (only OPFS), so this cannot run on the iPhone.

Effort: **4–7 days** for the folder provider, merge, permission UX and tests, reusing the sync
semantics.

### 0.2 Export/import bundle — works on both phones, start here

One file containing a manifest plus all blobs, exported from one device and imported on another.
A store-only ZIP is easy to write (local headers + central directory) or use a small zip library;
base64 JSON is simpler but 33% larger. Import merges by content hash and tombstones. On Android
the PWA can register a `file_handlers`/share target so the bundle opens from Files or Syncthing;
on iOS the user picks it from the Files app. Syncthing can move the bundle between phones, but
the user still imports it. Effort **2–4 days**; no server, no permissions, minimal security
surface.

### 0.3 WebRTC while both apps are open

Two browser instances can sync directly with a public signaling service (Trystero/Nostr/MQTT) or
a QR-code SDP exchange, no server of your own. Both tabs must stay open; a 20 MB blob is seconds
to minutes depending on the network; TURN may be needed on mobile carriers; resume after a reload
is custom. Effort **2–4 weeks**. This is the only cross-platform automatic-ish path with no
server, but it is a “send to nearby device” feature, not a reliable library sync.

### 0.4 Hosted DB/storage

If you would rather “just implement a DB” than run a bridge, use a managed backend and keep the
same `SyncProvider`: Supabase (Postgres manifest + Storage blobs, RLS, free tier), PocketBase
(SQLite + files, one binary, can run on a free tier or a spare always-on device), or R2 + a small
Worker. This is not serverless, but it is no-ops and no Syncthing. Effort ~1–2 days of service
setup + the **5–8 day** client; watch free-tier storage (1 GB ≈ 50–100 tracks), CORS and auth.
A local SQLite/WASM DB in the browser does not help: another device cannot reach it.

### 0.5 Phone-as-server / native wrapper

Running the bridge in Termux on the spare Android phone is technically possible but Doze,
battery, reconnects and TLS make it worse than the problem. Embedding Syncthing in a Capacitor/
Tauri wrapper is the only way to make the browser side a real Syncthing peer, but it abandons the
static web app and costs weeks.

### Recommendation with no server

- **PWA phone is Android (Chrome 132+):** File System Access + a Syncthing folder. This is the
  best fit for the hardware you already have; accept the per-session re-grant.
- **PWA phone is the iPhone:** export/import bundle. It is the only no-server path that works on
  iOS; Syncthing/Möbius Sync can courier the file, but the import is manual.
- **Want automatic sync and will pay for a managed service:** Supabase/PocketBase, not a
  self-hosted bridge.
- **WebRTC only** for an explicit “send to this device” action while both apps are open.
- **Do not** run the HTTPS bridge on a phone.

## 1. Can a browser be a Syncthing client?

### What Syncthing actually runs on

Syncthing 2.x (current v2.2.0, 2026-12-08; v2.0.0 was 2025-08-12) uses three sync listen address types: `tcp://`, `quic://`, and `relay://` ([listen addresses](https://docs.syncthing.net/users/config.html), [v2.0.0 release](https://github.com/syncthing/syncthing/releases/tag/v2.0.0), [v2.2.0 release](https://github.com/syncthing/syncthing/releases/tag/v2.2.0)). There is no WebSocket transport. A 2021 request to wrap the sync protocol in HTTP/WebSocket was closed by a maintainer: *"I don't think we'll be doing this… HTTP does not lend itself well to an asynchronous protocol like BEP"* ([issue #7806](https://github.com/syncthing/syncthing/issues/7806), 2021-06-30). A 2023 request to upload/download through the web UI was closed as not planned: *"Syncthing doesn't sync over any form of HTTP(s) and tunneling through some other web server isn't going to work. (Unless it's a pure TCP proxy…)"* ([issue #8752](https://github.com/syncthing/syncthing/issues/8752), 2023-01-16).

The sync protocol is BEP v1: protobuf messages with a length-prefixed framing layer, carried over a reliable, long-lived byte stream. The encryption/authentication layer is TLS (1.2/1.3; BEP specifies TLS 1.3 or higher), and identity is the SHA-256 fingerprint of the device's X.509 certificate, displayed as the Device ID. The reference implementation uses preshared certificate fingerprints, i.e. mutual TLS with self-signed certificates ([BEP v1 spec](https://docs.syncthing.net/specs/bep-v1.html); [security principles](https://docs.syncthing.net/users/security.html)). Relays are a single TCP socket speaking TLS for the protocol mode; the relay sees only opaque bytes between devices ([relay v1 spec](https://docs.syncthing.net/specs/relay-v1.html)). Local discovery is UDP broadcast/multicast to port 21027; global discovery is HTTPS but requires the client to present its certificate to prove the Device ID ([local discovery v4](https://docs.syncthing.net/specs/localdisco-v4.html), [global discovery v3](https://docs.syncthing.net/specs/globaldisco-v3.html)).

### The four blocking layers

1. **Transport.** Browser JavaScript has `fetch`, WebSocket, WebRTC, and (in Chromium) WebTransport. It has no raw TCP or UDP socket API. Syncthing's TCP listener, QUIC listener, and relay listener are all unreachable. WebTransport is not a substitute: it requires HTTP/3 CONNECT to a WebTransport server, not raw QUIC with BEP framing. This layer alone rules out a direct connection.

2. **TLS client identity.** Even with a byte-stream tunnel, the browser's TLS stack will not let JavaScript supply a client certificate and private key. `WebSocket` and `fetch` have no certificate option; browsers choose client certificates from the OS store, and Chrome does not prompt for a certificate on a WebSocket connection, while no browser exposes a JavaScript API to supply one ([MQTT.js #1515](https://github.com/mqttjs/MQTT.js/issues/1515), 2022; [Chromium issue 512896805](https://issues.chromium.org/issues/512896805), 2026-05-14). Syncthing's server certificate is self-signed by default, so a browser would also refuse it unless the certificate were installed as a trust root. On iOS that is possible with a profile; on desktop it is an enterprise-policy exercise, not a user flow.

3. **BEP itself.** BEP is not a simple request/response API. A peer must exchange `Hello` and `ClusterConfig`, maintain a file index and version vectors, request blocks by offset/size/hash, handle index updates, and implement conflict and delete semantics. Syncthing Lite, the archived Android client that did on-demand browse/download/upload, is a Kotlin/Java implementation of this stack ([syncthing-lite](https://github.com/syncthing/syncthing-lite), archived). The 2026 TypeScript `syncpeer` project implements a partial BEP client, but it runs outside the browser (Node/Tauri) with a real TLS stack, and its author explicitly suggests a WebSocket proxy for browser frontends ([forum post](https://forum.syncthing.net/t/syncpeer-typescript-based-bep-client-with-tauri-ui-no-rest-no-full-sync/26517), 2026-04-01; [repo](https://github.com/yeus/syncpeer)). That is the current state of the art, and it still does not run in a browser.

4. **Discovery and relays.** Local discovery is UDP broadcast/multicast, which a page cannot send. Global discovery is HTTPS and reachable, but it only returns addresses; it is not a transport. Relays are TCP/TLS, and the relay protocol expects the device's TLS identity. A browser cannot join a relay as a Syncthing device.

### What exists, and what it proves

- **Syncthing Lite** (Android, archived) is the closest thing to a lightweight client. It proves BEP is implementable outside Go, but it is a native app with raw sockets, and it was abandoned.
- **syncpeer** (TypeScript, April 2026) proves BEP can be written in TS, but its transport is Node TLS. The author's own suggestion for browser use is a WebSocket proxy. A proxy can carry bytes; it cannot make the browser a TLS client with a device certificate.
- **No browser/WASM Syncthing implementation** turned up in the docs, forum, or GitHub searches. The 2019 "JavaScript port of Syncthing" forum post is an April Fools joke; the maintainer's response is a joke about Go's WASM support, not a roadmap ([forum](https://forum.syncthing.net/t/javascript-port-of-syncthing/13117), 2019-04-01). The serious 2017 answer is more useful: re-implementing Syncthing in JavaScript is *"a significant undertaking"* and *"much simpler to just do regular uploads and downloads over HTTP"* ([forum](https://forum.syncthing.net/t/webinterface-to-browse-your-files/426), 2017-04-23).

### The theoretical WebSocket + WASM-TLS path

It is not cryptographically impossible. You could run a WebSocket-to-TCP proxy in front of port 22000, implement TLS (1.2/1.3) in WASM (e.g. rustls), load a Syncthing device certificate and private key into the WASM module, and implement BEP framing and the index/block state machine in TypeScript. That would technically make the tab a Syncthing peer.

It is a bad idea for four reasons. First, the device private key lives in JavaScript/WASM and is extractable by any XSS; it is not a hardware-backed identity. Second, you are reimplementing a large, security-sensitive protocol stack and will carry its CVEs yourself. Third, Syncthing's index and conflict semantics are the hard part (the early Syncthing Lite implementation did not support delta index updates; a protocol implementer notes the model is "quite complex" and full of implicit behavior). Fourth, the WebSocket proxy is itself a server-side component, so you have not avoided a bridge — you have built a much more fragile one. If the goal is "the browser syncs with my server," a plain HTTPS API is smaller, auditable, and faster.

### What the browser *can* do: the REST API, not the sync protocol

Syncthing exposes an HTTP REST API on the GUI port, authenticated by `X-API-Key` or `Authorization: Bearer`. It is used by the GUI from JavaScript, and it does set CORS headers: `Access-Control-Allow-Origin: *` on `OPTIONS`, and again on any request carrying a valid API key ([REST docs](https://docs.syncthing.net/dev/rest.html); [api_csrf.go](https://github.com/syncthing/syncthing/blob/main/lib/api/api_csrf.go)). So a browser can list folders, read file metadata, long-poll events, and trigger scans.

It cannot read or write file contents. The API surface is metadata and control:

- `GET /rest/db/browse?folder=…` returns a tree of names, modification times, and sizes ([docs](https://docs.syncthing.net/rest/db-browse-get.html)).
- `GET /rest/db/file?folder=…&file=…` returns `global`/`local` file entries and availability. It is metadata only ([docs](https://docs.syncthing.net/rest/db-file-get.html)).
- `GET /rest/db/status`, `GET /rest/db/need`, `POST /rest/db/scan`, `GET /rest/events` are status/control.
- There is no `GET /rest/db/download`, no `PUT /rest/db/file`, no upload endpoint. The route table in [`lib/api/api.go`](https://github.com/syncthing/syncthing/blob/main/lib/api/api.go) lists no such endpoint, and the 2023 upload request was closed as not planned.

Worse, the API key is not scoped. The same key authenticates `/rest/config/*`, which can add devices, change folders, and reconfigure the GUI ([config endpoints](https://docs.syncthing.net/rest/config.html)). Putting it in a static app is equivalent to handing every visitor the Syncthing admin console. Syncthing's CORS `*` is not a security boundary; the key is. And a public HTTPS page calling a Syncthing GUI on a private LAN address may be blocked by Chrome's Private Network Access checks ([issue #9963](https://github.com/syncthing/syncthing/issues/9963), opened 2025-02-21), while a self-signed HTTPS GUI is not trusted by the browser ([issue #9053](https://github.com/syncthing/syncthing/issues/9053), 2023).

**Conclusion:** the browser can talk to Syncthing's management API, but that API cannot move the library. Even if it could, exposing the API key would be reckless. The sync transport is out of reach.

## 2. The smallest server-side bridge that gives the same outcome

### The shape

```
Browser (static app + SyncProvider)
   │  HTTPS: JSON manifest + content-addressed blobs
   │  Authorization: Bearer <device token>
   ▼
Caddy / Tailscale Serve / Cloudflare Tunnel
   │  127.0.0.1:8787
   ▼
hearo-sync  (~300 lines)
   │  /srv/hearo/manifest.json
   │  /srv/hearo/blobs/ab/cd…  (sha256)
   ▼
Syncthing, folder "hearo", send-only
   │  BEP/TLS/QUIC/relay
   ▼
laptop / NAS / backup box, receive-only
```

The key move: **the browser never speaks Syncthing; the bridge is a normal HTTPS file API over one folder, and Syncthing replicates that folder.** The server is the only writer, so Syncthing never has to resolve a conflict. The user's other devices get ordinary files on disk, which is what Syncthing is good at. The app's own cache stays in IndexedDB.

If there are no other Syncthing devices, delete the bottom two boxes and run `restic`/`borg` on `/srv/hearo`. The bridge is unchanged.

### Endpoints

Keep the API deliberately small. Four verbs are enough for a single-user library:

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/manifest` | Full manifest JSON; strong `ETag`. |
| `PUT` | `/v1/manifest` | Replace manifest, `If-Match: <etag>`; `412` on stale. Body ≤ 4 MB. |
| `HEAD` | `/v1/blobs/:sha256` | Existence/dedupe check; `200` + `Content-Length`, or `404`. |
| `GET` | `/v1/blobs/:sha256` | Blob bytes; `Range` supported; `ETag` = hash. |
| `PUT` | `/v1/blobs/:sha256` | Upload; `If-None-Match: *`; body ≤ 25 MB; verify hash before rename. |
| `POST` | `/v1/uploads` + `PATCH /v1/uploads/:id` | Optional resumable upload (`Content-Range`), or use `tusd`. |
| `GET` | `/v1/health` | Version + disk free; no auth details. |

For a 1–20 MB blob, a single `PUT` is fine on Wi-Fi and usually fine on LTE. Resumability matters because iOS may suspend the tab mid-upload; a `tus` endpoint (`tusd`, or ~100 lines of `PATCH` handling) is the least-custom way to survive that. `tus-js-client` is browser-tested down to old Safari/iOS and stores resume URLs in `localStorage` ([tus](https://tus.io/), [tus-js-client](https://github.com/tus/tus-js-client)).

Manifest concurrency can be simpler than it looks. A single user with 2–4 devices will rarely write concurrently, and the merge is commutative. Use `If-Match` on the manifest, and on `412` pull, merge, retry up to 3 times. If you want to avoid whole-manifest writes, add `PUT /v1/records/:id` with the same conditional semantics; the client still needs the merge function.

### Why not the alternatives

**Syncthing REST + a CORS proxy.** This is the obvious first idea, and it fails at the content layer. A proxy can inject the API key, allowlist `/rest/db/*`, and add CORS, but Syncthing still has no endpoint that returns or accepts file bytes. The proxy would have to read and write the folder directly — at which point it *is* the bridge above, with Syncthing's API adding only a scan trigger. Keep the API key server-side and call `POST /rest/db/scan?folder=hearo` after a write; that is the only Syncthing API the bridge needs.

**WebDAV.** A generic file store with `PROPFIND`/`GET`/`PUT`, range requests, and ETags looks attractive. In practice, browser WebDAV is a CORS minefield. Stock Nextcloud does not send CORS headers on DAV routes; preflights get 401 and every request fails, unless you install the WebAppPassword app and allowlist the origin ([Nextcloud #3131](https://github.com/nextcloud/server/issues/3131), open since 2017; 2026-10-14 test of Nextcloud 34/35). The remoteStorage community's 2026 test found additional mismatches: same-second ETag collisions, compression changing ETags, missing-parent 409s, no content type, and no browser connect flow ([remoteStorage forum](https://community.remotestorage.io/t/issues-with-using-webdav-as-a-back-end/797), 2026-10-04). You would still write the manifest/merge layer. WebDAV is not less work; it is different work with more server quirks.

**S3 / Cloudflare R2.** Presigned URLs work from the browser and avoid putting long-lived credentials in the page, but you need a tiny signing endpoint anyway, plus a bucket CORS policy that allows `PUT`, `GET`, `HEAD`, exposes `ETag`, and matches the signed `Content-Type` exactly ([R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/), [presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)). R2 does not support presigned `POST`, so every upload is a preflighted `PUT`. You still need the manifest and merge logic. S3 is a good *blob* backend if the library grows past a single disk, but it is not a complete sync design.

**remoteStorage.** The protocol is the closest standard to what this app needs: HTTPS + CORS + bearer tokens, a per-user document/folder store with ETags and conditional writes, explicitly designed for browser apps that do not own their storage ([protocol](https://remotestorage.io/protocol.html); [IETF draft -27](https://datatracker.ietf.org/doc/draft-dejong-remotestorage/), 2026-06-12). `remoteStorage.js` handles auth and sync plumbing. The catch is the server: Armadietto is the maintained Node implementation but still calls itself beta and tells operators to keep robust backups; the YunoHost listing is blunter ([armadietto](https://github.com/remotestorage/armadietto), 0.6.6, 2026-08-21). You would still write the library merge/tombstone layer. It is a reasonable option if you want a standard auth/storage protocol and are willing to run beta infrastructure; a 300-line purpose-built API is easier to reason about for one user.

**Plain HTTP blob store, no Syncthing.** If the only consumers are browsers, this is the smallest possible system: the same endpoints, a content-addressed directory, `restic` for backup. Syncthing only earns its keep when non-browser devices need files on disk.

### Server-side details that matter

- **Atomic writes.** Write `blobs/.tmp/<random>`, `fsync`, then `rename` to `blobs/ab/<hash>`. A crash leaves a temp file, not a corrupt blob. Same for `manifest.json`.
- **Validate the hash.** `^[0-9a-f]{64}$` before touching the filesystem. Never join a user-supplied path. This is the entire path-traversal defense.
- **Verify on upload.** Hash the received bytes and compare with the URL. Reject `400`/`409` on mismatch. On download, the client verifies SHA-256 before committing to IndexedDB.
- **One folder, one writer.** `/srv/hearo` is a Syncthing folder shared `send-only` from the server; other devices are `receive-only`. Add `.stignore` for `/.tmp/` and `*.sync-conflict-*`. The server is the only writer; if a laptop writes into the folder, Syncthing will create conflict copies and the manifest will diverge.
- **Scan after write.** `POST /rest/db/scan?folder=hearo&sub=…` with the API key from the service environment. The folder watcher usually catches it, but the scan makes the "sync now" button deterministic. Do not expose the API key to the browser.
- **Auth.** 32 random bytes, base64url, one token per device, stored hashed on the server. Compare in constant time. `Authorization: Bearer`. No cookies, so no CSRF; CORS allowlist is still worth having if the static app is on another origin.
- **CORS.** If the app is served by the same Caddy, skip CORS entirely. If not, allow exactly the app origin, `GET, HEAD, PUT, POST, PATCH, OPTIONS`, allow `Authorization, Content-Type, If-Match, If-None-Match, Content-Range`, expose `ETag, Content-Range`, and `Vary: Origin`.
- **Limits.** `MAX_BLOB_BYTES = 25 * 1024 * 1024`, `MAX_MANIFEST_BYTES = 4 * 1024 * 1024`, a per-token request rate limit, and a disk-free check before accepting a blob.
- **TLS.** Caddy with Let's Encrypt for a public hostname; Tailscale Serve for a private tailnet with a valid `*.ts.net` certificate ([Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve), validated 2026-01-20); Cloudflare Tunnel if the server is behind CGNAT. Cloudflare Access protects the origin but blocks CORS preflights by design, because `OPTIONS` never carries the `CF_Authorization` cookie; you must bypass `OPTIONS` to the origin or configure Access to answer the preflight ([Cloudflare CORS docs](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/cors/)). A service token works for server-to-server, not for a public static app; do not embed it in the page ([service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)).

### Effort

The bridge is a small service: 250–400 lines in Node/TypeScript (the app's language) or Go, plus 100–200 lines of tests, plus a Caddy/Tailscale unit file. A working single-user version with `GET/PUT manifest`, `HEAD/GET/PUT blob`, auth, and one folder is **1–2 focused days**. Adding resumable uploads, quota checks, range downloads, and a small admin CLI is another **1–2 days**. The client is the larger half (section 4).

## 3. WebRTC, if you insist

### Signaling, STUN, TURN

WebRTC needs signaling to exchange SDP offers/answers and ICE candidates. The user has a server, so a 50-line WebSocket relay is easy, or use PeerJS/Trystero/y-webrtc and their signaling. STUN is needed for NAT discovery; TURN is needed when both peers are behind symmetric NAT or CGNAT, which is common on mobile networks. TURN relays all bytes and costs bandwidth; `coturn` with TLS on 443 is the usual answer. None of this is free operationally.

### Data channel arithmetic

`RTCDataChannel` is a message API over SCTP/DTLS/UDP. The maximum message size is negotiated per connection; Chrome advertises 256 KiB, Firefox much larger, Safari 64 KiB, and the spec says assume 64 KiB if the attribute is absent ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Using_data_channels)). The interoperable safe chunk is **16 KiB**, which also gives fine-grained `bufferedAmount` backpressure and progress. A 20 MB blob is ~1,280 chunks. At 1 MB/s that is ~20 s of ideal transfer; at 100 KB/s it is ~3.5 minutes. You must keep `bufferedAmount` below a threshold (e.g. 1 MiB) and resume on `bufferedamountlow`; a tight `send()` loop fills Chrome's ~16 MB buffer and kills the channel.

There is no built-in resume. You need your own chunk protocol: a transfer id, offset/bitmap, acknowledgements, a final SHA-256, and a way to restart after a reload. That is 200–400 lines before you have a sync feature. IndexedDB writes should be batched and transactional; do not hold the whole 20 MB in an array if you can stream chunks into a `Blob` at the end, or use OPFS on desktop.

### Encryption and the iOS kill switch

DTLS encrypts each peer connection; a TURN server sees ciphertext. The signaling server sees SDP and ICE metadata (IPs, ports), not the file. If the server is a peer, it terminates DTLS and sees plaintext; app-level AES-GCM is the only way to keep it blind.

The bigger problem is lifecycle. Browsers close `RTCPeerConnection` when a page is suspended; the W3C issue notes that *"suspending the web page will cause the RTCPeerConnection to close"* ([w3c/webrtc-pc#2489](https://github.com/w3c/webrtc-pc/issues/2489)). A 2026 field report measured the survivable background gap on Android at *"a couple of seconds"*, and states that iOS suspends WebRTC as soon as Safari backgrounds or the screen locks, with no Page Lifecycle API to observe it ([libp2p-webrtc-qr#65](https://github.com/NiKrause/libp2p-webrtc-qr/issues/65), 2026-08-13). A 20 MB transfer that takes minutes will not survive a phone call, a lock, or a switch to another app. Wake Lock keeps the screen on but is released when the page hides; it is not a background-sync solution.

### Tools, ranked by least custom code

| Tool | What it gives you | What it does not | Fit |
|---|---|---|---|
| **WebTorrent** + `webtorrent-hybrid` | Content-addressed torrents, 16 KiB data-channel chunks, multi-peer, a Node seeder that bridges to WebRTC peers, WS tracker | Immutable torrent per file; mutable library needs new torrents; browser only talks to WebRTC peers; no resume across reload by default; no background | One-shot "send this file" only |
| **PeerJS** | Signaling server, data connections, BinaryPack chunking for large payloads | No resume, no manifest, no persistence; `bufferSize` is a queue, not a protocol | Ephemeral transfer |
| **Trystero** | Rooms/actions, public Nostr/MQTT/torrent signaling or self-hosted WS relay, encrypted SDP | You still write chunking/resume/integrity | Ephemeral transfer |
| **y-webrtc** | Yjs CRDT sync, optional password encryption, signaling | Not for blobs; each peer connects to each other; no file storage | Manifest sync only |
| **libp2p** | WebRTC, WebRTC-Direct (browser to server, no signaling), WebTransport, Noise, circuit relay | Large API; WebTransport support is uneven (libp2p docs list Chrome/Firefox but not Safari); server needs go-libp2p/Node support; no sync semantics | Overkill |
| **IPFS/Helia** | CIDs, content addressing, verified fetch, pinning | Browser cannot reliably provide; mutable manifest needs IPNS/signed records; DHT privacy; a pinning node is another service | Overkill |

If the requirement is "transfer this one file to my other open device now", **WebTorrent with a server seeder is the least code**: `webtorrent-hybrid` on the server, `client.seed(file)`, a magnet URI to the browser, a WS tracker. For a mutable library with titles, play counts, deletes, and partial downloads, it is the wrong shape; you would build a manifest and a torrent per version on top.

**WebRTC verdict:** not recommended as the primary sync. It is a reasonable optional "send to nearby device" feature later, using PeerJS/Trystero, with an explicit "keep this tab open" warning and a 16 KiB chunk protocol. It does not replace the server bridge.

## 4. Sync semantics for this data model

### The record and the manifest

The existing stored row is `TrackRecord` plus a `blob` (`TrackRow` in `src/lib/library.ts`), with `id = crypto.randomUUID()` and no content hash (`src/state.ts`). Add the sync fields. `SyncRecord` below is the wire shape; in IndexedDB, `peaks` stays a `Float32Array` and only becomes base64 on the wire:

```ts
interface SyncRecord {
  id: string;             // stable UUID, never changes
  contentHash: string;    // sha256 of the stored blob, lowercase hex
  title: string;
  fileName: string;
  mime: string;
  bytes: number;          // blob.size, not the original video size
  durationSec: number;
  sampleRate: number;
  channels: number;
  peaks: string;          // base64 of Float32Array, little-endian
  addedAt: number;
  lastPlayedAt: number;
  deletedAt?: number;     // tombstone
  rev: string;            // HLC of the last structural change (create/delete/restore/merge)
  titleRev: string;       // HLC of the last title change
  aliases?: string[];     // ids merged into this record
}
```

The manifest is `{ schema: 1, libraryId, updatedAt, records: SyncRecord[] }`. It contains no blobs. `ETag` is a strong hash of the canonical JSON (sorted keys, fixed number formatting) or a server-side version counter. The browser stores the same records in IndexedDB; `blobState` (`cached`/`remote`/`downloading`) is local-only and never synced.

`bytes` must be `blob.size`. The screen-recording path already does this (`bytes: blob.size` in `importScreenRecording`); the audio path uses `file.size`, which is the same as the stored blob because the file is stored directly. Normalize on add.

### Merge rules

Use a hybrid logical clock (HLC) rather than raw `Date.now()`: `ISO8601-counter-deviceId`, compared lexicographically. Actual Budget's CRDT uses this shape and rejects clocks more than a minute off ([Using CRDTs in the Wild](https://archive.jlongster.com/using-crdts-in-the-wild), 2019-06-06; [Actual sync](https://actualbudget.org/docs/getting-started/sync/)). For a single user, a simpler `{ts, deviceId}` pair is acceptable, but HLC costs ~30 lines and removes the "my phone clock is wrong" class of bug.

Per field:

- `title`: higher `titleRev` wins. If equal, higher `deviceId` wins (arbitrary but deterministic).
- `lastPlayedAt`: `max()`. It is monotonic; no rev needed. Debounce pushes (60 s) so playing a track does not spam the manifest.
- `addedAt`: `min()`. The earliest import wins.
- `deletedAt`: if either side has `deletedAt`, the result is deleted. A later title edit does **not** resurrect it; only an explicit restore with a later `rev` clears `deletedAt`. This avoids the "delete on phone, rename on laptop, track comes back" bug.
- `peaks`: if `contentHash` is equal, the bytes are identical, so peaks should be identical. If they differ (old records derived with a different decoder), prefer the record with the higher `rev`, or re-derive on play.
- `fileName`/`mime`: take them from the record that supplied the blob; they are cosmetic. Do not let a rename of the file name change the content hash.

The merge function must be **commutative and idempotent**: `merge(a, b) === merge(b, a)`, and merging the same manifest twice changes nothing. That makes the `412` retry loop safe and lets you test it as a pure function.

### Blobs, dedupe, tombstones, GC

- **Blob key = SHA-256 of the stored bytes.** Same song imported on two devices produces the same hash, so only one blob crosses the network. Hash with `crypto.subtle.digest('SHA-256', await blob.arrayBuffer())`; 20 MB is typically well under a second on a modern phone, at the cost of a transient ~20 MB copy.
- **Upload order:** `HEAD /blobs/:hash`; if missing, `PUT`; then update the manifest. Never publish a manifest that references a blob the server does not have. On the read side, `GET` the manifest first, then lazily fetch blobs.
- **Tombstones:** `deletedAt` + `rev`; keep for **180 days**. Syncthing 2.0 forgets deleted items after six months by default (configurable), and the current relnotes say fifteen months; either way, do not depend on Syncthing's retention for your own delete semantics ([v2.0.0 notes](https://github.com/syncthing/syncthing/releases/tag/v2.0.0)). Your manifest is the source of truth.
- **GC:** a blob is deletable when no non-deleted record references its hash and the newest tombstone referencing it is older than 180 days. Run a nightly job on the server, and a local `pruneCache()` on the client that evicts cached blobs (LRU) but never evicts a record whose blob has not been uploaded.
- **Integrity:** after download, recompute SHA-256; on mismatch, delete the partial blob and retry once. The server's `ETag` is the hash, so a proxy/cache corruption is detectable.

### Same song on two devices

Two cases:

1. **Same bytes, two imports.** Same `contentHash`, different `id`. Merge them at the record level: pick the live record with the earlier `addedAt` as canonical, keep the other id in `aliases`, take `lastPlayedAt = max`, and take the title with the higher `titleRev`. The UI shows one row; old ids still resolve via `aliases`. Do not collapse a live record into a tombstone; keep the tombstone per id so a delete is not undone by an unrelated import. This is what a user expects: importing the same file on their laptop and phone should not create two library entries.
2. **Same song, different bytes** (different rip, different trim, different codec). Different `contentHash`, so they are genuinely different blobs. Keep both records. Do not try to fingerprint audio; that is a much harder problem and the user can delete one.

Blob-level dedupe is unconditional; record-level collapse is a UX choice. Start with collapse-by-hash because it is cheap and matches the common case.

### Partial / on-demand download

The library must render before all blobs are local. `Library.list()` returns every record (metadata + peaks + `bytes`), with a local `blobState`:

- `cached`: blob is in IndexedDB; play immediately.
- `remote`: metadata is known, blob is on the server; `Library.blob(id)` fetches it with progress, verifies, stores, then returns.
- `downloading`: fetch in flight; the UI shows a progress row and disables play.

`loadRecord()` currently calls `library.blob(id)` and decodes; make that path await a fetch and show "downloading…" instead of failing. `downloadRecord()` likewise. `usage()` should report `cachedBytes` (sum of local blobs) separately from `libraryBytes` (sum of all `bytes`), because the storage line currently says "cached" but computes from every track.

### Peaks: sync or derive?

Sync them. A 2048-bucket min/max envelope is `2048 × 2 × 4 = 16,384` bytes, ~21.8 KB as base64. Against a 1–20 MB blob that is 0.1–2%, and it avoids decoding the audio on every device just to draw the first waveform. It also guarantees the waveform looks identical everywhere, which re-deriving does not (different decoders/resamplers can produce slightly different PCM). Keep the base64 in the manifest for now. If the library grows past ~100 tracks (manifest > ~2 MB), split peaks into `peaks/<hash>.b64` blobs and fetch them lazily; the record keeps a `peaksHash` instead of inline data. Measure before optimizing.

### Migration

The existing DB is version 1 with a single `tracks` store and a `lastPlayedAt` index. Bump to version 2 and add a non-unique `contentHash` index. `onupgradeneeded` cannot await a hash, so:

1. On open, read all rows. For rows without `contentHash`, compute it in an idle loop (`requestIdleCallback`, one at a time), write it back, and show a one-time "preparing sync" progress line. 20 tracks × 20 MB is ~400 MB of reads; on a phone that can take 10–30 s. Do not block playback; a track without a hash is simply not syncable until backfilled.
2. Give every existing row a `rev` derived from `addedAt` and a persisted `deviceId` (random UUID stored in `localStorage` or a `meta` store). This makes the first merge deterministic.
3. Add `deletedAt`/`aliases` lazily; absent means live/no aliases.

Do not reuse `id` as the content hash. Ids are referenced by the UI, media session, and tests; changing them breaks everything. Keep `id` stable and add `contentHash` beside it.

### Sync loop

On launch, on `visibilitychange` to visible, on `online`, after an add/rename/delete, and every 5 minutes while visible:

1. If the outbox has local changes, push them. Otherwise `GET /v1/manifest` with `If-None-Match`; if `304`, done.
2. Merge the remote manifest into local. Write changed rows and peaks in one IndexedDB transaction.
3. For each local record whose blob is new, `HEAD`/`PUT` the blob. Only after all blobs succeed, `PUT /v1/manifest` with `If-Match`.
4. On `412`, pull/merge/retry (max 3). On network failure, leave the outbox and retry on the next trigger.
5. Never delete a local blob until its tombstone has been pushed and acknowledged, or the user explicitly frees space.

The outbox can be a simple `pending: boolean` on each record plus a `lastPushedRev` in `meta`; a full operation log is unnecessary for one user. If you want the "sync now" button to be honest, expose `{lastSyncAt, pendingCount, error}` in the UI.

## 5. Security, privacy, operations

### Trust model

There are two coherent choices:

- **Trusted server (simplest).** The bridge and Syncthing store plaintext audio. Protect the host (full-disk encryption, SSH keys, firewall, automatic updates), protect the transport (TLS), and protect backups (encrypted restic repo). The server can read the library; for a personal server holding copyrighted music, that is usually acceptable.
- **App-level E2EE (stronger, more work).** The browser encrypts each blob and the sensitive manifest fields before upload. The server stores ciphertext and can still do content-addressed dedupe if the id is an HMAC of the plaintext. The cost: the server cannot generate waveforms, search titles, or repair metadata; native Syncthing copies are ciphertext; losing the passphrase loses the library. If you choose this, derive keys with Argon2id (WASM) or PBKDF2-SHA-256 (native, ~600k iterations), use AES-256-GCM with a random 96-bit IV per blob, and store the IV with the ciphertext. Use `HMAC-SHA-256(macKey, plaintext)` as the blob id so the server cannot correlate known files.

**Syncthing's untrusted-device encryption does not solve the browser leg.** It encrypts data between Syncthing devices when one is marked "untrusted"; the untrusted device stores ciphertext and never sees the folder password ([untrusted devices](https://docs.syncthing.net/users/untrusted.html), [spec](https://docs.syncthing.net/specs/untrusted.html)). But the browser is not a Syncthing device and does not implement Syncthing's folder encryption. If the bridge writes plaintext into the folder, the server is trusted regardless of how the folder is shared. To make the server blind, the *app* must encrypt before the bridge sees the bytes.

### Auth and token storage

The static app cannot keep a secret. Do not embed a server token in the bundle; prompt for the server URL and a device token on first run, store the token in IndexedDB (or `localStorage`), and send it as `Authorization: Bearer`. Treat it as a bearer credential: anyone with it can read/write the library. Issue one token per device, store only a hash on the server, and make revocation a single CLI command. A token in `localStorage` is readable by any XSS; a strict CSP and no third-party scripts matter more than the storage choice. Do not put the token in a URL or a query string; it will end up in logs and `Referer`.

If the app is public and multi-user later, replace the shared token with per-user OAuth/passkeys and namespace storage by `libraryId`. Do not attempt multi-user by giving everyone the same token and a `userId` field.

### TLS and exposure

Sync requires a secure context: HTTPS (or localhost). A static app on `https://` cannot call `http://` (mixed content), and a PWA needs HTTPS. The lowest-effort private setup is **Tailscale Serve**: a valid certificate for the machine's `*.ts.net` name, reachable only inside the tailnet, with ACLs ([Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve), validated 2026-01-20). For a public hostname, Caddy with Let's Encrypt is one config file. For a home server behind CGNAT, Cloudflare Tunnel works, but Access + CORS needs care: preflights are unauthenticated and will be blocked unless you bypass `OPTIONS` to the origin or configure Access to answer them; a service token is for machines, not a public page ([Cloudflare Access CORS](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/cors/)). Also set HSTS, `X-Content-Type-Options: nosniff`, a request body limit, and no directory listing.

### Copyright, backups, quotas, multi-user

The audio is likely copyrighted. A personal server for personal ear training is a very different risk profile from a public sharing service. Keep the library private, require auth, do not add public share links, and do not advertise the app as a way to obtain music. If the server is public and multi-user, you are running a storage service and should expect abuse/takedown issues; don't.

Backups: `restic` or `borg` nightly to a different provider, encrypted; keep Syncthing file versioning on the server (`.stversions`) for accidental deletes; test a restore, not just a backup. The existing PWA doc already recommends an "export library" path; that is still the only backup that works if the server dies and the phone is wiped.

Quotas: 20 MB × 500 tracks = 10 GB, trivial for a VPS but not for a free tier. Enforce `MAX_LIBRARY_BYTES` server-side, return `413` with a clear message, show `navigator.storage.estimate()` and `persist()` in the library sheet, and let the user evict cached blobs without deleting records. WebKit's origin quota is ~60% of disk for browser apps and Home Screen web apps, but eviction is real; `persist()` is a heuristic, not a guarantee ([MDN storage quotas](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria); [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/), 2023-08-10).

### iOS lifecycle, honestly

There is no Background Sync or Background Fetch on iOS. A Home Screen web app is suspended when backgrounded; sync runs when it is open. A 20 MB upload can be killed by a call, a lock, or switching apps. Mitigations: sync on `visibilitychange`, use a Wake Lock during an explicit upload, use resumable uploads (`tus` or chunked `PATCH`), and resume on the next launch. Do not promise "it syncs in the background"; the user already accepts no background sync, so say "syncs when you open the app" and make that reliable. On desktop, a tab left open can sync on a timer, subject to background-tab throttling.

## 6. Prior art

| Product | Storage/sync choice | E2EE | Lesson for this app |
|---|---|---|---|
| **Actual Budget** | Local SQLite; sync server exchanges CRDT messages; HLC + Merkle tree | Optional, client-side AES-256-GCM ([docs](https://actualbudget.org/docs/getting-started/sync/)) | Separate the blob store from the metadata log; LWW per field; HLC; offline-first. |
| **Joplin** | Abstract `FileApi` over WebDAV, S3, Dropbox, OneDrive, Joplin Server; resources as blobs | Yes, master keys, client-side ([spec](https://joplinapp.org/help/dev/spec/sync/), [E2EE](https://joplinapp.org/help/apps/sync/e2ee)) | A `SyncProvider` abstraction is the right seam; don't tie the app to one backend. |
| **Standard Notes** | Dumb encrypted item store; server never sees the master key | Yes, XChaCha20-Poly1305, client-side ([whitepaper](https://standardnotes.com/help/security/encryption)) | A server can be a blind blob/metadata store if the client does the merging. |
| **Obsidian Sync** | Proprietary WebSocket sync server; E2EE default; deterministic encrypted file hashes for dedupe | Yes, AES-256-GCM, scrypt ([security](https://obsidian.md/help/sync/security); [audit](https://obsidian.md/blog/cure53-tob-sync-audits/), 2026-05-13) | Content-addressed dedupe and E2EE can coexist, but deterministic hashes leak equality; document the trade-off. |
| **Nextcloud / WebDAV** | Generic file store | Optional: server-side at-rest or client-side E2EE | Browser WebDAV needs CORS and a connect flow; stock Nextcloud is not usable cross-origin ([#3131](https://github.com/nextcloud/server/issues/3131)). |
| **remoteStorage** | HTTPS + CORS + bearer, per-user document store | Not in protocol; apps may encrypt | The protocol is close to what we need; the server ecosystem is beta ([draft -27](https://datatracker.ietf.org/doc/draft-dejong-remotestorage/), 2026-06-12). |
| **Dropbox / Google Drive** | HTTPS APIs with CORS; OAuth; chunked/resumable upload ([Dropbox](https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/request-response-formats); [Drive](https://developers.google.com/workspace/drive/api/guides/manage-uploads)) | Provider-managed | Works without a server, but vendor lock-in, quotas, and copyright scanning; Joplin documents Dropbox blocking "restricted content" ([Joplin](https://joplinapp.org/help/dev/spec/sync/)). |
| **WebTorrent apps** | WebRTC + WS tracker + seeder | DTLS in transit | Great for one-shot immutable files; no mutable library, no background, no metadata. |
| **Syncthing** | BEP over TLS/QUIC/relay; device-to-device | Optional untrusted-device encryption | Best-in-class for files between devices; wrong layer for a browser. |

Two patterns recur. First, **the metadata sync and the blob transfer are separate problems**: Actual uses CRDT messages for metadata; Joplin uses a file API for both but treats resources specially; Obsidian hashes file content for dedupe. Second, **the successful systems either own the client and server (Actual, Standard Notes, Obsidian) or use a protocol designed for browsers (remoteStorage, Dropbox/Drive)**. WebDAV and Syncthing were designed for native clients, and their browser gaps are not accidental.

## Recommendation

If a server exists, **build the bridge, not the browser Syncthing client.** With no always-on
server, use the no-server ranking in §0 (FSA + Syncthing folder on Android, export/import on
iOS). The bridge path, for completeness:

Concretely:

1. **Server:** run Syncthing on the always-on box with one folder, `/srv/hearo`, shared `send-only`. Put `hearo-sync` (Node/TS, ~300 lines) behind Caddy or Tailscale Serve. It owns the folder, exposes `manifest` + `blobs` + optional resumable upload, and calls `POST /rest/db/scan` after writes. The browser never sees the Syncthing API key. The user's laptop/NAS runs Syncthing `receive-only` if they want files on disk; otherwise skip Syncthing and `restic` the folder.
2. **Client:** add `contentHash`, HLC `rev`, `deletedAt`, and `aliases` to the record; migrate IndexedDB to v2; implement a pure `mergeManifest()` plus `HttpSyncProvider`; make `Library.blob()` fetch-on-demand; sync on launch/foreground/online/after mutation. Peaks stay inline in the manifest.
3. **Harden:** resumable uploads (`tus` or `PATCH`), tombstone GC (180 days), quota/`413` handling, token revocation, CSP, backup/restore test, and a real iPhone test for background suspension and Safari storage eviction.

**Effort:** ~1–2 days for the bridge, ~5–8 days for the client sync/migration/UI, ~2–4 days for resumable uploads, security, and tests. A single-user MVP is **8–14 focused days**; production-grade is **3–4 weeks**. A browser Syncthing client is a multi-month protocol project with a worse security posture; WebRTC is 2–4 weeks and still has no background sync.

**Biggest risks:** (1) iOS suspends the tab and kills uploads — resumability is mandatory; (2) a bearer token in a static app plus a public server is the real attack surface — CSP, per-device tokens, HTTPS, no Syncthing admin key in the browser; (3) migrating existing random-UUID records to content hashes is a one-time, potentially slow backfill; (4) Syncthing conflict copies if anything other than the server writes the folder; (5) manifest growth if peaks are inlined for a very large library.

## What would need to change in this app

| File | Change |
|---|---|
| `src/state.ts` | Add `contentHash`, `rev`, `titleRev`, `deletedAt?`, `aliases?`, and local-only `blobState?` to `TrackRecord`. Keep `peaks: Float32Array`. |
| `src/lib/library.ts` | `DB_VERSION = 2`; `contentHash` index; hash in `add()`; lazy backfill on open; `list()` filters tombstones and resolves aliases; `blob(id)` fetches from `SyncProvider` when missing and caches; `remove()` sets `deletedAt`/`rev` instead of deleting; `rename()` bumps `titleRev`; `touch()` updates `lastPlayedAt`; `usage()` reports cached vs total. |
| `src/lib/sync.ts` (new) | `SyncProvider` interface, `HttpSyncProvider`, HLC, SHA-256 helper, `mergeManifest()`, outbox, `syncNow()`, visibility/online triggers. |
| `src/main.ts` | Open library → start sync; on add/rename/remove/touch, `sync.kick()`; `loadRecord()` handles "remote, downloading"; `downloadRecord()` fetches first; error copy for offline/uncached. |
| `src/ui/library.ts` | Sync status line ("synced 2m ago", "3 to upload", "offline"), cloud icon for remote blobs, per-row download progress, retry. |
| `src/ui/keepAlive.ts` | Optional Wake Lock during an explicit upload; release on hide. Do not pretend it is background sync. |
| `public/sw.js` / build | Never cache `/v1/*`; network-only. No Background Sync API. |
| `tests/` | Pure merge/tombstone/HLC tests; migration test with fake-indexeddb; fetch-on-demand test; e2e with a fake server; server route tests. |

The `SyncProvider` seam matters more than the specific backend. Define it as:

```ts
interface SyncProvider {
  pull(cursor?: string): Promise<{ records: SyncRecord[]; etag: string }>;
  push(records: SyncRecord[], etag: string): Promise<{ etag: string }>;
  hasBlob(hash: string): Promise<boolean>;
  putBlob(hash: string, blob: Blob, onProgress?: (n: number) => void): Promise<void>;
  getBlob(hash: string, onProgress?: (n: number) => void): Promise<Blob>;
}
```

Then `HttpSyncProvider` is one implementation, and a future `S3SyncProvider` or `WebDavSyncProvider` is another. The merge function is provider-independent and is where the correctness lives.

## Verified vs inferred

**Verified here (docs, source, releases, or the repo):** Syncthing's transports and lack of WebSocket; BEP/TLS/device-ID model; relay and discovery protocols; the REST route table and absence of content endpoints; the API-key/CORS behavior; Syncthing 2.0/2.2 dates; Syncthing Lite and syncpeer status; browser client-certificate limitations; WebRTC data-channel limits and the page-suspension issue; Nextcloud/WebDAV CORS; remoteStorage's CORS/bearer design; Actual/Joplin/Standard Notes/Obsidian encryption and sync choices; Cloudflare/Tailscale/R2 CORS behavior; WebKit quota/eviction text; the app's current `TrackRecord`/`Library` code.

**Inferred, not measured here:** exact transfer times on the user's phone/network; whether a 20 MB upload survives a specific iOS background transition; the real-world conflict rate for this user; the point at which the manifest outgrows a single JSON (I used ~100 tracks as a threshold); the effort estimates (they are engineering judgment, not a stopwatch). There is no iPhone or Syncthing instance in this VM, so the iOS and Syncthing claims are documented rather than device-tested. The bridge's 300-line estimate assumes Node/TypeScript and no multi-user auth.

**Method:** read `src/lib/library.ts`, `src/state.ts`, `src/main.ts`, `src/lib/peaks.ts`, and the existing `docs/research/*.md`; fetched the Syncthing docs/source/releases, browser-platform docs, and the prior-art docs above on 2026-12-09. No repo files were modified.
