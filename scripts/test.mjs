// TEST: loads the built script into fake YouTube pages and checks
// each module — including the real-phone bugs we've hit. Run: npm test
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

const script = readFileSync(new URL('../dist/cleartube.user.js', import.meta.url), 'utf8');
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Builds a fake page. Elements with data-visible="1" count as on-screen.
function fakePage(html, { url = 'https://m.youtube.com/watch?v=x', duration = 13, maxRate = 16, scores = null } = {}) {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${html}</body></html>`,
    { runScripts: 'outside-only', url, virtualConsole: new VirtualConsole() });
  const { window } = dom;
  const doc = window.document;
  for (const el of doc.querySelectorAll('[data-visible="1"]')) {
    Object.defineProperty(el, 'offsetWidth', { value: 100 });
  }
  const video = doc.querySelector('video');
  let t = 0, rate = 1, plays = 0, paused = false;
  Object.defineProperty(video, 'duration', { value: duration, configurable: true });
  Object.defineProperty(video, 'currentTime', { get: () => t, set: (v) => { t = v; } });
  Object.defineProperty(video, 'playbackRate', { get: () => rate, set: (v) => { rate = Math.min(v, maxRate); } });
  Object.defineProperty(video, 'paused', { get: () => paused });
  video.play = () => { plays++; paused = false; return Promise.resolve(); };
  if (scores) window.localStorage.setItem('cleartube.scores', JSON.stringify(scores));
  window.eval(script);
  return {
    rate: () => rate,
    window, doc, video,
    time: () => t, setTime: (v) => { t = v; },
    plays: () => plays, pause: () => { paused = true; },
    player: () => doc.querySelector('.html5-video-player'),
    report: () => { doc.getElementById('ct-badge').click(); return doc.getElementById('ct-panel').textContent; },
  };
}

// ── Header ────────────────────────────────────────────────────────
console.log('\nHeader');
check(/@inject-into\s+content/.test(script), 'has @inject-into content (else YouTube blocks it on iPhone)');

// ── 1. Skip button visible → press it, but not 10× in a row ──────
console.log('\n1. Ad with a Skip button');
{
  const p = fakePage(`
    <div class="html5-video-player ad-showing"><video></video>
      <button class="ytp-ad-skip-button" data-visible="1">Skip</button></div>`);
  let clicks = 0, downs = 0;
  p.doc.querySelector('.ytp-ad-skip-button').addEventListener('click', () => clicks++);
  p.doc.querySelector('.ytp-ad-skip-button').addEventListener('pointerdown', () => downs++);
  await wait(900);
  check(p.video.muted === true, 'mutes the ad');
  check(clicks === 1, `taps Skip once, not spamming it (tapped ${clicks}×)`);
  check(p.time() === 13, 'ALSO jumps, in case YouTube ignores the tap');
  check(downs === 1, 'sends a full finger-tap sequence, not just click()');

  p.player().classList.remove('ad-showing');
  p.doc.querySelector('.ytp-ad-skip-button').remove();
  await wait(400);
  check(p.video.muted === false, 'sound back after the ad');
  p.window.close();
}

// ── 2. No Skip button → jump, with limits, then 16× fallback ──────
console.log('\n2. Ad without a Skip button');
{
  const p = fakePage(`<div class="html5-video-player ad-showing"><video></video></div>`);
  await wait(400);
  check(p.time() === 13, 'jumps to the end of the ad');
  p.setTime(0); // YouTube ignores the jump
  await wait(1000);
  check(p.time() === 0, 'waits before trying again (no fighting the player)');
  check(p.video.playbackRate === 16, 'goes 16× right after the jump fails to stick');
  await wait(1000);
  check(p.time() === 13, 'tries jumping again after the cooldown');

  p.pause();
  p.player().classList.remove('ad-showing');
  await wait(400);
  check(p.video.playbackRate === 1, 'speed back to normal after the ad');
  check(p.video.muted === false, 'sound back after the ad');
  check(p.plays() === 1, 'presses play once if the real video got stuck');
  check(p.report().includes('credit: speed'), 'records which method was running when the ad ended');
  p.window.close();
}

// ── 3. REGRESSION (v1.0.2 phone report): .ad-created stays after ads
console.log('\n3. Real 1-hour video after ads (the v1.0.2 bug)');
{
  const p = fakePage(`<div class="html5-video-player ad-created"><video></video>
    <div class="video-ads ytp-ad-module"></div></div>`, { duration: 3771 });
  p.setTime(5);
  await wait(800);
  check(p.time() === 5, 'does NOT jump the real video to its end');
  check(p.video.muted === false, 'does NOT mute the real video');
  check(p.video.playbackRate === 1, 'does NOT speed up the real video');
  p.window.close();
}

// ── 4. Long-video guard ───────────────────────────────────────────
console.log('\n4. Long-video guard');
{
  const p = fakePage(`<div class="html5-video-player ad-showing"><video></video></div>`, { duration: 3771 });
  p.setTime(5);
  await wait(500);
  check(p.time() === 5, 'one sign is not enough to touch a 1-hour video');
  check(p.report().includes('guard:'), 'report says the guard stepped in');
  p.window.close();
}
{
  const p = fakePage(`<div class="html5-video-player ad-showing"><video></video>
    <div class="ytp-ad-player-overlay-layout" data-visible="1">Sponsored</div></div>`, { duration: 3771 });
  await wait(400);
  check(p.time() === 3771, 'two signs agreeing → it is a long ad, skip it');
  p.window.close();
}

// ── 5. Phone site: overlay-only ad + feed/companion boxes ─────────
console.log('\n5. Phone site');
{
  const p = fakePage(`
    <div class="html5-video-player"><video></video>
      <div class="ytp-ad-player-overlay-layout" data-visible="1">Sponsored · 1 of 2</div></div>
    <ytm-companion-slot id="companion">Sponsored · Learn more</ytm-companion-slot>`);
  check(p.window.getComputedStyle(p.doc.getElementById('companion')).display === 'none', 'hides "Sponsored · Learn more" box');
  await wait(400);
  check(p.time() === 13, 'detects a visible ad overlay and jumps');
  check(p.doc.getElementById('ct-badge').textContent.includes('CT'), 'shows the status badge');
  check(p.report().includes('player classes:'), 'report lists the real player classes');
  p.window.close();
}
{
  const p = fakePage(`<div class="html5-video-player"><video></video>
    <div class="ytp-ad-player-overlay-layout">left-over, not visible</div></div>`);
  p.setTime(5);
  await wait(400);
  check(p.time() === 5, 'ignores left-over ad parts that are not on screen');
  p.window.close();
}

// ── 6. Your own choices are left alone ────────────────────────────
console.log('\n6. Your own settings');
{
  const p = fakePage(`<div class="html5-video-player"><video></video></div>`);
  p.video.muted = true;
  p.video.playbackRate = 2;
  await wait(400);
  check(p.video.muted === true && p.video.playbackRate === 2, 'never changes your own mute or speed');
  p.window.close();
}


// ── 7. Speed clamped by the browser → step down ───────────────────
console.log('\n7. Browser refuses 16×');
{
  const p = fakePage(`<div class="html5-video-player ad-showing"><video></video></div>`, { maxRate: 4 });
  await wait(400);
  p.setTime(0); // jump doesn't stick
  await wait(900);
  check(p.rate() === 4, 'steps down 16× → 8× → 4× until one sticks');
  p.window.close();
}

// ── 8. Learning: speed won before → start with speed ──────────────
console.log('\n8. Learns what works on this phone');
{
  const p = fakePage(`<div class="html5-video-player ad-showing"><video></video></div>`,
    { scores: { tap: 0, jump: 1, speed: 5 } });
  await wait(400);
  check(p.rate() === 16, 'starts with 16× right away when speed has worked best');
  check(p.report().includes('speed 5'), 'report shows the saved score');
  p.window.close();
}

if (failed) { console.log(`\n${failed} test(s) failed`); process.exit(1); }
console.log('\nAll tests passed');
process.exit(0);
