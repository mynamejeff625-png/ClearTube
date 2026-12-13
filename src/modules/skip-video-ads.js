// MODULE: skip-video-ads  — hands-free, self-tuning
//
//   WATCHING ──(ad sign)──► IN AD ────────────────(ad gone)──► CLEANUP
//                            │
//                            ├─ mute
//                            ├─ TAP    Skip the instant it appears (re-tap every 250 ms)
//                            ├─ JUMP   to end   ┐ only if this phone's PROFILE
//                            └─ SPEED  16×→4×   ┘ says they actually work
//
// Every action is CHECKED afterwards:
//   tap   ✓ if the ad is gone (or the next ad started) within 1.2 s
//   jump  ✓ if the ad is gone / at its end 0.7 s later
//   speed ✓ if the ad moved ≥3 s in 1 s of real time
// Results are saved per phone. A method with 2+ tries and 0 wins is
// switched OFF (it was only causing stalls / black screens), and gets
// one re-test every 15 ads in case YouTube changes.
//
// Safety guards (unchanged): "ad playing NOW" signs only, 20+ min
// videos need two signs, cooldowns, cleanup only undoes our changes.

ClearTube.register({
  id: 'skip-video-ads',
  name: 'Skip video ads (hands-free, self-tuning)',

  TAP_GAP_MS: 250,
  TAP_CHECK_MS: 1200,
  JUMP_GAP_MS: 1500,
  JUMP_CHECK_MS: 700,
  SPEED_CHECK_MS: 1000,
  MAX_JUMPS: 3,
  SPEEDS: [16, 8, 4],
  PROFILE_KEY: 'cleartube.profile.v2',
  RETEST_EVERY: 15,

  // ── per-phone profile ─────────────────────────────────────────
  loadProfile() {
    const blank = { ads: 0, tap: { tries: 0, wins: 0 }, jump: { tries: 0, wins: 0 }, speed: { tries: 0, wins: 0 } };
    try { return Object.assign(blank, JSON.parse(localStorage.getItem(this.PROFILE_KEY)) || {}); }
    catch (e) { return blank; }
  },
  saveProfile(p) {
    try { localStorage.setItem(this.PROFILE_KEY, JSON.stringify(p)); } catch (e) { /* private mode */ }
  },
  // Is a method allowed on this phone right now?
  allowed(profile, name) {
    const m = profile[name];
    if (m.wins > 0 || m.tries < 2) return true;          // works, or not tested enough yet
    return profile.ads % this.RETEST_EVERY === 0;         // proven useless → occasional re-test
  },

  // Full finger-tap event sequence aimed at the button's centre
  tap(el) {
    const r = el.getBoundingClientRect();
    const base = { bubbles: true, cancelable: true, composed: true, view: window,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    const Ptr = window.PointerEvent || window.MouseEvent;
    try {
      el.dispatchEvent(new Ptr('pointerdown', { ...base, pointerType: 'touch', isPrimary: true }));
      el.dispatchEvent(new MouseEvent('mousedown', base));
      el.dispatchEvent(new Ptr('pointerup', { ...base, pointerType: 'touch', isPrimary: true }));
      el.dispatchEvent(new MouseEvent('mouseup', base));
    } catch (e) { /* old browser */ }
    el.click();
  },

  setup({ onTick, onFast, report, state }) {
    const self = this;
    const profile = self.loadProfile();
    state.profile = profile;
    let ad = null;      // current ad pod, null while WATCHING
    let pending = [];   // actions waiting to be checked

    const fmt = (ms) => (ms / 1000).toFixed(1) + 's';

    function score(name, win) {
      profile[name].tries++;
      if (win) profile[name].wins++;
      self.saveProfile(profile);
      if (!win && !self.allowed(profile, name)) report(`${name} switched OFF on this phone (0 wins)`);
    }

    // Check earlier actions whose time is up
    function checkPending(now, hit, video) {
      const keep = [];
      let tapWonThisCheck = false;
      for (const p of pending) {
        const adGone = !hit || (video && video.duration !== p.dur) || (ad && ad.podIndex !== p.pod);
        if (p.kind === 'tap' && (adGone || now >= p.at)) {
          // one win per ad, no matter how many re-taps were waiting
          if (adGone) {
            if (!tapWonThisCheck) { score('tap', true); report(`tap ✓ (${fmt(now - p.made)} after tapping)`); }
            tapWonThisCheck = true;
          } else if (!p.retry) { score('tap', false); }
          continue;
        }
        if (now < p.at && !adGone) { keep.push(p); continue; }
        if (p.kind === 'jump') {
          const win = adGone || (video && video.currentTime >= video.duration - 1);
          score('jump', win);
          report(`jump ${win ? '✓' : '✗ (YouTube undid it)'}`);
          if (!win && ad) ad.jumpBroken = true;
        } else if (p.kind === 'speed') {
          const moved = video ? video.currentTime - p.t0 : 0;
          const win = adGone || moved >= 3;
          score('speed', win);
          report(`speed ${win ? '✓' : `✗ (ad moved ${moved.toFixed(1)}s in 1s)`}`);
          if (!win && ad) ad.speedBroken = true;
        }
      }
      pending = keep;
    }

    function setSpeed(video, now) {
      for (const want of self.SPEEDS) {
        try {
          video.playbackRate = want;
          if (video.playbackRate === want) {
            video.dataset.cleartubeRate = '1';
            ad.speedOn = want;
            pending.push({ kind: 'speed', at: now + self.SPEED_CHECK_MS, t0: video.currentTime, dur: video.duration, pod: ad.podIndex, made: now });
            report(`speed ${want}×`);
            return;
          }
        } catch (e) { /* refused — try lower */ }
      }
      ad.speedBroken = true;
      score('speed', false);
      report('speed refused at every level');
    }

    function step() {
      const now = Date.now();
      const hit = Ads.detect();
      const video = Ads.video();

      checkPending(now, hit, video);

      // ── leaving the ad pod ──
      if (!hit) {
        if (ad) {
          const line = `pod of ${ad.podIndex + 1} ad(s) gone in ${fmt(now - ad.start)}` +
            (ad.firstSkipAt ? `, Skip appeared at ${fmt(ad.firstSkipAt - ad.start)}` : ', no Skip button') +
            ` — taps ${ad.taps}, jumps ${ad.jumps}, speed ${ad.speedOn ? ad.speedOn + '×' : 'off'}`;
          state.adLog = (state.adLog || []).concat(line).slice(-8);
          report(line);
          if (ad.acted) state.adsSkipped++;
          ad = null;
        }
        return;
      }

      // ── GUARD: long real videos need two signs ──
      if (video && isFinite(video.duration) && video.duration > Ads.LONG_VIDEO_SECONDS && !hit.strong) {
        if (!ad || !ad.guard) {
          report(`guard: ${(video.duration / 60).toFixed(0)}-min video with only "${hit.reason}" — not touching it`);
          ad = { guard: true, start: now, podIndex: 0, taps: 0, jumps: 0 };
        }
        return;
      }

      // ── entering an ad pod ──
      if (!ad || ad.guard) {
        profile.ads++;
        self.saveProfile(profile);
        state.adsSeen++;
        ad = {
          start: now, podIndex: 0, dur: null, taps: 0, jumps: 0, lastTap: 0, lastJump: 0,
          speedOn: 0, acted: false, firstSkipAt: 0, jumpBroken: false, speedBroken: false,
          useJump: self.allowed(profile, 'jump'),
          useSpeed: self.allowed(profile, 'speed'),
        };
        report(`ad detected: ${hit.reason} | plan: tap` +
          (ad.useJump ? ' + jump' : '') + (ad.useSpeed ? ' + speed' : '') +
          ((!ad.useJump || !ad.useSpeed) ? ' (others OFF: did not work on this phone)' : ''));
      }
      if (!video) return;

      // next ad in the same pod (duration changed) → fresh per-ad limits
      const dur = video.duration;
      const known = isFinite(dur) && dur > 0;
      if (known && ad.dur !== null && Math.abs(dur - ad.dur) > 0.5) {
        ad.podIndex++;
        ad.jumps = 0;
        ad.jumpBroken = false;
        report(`next ad in pod (#${ad.podIndex + 1}, ${dur.toFixed(1)}s)`);
      }
      if (known) ad.dur = dur;

      if (!video.muted) {
        video.muted = true;
        video.dataset.cleartubeMuted = '1';
      }

      // TAP — instantly when Skip shows, then every 250 ms while it stays
      const skipBtn = Ads.skipButton();
      if (skipBtn) {
        if (!ad.firstSkipAt) ad.firstSkipAt = now;
        if (now - ad.lastTap >= self.TAP_GAP_MS) {
          self.tap(skipBtn);
          const retry = ad.lastTap && now - ad.lastTap < 2000;
          ad.lastTap = now;
          ad.taps++;
          ad.acted = true;
          pending.push({ kind: 'tap', at: now + self.TAP_CHECK_MS, dur, pod: ad.podIndex, made: now, retry });
          if (!retry) report('tap Skip');
        }
      }

      // JUMP — only if it works on this phone, and never before the ad has loaded
      if (ad.useJump && !ad.jumpBroken && known && video.readyState >= 1 &&
          video.currentTime < dur - 0.5 && ad.jumps < self.MAX_JUMPS &&
          now - ad.lastJump >= self.JUMP_GAP_MS) {
        try {
          video.currentTime = dur;
          ad.jumps++;
          ad.lastJump = now;
          ad.acted = true;
          pending.push({ kind: 'jump', at: now + self.JUMP_CHECK_MS, dur, pod: ad.podIndex, made: now });
          report(`jump (${dur.toFixed(1)}s ad)`);
        } catch (e) {
          ad.jumpBroken = true;
          report('jump refused: ' + e.message);
        }
      }

      // SPEED — only if it works on this phone; right away if jump is off/broken
      if (ad.useSpeed && !ad.speedBroken && !ad.speedOn && known && (!ad.useJump || ad.jumpBroken)) {
        setSpeed(video, now);
        ad.acted = true;
      }
      // speed proven broken this ad → put it back to 1× so it can't stall playback
      if (ad.speedBroken && ad.speedOn && video.dataset.cleartubeRate === '1') {
        video.playbackRate = 1;
        delete video.dataset.cleartubeRate;
        ad.speedOn = 0;
      }
    }

    onFast(step);   // react the instant YouTube changes the page
    onTick(step);   // backup clock
  },
});
