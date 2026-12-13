// MODULE: skip-video-ads  — hands-free, self-tuning
//
//   WATCHING ──(ad sign)──► IN AD ───────────────(ad gone)──► CLEANUP
//                            │
//                            ├─ mute
//                            ├─ EARLY  tap Skip before YouTube shows it   ┐ experiment,
//                            ├─ TAP    Skip the instant it appears (250ms) │ checked &
//                            ├─ JUMP   to the end                          │ scored per
//                            └─ SPEED  16×→4×                              ┘ phone
//
// THE RULE (learned from the v1.3.0 phone report):
//   A method only WINS if the ad actually ENDS soon after it.
//   "The ad is at its last frame" is NOT a win — on iPhone that is a
//   frozen ad (black screen) that YouTube only rescues after 10 s.
//
// Per-ad verdicts (one score per ad, not per tap):
//   tap   ✓ ad ended ≤1.5 s after a tap on the visible Skip
//   early ✓ ad ended ≤1.5 s after tapping a Skip YouTube hadn't shown yet
//   jump  ✓ ad ended ≤1.2 s after the jump      ✗ → jump is UNDONE
//   speed ✓ ad moved ≥3 s in 1 s of real time   ✗ → back to 1×
// A method with 2+ tries and 0 wins is switched OFF on this phone,
// with one re-test every 15 ads in case YouTube changes.

