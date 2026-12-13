// TEST: loads the built script into fake YouTube pages and checks
// each module — including every real-phone bug we've hit. Run: npm test
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

const script = readFileSync(new URL('../dist/cleartube.user.js', import.meta.url), 'utf8');
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const KEY = 'cleartube.profile.v3';
const prof = (o) => Object.assign({ ads: 0, tap: { tries: 0, wins: 0 }, early: { tries: 0, wins: 0 }, jump: { tries: 0, wins: 0 }, speed: { tries: 0, wins: 0 } }, o);

// Fake page. data-visible="1" = on screen. Options model how the phone behaves.
function fakePage(html, {
  url = 'https://m.youtube.com/watch?v=x', duration = 13, maxRate = 16,
  profile = null, undoJumps = false, speedWorks = true, freezeAtEnd = false,
} = {}) {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${html}</body></html>`,
    { runScripts: 'outside-only', url, virtualConsole: new VirtualConsole() });
  const { window } = dom;
  const doc = window.document;
  const show = (el) => Object.defineProperty(el, 'offsetWidth', { value: 100 });
  doc.querySelectorAll('[data-visible="1"]').forEach(show);
  const video = doc.querySelector('video');
  let t = 0, rate = 1, plays = 0, paused = false, dur = duration, setRate = 1;
  Object.defineProperty(video, 'duration', { get: () => dur });
  Object.defineProperty(video, 'readyState', { get: () => 4 });
  Object.defineProperty(video, 'currentTime', {
    get: () => t,
    set: (v) => { t = v; if (undoJumps) setTimeout(() => { t = 0.5; }, 50); },
  });
  Object.defineProperty(video, 'playbackRate', { get: () => rate, set: (v) => { rate = Math.min(v, maxRate); setRate = rate; } });
  Object.defineProperty(video, 'paused', { get: () => paused });
  video.play = () => { plays++; paused = false; return Promise.resolve(); };
  // simulate time passing at the current speed (or not, if the phone ignores speed)
  const clock = setInterval(() => { if (!(freezeAtEnd && t >= dur)) t += 0.1 * (speedWorks ? setRate : 1); }, 100);
  if (profile) window.localStorage.setItem(KEY, JSON.stringify(profile));
  window.eval(script);
  return {
    window, doc, video, show,
    time: () => t, setTime: (v) => { t = v; }, rate: () => rate, setDur: (v) => { dur = v; },
    plays: () => plays, pause: () => { paused = true; },
    player: () => doc.querySelector('.html5-video-player'),
    saved: () => JSON.parse(window.localStorage.getItem(KEY) || '{}'),
    report: () => { doc.getElementById('ct-badge').click(); return doc.getElementById('ct-panel').textContent; },
    close: () => { clearInterval(clock); window.close(); },
  };
}
const adPlayer = (extra = '') => `<div class="html5-video-player ad-showing"><video></video>${extra}</div>`;

// ── Header ────────────────────────────────────────────────────────
console.log('\nHeader');
check(/@inject-into\s+content/.test(script), 'has @inject-into content (else YouTube blocks it on iPhone)');

// ── 1. Instant reaction to the Skip button ────────────────────────
console.log('\n1. Skip button appears → tapped instantly');
{
  const p = fakePage(adPlayer(), { profile: prof({ jump: { tries: 2, wins: 0 }, speed: { tries: 2, wins: 0 } }) });
  await wait(400);
  let taps = 0, downs = 0;
  const btn = p.doc.createElement('button');
  btn.className = 'ytp-ad-skip-button';
  btn.addEventListener('click', () => { taps++; p.player().classList.remove('ad-showing'); });
  btn.addEventListener('pointerdown', () => downs++);
  p.show(btn);
  p.player().appendChild(btn);
  await wait(30); // far less than the 300 ms backup clock
  check(taps === 1, `tapped within 30 ms of Skip appearing (taps: ${taps})`);
  check(downs === 1, 'sends a full finger-tap sequence');
  btn.remove();
  await wait(1400);
  const s = p.saved();
  check(s.tap && s.tap.wins === 1 && s.tap.tries === 1, `tap scored ONCE per ad, as a win (tap ${s.tap && s.tap.wins}/${s.tap && s.tap.tries})`);
  check(p.video.muted === false, 'sound back after the ad');
  p.close();
}

// ── 2. Your phone: jumps get undone, speed does nothing ──────────
console.log('\n2. Phone where jump + speed do not work (your iPhone)');
{
  const p = fakePage(adPlayer(), { duration: 30, undoJumps: true, speedWorks: false });
  await wait(3300);
  const s = p.saved();
  check(s.jump.tries >= 1 && s.jump.wins === 0, `jump checked and scored ✗ (${s.jump.wins}/${s.jump.tries})`);
  check(s.speed.tries >= 1 && s.speed.wins === 0, `speed checked and scored ✗ (${s.speed.wins}/${s.speed.tries})`);
  check(p.rate() === 1, 'useless 16× is put back to 1× right away (no stalling)');
  p.close();
}
{
  const p = fakePage(adPlayer(), { duration: 30, profile: prof({ ads: 3, jump: { tries: 2, wins: 0 }, speed: { tries: 2, wins: 0 } }) });
  p.setTime(2);
  await wait(1200);
  check(p.time() < 5, 'next ad: does NOT jump (switched off for this phone)');
  check(p.rate() === 1, 'next ad: does NOT speed up (switched off for this phone)');
  check(p.report().includes('OFF on this phone: jump, speed'), 'report shows the plan: no jump, no speed');
  p.close();
}

// ── 3. Re-test every 15 ads ───────────────────────────────────────
console.log('\n3. Re-tests switched-off methods now and then');
{
  const p = fakePage(adPlayer(), { profile: prof({ ads: 14, jump: { tries: 2, wins: 0 }, speed: { tries: 2, wins: 0 } }) });
  await wait(400);
  check(p.time() >= 12, 'ad #15: jump gets one more try');
  p.close();
}

// ── 4. A phone/desktop where jumping DOES work ───────────────────
console.log('\n4. Phone where jump works');
{
  const p = fakePage(adPlayer());
  await wait(400);
  check(p.time() >= 13, 'jumps to the end');
  p.player().classList.remove('ad-showing');
  await wait(900);
  const s = p.saved();
  check(s.jump.wins === 1, `jump scored as a WIN (${s.jump.wins}/${s.jump.tries})`);
  check(p.rate() === 1, 'never needed speed');
  p.close();
}

// ── 5. Ad pods (2 ads in a row) ───────────────────────────────────
console.log('\n5. Two ads in a row');
{
  const p = fakePage(adPlayer(), { duration: 30, profile: prof({ jump: { tries: 2, wins: 0 }, speed: { tries: 2, wins: 0 } }) });
  await wait(400);
  p.setDur(15);
  await wait(400);
  check(p.report().includes('next ad (#2'), 'notices the second ad and gives it fresh tries');
  p.close();
}

// ── 6. REGRESSION (v1.0.2): .ad-created stays after ads ───────────
console.log('\n6. Real 1-hour video after ads (the v1.0.2 bug)');
{
  const p = fakePage(`<div class="html5-video-player ad-created"><video></video>
    <div class="video-ads ytp-ad-module"></div></div>`, { duration: 3771 });
  p.setTime(5);
  await wait(800);
  check(p.time() < 7, 'does NOT jump the real video to its end');
  check(p.video.muted === false && p.rate() === 1, 'does NOT mute or speed up the real video');
  p.close();
}

// ── 7. Long-video guard ───────────────────────────────────────────
console.log('\n7. Long-video guard');
{
  const p = fakePage(adPlayer(), { duration: 3771 });
  p.setTime(5);
  await wait(500);
  check(p.time() < 7, 'one sign is not enough to touch a 1-hour video');
  check(p.report().includes('guard:'), 'report says the guard stepped in');
  p.close();
}

// ── 8. Phone site parts ───────────────────────────────────────────
console.log('\n8. Phone site');
{
  const p = fakePage(`
    <div class="html5-video-player"><video></video>
      <div class="ytp-ad-player-overlay-layout" data-visible="1">Sponsored · 1 of 2</div></div>
    <ytm-companion-slot id="companion">Sponsored · Learn more</ytm-companion-slot>`);
  check(p.window.getComputedStyle(p.doc.getElementById('companion')).display === 'none', 'hides "Sponsored · Learn more" box');
  await wait(400);
  check(p.time() >= 12, 'detects a visible ad overlay and acts');
  check(p.doc.getElementById('ct-badge').textContent.includes('CT'), 'shows the status badge');
  check(p.report().includes("this phone's profile"), 'report shows the phone profile');
  p.close();
}
{
  const p = fakePage(`<div class="html5-video-player"><video></video>
    <div class="ytp-ad-player-overlay-layout">left-over, not visible</div></div>`);
  p.setTime(5);
  await wait(400);
  check(p.time() < 7, 'ignores left-over ad parts that are not on screen');
  p.close();
}

// ── 9. Speed clamped by the browser → step down ───────────────────
console.log('\n9. Browser caps speed');
{
  const p = fakePage(adPlayer(), { maxRate: 4, profile: prof({ jump: { tries: 2, wins: 0 } }) });
  await wait(400);
  check(p.rate() === 4, 'steps down 16× → 8× → 4× until one sticks');
  p.close();
}

// ── 10. Your own choices are left alone ───────────────────────────
console.log('\n10. Your own settings');
{
  const p = fakePage(`<div class="html5-video-player"><video></video></div>`);
  p.video.muted = true;
  p.video.playbackRate = 2;
  await wait(400);
  check(p.video.muted === true && p.rate() === 2, 'never changes your own mute or speed');
  p.close();
}

// ── 11. THE v1.3.0 BUG: jump lands on the last frame, ad freezes ──
console.log('\n11. Jump freezes the ad at its end (your black screen)');
{
  const p = fakePage(adPlayer(), { duration: 60, freezeAtEnd: true, speedWorks: false });
  p.setTime(1);
  await wait(400);
  check(p.time() >= 60, 'jump happens');
  await wait(1300);
  const s = p.saved();
  check(s.jump.tries === 1 && s.jump.wins === 0, `"at the end but still showing" is scored ✗, not ✓ (jump ${s.jump.wins}/${s.jump.tries})`);
  check(p.time() < 10, 'the frozen jump is UNDONE so the ad keeps playing');
  check(p.report().includes('ad froze at its end'), 'report explains it');
  p.close();
}

// ── 12. Early tap on a Skip button YouTube hasn't shown yet ───────
console.log('\n12. Early tap (experiment)');
{
  const p = fakePage(adPlayer('<button class="ytp-ad-skip-button" id="hiddenSkip">Skip</button>'),
    { profile: prof({ jump: { tries: 2, wins: 0 }, speed: { tries: 2, wins: 0 } }) });
  let early = 0;
  p.doc.getElementById('hiddenSkip').addEventListener('click', () => { early++; p.player().classList.remove('ad-showing'); });
  await wait(400);
  check(early === 1, 'taps the hidden Skip before YouTube shows it');
  await wait(400);
  const s = p.saved();
  check(s.early.wins === 1, `early tap scored as a WIN when it ends the ad (early ${s.early.wins}/${s.early.tries})`);
  check(p.report().includes('EARLY tap'), 'report credits the early tap');
  p.close();
}
{
  const p = fakePage(adPlayer('<button class="ytp-ad-skip-button">Skip</button>'),
    { profile: prof({ early: { tries: 2, wins: 0 }, jump: { tries: 2, wins: 0 }, speed: { tries: 2, wins: 0 } }) });
  let early = 0;
  p.doc.querySelector('.ytp-ad-skip-button').addEventListener('click', () => early++);
  await wait(700);
  check(early === 0, 'early tap stays OFF once it has proven useless on this phone');
  p.close();
}

if (failed) { console.log(`\n${failed} test(s) failed`); process.exit(1); }
console.log('\nAll tests passed');
process.exit(0);
