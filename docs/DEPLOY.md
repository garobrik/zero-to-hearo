# Deploying to GitHub Pages

The site is a static Vite build. `.github/workflows/deploy.yml` publishes `dist/` to GitHub
Pages on every push to `main`, using the official Pages actions. This is the runlist for
`https://zero-to-hearo.garobrik.ca`.

## What the workflow does

1. `npm ci`
2. `npm run lint` and `npm run format:check`
3. `npm test` (vitest, no browser)
4. `npm run build` (`tsc --noEmit` + `vite build`)
5. uploads `dist/` with `actions/upload-pages-artifact`
6. deploys with `actions/deploy-pages`

The Playwright suite is not run in this workflow — it needs a downloaded browser and a preview
server. Run `npm run check` locally or in a separate CI job before merging. The deploy job
still fails on type errors, lint, formatting, or unit tests.

`base: './'` in `vite.config.ts` keeps every asset URL relative, so the same `dist/` works at
the custom-domain root and at a `github.io/<repo>/` project path.

## Runlist

### 1. Put the repo on GitHub

If there is no remote yet:

```sh
git remote add origin git@github.com:<github-user>/zero-to-hearo.git
git push -u origin main
```

If the repository is private, GitHub Pages needs GitHub Pro, Team, or Enterprise. On GitHub
Free, make the repository public.

### 2. Point DNS at GitHub Pages

At the DNS provider for `garobrik.ca`, add:

| Type | Name | Value | TTL | Proxy |
| --- | --- | --- | --- | --- |
| `CNAME` | `zero-to-hearo` | `<github-user>.github.io` | Auto / 300 | DNS only |

- Use the account or organization that owns the repository, not the repository name:
  `garobrik.github.io`, not `garobrik.github.io/zero-to-hearo`.
- If the provider requires a trailing dot, use `<github-user>.github.io.`.
- On Cloudflare, set the record to **DNS only** (grey cloud) until GitHub has issued the
  certificate. A proxied orange cloud can break the HTTP-01 validation and adds an extra TLS
  layer; once HTTPS is enforced you can keep it DNS-only or use Full (strict).
- GitHub may ask for a one-time TXT verification record
  (`_github-pages-challenge-<github-user>`). Add exactly what the Pages settings show.

Check propagation:

```sh
dig +short CNAME zero-to-hearo.garobrik.ca
# → <github-user>.github.io.
```

### 3. Enable Pages and set the domain

In the repository: **Settings → Pages**:

1. **Build and deployment → Source:** `GitHub Actions`.
2. **Custom domain:** `zero-to-hearo.garobrik.ca`, then **Save**.
3. Wait for the DNS check to pass. If it fails, re-check the CNAME above and press **Check
   again**.
4. Once GitHub has issued the certificate, enable **Enforce HTTPS**.

`public/CNAME` contains the same domain, and `public/.nojekyll` is included in the artifact.
For Actions deployments the Settings value is authoritative; the file is there for clarity
and for a future branch-based deploy.

### 4. Deploy

Push to `main`, or run **Actions → deploy → Run workflow**. The workflow needs the Pages
permissions it declares (`pages: write`, `id-token: write`); do not add a PAT.

### 5. Verify

```sh
curl -I https://zero-to-hearo.garobrik.ca/
# 200, content-type: text/html
```

Then in a browser:

- the page loads with no console errors; the waveform, fonts, and icon resolve;
- `https://zero-to-hearo.garobrik.ca/manifest.webmanifest` and `/icon-512.png` return 200;
- `/LICENSE.txt`, `/THIRD_PARTY.md`, `/LICENSE-fonts.txt`, `/LICENSE-signalsmith.txt` and
  `/LICENSE-mediabunny.txt` return 200;
- importing a file, slowing it to 0.5×, scrubbing, renaming, downloading, and a screen
  recording import all work from the deployed origin;
- reloading and reopening the library keeps the tracks (IndexedDB per origin).

## Caveats

- **The custom domain is a new origin.** IndexedDB, `localStorage`, and installed-PWA data
  from `localhost`, `<github-user>.github.io`, or any other host are not visible at
  `zero-to-hearo.garobrik.ca`. The library starts empty; re-import the files, or add an
  export/import feature before switching.
- **Certificates take time.** GitHub usually provisions Let's Encrypt within minutes, but it
  can take hours. HTTP may work before HTTPS; do not enable **Enforce HTTPS** until the
  certificate is ready.
- **Project path vs custom domain.** Both work because of `base: './'`, but they are different
  origins with separate libraries. Pick one and stay there.
- **No client-side routing.** There is no `404.html` fallback because the app has no routes;
  `index.html` is the only entry point.
- **CDN cache.** A deploy replaces the artifact atomically. If an old build appears, hard
  reload; the workflow's `concurrency` group prevents overlapping deploys.

## Troubleshooting

| symptom | check |
| --- | --- |
| 404 on the custom domain | Pages source is `GitHub Actions`; DNS CNAME resolves to `<github-user>.github.io`; the deploy job succeeded |
| "DNS check unsuccessful" | CNAME name/value/TTL; Cloudflare proxy off; wait for propagation |
| Certificate not issued | DNS is correct; remove/re-add the custom domain in Settings to retrigger |
| `Enforce HTTPS` greyed out | certificate still provisioning |
| deploy job fails at `npm ci` | `package-lock.json` committed and in sync |
| deploy job fails on `dist/CNAME` | `public/CNAME` is present; do not delete it |
| old version after deploy | hard reload; check the Actions run's artifact and the Pages deployment URL |
