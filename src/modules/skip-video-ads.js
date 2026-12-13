// MODULE: skip-video-ads
// When an ad is playing: mute it, fast-forward it, press "Skip".
// Uses two ways to fast-forward because iPhone Safari sometimes
// refuses one of them.

ClearTube.register({
  id: 'skip-video-ads',
  name: 'Skip video ads',

  setup({ onTick, report, state }) {
    let inAd = false;

    onTick(() => {
      const reason = Ads.detect();

      if (!reason) {
        if (inAd) {
          inAd = false;
          report('ad finished');
        }
        return;
      }

      if (!inAd) {
        inAd = true;
        state.adsSeen++;
        report('ad detected: ' + reason);
      }

      const video = Ads.video();
      if (video) {
        if (!video.muted) {
          video.muted = true;
          video.dataset.cleartubeMuted = '1'; // so restore-audio knows WE muted it
        }
        // Way 1: jump to the end
        if (isFinite(video.duration) && video.duration > 0 &&
            video.currentTime < video.duration - 0.25) {
          try {
            video.currentTime = video.duration;
            state.adsSkipped++;
            report(`jumped to end (${video.duration.toFixed(1)}s ad)`);
          } catch (e) {
            report('jump refused: ' + e.message);
          }
        }
        // Way 2: play it at max speed in case the jump is ignored
        if (video.playbackRate !== 16) {
          try { video.playbackRate = 16; } catch (e) { /* some players refuse */ }
        }
      } else {
        report('ad detected but no <video> found');
      }

      const skipBtn = Ads.skipButton();
      if (skipBtn) {
        skipBtn.click();
        report('pressed Skip');
      }
    });
  },
});
