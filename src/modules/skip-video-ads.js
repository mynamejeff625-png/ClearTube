// MODULE: skip-video-ads
// Ends ads with NO human touch, using three methods that run
// together and CHECK whether they actually worked:
//
//   WATCHING ──(ad sign)──► IN AD ─────────────────────────(ad gone)──► CLEANUP
//                            │
//                            ├─ mute
//                            ├─ A. TAP    Skip button (if shown), max 1×/sec
//                            ├─ B. JUMP   to the end, then check 0.7 s later
//                            └─ C. SPEED  16× (→8×→4×) if a jump didn't stick
//
// LEARNING: when an ad ends, ClearTube notes which method was
// running when it ended, and starts with that method next time
// (saved on this phone). The report shows the score.
//
// Safety guards (from v1.1.0):
//   • only "ad is playing NOW" signs (core/ads.js)
//   • 20+ min videos need two signs to agree
//   • cooldowns + try limits, so it never fights the player
//   • everything changed is tagged; cleanup only undoes OUR changes

ClearTube.register({
  id: 'skip-video-ads',
  name: 'Skip video ads (hands-free)',

  TAP_GAP_MS: 1000,
  JUMP_GAP_MS: 1500,
  JUMP_CHECK_MS: 700,
  MAX_JUMPS: 4,
  SPEEDS: [16, 8, 4],
  SCORE_KEY: 'cleartube.scores',

  loadScores() {
    try { return JSON.parse(localStorage.getItem(this.SCORE_KEY)) || { tap: 0, jump: 0, speed: 0 }; }
    catch (e) { return { tap: 0, jump: 0, speed: 0 }; }
  },
  saveScores(s) {
    try { localStorage.setItem(this.SCORE_KEY, JSON.stringify(s)); } catch (e) { /* private mode */ }
  },

  // A full "finger tap" event sequence (pointer → mouse → click),
  // aimed at the middle of the button. Some players only react to
  // the down/up events, not to a bare click().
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
    } catch (e) { /* old browser: fall through to click */ }
    el.click();
  },

  setup({ onTick, report, state }) {
    const self = this;
    const scores = self.loadScores();
    state.scores = scores;
    let ad = null; // per-ad memory, null while WATCHING

    const newAd = (now) => ({
      start: now, taps: 0, jumps: 0, lastTap: 0, lastJump: 0,
      jumpCheckAt: 0, jumpFailed: false, speedIdx: -1, acted: false, last: null,
    });

    function setSpeed(video) {
      // Try 16×, and step down if the browser refuses or clamps it
      while (ad.speedIdx < self.SPEEDS.length - 1) {
        ad.speedIdx++;
        const want = self.SPEEDS[ad.speedIdx];
        try {
          video.playbackRate = want;
          if (video.playbackRate === want) {
            video.dataset.cleartubeRate = '1';
            ad.acted = true;
            ad.last = 'speed';
            report(`speed ${want}×`);
            return;
          }
        } catch (e) { /* refused, try the next speed */ }
      }
      report('speed refused at every level');
    }

    onTick(() => {
      const now = Date.now();
      const hit = Ads.detect();
      const video = Ads.video();

      // ── leaving an ad: score whichever method was running ──
      if (!hit) {
        if (ad) {
          const secs = ((now - ad.start) / 1000).toFixed(1);
          if (ad.acted) {
            state.adsSkipped++;
            if (ad.last) { scores[ad.last]++; self.saveScores(scores); }
          }
          const line = `ad ended after ${secs}s — taps ${ad.taps}, jumps ${ad.jumps}, ` +
            `speed ${ad.speedIdx >= 0 ? self.SPEEDS[ad.speedIdx] + '×' : 'no'} → credit: ${ad.last || 'none'}`;
          state.adLog = (state.adLog || []).concat(line).slice(-8);
          report(line);
          ad = null;
        }
        return;
      }

      // ── GUARD: long real videos need two signs ──
      if (video && isFinite(video.duration) && video.duration > Ads.LONG_VIDEO_SECONDS && !hit.strong) {
        if (!ad || !ad.guard) {
          report(`guard: ${(video.duration / 60).toFixed(0)}-min video with only "${hit.reason}" — not touching it`);
          ad = Object.assign(ad || newAd(now), { guard: true });
        }
        return;
      }

      // ── entering an ad ──
      if (!ad || ad.guard) {
        ad = newAd(now);
        state.adsSeen++;
        report('ad detected: ' + hit.reason);
        // Learned shortcut: if speed has been the winner, start with it
        if (video && scores.speed > scores.jump && scores.speed > scores.tap) setSpeed(video);
      }

      if (!video) return;

      if (!video.muted) {
        video.muted = true;
        video.dataset.cleartubeMuted = '1';
      }

      // A. TAP the Skip button (doesn't stop B and C from running)
      const skipBtn = Ads.skipButton();
      if (skipBtn && now - ad.lastTap >= self.TAP_GAP_MS) {
        self.tap(skipBtn);
        ad.taps++;
        ad.lastTap = now;
        ad.acted = true;
        ad.last = 'tap';
        report(`tap Skip #${ad.taps}`);
      }

      const dur = video.duration;
      const known = isFinite(dur) && dur > 0;

      // B. check the last jump: did it stick?
      if (ad.jumpCheckAt && now >= ad.jumpCheckAt) {
        ad.jumpCheckAt = 0;
        if (known && video.currentTime < dur - 1) {
          ad.jumpFailed = true;
          report('jump did not stick');
        }
      }

      // B. JUMP to the end
      if (known && video.currentTime < dur - 0.5 && ad.jumps < self.MAX_JUMPS &&
          now - ad.lastJump >= self.JUMP_GAP_MS) {
        try {
          video.currentTime = dur;
          ad.jumps++;
          ad.lastJump = now;
          ad.jumpCheckAt = now + self.JUMP_CHECK_MS;
          ad.acted = true;
          if (ad.last !== 'speed') ad.last = 'jump';
          report(`jump ${ad.jumps}/${self.MAX_JUMPS} (${dur.toFixed(1)}s ad)`);
        } catch (e) {
          ad.jumpFailed = true;
          report('jump refused: ' + e.message);
        }
      }

      // C. SPEED as soon as a jump fails (or jumps are used up)
      if (ad.speedIdx < 0 && (ad.jumpFailed || ad.jumps >= self.MAX_JUMPS)) {
        setSpeed(video);
      }
    });
  },
});
