// TEST: loads the built script into fake YouTube pages and checks
// that each module does its job. Run with:  npm test
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const script = readFileSync(new URL('../dist/cleartube.user.js', import.meta.url), 'utf8');
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function fakePage(html, url) {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${html}</body></html>`,
    { runScripts: 'outside-only', url });
  const { window } = dom;
  const video = window.document.querySelector('video');
  Object.defineProperty(video, 'duration', { value: 13 });
  let t = 0;
  Object.defineProperty(video, 'currentTime', { get: () => t, set: (v) => { t = v; } });
  let rate = 1;
  Object.defineProperty(video, 'playbackRate', { get: () => rate, set: (v) => { rate = v; } });
  window.eval(script);
  return { window, doc: window.document, video, time: () => t };
}

// ── Header: must run in the extension's own world, or YouTube's
//    security policy silently blocks it on iPhone Safari
check(/@inject-into\s+content/.test(script), 'header has @inject-into content');

// ── Scenario 1: desktop-style player with .ad-showing ─────────────
console.log('\nDesktop-style page');
{
  const { window, doc, video, time } = fakePage(`
    <ytd-ad-slot-renderer id="feedAd">ad</ytd-ad-slot-renderer>
    <div id="player" class="html5-video-player ad-showing">
      <video></video>
      <button class="ytp-ad-skip-button" id="skip">Skip</button>
    </div>`, 'https://www.youtube.com/watch?v=x');
  let clicks = 0;
  doc.getElementById('skip').addEventListener('click', () => clicks++);

  check(window.getComputedStyle(doc.getElementById('feedAd')).display === 'none', 'hides feed ad box');
  await wait(400);
  check(video.muted === true, 'mutes the ad');
  check(time() === 13, 'jumps to the end of the ad');
  check(clicks > 0, 'presses Skip');

  doc.getElementById('player').classList.remove('ad-showing');
  doc.getElementById('skip').remove();
  await wait(400);
  check(video.muted === false, 'unmutes after the ad');
  check(video.playbackRate === 1, 'speed back to normal after the ad');

  video.muted = true;
  await wait(400);
  check(video.muted === true, 'leaves your own mute alone');
  window.close();
}

// ── Scenario 2: phone site — no .ad-showing, only an ad overlay ───
console.log('\nPhone-style page (m.youtube.com)');
{
  const { window, doc, video, time } = fakePage(`
    <div id="player" class="html5-video-player">
      <video></video>
      <div class="ytp-ad-player-overlay-layout">Sponsored · 1 of 2 · 0:13</div>
    </div>
    <ytm-companion-slot id="companion">Harry Potter · Sponsored · Learn more</ytm-companion-slot>`,
    'https://m.youtube.com/watch?v=x');

  check(window.getComputedStyle(doc.getElementById('companion')).display === 'none', 'hides "Sponsored · Learn more" box');
  await wait(400);
  check(time() === 13, 'detects overlay-only ad and jumps to the end');
  check(video.playbackRate === 16, 'also fast-forwards at 16x as backup');

  const badge = doc.getElementById('ct-badge');
  check(!!badge && badge.textContent.includes('CT'), 'shows the 🟢 status badge');
  badge.click();
  const panelText = doc.getElementById('ct-panel').textContent;
  check(panelText.includes('ad detected: overlay'), 'report explains what it detected');
  window.close();
}

if (failed) { console.log(`\n${failed} test(s) failed`); process.exit(1); }
console.log('\nAll tests passed');
process.exit(0);