ClearTube.register({
  id: 'skip-video-ads',
  name: 'Skip video ads (hands-free, self-tuning)',

  TAP_GAP_MS: 250,
  EARLY_GAP_MS: 500,
  CREDIT_MS: 1500,
  JUMP_GAP_MS: 1500,
  JUMP_CHECK_MS: 1200,
  SPEED_CHECK_MS: 1000,
  MAX_JUMPS: 2,
  SPEEDS: [16, 8, 4],
  PROFILE_KEY: 'cleartube.profile.v3', // v2 had false jump wins → fresh start
  RETEST_EVERY: 15,
  METHODS: ['tap', 'early', 'jump', 'speed'],

  loadProfile() {
    const blank = { ads: 0 };
    for (const m of this.METHODS) blank[m] = { tries: 0, wins: 0 };
    try { return Object.assign(blank, JSON.parse(localStorage.getItem(this.PROFILE_KEY)) || {}); }
    catch (e) { return blank; }
  },
  saveProfile(p) {
    try { localStorage.setItem(this.PROFILE_KEY, JSON.stringify(p)); } catch (e) { /* private mode */ }
  },
  allowed(profile, name) {
    const m = profile[name];
    if (m.wins > 0 || m.tries < 2) return true;
    return profile.ads % this.RETEST_EVERY === 0;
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
    let pod = null;      // current group of back-to-back ads
    let pending = [];    // jump/speed actions waiting to be checked
    const fmt = (ms) => (ms / 1000).toFixed(1) + 's';

    function score(name, win) {
      profile[name].tries++;
      if (win) profile[name].wins++;
      self.saveProfile(profile);
      if (!win && !self.allowed(profile, name)) report(`${name} switched OFF on this phone (0 wins)`);
    }

    const newAd = (now) => ({
      start: now, dur: null, skipAt: 0, taps: 0, lastTap: 0, early: 0, lastEarly: 0,
      jumps: 0, lastJump: 0, jumpBroken: false, speedOn: 0, speedBroken: false,
    });

    // The current ad just ended (pod over, or next ad started): give verdicts
    function endAd(now) {
      const a = pod.ad;
      const byTap = a.taps && now - a.lastTap <= self.CREDIT_MS;
      const byEarly = a.early && !a.skipAt && now - a.lastEarly <= self.CREDIT_MS;
      const byJump = a.jumps && now - a.lastJump <= self.JUMP_CHECK_MS;
      if (a.taps) score('tap', !!byTap);
      if (a.early) score('early', !!byEarly);
      const how = byEarly ? 'EARLY tap' : byTap ? 'tap' : byJump ? 'jump' : a.speedOn ? `played at ${a.speedOn}×` : 'played out';
      const line = `ad ${pod.count}: gone in ${fmt(now - a.start)}, Skip shown at ` +
        `${a.skipAt ? fmt(a.skipAt - a.start) : 'never'} — ended by ${how}`;
      state.adLog = (state.adLog || []).concat(line).slice(-8);
      report(line);
      if (byTap || byEarly || byJump || a.speedOn) pod.acted = true;
    }

    function checkPending(now, hit, video) {
      const keep = [];
      for (const p of pending) {
        const adEnded = !hit || !pod || pod.count !== p.pod;
        if (!adEnded && now < p.at) { keep.push(p); continue; }
        if (p.kind === 'jump') {
          score('jump', adEnded);
          if (adEnded) { report('jump ✓ (ad ended)'); continue; }
          report('jump ✗ (ad froze at its end) — undoing it');
          pod.ad.jumpBroken = true;
          if (video && video.currentTime >= p.dur - 1) {
            try { video.currentTime = p.t0; } catch (e) { /* ignore */ }
          }
        } else if (p.kind === 'speed') {
          const moved = video ? video.currentTime - p.t0 : 0;
          const win = adEnded || moved >= 3;
          score('speed', win);
          report(`speed ${win ? '✓' : `✗ (ad moved ${moved.toFixed(1)}s in 1s) — back to 1×`}`);
          if (!win && pod) pod.ad.speedBroken = true;
        }
      }
      pending = keep;
    }

    function setSpeed(video, now) {
      const a = pod.ad;
      for (const want of self.SPEEDS) {
        try {
          video.playbackRate = want;
          if (video.playbackRate === want) {
            video.dataset.cleartubeRate = '1';
            a.speedOn = want;
            pending.push({ kind: 'speed', at: now + self.SPEED_CHECK_MS, t0: video.currentTime, pod: pod.count });
            report(`speed ${want}×`);
            return;
          }
        } catch (e) { /* refused — try lower */ }
      }
      a.speedBroken = true;
      score('speed', false);
      report('speed refused at every level');
    }

    function step() {
      const now = Date.now();
      const hit = Ads.detect();
      const video = Ads.video();

      checkPending(now, hit, video);

      // ── pod over ──
      if (!hit) {
        if (pod && !pod.guard) {
          endAd(now);
          if (pod.acted) state.adsSkipped++;
          report(`all ads gone after ${fmt(now - pod.start)} (${pod.count} ad${pod.count > 1 ? 's' : ''})`);
        }
        pod = null;
        return;
      }

      // ── GUARD: long real videos need two signs ──
      if (video && isFinite(video.duration) && video.duration > Ads.LONG_VIDEO_SECONDS && !hit.strong) {
        if (!pod || !pod.guard) {
          report(`guard: ${(video.duration / 60).toFixed(0)}-min video with only "${hit.reason}" — not touching it`);
          pod = { guard: true };
        }
        return;
      }

      // ── new pod ──
      if (!pod || pod.guard) {
        profile.ads++;
        self.saveProfile(profile);
        state.adsSeen++;
        pod = {
          start: now, count: 1, ad: newAd(now), acted: false,
          useEarly: self.allowed(profile, 'early'),
          useJump: self.allowed(profile, 'jump'),
          useSpeed: self.allowed(profile, 'speed'),
        };
        const off = ['early', 'jump', 'speed'].filter((m) => !pod['use' + m[0].toUpperCase() + m.slice(1)]);
        report(`ad detected: ${hit.reason} | plan: tap` +
          (pod.useEarly ? ' + early' : '') + (pod.useJump ? ' + jump' : '') + (pod.useSpeed ? ' + speed' : '') +
          (off.length ? ` (OFF on this phone: ${off.join(', ')})` : ''));
      }
      if (!video) return;
      const a = pod.ad;

      // ── next ad in the same pod (length changed) ──
      const dur = video.duration;
      const known = isFinite(dur) && dur > 0;
      if (known && a.dur !== null && Math.abs(dur - a.dur) > 0.5) {
        endAd(now);
        pod.count++;
        pod.ad = newAd(now);
        report(`next ad (#${pod.count}, ${dur.toFixed(1)}s)`);
        return step(); // handle the new ad right away
      }
      if (known) a.dur = dur;

      if (!video.muted) {
        video.muted = true;
        video.dataset.cleartubeMuted = '1';
      }

      // TAP — the instant Skip is visible, then every 250 ms
      const skipBtn = Ads.skipButton();
      if (skipBtn) {
        if (!a.skipAt) a.skipAt = now;
        if (now - a.lastTap >= self.TAP_GAP_MS) {
          self.tap(skipBtn);
          if (!a.taps) report(`tap Skip (shown at ${fmt(now - a.start)})`);
          a.taps++;
          a.lastTap = now;
        }
      } else if (pod.useEarly) {
        // EARLY — Skip exists but YouTube hasn't shown it yet: try anyway
        const hidden = Ads.skipButtonAny();
        if (hidden && now - a.lastEarly >= self.EARLY_GAP_MS) {
          self.tap(hidden);
          if (!a.early) report('early tap (Skip not shown yet)');
          a.early++;
          a.lastEarly = now;
        }
      }

      // JUMP — only if it truly ends ads on this phone
      if (pod.useJump && !a.jumpBroken && known && video.readyState >= 1 &&
          video.currentTime < dur - 0.5 && a.jumps < self.MAX_JUMPS &&
          now - a.lastJump >= self.JUMP_GAP_MS) {
        const t0 = video.currentTime;
        try {
          video.currentTime = dur;
          a.jumps++;
          a.lastJump = now;
          pending.push({ kind: 'jump', at: now + self.JUMP_CHECK_MS, t0, dur, pod: pod.count });
          report(`jump (${dur.toFixed(1)}s ad)`);
        } catch (e) {
          a.jumpBroken = true;
          report('jump refused: ' + e.message);
        }
      }

      // SPEED — test it once jump is off or has failed for this ad
      if (pod.useSpeed && !a.speedBroken && !a.speedOn && known && (!pod.useJump || a.jumpBroken)) {
        setSpeed(video, now);
      }
      if (a.speedBroken && video.dataset.cleartubeRate === '1') {
        video.playbackRate = 1;
        delete video.dataset.cleartubeRate;
        a.speedOn = 0;
      }
    }

    onFast(step);
    onTick(step);
  },
});
