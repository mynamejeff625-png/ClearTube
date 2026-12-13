// MODULE: skip-video-ads
// A small state machine with safety limits:
//
//   WATCHING ──(ad sign)──► IN AD ──(sign gone)──► CLEANUP ──► WATCHING
//                            │
//                            ├─ 1. mute (once)
//                            ├─ 2. Skip button visible? press it (max 1×/sec)
//                            ├─ 3. else jump to end (max 1× per 1.5 s, 4 tries)
//                            └─ 4. jumps not working? 16× speed as fallback
//
// Safety guards:
//   • only acts on "ad is playing NOW" signs (see core/ads.js)
//   • long videos (20+ min) need two signs to agree before we touch them
//   • hard limits on how often/how many times we act per ad
//   • everything we change is tagged, so cleanup only undoes OUR changes

ClearTube.register({
  id: 'skip-video-ads',
  name: 'Skip video ads',

  JUMP_GAP_MS: 1500,
  MAX_JUMPS: 4,
  SKIP_GAP_MS: 1000,

  setup({ onTick, report, state }) {
    const self = this;
    let ad = null; // per-ad memory, null while WATCHING

    onTick(() => {
      const now = Date.now();
      const hit = Ads.detect();
      const video = Ads.video();

      // ── WATCHING / leaving an ad ──
      if (!hit) {
        if (ad) {
          report(`ad finished (${((now - ad.start) / 1000).toFixed(1)}s, ${ad.jumps} jumps, ${ad.skips} skips)`);
          if (ad.acted) state.adsSkipped++;
          ad = null;
          // CLEANUP is done by the restore-audio module
        }
        return;
      }

      // ── GUARD: long real videos need two signs ──
      if (video && isFinite(video.duration) && video.duration > Ads.LONG_VIDEO_SECONDS && !hit.strong) {
        if (!ad || !ad.guardLogged) {
          report(`guard: ${(video.duration / 60).toFixed(0)}-min video with only "${hit.reason}" — not touching it`);
          ad = ad || { start: now, jumps: 0, skips: 0, lastJump: 0, lastSkip: 0, acted: false };
          ad.guardLogged = true;
        }
        return;
      }

      // ── entering an ad ──
      if (!ad || ad.guardLogged) {
        ad = { start: now, jumps: 0, skips: 0, lastJump: 0, lastSkip: 0, acted: false };
        state.adsSeen++;
        report('ad detected: ' + hit.reason);
      }

      if (!video) return;

      // 1. mute (tagged so cleanup knows we did it)
      if (!video.muted) {
        video.muted = true;
        video.dataset.cleartubeMuted = '1';
      }

      // 2. a visible Skip button is the cleanest exit
      const skipBtn = Ads.skipButton();
      if (skipBtn) {
        if (now - ad.lastSkip >= self.SKIP_GAP_MS) {
          skipBtn.click();
          ad.lastSkip = now;
          ad.skips++;
          ad.acted = true;
          report('pressed Skip');
        }
        return;
      }

      // 3. jump to the end, with limits
      const canJump = isFinite(video.duration) && video.duration > 0 &&
        video.currentTime < video.duration - 0.5;
      if (canJump && ad.jumps < self.MAX_JUMPS && now - ad.lastJump >= self.JUMP_GAP_MS) {
        try {
          video.currentTime = video.duration;
          ad.jumps++;
          ad.lastJump = now;
          ad.acted = true;
          report(`jump ${ad.jumps}/${self.MAX_JUMPS} (${video.duration.toFixed(1)}s ad)`);
        } catch (e) {
          report('jump refused: ' + e.message);
        }
      }

      // 4. fallback: jumps aren't sticking → fast-forward instead
      if (ad.jumps >= 2 && video.playbackRate !== 16) {
        try {
          video.playbackRate = 16;
          video.dataset.cleartubeRate = '1';
          ad.acted = true;
          report('fallback: 16× speed');
        } catch (e) { /* some players refuse */ }
      }
    });
  },
});
