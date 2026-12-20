# ClearTube

Free, modular YouTube ad skipper. Runs as a userscript in Safari on iPhone (via the free **Userscripts** app) and in desktop browsers (via Tampermonkey/Violentmonkey).

## How it fits together

```
 src/config.js ─────────┐   on/off switches for every module
 src/core/app.js ───────┤   engine: loads modules, shared timer, crash-proofing
 src/modules/*.js ──────┤   one feature per file
 src/main.js ───────────┘   starts everything
            │
            ▼   npm run build
 dist/cleartube.user.js     one file you install
            │
            ▼   push to main → GitHub Actions
 https://mynamejeff625-png.github.io/ClearTube/   phones auto-update from here
```

## Modules

| Module | What it does |
|---|---|
| `hide-ad-boxes` | Hides banners, promoted videos and feed ads with CSS |
| `skip-video-ads` | Mutes a video ad, jumps to its end, presses Skip |
| `restore-audio` | Turns sound back on after an ad (only if ClearTube muted it) |

Turn any module off in `src/config.js`.

## Add a new module

Create `src/modules/my-thing.js`:

```js
ClearTube.register({
  id: 'my-thing',
  name: 'My thing',
  setup({ config, log, addStyle, onTick }) {
    onTick(() => { /* runs every 300 ms */ });
  },
});
```

The build picks it up automatically. Add `'my-thing': true` to `config.js` to make the switch visible.

## Commands

```
npm install      # once
npm run build    # makes dist/cleartube.user.js
npm test         # builds, then tests every module on a fake YouTube page
```

## Release a new version

1. Bump `"version"` in `package.json` (e.g. 1.0.0 → 1.0.1). Phones only update when this number goes up.
2. Commit and push to `main`. GitHub builds, tests and publishes it.

## First-time GitHub setup

1. Create an empty repo named `cleartube` on GitHub and push this folder to it.
2. Repo **Settings → Pages → Source: GitHub Actions**.
3. Wait for the green check under **Actions**. Your install page is at https://mynamejeff625-png.github.io/ClearTube/.

## When an ad gets through

YouTube renames its page parts sometimes. Turn on `debug: true` in `config.js`, find the new name, and add it to `SELECTORS` in `hide-ad-boxes.js` or `SKIP_BUTTONS` in `skip-video-ads.js`.

## Server filter (works in Home Screen web apps too)

Safari extensions can't run in Home Screen web apps. The server filter removes YouTube's ad schedule on your WireGuard VPN server instead, so **every** browser and web app on the VPN gets ad-free YouTube.

```
iPhone ─VPN─► server ─┬─ youtube.com pages/API ─► filter removes ad schedule ─► YouTube
                      └─ everything else        ─► straight out, never opened
```

**Install / update** (on the server; needs WireGuard + AdGuard Home):

```
curl -fsSL https://raw.githubusercontent.com/mynamejeff625-png/ClearTube/main/server/install.sh | sudo bash
```

Then on the phone (VPN on) open **http://10.66.66.1:8098**: status, Bypass/Resume, fix guide, certificate download.

### When it fails — it protects itself

```
filter fails ──► guard sees YouTube failing (checks every 30 s)
             ──► YouTube sent DIRECT for 10 min (ads back, nothing broken)
             ──► tries again; 3 failures in an hour → stays direct until you tap Resume

device without the certificate ──► only THAT device goes direct (30 min, re-checked), others keep filtering
   (a device that has loaded YouTube through the filter is never skipped just because
    another app on it — like the real YouTube app — rejects the certificate)
filter process stops/crashes   ──► its firewall rules are removed instantly → direct
```

| You see | Do this |
|---|---|
| YouTube won't load / 502 | Control page → **Bypass** (the guard usually does it within 30 s) |
| "Not secure" warning | Trust the certificate (Settings → General → About → Certificate Trust Settings), then **Resume** |
| Ads back | Control page: badge 🟡/🔴 → **Resume**; "This device" not ✓ → do what it says; all ✓ → `sudo cleartube-filter update` + send `doctor` output |
| Ads only on LTE | AdGuard must give no IPv6 answers (installer sets it; `doctor` checks) — the VPN only carries IPv4 |
| Control page won't load | VPN on? Server down? → turn the VPN off (YouTube works normally) |
| Every site broken | Not ClearTube → VPN/AdGuard problem → VPN off |
| Lost phone / suspected hack | `sudo cleartube-filter new-cert`, remove the old profile everywhere |

`sudo cleartube-filter doctor` checks everything (working + secure) and prints the exact fix for each problem.

### Security

- The filter only ever opens YouTube connections; everything else passes through untouched (tested).
- YouTube's real certificate is verified on every connection.
- The secret key is readable only by the `ctfilter` system user (no login); all services are systemd-sandboxed (exposure score 3.4 "OK").
- Filter and control page listen only on the VPN address; control buttons need a per-session secret token and reject other websites and wrong hosts.
- ⚠️ iPhone doesn't enforce the certificate's "youtube.com only" limit, so the real protection is keeping the server secure. `doctor` checks SSH is key-only and automatic security updates are on.

**Commands:** `sudo cleartube-filter doctor | bypass | resume | on | off | logs | cert | update | new-cert | uninstall`

| File | Job |
|---|---|
| `server/strip_ads.py` | mitmproxy addon: empties the ad schedule, records health, reports devices without the certificate |
| `server/guard.py` | fail-safe: decides filter vs direct every 30 s, per-device skip |
| `server/control.py` | phone control page |
| `server/firewall.sh` | routing rules (removes any ClearTube rule from any version) |
| `server/make-ca.sh` | creates / rotates the certificate |
| `server/install.sh` | installer + updater |
| `server/cleartube-filter` | control command with `doctor` |
| `server/test_strip.py`, `server/test_server.py` | tests |
