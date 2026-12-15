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

- Uses a **YouTube-only certificate** (X.509 name constraint `youtube.com`): it can't be used for any other site, even if copied.
- Firewall rules exist only while the filter runs. If it stops, traffic goes direct.
- Video streams (googlevideo.com) are never touched.

**Install** (on the server, needs WireGuard + AdGuard Home already set up):

```
curl -fsSL https://raw.githubusercontent.com/mynamejeff625-png/ClearTube/main/server/install.sh | sudo bash
sudo cleartube-filter cert      # then open http://10.66.66.1:8099 on the phone (VPN on)
```

**Control:** `sudo cleartube-filter status | on | off | logs | update | uninstall`

| File | Job |
|---|---|
| `server/strip_ads.py` | mitmproxy addon: empties `adPlacements`, `adSlots`, `playerAds`, `adBreakHeartbeatParams` |
| `server/install.sh` | one-command installer (safe to re-run) |
| `server/firewall.sh` | send YouTube's addresses to the filter, block YouTube HTTP/3 |
| `server/certserver.py` | one-time page that hands the public certificate to the phone |
| `server/cleartube-filter` | control command |
| `server/test_strip.py` | tests (`python3 server/test_strip.py`) |
