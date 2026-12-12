// TEST: loads the built script into a fake YouTube page and checks
// that each module does its job. Run with:  npm test
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const script = readFileSync(new URL('../dist/cleartube.user.js', import.meta.url), 'utf8');
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const dom = new JSDOM(`<!doctype html><html><head></head><body>
  <ytm-promoted-video-renderer id="feedAd">ad</ytm-promoted-video-renderer>
  <div id="player" class="html5-video-player ad-showing">
    <video id="v"></video>
    <button class="ytp-ad-skip-button" id="skip">Skip</button>
  </div>
</body></html>`, { runScripts: 'outside-only', url: 'https://m.youtube.com/watch?v=x' });

const { window } = dom;
const video = window.document.getElementById('v');
Object.defineProperty(video, 'duration', { value: 30 });
let t = 0;
Object.defineProperty(video, 'currentTime', { get: () => t, set: (v) => { t = v; } });
let skipClicks = 0;
window.document.getElementById('skip').addEventListener('click', () => skipClicks++);

window.eval(script);

// 1. ad boxes hidden
const feedAd = window.document.getElementById('feedAd');
check(window.getComputedStyle(feedAd).display === 'none', 'hide-ad-boxes hides feed ads');

// 2. video ad skipped
await wait(400);
check(video.muted === true, 'skip-video-ads mutes the ad');
check(t === 30, 'skip-video-ads jumps to the end of the ad');
check(skipClicks > 0, 'skip-video-ads presses Skip');

// 3. ad ends → sound comes back
window.document.getElementById('player').classList.remove('ad-showing');
await wait(400);
check(video.muted === false, 'restore-audio unmutes after the ad');

// 4. your own mute is left alone
video.muted = true;
await wait(400);
check(video.muted === true, 'restore-audio leaves a user mute alone');

window.close();
if (failed) { console.log(`\n${failed} test(s) failed`); process.exit(1); }
console.log('\nAll tests passed');
process.exit(0);
